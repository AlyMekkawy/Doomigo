import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Connection, Model, Types, isValidObjectId } from 'mongoose';

import type { AuditRecorder } from '../../common/audit/audit-recorder';
import { withTransaction } from '../../common/database/with-transaction';
import { PaymentStatus } from '../../common/enums/shared.enums';
import { STATUS_HISTORY_MAX } from '../../config/business.constants';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import type {
  BookingPaymentHandler,
  PayableBooking,
} from './booking-payment-handler';
import {
  BookingType,
  PaymentEventSource,
  RefundReason,
  RefundStatus,
  StripeEventStatus,
} from './payments.enums';
import { Payment } from './schemas/payment.schema';
import { Refund } from './schemas/refund.schema';
import { StripeEvent } from './schemas/stripe-event.schema';
import { StripeGateway } from './stripe.gateway';
import type { PaymentIntentSummary } from './stripe.gateway';

// ---------- Views ----------

// PAY-01: what the payer needs to confirm the PaymentIntent with Stripe Elements.
// clientSecret is returned here only, never stored (SCHEMA.md §7.3).
export interface PaymentStartView {
  paymentId: string;
  bookingType: BookingType;
  bookingId: string;
  attemptNumber: number;
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
  holdExpiresAt: Date;
  clientSecret: string;
}

// ---------- Payment state machine (SCHEMA.md §7.3) ----------

// PENDING -> PROCESSING -> SUCCEEDED | FAILED | CANCELED; PENDING -> EXPIRED. A FAILED attempt
// can still move on: Stripe lets the payer retry the same PaymentIntent ("the user may retry
// until the hold expires"), and Stripe's word is final.
const PAYMENT_TRANSITIONS: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  [PaymentStatus.PENDING]: [
    PaymentStatus.PROCESSING,
    PaymentStatus.SUCCEEDED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.PROCESSING]: [
    PaymentStatus.SUCCEEDED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.FAILED]: [
    PaymentStatus.PROCESSING,
    PaymentStatus.SUCCEEDED,
    PaymentStatus.CANCELED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.SUCCEEDED]: [],
  [PaymentStatus.CANCELED]: [],
  [PaymentStatus.EXPIRED]: [],
};

export const canPaymentTransition = (
  from: PaymentStatus,
  to: PaymentStatus,
): boolean =>
  Object.hasOwn(PAYMENT_TRANSITIONS, from) &&
  PAYMENT_TRANSITIONS[from].includes(to);

// Our status for a PaymentIntent as Stripe reports it. requires_payment_method after an
// attempt (last_payment_error set) is a failed attempt the payer may retry.
export const toPaymentStatus = (
  intent: Pick<PaymentIntentSummary, 'status' | 'lastErrorMessage'>,
): PaymentStatus => {
  switch (intent.status) {
    case 'succeeded':
      return PaymentStatus.SUCCEEDED;
    case 'processing':
    case 'requires_capture':
      return PaymentStatus.PROCESSING;
    case 'canceled':
      return PaymentStatus.CANCELED;
    case 'requires_payment_method':
      return intent.lastErrorMessage
        ? PaymentStatus.FAILED
        : PaymentStatus.PENDING;
    default:
      return PaymentStatus.PENDING;
  }
};

const toRefundStatus = (stripeStatus: string): RefundStatus => {
  if (stripeStatus === 'succeeded') return RefundStatus.SUCCEEDED;
  if (stripeStatus === 'failed' || stripeStatus === 'canceled') {
    return RefundStatus.FAILED;
  }
  return RefundStatus.PENDING;
};

// Attempts that may still take money, so a new attempt must not start beside them.
const OPEN_STATUSES = [PaymentStatus.PENDING, PaymentStatus.PROCESSING];

// ---------- Errors ----------

const notImplemented = (bookingType: BookingType) =>
  new HttpException(
    {
      statusCode: HttpStatus.NOT_IMPLEMENTED,
      code: 'NOT_IMPLEMENTED',
      message: `Payments for ${bookingType.toLowerCase()} bookings are not implemented yet`,
    },
    HttpStatus.NOT_IMPLEMENTED,
  );

const paymentsUnavailable = () =>
  new ServiceUnavailableException({
    statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    code: 'PAYMENTS_UNAVAILABLE',
    message: 'Payments are unavailable right now. Please try again later.',
  });

const bookingNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Booking not found',
  });

const paymentNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Payment not found',
  });

const paymentInProgress = () =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'PAYMENT_IN_PROGRESS',
    message:
      'A payment for this booking is already in progress; retry it instead of starting another',
  });

const invalidState = (message: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message,
  });

const invalidSignature = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'VALIDATION_FAILED',
    message: 'Validation failed',
    details: { 'stripe-signature': ['The webhook signature is not valid'] },
  });

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

type StoredPayment = Payment & { _id: Types.ObjectId };

const BOOKING_LABEL: Record<BookingType, string> = {
  [BookingType.FLIGHT]: 'flight booking',
  [BookingType.HOTEL]: 'hotel reservation',
};

/**
 * PAY-01: "The system shall allow a registered user to pay for a Pending Payment flight booking
 * or hotel reservation within its hold period using Stripe in test mode (Stripe Elements /
 * PaymentIntents), so that card details never reach the backend. The booking is confirmed only
 * after the backend verifies that the PaymentIntent succeeded (via Stripe webhook). On failure an
 * error is shown and the user may retry until the hold expires; when the hold expires the
 * PaymentIntent is cancelled. Only the Stripe payment ID, amount, currency and status are stored."
 *
 * Payments never sets booking state: each booking module registers a BookingPaymentHandler
 * (hotels so far, HTL-17; flights wait for FLT-23 and get 501) and decides itself.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly handlers = new Map<BookingType, BookingPaymentHandler>();
  private auditRecorder?: AuditRecorder;

  constructor(
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<Payment>,
    @InjectModel(Refund.name) private readonly refundModel: Model<Refund>,
    @InjectModel(StripeEvent.name)
    private readonly stripeEventModel: Model<StripeEvent>,
    @InjectConnection() private readonly connection: Connection,
    private readonly gateway: StripeGateway,
    private readonly notificationsService: NotificationsService,
  ) {}

  // Called by each booking module while the app starts (see booking-payment-handler.ts).
  registerHandler(type: BookingType, handler: BookingPaymentHandler): void {
    if (this.handlers.has(type)) {
      throw new Error(`A payment handler for ${type} is already registered`);
    }
    this.handlers.set(type, handler);
  }

  // GEN-07 / SCHEMA.md §7.4: registered by the administration module (ProviderAuditRegistrar).
  onAudit(recorder: AuditRecorder): void {
    this.auditRecorder = recorder;
  }

  // ---------- POST /api/payments ----------

  // SCHEMA.md §7.3 preconditions: the caller owns the booking, it is Pending Payment, its
  // policies are accepted (PAY-02) and its hold has not ended (all checked by the booking
  // module), and no other attempt is open. Earlier failed attempts are cancelled at Stripe
  // first, so an old PaymentIntent can never take money beside the new one.
  async startPayment(
    bookingType: BookingType,
    bookingId: string,
    userId: string,
  ): Promise<PaymentStartView> {
    const handler = this.handlerFor(bookingType);
    this.assertConfigured();
    if (!isValidObjectId(bookingId)) throw bookingNotFound();
    const payable = await handler.getPayable(bookingId, userId, new Date());

    const attempts = await this.paymentModel
      .find({ bookingType, bookingId: new Types.ObjectId(bookingId) })
      .sort({ attemptNumber: -1 })
      .lean<StoredPayment[]>()
      .exec();
    if (attempts.some((attempt) => OPEN_STATUSES.includes(attempt.status))) {
      throw paymentInProgress();
    }
    for (const attempt of attempts) {
      if (attempt.status === PaymentStatus.FAILED) {
        await this.retireAttempt(attempt);
      }
    }
    return this.createAttempt(
      bookingType,
      bookingId,
      userId,
      payable,
      (attempts[0]?.attemptNumber ?? 0) + 1,
      handler,
    );
  }

  // ---------- POST /api/payments/:id/retry ----------

  // PAY-01 "the user may retry until the hold expires": a new Payment with the next
  // attemptNumber (SCHEMA.md §7.3). Only the latest attempt, and only one that is not being
  // processed; a PENDING one (e.g. the payer left the page) is cancelled at Stripe first.
  async retryPayment(
    paymentId: string,
    userId: string,
  ): Promise<PaymentStartView> {
    if (!isValidObjectId(paymentId)) throw paymentNotFound();
    const payment = await this.paymentModel
      .findOne({ _id: paymentId, userId: new Types.ObjectId(userId) })
      .lean<StoredPayment>()
      .exec();
    if (!payment) throw paymentNotFound();
    const handler = this.handlerFor(payment.bookingType);
    this.assertConfigured();

    const latest = await this.paymentModel
      .findOne({
        bookingType: payment.bookingType,
        bookingId: payment.bookingId,
      })
      .sort({ attemptNumber: -1 })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    if (!latest?._id.equals(payment._id)) {
      throw invalidState('Only the latest payment attempt can be retried');
    }
    if (payment.status === PaymentStatus.PROCESSING) throw paymentInProgress();
    if (
      ![
        PaymentStatus.PENDING,
        PaymentStatus.FAILED,
        PaymentStatus.CANCELED,
      ].includes(payment.status)
    ) {
      throw invalidState(
        `A ${payment.status.toLowerCase()} payment cannot be retried`,
      );
    }

    const bookingId = payment.bookingId.toString();
    const payable = await handler.getPayable(bookingId, userId, new Date());
    await this.retireAttempt(payment);
    return this.createAttempt(
      payment.bookingType,
      bookingId,
      userId,
      payable,
      payment.attemptNumber + 1,
      handler,
    );
  }

  // ---------- POST /api/payments/webhook ----------

  // SCHEMA.md §7.4: verify the signature on the raw body, record the event once (a repeated
  // delivery stops here, unless the earlier one failed), re-read the PaymentIntent from Stripe
  // and act on its real status. A processing error marks the event FAILED and is rethrown, so
  // Stripe redelivers it.
  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ received: true; duplicate?: true }> {
    this.assertConfigured();
    if (!rawBody || !signature) throw invalidSignature();
    let event: ReturnType<StripeGateway['constructEvent']>;
    try {
      event = this.gateway.constructEvent(rawBody, signature);
    } catch {
      throw invalidSignature();
    }

    if (!(await this.claimEvent(event.id, event.type))) {
      return { received: true, duplicate: true };
    }
    try {
      const object = event.data.object as { id?: unknown; object?: unknown };
      if (
        event.type.startsWith('payment_intent.') &&
        object.object === 'payment_intent' &&
        typeof object.id === 'string'
      ) {
        await this.syncIntent(object.id, PaymentEventSource.WEBHOOK);
      }
      await this.stripeEventModel
        .updateOne(
          { eventId: event.id },
          {
            $set: {
              status: StripeEventStatus.PROCESSED,
              processedAt: new Date(),
              error: null,
            },
          },
        )
        .exec();
    } catch (error) {
      this.logger.error(
        `Stripe event ${event.id} (${event.type}) failed; Stripe will redeliver it`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.stripeEventModel
        .updateOne(
          { eventId: event.id },
          {
            $set: {
              status: StripeEventStatus.FAILED,
              error: errorText(error).slice(0, 500),
            },
          },
        )
        .exec();
      throw error;
    }
    return { received: true };
  }

  // ---------- Hold expiry hook ----------

  // PAY-01: "when the hold expires the PaymentIntent is cancelled". Called by the booking
  // module after the booking became Expired. A PaymentIntent that already succeeded is handled
  // as a late payment (the booking module answers NO_INVENTORY, so it is refunded).
  async onBookingExpired(
    bookingType: BookingType,
    bookingId: string,
  ): Promise<void> {
    if (!isValidObjectId(bookingId)) return;
    const payments = await this.paymentModel
      .find({
        bookingType,
        bookingId: new Types.ObjectId(bookingId),
        status: {
          $in: [
            PaymentStatus.PENDING,
            PaymentStatus.PROCESSING,
            PaymentStatus.FAILED,
          ],
        },
      })
      .lean<StoredPayment[]>()
      .exec();

    for (const payment of payments) {
      try {
        if (!payment.stripePaymentIntentId) {
          await this.applyStatus(
            payment,
            PaymentStatus.EXPIRED,
            PaymentEventSource.SWEEP,
          );
          continue;
        }
        if (!this.gateway.isConfigured) {
          this.logger.warn(
            `Payment ${payment._id.toString()} could not be cancelled: Stripe is not configured`,
          );
          continue;
        }
        const intent = await this.gateway.cancelPaymentIntent(
          payment.stripePaymentIntentId,
        );
        if (intent.status === 'canceled') {
          await this.applyStatus(
            payment,
            PaymentStatus.EXPIRED,
            PaymentEventSource.SWEEP,
          );
        } else {
          await this.syncFromIntent(payment, intent, PaymentEventSource.SWEEP);
        }
      } catch (error) {
        this.logger.error(
          `Payment ${payment._id.toString()} could not be cancelled after its booking expired`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // ---------- Internals ----------

  private handlerFor(bookingType: BookingType): BookingPaymentHandler {
    const handler = this.handlers.get(bookingType);
    if (!handler) throw notImplemented(bookingType);
    return handler;
  }

  private assertConfigured(): void {
    if (!this.gateway.isConfigured) throw paymentsUnavailable();
  }

  private async createAttempt(
    bookingType: BookingType,
    bookingId: string,
    userId: string,
    payable: PayableBooking,
    attemptNumber: number,
    handler: BookingPaymentHandler,
  ): Promise<PaymentStartView> {
    const now = new Date();
    let payment: StoredPayment;
    try {
      const created = await this.paymentModel.create({
        userId: new Types.ObjectId(userId),
        bookingType,
        bookingId: new Types.ObjectId(bookingId),
        attemptNumber,
        // SCHEMA.md §7.3: the amount always comes from the booking, never from the client.
        amountMinor: payable.amountMinor,
        currency: payable.currency,
        status: PaymentStatus.PENDING,
        idempotencyKey: `payment-${randomUUID()}`,
        statusHistory: [
          {
            status: PaymentStatus.PENDING,
            at: now,
            source: PaymentEventSource.API,
          },
        ],
      });
      payment = created.toObject() as unknown as StoredPayment;
    } catch (error) {
      // Another start or retry created this attempt at the same moment.
      if (isDuplicateKey(error)) throw paymentInProgress();
      throw error;
    }

    let intent: PaymentIntentSummary;
    try {
      intent = await this.gateway.createPaymentIntent({
        amountMinor: payment.amountMinor,
        currency: payment.currency,
        metadata: {
          paymentId: payment._id.toString(),
          bookingType,
          bookingId,
        },
        idempotencyKey: payment.idempotencyKey,
      });
    } catch (error) {
      this.logger.error(
        `Stripe could not create a PaymentIntent for payment ${payment._id.toString()}`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.applyStatus(
        payment,
        PaymentStatus.FAILED,
        PaymentEventSource.API,
        'The payment provider could not be reached',
      );
      throw paymentsUnavailable();
    }
    if (!intent.clientSecret) {
      throw new Error(`PaymentIntent ${intent.id} has no client secret`);
    }

    await this.paymentModel
      .updateOne(
        { _id: payment._id },
        { $set: { stripePaymentIntentId: intent.id } },
      )
      .exec();
    await handler.recordPaymentStatus(
      bookingId,
      payment._id,
      PaymentStatus.PENDING,
    );

    return {
      paymentId: payment._id.toString(),
      bookingType,
      bookingId,
      attemptNumber,
      status: PaymentStatus.PENDING,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      holdExpiresAt: payable.holdExpiresAt,
      clientSecret: intent.clientSecret,
    };
  }

  // Before a new attempt: the old PaymentIntent is cancelled, so it can no longer take money.
  // If Stripe says it already succeeded, that success is processed and no new attempt starts.
  private async retireAttempt(payment: StoredPayment): Promise<void> {
    if (
      ![PaymentStatus.PENDING, PaymentStatus.FAILED].includes(payment.status)
    ) {
      return;
    }
    if (!payment.stripePaymentIntentId) {
      await this.applyStatus(
        payment,
        PaymentStatus.CANCELED,
        PaymentEventSource.API,
      );
      return;
    }
    const intent = await this.gateway.cancelPaymentIntent(
      payment.stripePaymentIntentId,
    );
    if (intent.status === 'succeeded') {
      await this.syncFromIntent(payment, intent, PaymentEventSource.API);
      throw invalidState('This booking has already been paid');
    }
    await this.applyStatus(
      payment,
      toPaymentStatus(intent),
      PaymentEventSource.API,
    );
  }

  // Inserts the event; a repeated delivery is skipped unless the earlier one FAILED, in which
  // case this delivery takes it over. Returns whether this call should process the event.
  private async claimEvent(eventId: string, type: string): Promise<boolean> {
    try {
      await this.stripeEventModel.create({
        eventId,
        type,
        status: StripeEventStatus.RECEIVED,
      });
      return true;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    const reclaimed = await this.stripeEventModel
      .findOneAndUpdate(
        { eventId, status: StripeEventStatus.FAILED },
        { $set: { status: StripeEventStatus.RECEIVED, error: null } },
      )
      .exec();
    return reclaimed !== null;
  }

  // SCHEMA.md §7.4 step 3: the PaymentIntent is re-read from Stripe. PaymentIntents that are
  // not ours (no Payment) are ignored.
  private async syncIntent(
    intentId: string,
    source: PaymentEventSource,
  ): Promise<void> {
    const intent = await this.gateway.retrievePaymentIntent(intentId);
    const payment = await this.paymentModel
      .findOne({ stripePaymentIntentId: intentId })
      .lean<StoredPayment>()
      .exec();
    if (!payment) {
      this.logger.warn(`Stripe event for an unknown PaymentIntent ${intentId}`);
      return;
    }
    await this.syncFromIntent(payment, intent, source);
  }

  private async syncFromIntent(
    payment: StoredPayment,
    intent: PaymentIntentSummary,
    source: PaymentEventSource,
  ): Promise<void> {
    const status = toPaymentStatus(intent);
    if (
      status === PaymentStatus.SUCCEEDED &&
      (intent.amountMinor !== payment.amountMinor ||
        intent.currency !== payment.currency)
    ) {
      // Never confirm a booking for a different amount than it costs.
      throw new Error(
        `PaymentIntent ${intent.id} amount ${intent.amountMinor} ${intent.currency} does not match payment ${payment._id.toString()}`,
      );
    }

    const changed = await this.applyStatus(
      payment,
      status,
      source,
      status === PaymentStatus.FAILED ? intent.lastErrorMessage : undefined,
    );
    const handler = this.handlers.get(payment.bookingType);
    if (!handler) return;
    const bookingId = payment.bookingId.toString();

    if (status === PaymentStatus.SUCCEEDED) {
      // Also on a repeated success: confirmPaid is idempotent, and this recovers a delivery
      // whose confirmation failed half-way.
      const outcome = await handler.confirmPaid(bookingId, payment._id);
      if (outcome === 'NO_INVENTORY') await this.refundLatePayment(payment);
      return;
    }
    if (!changed) return;
    await handler.recordPaymentStatus(bookingId, payment._id, status);
    if (status === PaymentStatus.FAILED) {
      await this.notifySafely(payment.userId, {
        type: NotificationType.PAYMENT_FAILED,
        title: 'Payment failed',
        message: `Your payment for your ${BOOKING_LABEL[payment.bookingType]} did not go through${intent.lastErrorMessage ? `: ${intent.lastErrorMessage}` : ''}. You can try again before the hold ends.`,
        payload: { bookingType: payment.bookingType, bookingId },
      });
    }
  }

  // A conditional transition on the current status, with a capped statusHistory entry.
  // Returns whether this call changed the status.
  private async applyStatus(
    payment: StoredPayment,
    to: PaymentStatus,
    source: PaymentEventSource,
    failureReason?: string | null,
  ): Promise<boolean> {
    let current = payment.status;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      if (current === to || !canPaymentTransition(current, to)) return false;
      const now = new Date();
      const set: Record<string, unknown> = { status: to };
      if (to === PaymentStatus.SUCCEEDED) set.verifiedAt = now;
      if (failureReason !== undefined) {
        set.failureReason = failureReason?.slice(0, 500) ?? null;
      }
      try {
        const result = await this.paymentModel
          .updateOne(
            { _id: payment._id, status: current },
            {
              $set: set,
              $push: {
                statusHistory: {
                  $each: [{ status: to, at: now, source }],
                  $slice: -STATUS_HISTORY_MAX,
                },
              },
            },
          )
          .exec();
        if (result.modifiedCount === 1) {
          payment.status = to;
          return true;
        }
      } catch (error) {
        // At most one successful payment per booking (unique index). Cancelling the old
        // PaymentIntent before every new attempt prevents it; if Stripe still took money
        // twice, this needs a person, not a silent second confirmation.
        if (isDuplicateKey(error)) {
          this.logger.error(
            `Payment ${payment._id.toString()} succeeded, but its booking already has a successful payment; refund it manually`,
          );
          return false;
        }
        throw error;
      }
      const fresh = await this.paymentModel
        .findById(payment._id)
        .select({ status: 1 })
        .lean<{ status: PaymentStatus }>()
        .exec();
      if (!fresh) return false;
      current = fresh.status;
      payment.status = current;
    }
    return false;
  }

  // SCHEMA.md §7.4 step 6: the payment succeeded after the booking's hold ended and its
  // inventory was released, so it cannot be confirmed (GEN-11 has no Expired -> Confirmed).
  // Full refund through Stripe (idempotent per payment), recorded with its audit entry in one
  // transaction, then the user is notified.
  private async refundLatePayment(payment: StoredPayment): Promise<void> {
    if (!payment.stripePaymentIntentId || payment.amountMinor < 1) return;
    const existing = await this.refundModel
      .exists({
        paymentId: payment._id,
        reason: RefundReason.LATE_PAYMENT_NO_INVENTORY,
      })
      .exec();
    if (existing) return;

    const bookingId = payment.bookingId.toString();
    const stripeRefund = await this.gateway.createRefund({
      paymentIntentId: payment.stripePaymentIntentId,
      amountMinor: payment.amountMinor,
      metadata: {
        paymentId: payment._id.toString(),
        bookingType: payment.bookingType,
        bookingId,
      },
      idempotencyKey: `late-refund-${payment._id.toString()}`,
    });

    try {
      await withTransaction(this.connection, async (session) => {
        await this.refundModel.create(
          [
            {
              paymentId: payment._id,
              userId: payment.userId,
              bookingType: payment.bookingType,
              bookingId: payment.bookingId,
              amountMinor: payment.amountMinor,
              currency: payment.currency,
              status: toRefundStatus(stripeRefund.status),
              stripeRefundId: stripeRefund.id,
              reason: RefundReason.LATE_PAYMENT_NO_INVENTORY,
              appliedPolicy: null,
            },
          ],
          { session },
        );
        await this.auditRecorder?.(
          {
            actorUserId: null,
            actorRole: 'SYSTEM',
            action: 'LATE_PAYMENT_AUTO_REFUND',
            targetType: 'PAYMENT',
            targetId: payment._id,
            metadata: {
              bookingType: payment.bookingType,
              bookingId,
              amountMinor: payment.amountMinor,
              currency: payment.currency,
              stripeRefundId: stripeRefund.id,
            },
            ip: null,
          },
          session,
        );
      });
    } catch (error) {
      // A parallel delivery recorded the same Stripe refund first.
      if (isDuplicateKey(error)) return;
      throw error;
    }

    await this.notifySafely(payment.userId, {
      type: NotificationType.REFUND_ISSUED,
      title: 'Payment refunded',
      message: `Your payment for your ${BOOKING_LABEL[payment.bookingType]} arrived after its hold had ended and the booking could not be confirmed, so the full amount is being refunded.`,
      payload: { bookingType: payment.bookingType, bookingId },
    });
  }

  // A notification never undoes or blocks a payment outcome.
  private async notifySafely(
    userId: Types.ObjectId,
    input: Parameters<NotificationsService['notify']>[1],
  ): Promise<void> {
    try {
      await this.notificationsService.notify(userId, input);
    } catch (error) {
      this.logger.error(
        `Notification ${input.type} for user ${userId.toString()} failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
