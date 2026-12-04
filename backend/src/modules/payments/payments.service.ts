import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { Model, Types, isValidObjectId } from 'mongoose';

import { BookingStatus, PaymentStatus } from '../../common/enums/shared.enums';
import { STATUS_HISTORY_MAX } from '../../config/business.constants';
import type {
  BookingPoliciesView,
  PayableBooking,
  PaymentBookingHandler,
} from './payment-booking-handler';
import {
  OPEN_PAYMENT_STATUSES,
  allowedFrom,
  toPaymentStatus,
} from './payment-lifecycle';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import {
  BOOKING_LABEL,
  BookingType,
  PaymentEventSource,
  StripeEventStatus,
} from './payments.enums';
import { RefundsService } from './refunds.service';
import { Payment } from './schemas/payment.schema';
import { StripeEvent } from './schemas/stripe-event.schema';
import { STRIPE_CLIENT } from './stripe.provider';
import type { StripeClient } from './stripe.provider';

// ---------- Views ----------

// PAY-01: what the payer needs to confirm the PaymentIntent with Stripe Elements. The client
// secret is returned here only and never stored (SCHEMA.md §7.3).
// PAY-01: one payment attempt, as its owner sees it. The frontend polls this after Stripe
// Elements confirms the card, until the webhook has recorded the outcome and the booking shows
// it (CONFIRMED with its reference, or still PENDING_PAYMENT after a failure).
export interface PaymentView {
  id: string;
  bookingType: BookingType;
  bookingId: string;
  attemptNumber: number;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  failureReason: string | null;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  booking: { status: BookingStatus; bookingReference: string | null } | null;
}

export interface PaymentStartView {
  id: string;
  bookingType: BookingType;
  bookingId: string;
  attemptNumber: number;
  amountMinor: number;
  currency: string;
  status: PaymentStatus;
  holdExpiresAt: Date;
  clientSecret: string;
  publishableKey: string | null;
}

// ---------- Errors ----------

const paymentsUnavailable = () =>
  new ServiceUnavailableException({
    statusCode: HttpStatus.SERVICE_UNAVAILABLE,
    code: 'PAYMENTS_UNAVAILABLE',
    message: 'Payments are unavailable right now. Please try again later.',
  });

const providerError = () =>
  new BadGatewayException({
    statusCode: HttpStatus.BAD_GATEWAY,
    code: 'PAYMENT_PROVIDER_ERROR',
    message:
      'The payment provider could not be reached; nothing was charged. Please try again.',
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

const invalidState = (message: string) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'INVALID_STATE_TRANSITION',
    message,
  });

const paymentInProgress = (paymentId?: Types.ObjectId) =>
  new ConflictException({
    statusCode: HttpStatus.CONFLICT,
    code: 'PAYMENT_IN_PROGRESS',
    message:
      'A payment for this booking is already in progress; finish it or retry it instead of starting another',
    ...(paymentId && { details: { paymentId: [paymentId.toString()] } }),
  });

const invalidSignature = () =>
  new BadRequestException({
    statusCode: HttpStatus.BAD_REQUEST,
    code: 'INVALID_STRIPE_SIGNATURE',
    message:
      'The Stripe-Signature header is missing or does not match the body',
  });

// PAY-03: the Stripe events whose object is a refund. Each one is answered by reading the
// refund again (RefundsService.syncRefund).
const REFUND_EVENTS: ReadonlySet<string> = new Set([
  'refund.created',
  'refund.updated',
  'refund.failed',
  'charge.refund.updated',
]);

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export type StoredPayment = Payment & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

type IntentStatus = { status: string; last_payment_error?: unknown };

/**
 * PAY-01: "The system shall allow a registered user to pay for a Pending Payment flight booking
 * or hotel reservation within its hold period using Stripe in test mode (Stripe Elements /
 * PaymentIntents), so that card details never reach the backend. The booking is confirmed only
 * after the backend verifies that the PaymentIntent succeeded (via Stripe webhook). On failure an
 * error is shown and the user may retry until the hold expires; when the hold expires the
 * PaymentIntent is cancelled. Only the Stripe payment ID, amount, currency and status are stored."
 *
 * Payments never reads or writes a booking itself: each booking module registers a
 * PaymentBookingHandler (payment-booking-handler.ts) and decides about its own booking.
 */
@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private readonly handlers = new Map<BookingType, PaymentBookingHandler>();

  constructor(
    @InjectModel(Payment.name) private readonly paymentModel: Model<Payment>,
    @Inject(STRIPE_CLIENT) private readonly stripe: StripeClient | null,
    private readonly config: ConfigService,
    @InjectModel(StripeEvent.name)
    private readonly stripeEventModel: Model<StripeEvent>,
    private readonly notificationsService: NotificationsService,
    private readonly refundsService: RefundsService,
  ) {}

  // Called by FlightCheckoutService and HotelCheckoutService when the app starts.
  registerBookingHandler(
    type: BookingType,
    handler: PaymentBookingHandler,
  ): void {
    if (this.handlers.has(type)) {
      throw new Error(`A payment handler for ${type} is already registered`);
    }
    this.handlers.set(type, handler);
  }

  // ---------- POST /api/payments ----------

  // PAY-01: a new payment attempt for the caller's own Pending Payment booking, inside its hold.
  // Refused while another attempt may still take money, or already took it (SUCCEEDED, the booking
  // not confirmed yet): a new attempt would replace it as the latest, so it would be refunded, and
  // the new one too as a duplicate. A FAILED previous attempt has its PaymentIntent cancelled
  // first, so it can never succeed beside the new one.
  async startPayment(
    bookingType: BookingType,
    bookingId: string,
    userId: string,
  ): Promise<PaymentStartView> {
    const stripe = this.client();
    const handler = this.handlerFor(bookingType);
    if (!isValidObjectId(bookingId)) throw bookingNotFound();

    const payable = await handler.getPayable(bookingId, userId, new Date());
    const latest = payable.latestPaymentId
      ? await this.findPayment(payable.latestPaymentId)
      : null;
    if (
      latest &&
      (latest.status === PaymentStatus.SUCCEEDED ||
        OPEN_PAYMENT_STATUSES.includes(latest.status))
    ) {
      throw paymentInProgress(latest._id);
    }
    if (latest?.status === PaymentStatus.FAILED) {
      await this.retireAttempt(stripe, latest, bookingType, bookingId);
    }
    return this.createAttempt(
      stripe,
      handler,
      bookingType,
      bookingId,
      userId,
      payable,
    );
  }

  // ---------- PAY-02: /api/bookings/:type/:id/policies ----------

  // PAY-02: the booking's provider policies, from the booking module that owns it. `type` is
  // FLIGHT or HOTEL in any case; anything else is a booking that does not exist (404). Works
  // without Stripe: it reads stored state only.
  async getPolicies(
    type: string,
    bookingId: string,
    userId: string,
  ): Promise<BookingPoliciesView> {
    return this.policyHandlerFor(type).getPolicies(bookingId, userId);
  }

  // PAY-02: the acceptance checkbox, stored with a timestamp by the booking module. It never
  // confirms anything: only a verified payment does (webhook).
  async acceptPolicies(
    type: string,
    bookingId: string,
    userId: string,
  ): Promise<BookingPoliciesView> {
    return this.policyHandlerFor(type).acceptPolicies(
      bookingId,
      userId,
      new Date(),
    );
  }

  // Only bookings have provider policies to accept. A FLT-27 flight change (FLIGHT_CHANGE) has its
  // new airline's policies accepted in the change request itself, so it is not found here.
  private policyHandlerFor(type: string): PaymentBookingHandler {
    const bookingType = type.toUpperCase() as BookingType;
    const handler = [BookingType.FLIGHT, BookingType.HOTEL].includes(
      bookingType,
    )
      ? this.handlers.get(bookingType)
      : undefined;
    if (!handler) throw bookingNotFound();
    return handler;
  }

  // ---------- GET /api/payments/:id ----------

  // The caller's own payment (ACC-11: anyone else's, unknown or malformed → the same 404), with
  // the booking's status and reference. Works without Stripe: it reads stored state only.
  async getForUser(paymentId: string, userId: string): Promise<PaymentView> {
    if (!isValidObjectId(paymentId)) throw paymentNotFound();
    const payment = await this.paymentModel
      .findOne({ _id: paymentId, userId: new Types.ObjectId(userId) })
      .lean<StoredPayment>()
      .exec();
    if (!payment) throw paymentNotFound();
    const booking =
      (await this.handlers
        .get(payment.bookingType)
        ?.getStatus(payment.bookingId.toString())) ?? null;
    return {
      id: payment._id.toString(),
      bookingType: payment.bookingType,
      bookingId: payment.bookingId.toString(),
      attemptNumber: payment.attemptNumber,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      status: payment.status,
      failureReason: payment.failureReason ?? null,
      verifiedAt: payment.verifiedAt ?? null,
      createdAt: payment.createdAt,
      updatedAt: payment.updatedAt,
      booking,
    };
  }

  // ---------- POST /api/payments/:id/retry ----------

  // PAY-01: "On failure an error is shown and the user may retry until the hold expires". A new
  // attempt with the next attemptNumber, for the caller's own payment that is still the
  // booking's latest, while the booking is payable. FAILED and CANCELED attempts are retried; a
  // PENDING one (the payer left the checkout) has its PaymentIntent cancelled first. The old
  // PaymentIntent is always cancelled so it can never succeed later; if Stripe reports it
  // processing or succeeded, that status is recorded and no new attempt starts.
  async retryPayment(
    paymentId: string,
    userId: string,
  ): Promise<PaymentStartView> {
    const stripe = this.client();
    if (!isValidObjectId(paymentId)) throw paymentNotFound();
    const payment = await this.paymentModel
      .findOne({ _id: paymentId, userId: new Types.ObjectId(userId) })
      .lean<StoredPayment>()
      .exec();
    if (!payment) throw paymentNotFound();

    const handler = this.handlerFor(payment.bookingType);
    const bookingId = payment.bookingId.toString();
    const payable = await handler.getPayable(bookingId, userId, new Date());
    if (!payable.latestPaymentId?.equals(payment._id)) {
      throw invalidState('Only the latest payment attempt can be retried');
    }
    if (payment.status === PaymentStatus.PROCESSING) {
      throw paymentInProgress(payment._id);
    }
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

    if (payment.status !== PaymentStatus.CANCELED) {
      await this.retireAttempt(stripe, payment, payment.bookingType, bookingId);
    }
    return this.createAttempt(
      stripe,
      handler,
      payment.bookingType,
      bookingId,
      userId,
      payable,
    );
  }

  // ---------- POST /api/payments/webhook ----------

  // PAY-01: "The booking is confirmed only after the backend verifies that the PaymentIntent
  // succeeded (via Stripe webhook)." SCHEMA.md §7.4: verify the signature on the raw body, record
  // the event once (a delivery already PROCESSED stops here; one that FAILED or never finished is
  // processed again), re-read the PaymentIntent from Stripe (the payload is never trusted), apply
  // its status and let the booking module confirm. A processing error marks the event FAILED and
  // is rethrown (500), so Stripe delivers it again.
  async handleWebhook(
    rawBody: Buffer | undefined,
    signature: string | undefined,
  ): Promise<{ received: true; duplicate?: true }> {
    const stripe = this.client();
    const secret = this.config.get<string>('STRIPE_WEBHOOK_SECRET');
    if (!secret) throw paymentsUnavailable();
    if (!rawBody || !signature) throw invalidSignature();

    let event: { id: string; type: string; data: { object: unknown } };
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, secret);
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
        await this.syncIntent(stripe, object.id);
      } else if (
        REFUND_EVENTS.has(event.type) &&
        object.object === 'refund' &&
        typeof object.id === 'string'
      ) {
        // PAY-03: a refund settled (Refunded) or failed, even after succeeding.
        await this.refundsService.syncRefund(object.id);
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
        `Stripe event ${event.id} (${event.type}) failed; Stripe will deliver it again`,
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

  // Records the event. A repeated delivery stops here unless the earlier one FAILED or never
  // finished (still RECEIVED), in which case this delivery processes it again; everything it does
  // is idempotent. Returns whether this call should process the event.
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
      .updateOne(
        {
          eventId,
          status: {
            $in: [StripeEventStatus.FAILED, StripeEventStatus.RECEIVED],
          },
        },
        { $set: { status: StripeEventStatus.RECEIVED, error: null } },
      )
      .exec();
    return reclaimed.matchedCount === 1;
  }

  // SCHEMA.md §7.4 steps 3-7: the PaymentIntent as Stripe has it now. PaymentIntents that are not
  // ours (no Payment) are ignored.
  private async syncIntent(
    stripe: StripeClient,
    intentId: string,
  ): Promise<void> {
    const intent = await stripe.paymentIntents.retrieve(intentId, {
      expand: ['latest_charge'],
    });
    const payment = await this.paymentModel
      .findOne({ stripePaymentIntentId: intentId })
      .lean<StoredPayment>()
      .exec();
    if (!payment) {
      this.logger.warn(`Stripe event for an unknown PaymentIntent ${intentId}`);
      return;
    }
    const handler = this.handlerFor(payment.bookingType);
    const bookingId = payment.bookingId.toString();
    const status = toPaymentStatus(intent);

    if (status === PaymentStatus.SUCCEEDED) {
      if (
        intent.amount !== payment.amountMinor ||
        intent.currency.toUpperCase() !== payment.currency
      ) {
        // Never confirm a booking for a different amount than it costs.
        throw new Error(
          `PaymentIntent ${intentId} is ${intent.amount} ${intent.currency}, but payment ${payment._id.toString()} is ${payment.amountMinor} ${payment.currency}`,
        );
      }
      const now = new Date();
      try {
        await this.applyStatus(payment, status, PaymentEventSource.WEBHOOK, {
          verifiedAt: now,
        });
      } catch (error) {
        // At most one successful payment per booking (unique index). Cancelling the old
        // PaymentIntent before every new attempt prevents it; if it still happens, this second
        // charge is refunded in full (PAY-03).
        if (!isDuplicateKey(error)) throw error;
        this.logger.warn(
          `Payment ${payment._id.toString()} succeeded, but its ${BOOKING_LABEL[payment.bookingType]} already has a successful payment; refunding it`,
        );
        await this.refundsService.refundDuplicatePayment(payment);
        return;
      }
      await handler.syncPaymentStatus(bookingId, payment._id, status);
      // Repeated successes call this again: confirm is idempotent, and this also finishes a
      // delivery whose confirmation failed half-way.
      const outcome = await handler.confirm(
        bookingId,
        payment._id,
        this.succeededAt(intent, now),
      );
      if (outcome === 'NOT_CONFIRMABLE') {
        // The success came after the hold ended, or the booking already expired and its
        // inventory may belong to someone else: it is never confirmed (no overselling, GEN-11
        // has no Expired -> Confirmed). PAY-01: the user is refunded in full and notified
        // (PAY-03). A failure throws, so the event is FAILED and Stripe delivers it again;
        // the refund is one per payment and sent with an idempotency key, so that is safe.
        this.logger.warn(
          `Payment ${payment._id.toString()} succeeded, but its ${BOOKING_LABEL[payment.bookingType]} ${bookingId} could not be confirmed; refunding it`,
        );
        await this.refundsService.refundLatePayment(payment);
      }
      return;
    }

    const lastError = intent.last_payment_error as {
      message?: string;
    } | null;
    const changed = await this.applyStatus(
      payment,
      status,
      PaymentEventSource.WEBHOOK,
      status === PaymentStatus.FAILED
        ? { failureReason: lastError?.message ?? 'The payment was declined' }
        : {},
    );
    if (!changed) return;
    await handler.syncPaymentStatus(bookingId, payment._id, status);
    if (status === PaymentStatus.FAILED) {
      // PAY-01: "On failure an error is shown and the user may retry until the hold expires".
      try {
        await this.notificationsService.notify(payment.userId, {
          type: NotificationType.PAYMENT_FAILED,
          title: 'Payment failed',
          message: `Your payment for your ${BOOKING_LABEL[payment.bookingType]} did not go through${lastError?.message ? `: ${lastError.message}` : ''}. You can try again until the hold ends.`,
          payload: { bookingType: payment.bookingType, bookingId },
        });
      } catch (error) {
        this.logger.error(
          `Payment ${payment._id.toString()} failed, but its notification failed`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // When Stripe recorded the success: the charge's creation time (the hold is judged against
  // it, not against the webhook's arrival). Falls back to now when Stripe gives no charge.
  private succeededAt(
    intent: { latest_charge?: unknown },
    fallback: Date,
  ): Date {
    const charge = intent.latest_charge as { created?: unknown } | null;
    return typeof charge?.created === 'number'
      ? new Date(charge.created * 1000)
      : fallback;
  }

  // ---------- Hold expiry ----------

  // PAY-01: "when the hold expires the PaymentIntent is cancelled". Called by the booking module
  // after the booking became EXPIRED. Each attempt that could still take money is cancelled at
  // Stripe and becomes EXPIRED; one Stripe can no longer cancel keeps the status Stripe reports
  // (a late success is handled by the webhook). Errors are logged per payment.
  async onBookingExpired(
    bookingType: BookingType,
    bookingId: string,
  ): Promise<void> {
    if (!isValidObjectId(bookingId)) return;
    const payments = await this.paymentModel
      .find({
        bookingType,
        bookingId: new Types.ObjectId(bookingId),
        status: { $in: [PaymentStatus.PENDING, PaymentStatus.FAILED] },
      })
      .lean<StoredPayment[]>()
      .exec();

    for (const payment of payments) {
      try {
        if (payment.stripePaymentIntentId && this.stripe) {
          const intent = await this.cancelIntent(
            this.stripe,
            payment.stripePaymentIntentId,
          );
          if (intent.status !== 'canceled') {
            await this.applyStatus(
              payment,
              toPaymentStatus(intent),
              PaymentEventSource.SWEEP,
            );
            continue;
          }
        }
        await this.applyStatus(
          payment,
          PaymentStatus.EXPIRED,
          PaymentEventSource.SWEEP,
        );
      } catch (error) {
        this.logger.error(
          `Payment ${payment._id.toString()} could not be cancelled after its booking expired`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
  }

  // ---------- Internals ----------

  private client(): StripeClient {
    if (!this.stripe) throw paymentsUnavailable();
    return this.stripe;
  }

  private handlerFor(bookingType: BookingType): PaymentBookingHandler {
    const handler = this.handlers.get(bookingType);
    if (!handler) throw paymentsUnavailable();
    return handler;
  }

  private findPayment(id: Types.ObjectId): Promise<StoredPayment | null> {
    return this.paymentModel.findById(id).lean<StoredPayment>().exec();
  }

  // Records the Payment, claims the booking for it (compare-and-set on latestPaymentId), then
  // creates its PaymentIntent. The Payment exists before the claim, so a parallel start that
  // reads the new latestPaymentId always finds it open and stops. The amount always comes from
  // the booking.
  private async createAttempt(
    stripe: StripeClient,
    handler: PaymentBookingHandler,
    bookingType: BookingType,
    bookingId: string,
    userId: string,
    payable: PayableBooking,
  ): Promise<PaymentStartView> {
    const now = new Date();
    const paymentId = new Types.ObjectId();
    const attemptNumber =
      (await this.paymentModel
        .countDocuments({
          bookingType,
          bookingId: new Types.ObjectId(bookingId),
        })
        .exec()) + 1;
    const created = await this.paymentModel.create({
      _id: paymentId,
      userId: new Types.ObjectId(userId),
      bookingType,
      bookingId: new Types.ObjectId(bookingId),
      attemptNumber,
      amountMinor: payable.amountMinor,
      currency: payable.currency,
      status: PaymentStatus.PENDING,
      idempotencyKey: randomUUID(),
      statusHistory: [
        {
          status: PaymentStatus.PENDING,
          at: now,
          source: PaymentEventSource.API,
        },
      ],
    });
    const payment = created.toObject() as unknown as StoredPayment;

    const claimed = await handler.claimPayment(
      bookingId,
      payable.latestPaymentId,
      paymentId,
      now,
    );
    if (!claimed) {
      // A parallel start (or retry) won; this attempt never reached Stripe.
      await this.applyStatus(
        payment,
        PaymentStatus.CANCELED,
        PaymentEventSource.API,
      );
      throw paymentInProgress();
    }

    let intent: { id: string; client_secret: string | null };
    try {
      intent = await stripe.paymentIntents.create(
        {
          amount: payment.amountMinor,
          currency: payment.currency.toLowerCase(),
          automatic_payment_methods: { enabled: true },
          metadata: {
            paymentId: payment._id.toString(),
            bookingType,
            bookingId,
          },
        },
        { idempotencyKey: payment.idempotencyKey },
      );
    } catch (error) {
      this.logger.error(
        `Stripe could not create a PaymentIntent for payment ${payment._id.toString()}`,
        error instanceof Error ? error.stack : String(error),
      );
      await this.applyStatus(
        payment,
        PaymentStatus.FAILED,
        PaymentEventSource.API,
        { failureReason: 'The payment provider could not be reached' },
      );
      await handler.syncPaymentStatus(
        bookingId,
        payment._id,
        PaymentStatus.FAILED,
      );
      throw providerError();
    }
    if (!intent.client_secret) {
      throw new Error(`PaymentIntent ${intent.id} has no client secret`);
    }

    await this.paymentModel
      .updateOne(
        { _id: payment._id },
        { $set: { stripePaymentIntentId: intent.id } },
      )
      .exec();
    await handler.syncPaymentStatus(
      bookingId,
      payment._id,
      PaymentStatus.PENDING,
    );

    return {
      id: payment._id.toString(),
      bookingType,
      bookingId,
      attemptNumber,
      amountMinor: payment.amountMinor,
      currency: payment.currency,
      status: PaymentStatus.PENDING,
      holdExpiresAt: payable.holdExpiresAt,
      clientSecret: intent.client_secret,
      publishableKey: this.config.get<string>('STRIPE_PUBLISHABLE_KEY') || null,
    };
  }

  // Before a new attempt: the old PaymentIntent is cancelled so it can never take money beside
  // the new one. If Stripe reports it is processing or already succeeded, its status is recorded
  // and no new attempt starts (409 PAYMENT_IN_PROGRESS).
  private async retireAttempt(
    stripe: StripeClient,
    payment: StoredPayment,
    bookingType: BookingType,
    bookingId: string,
  ): Promise<void> {
    if (!payment.stripePaymentIntentId) {
      await this.applyStatus(
        payment,
        PaymentStatus.CANCELED,
        PaymentEventSource.API,
      );
      return;
    }
    const intent = await this.cancelIntent(
      stripe,
      payment.stripePaymentIntentId,
    );
    const status = toPaymentStatus(intent);
    await this.applyStatus(payment, status, PaymentEventSource.API);
    if (status !== PaymentStatus.CANCELED) {
      await this.handlerFor(bookingType).syncPaymentStatus(
        bookingId,
        payment._id,
        status,
      );
      throw paymentInProgress(payment._id);
    }
  }

  // Cancels a PaymentIntent. One Stripe can no longer cancel (it succeeded, is processing or is
  // already canceled) is returned as Stripe has it, so the caller acts on its real status.
  private async cancelIntent(
    stripe: StripeClient,
    intentId: string,
  ): Promise<IntentStatus> {
    try {
      return await stripe.paymentIntents.cancel(intentId);
    } catch (error) {
      const current = await stripe.paymentIntents.retrieve(intentId);
      if (['canceled', 'succeeded', 'processing'].includes(current.status)) {
        return current;
      }
      throw new Error(
        `PaymentIntent ${intentId} could not be cancelled: ${errorText(error)}`,
      );
    }
  }

  // A conditional transition: only from the statuses allowed to reach `to` (payment-lifecycle),
  // with a capped statusHistory entry. Returns whether this call changed the payment.
  private async applyStatus(
    payment: StoredPayment,
    to: PaymentStatus,
    source: PaymentEventSource,
    extra: { failureReason?: string | null; verifiedAt?: Date } = {},
  ): Promise<boolean> {
    if (payment.status === to) return false;
    const now = new Date();
    const result = await this.paymentModel
      .updateOne(
        { _id: payment._id, status: { $in: allowedFrom(to) } },
        {
          $set: {
            status: to,
            ...(extra.failureReason !== undefined && {
              failureReason: extra.failureReason?.slice(0, 500) ?? null,
            }),
            ...(extra.verifiedAt && { verifiedAt: extra.verifiedAt }),
          },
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
    return false;
  }
}
