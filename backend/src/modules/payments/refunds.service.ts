import {
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron } from '@nestjs/schedule';
import { ClientSession, Model, Types, isValidObjectId } from 'mongoose';

import { PaymentStatus } from '../../common/enums/shared.enums';
import { HOLD_SWEEP_CRON } from '../../config/business.constants';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { refundAllowedFrom, toRefundStatus } from './refund-lifecycle';
import {
  BOOKING_LABEL,
  BookingType,
  RefundReason,
  RefundStatus,
} from './payments.enums';
import { Payment } from './schemas/payment.schema';
import {
  AppliedPolicy,
  LEGACY_REFUND_PAYMENT_INDEX,
  Refund,
} from './schemas/refund.schema';
import { STRIPE_CLIENT } from './stripe.provider';
import type { StripeClient } from './stripe.provider';

// ---------- Inputs and views ----------

// FLT-26 / HTL-21 / FLT-06: what a cancellation passes to recordRefund. The amount is computed
// by the booking module (bookingRefund in flight-bookings/booking-rules.ts for user
// cancellations, 100% for provider cancellations), never sent by a client.
export interface RefundRequest {
  bookingType: BookingType;
  bookingId: Types.ObjectId | string;
  amountMinor: number;
  reason: RefundReason;
  // The tier that produced the amount; null only for full provider or late-payment refunds.
  appliedPolicy: AppliedPolicy | null;
  // FLT-27: the flight change whose lower fare this refunds; omitted (null) for a cancellation.
  changeId?: Types.ObjectId | string | null;
  // FLT-27: whoever else paid for this booking: its paid flight changes (FLIGHT_CHANGE + the
  // change id). Their successful payments are refunded from too.
  extraPayers?: {
    bookingType: BookingType;
    bookingId: Types.ObjectId | string;
  }[];
}

// PAY-03: "show its status (Pending, Refunded, Failed) on the booking details".
export interface RefundView {
  id: string;
  amountMinor: number;
  currency: string;
  status: RefundStatus;
  reason: RefundReason;
  failureReason: string | null;
  createdAt: Date;
  updatedAt: Date;
}

// The payment a refund is taken from: only its id, owner, booking, amount and PaymentIntent.
interface RefundablePayment {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  bookingType: BookingType;
  bookingId: Types.ObjectId;
  amountMinor: number;
  currency: string;
  stripePaymentIntentId: string | null;
}

// PAY-03: GET /api/refunds/:id — the refund and what it refunds.
export interface RefundDetailView extends RefundView {
  bookingType: BookingType;
  bookingId: string;
  paymentId: string;
}

// ACC-11: someone else's refund is the same 404 as an unknown one.
const refundNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Refund not found',
  });

export type StoredRefund = Refund & {
  _id: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
};

type StripeRefund = {
  id: string;
  status?: string | null;
  failure_reason?: string | null;
  metadata?: Record<string, string> | null;
};

// The sweep re-checks a Pending refund with Stripe once it has not changed for a minute, at most
// this many per run (oldest first; the rest wait for the next run).
const RECONCILE_AFTER_MS = 60_000;
const RECONCILE_BATCH = 100;

const isDuplicateKey = (error: unknown): boolean =>
  (error as { code?: number } | null)?.code === 11000;

// A Stripe error that will not change on a retry (e.g. the charge was already fully refunded,
// or the amount is too large): the refund is FAILED. Anything else (unreachable, rate limited,
// Stripe's own 5xx) leaves it PENDING, and the sweep sends it again with the same idempotency key.
const isStripeRejection = (error: unknown): boolean => {
  const type = (error as { type?: unknown } | null)?.type;
  return type === 'StripeInvalidRequestError' || type === 'StripeCardError';
};

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const formatAmount = (minor: number, currency: string): string =>
  `${(minor / 100).toFixed(2)} ${currency}`;

const toRefundView = (refund: StoredRefund): RefundView => ({
  id: refund._id.toString(),
  amountMinor: refund.amountMinor,
  currency: refund.currency,
  status: refund.status,
  reason: refund.reason,
  failureReason: refund.failureReason ?? null,
  createdAt: refund.createdAt,
  updatedAt: refund.updatedAt,
});

/**
 * PAY-03: "For every cancellation with a positive refund amount (user cancellations per the
 * provider's tiers; provider-initiated cancellations at 100%), the system shall issue a refund
 * through the Stripe Refunds API, record it, and show its status (Pending, Refunded, Failed) on
 * the booking details. The user receives an in-app notification."
 *
 * How a cancellation uses it (FLT-26, HTL-21, FLT-06):
 *   1. inside the cancellation transaction: CONFIRMED -> CANCELLED, release the inventory, store
 *      refundDueMinor, and recordRefund(..., session). A refund of 0 records nothing (null);
 *   2. after the commit: submitRefund(refundId). A Stripe call never runs inside a transaction.
 * If the process stops between the two, the sweep submits the refund.
 *
 * The payments module never changes a booking; the booking module decides.
 */
@Injectable()
export class RefundsService implements OnModuleInit {
  private readonly logger = new Logger(RefundsService.name);

  constructor(
    @InjectModel(Refund.name) private readonly refundModel: Model<Refund>,
    @InjectModel(Payment.name) private readonly paymentModel: Model<Payment>,
    @Inject(STRIPE_CLIENT) private readonly stripe: StripeClient | null,
    private readonly notificationsService: NotificationsService,
  ) {}

  // FLT-27: the refunds index used to be unique on paymentId alone (one refund per payment). It is
  // now unique on { paymentId, changeId }, and Mongoose only builds missing indexes, so a database
  // created before keeps the old one, which would reject a cancellation refund after a lower-fare
  // refund of the same payment. Dropped once here; nothing to do when it is already gone.
  async onModuleInit(): Promise<void> {
    const collection = this.refundModel.collection as
      { dropIndex?: (name: string) => Promise<unknown> } | undefined;
    if (typeof collection?.dropIndex !== 'function') return;
    try {
      await collection.dropIndex(LEGACY_REFUND_PAYMENT_INDEX);
      this.logger.log(
        `Dropped the former refunds index ${LEGACY_REFUND_PAYMENT_INDEX} (FLT-27: several refunds per payment)`,
      );
    } catch (error) {
      // 26 NamespaceNotFound (no refunds yet), 27 IndexNotFound (already dropped).
      const code = (error as { code?: number } | null)?.code;
      if (code === 26 || code === 27) return;
      this.logger.warn(
        `Could not drop the former refunds index ${LEGACY_REFUND_PAYMENT_INDEX}: ${errorText(error)}`,
      );
    }
  }

  // ---------- Recording ----------

  // Records the refund of the booking's successful payment, as PENDING and not yet sent to
  // Stripe. Pass the cancellation's session so the refund commits with it. Returns the refund's
  // id, or null when the amount is 0 (SCHEMA.md §7.5: no Refund document; the booking stores
  // refundDueMinor 0). Called again for the same booking, it returns the refund already recorded.
  // A booking paid by one payment (every hotel reservation) gets exactly one refund; a flight
  // booking that was changed (FLT-27) uses recordRefunds.
  async recordRefund(
    request: RefundRequest,
    session?: ClientSession,
  ): Promise<Types.ObjectId | null> {
    const [first] = await this.recordRefunds(request, session);
    return first ?? null;
  }

  // PAY-03 / FLT-27: records the refund of `amountMinor` across every successful payment that
  // paid for the booking (its own, plus `extraPayers`: the flight changes it paid a fare
  // difference for), newest payment first. Each payment gives at most what is left of it after
  // its earlier refunds (FAILED ones gave nothing back), so no payment is ever refunded more than
  // it took. Each part is its own Refund (Stripe refunds one PaymentIntent at a time), stored on
  // the booking so its details show them all. Pass the caller's session so they commit with it.
  // Returns the refund ids ([] for 0). Called again for the same booking, reason and change, it
  // returns the refunds already recorded instead of refunding twice. Throws when the payments
  // cannot cover the amount: the caller's transaction then aborts and nothing is recorded.
  async recordRefunds(
    request: RefundRequest,
    session?: ClientSession,
  ): Promise<Types.ObjectId[]> {
    if (!Number.isInteger(request.amountMinor) || request.amountMinor < 0) {
      throw new Error(
        `A refund amount must be a whole number of minor units >= 0, got ${request.amountMinor}`,
      );
    }
    if (request.amountMinor === 0) return [];

    const owner = {
      bookingType: request.bookingType,
      bookingId: new Types.ObjectId(request.bookingId.toString()),
    };
    const changeId = request.changeId
      ? new Types.ObjectId(request.changeId.toString())
      : null;
    const payers = [
      owner,
      ...(request.extraPayers ?? []).map((payer) => ({
        bookingType: payer.bookingType,
        bookingId: new Types.ObjectId(payer.bookingId.toString()),
      })),
    ];
    const payments = await this.paymentModel
      .find({ status: PaymentStatus.SUCCEEDED, $or: payers })
      .sort({ createdAt: -1, _id: -1 })
      .session(session ?? null)
      .lean<(RefundablePayment & { createdAt: Date })[]>()
      .exec();
    if (payments.length === 0) {
      throw new Error(
        `${BOOKING_LABEL[request.bookingType]} ${request.bookingId.toString()} has no successful payment to refund`,
      );
    }
    const paymentIds = payments.map((payment) => payment._id);

    // Already recorded (the same cancellation or change, retried): those refunds. Read in the
    // caller's session: inside a transaction a duplicate-key error would abort it.
    const recorded = await this.refundModel
      .find({
        paymentId: { $in: paymentIds },
        changeId,
        reason: request.reason,
      })
      .sort({ createdAt: 1, _id: 1 })
      .select({ _id: 1 })
      .session(session ?? null)
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    if (recorded.length > 0) return recorded.map((refund) => refund._id);

    const taken = await this.refundedByPayment(paymentIds, session);
    const parts = payments.map((payment) => ({
      payment,
      available: Math.max(
        0,
        payment.amountMinor - (taken.get(payment._id.toString()) ?? 0),
      ),
    }));
    const refundable = parts.reduce((sum, part) => sum + part.available, 0);
    if (refundable < request.amountMinor) {
      throw new Error(
        `${BOOKING_LABEL[request.bookingType]} ${request.bookingId.toString()} can be refunded ${refundable} at most, not ${request.amountMinor}`,
      );
    }

    const ids: Types.ObjectId[] = [];
    let left = request.amountMinor;
    for (const { payment, available } of parts) {
      if (left === 0) break;
      if (available === 0) continue;
      const part = Math.min(available, left);
      ids.push(
        await this.insertRefund(
          payment,
          part,
          request.reason,
          request.appliedPolicy,
          session,
          { owner, changeId },
        ),
      );
      left -= part;
    }
    return ids;
  }

  // How much of each payment its refunds already give back. A FAILED refund returned nothing.
  private async refundedByPayment(
    paymentIds: Types.ObjectId[],
    session?: ClientSession,
  ): Promise<Map<string, number>> {
    const rows = await this.refundModel
      .aggregate<{ _id: Types.ObjectId; total: number }>([
        {
          $match: {
            paymentId: { $in: paymentIds },
            status: { $ne: RefundStatus.FAILED },
          },
        },
        { $group: { _id: '$paymentId', total: { $sum: '$amountMinor' } } },
      ])
      .session(session ?? null)
      .exec();
    return new Map(rows.map((row) => [row._id.toString(), row.total]));
  }

  // PAY-01 / PAY-03: a payment Stripe verified as succeeded that its booking cannot take (it
  // came after the hold, or the booking already expired) is refunded in full and at once.
  // Idempotent: a repeated webhook finds the refund already recorded and sent.
  async refundLatePayment(payment: RefundablePayment): Promise<void> {
    await this.refundInFull(payment, RefundReason.LATE_PAYMENT_NO_INVENTORY);
  }

  // The same for a second successful payment of a booking another payment already paid.
  async refundDuplicatePayment(payment: RefundablePayment): Promise<void> {
    await this.refundInFull(payment, RefundReason.DUPLICATE_PAYMENT);
  }

  private async refundInFull(
    payment: RefundablePayment,
    reason: RefundReason,
  ): Promise<void> {
    const refundId = await this.insertRefund(
      payment,
      payment.amountMinor,
      reason,
      null,
    );
    await this.submitRefund(refundId);
  }

  // `owner`: the booking the refund is shown on (by default the payment's own); `changeId`: the
  // FLT-27 change it refunds the lower fare of (null otherwise).
  private async insertRefund(
    payment: RefundablePayment,
    amountMinor: number,
    reason: RefundReason,
    appliedPolicy: AppliedPolicy | null,
    session?: ClientSession,
    {
      owner = {
        bookingType: payment.bookingType,
        bookingId: payment.bookingId,
      },
      changeId = null,
    }: {
      owner?: { bookingType: BookingType; bookingId: Types.ObjectId };
      changeId?: Types.ObjectId | null;
    } = {},
  ): Promise<Types.ObjectId> {
    if (amountMinor > payment.amountMinor) {
      throw new Error(
        `Cannot refund ${amountMinor} of payment ${payment._id.toString()}, which is ${payment.amountMinor}`,
      );
    }
    // One refund per payment and change. Look first, in the caller's session: inside a
    // transaction a duplicate-key error aborts the whole transaction (MongoDB), so it cannot be
    // caught and recovered from there. A parallel writer in another transaction meets a write
    // conflict instead, which the caller's withTransaction retries, and the retry finds this refund.
    const recorded = await this.findRefundOf(payment._id, changeId, session);
    if (recorded) return recorded;
    try {
      const [created] = await this.refundModel.create(
        [
          {
            paymentId: payment._id,
            userId: payment.userId,
            bookingType: owner.bookingType,
            bookingId: owner.bookingId,
            amountMinor,
            currency: payment.currency,
            status: RefundStatus.PENDING,
            stripeRefundId: null,
            reason,
            appliedPolicy,
            changeId,
            failureReason: null,
          },
        ],
        { session },
      );
      return created._id;
    } catch (error) {
      // Outside a transaction a parallel insert can still win between the look-up and the
      // insert; the unique { paymentId, changeId } index rejects this one, and the winner's refund
      // is the payment's refund. Inside a transaction the error has aborted it: rethrow.
      if (!isDuplicateKey(error) || session) throw error;
    }
    const existing = await this.findRefundOf(payment._id, changeId);
    if (!existing) {
      throw new Error(
        `Refund of payment ${payment._id.toString()} collided but cannot be found`,
      );
    }
    return existing;
  }

  private async findRefundOf(
    paymentId: Types.ObjectId,
    changeId: Types.ObjectId | null,
    session?: ClientSession,
  ): Promise<Types.ObjectId | null> {
    const existing = await this.refundModel
      .findOne({ paymentId, changeId })
      .session(session ?? null)
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }>()
      .exec();
    return existing?._id ?? null;
  }

  // ---------- Sending to Stripe ----------

  // Sends a recorded refund to the Stripe Refunds API, then notifies the user. Call it after the
  // transaction that recorded it has committed. The idempotency key is the refund's own id, so
  // sending again (a retry, the sweep, a repeated webhook) never refunds twice. A refund already
  // sent is left alone. Never throws for a Stripe problem: a rejection marks the refund FAILED,
  // anything else leaves it PENDING for the sweep.
  async submitRefund(refundId: Types.ObjectId | string): Promise<void> {
    const refund = await this.refundModel
      .findById(refundId)
      .lean<StoredRefund>()
      .exec();
    if (!refund || refund.stripeRefundId) return;
    if (refund.status !== RefundStatus.PENDING) return;
    if (!this.stripe) {
      this.logger.error(
        `Refund ${refund._id.toString()} cannot be sent: Stripe is not configured; it stays pending`,
      );
      return;
    }

    const payment = await this.paymentModel
      .findById(refund.paymentId)
      .select({ stripePaymentIntentId: 1 })
      .lean<{ stripePaymentIntentId: string | null }>()
      .exec();
    if (!payment?.stripePaymentIntentId) {
      await this.markFailed(refund, 'The payment has no Stripe PaymentIntent');
      return;
    }

    let created: StripeRefund;
    try {
      created = await this.stripe.refunds.create(
        {
          payment_intent: payment.stripePaymentIntentId,
          amount: refund.amountMinor,
          metadata: {
            refundId: refund._id.toString(),
            bookingType: refund.bookingType,
            bookingId: refund.bookingId.toString(),
          },
        },
        { idempotencyKey: `refund-${refund._id.toString()}` },
      );
    } catch (error) {
      if (isStripeRejection(error)) {
        this.logger.error(
          `Stripe rejected refund ${refund._id.toString()}: ${errorText(error)}`,
        );
        await this.markFailed(refund, errorText(error));
        return;
      }
      this.logger.error(
        `Refund ${refund._id.toString()} could not reach Stripe; it stays pending and is sent again by the sweep`,
        error instanceof Error ? error.stack : String(error),
      );
      return;
    }

    const status = toRefundStatus(created);
    const saved = await this.refundModel
      .updateOne(
        { _id: refund._id, stripeRefundId: null },
        { $set: { stripeRefundId: created.id } },
      )
      .exec();
    if (saved.modifiedCount === 0) return; // a parallel submit already recorded it
    if (status !== RefundStatus.PENDING) {
      await this.applyStatus(refund, status, created.failure_reason ?? null);
    }

    if (status === RefundStatus.FAILED) {
      await this.notifyFailed(refund);
    } else {
      await this.notifyIssued(refund);
    }
  }

  // Refunds recorded but never sent, e.g. when the process stopped between the cancellation's
  // commit and the Stripe call. Each is sent with its own idempotency key, so one that did reach
  // Stripe is not refunded twice. Returns how many were attempted.
  async submitUnsubmitted(): Promise<number> {
    const due = await this.refundModel
      .find({ status: RefundStatus.PENDING, stripeRefundId: null })
      .select({ _id: 1 })
      .lean<{ _id: Types.ObjectId }[]>()
      .exec();
    for (const { _id } of due) {
      try {
        await this.submitRefund(_id);
      } catch (error) {
        this.logger.error(
          `Refund ${_id.toString()} could not be sent; it is retried on the next sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
    }
    return due.length;
  }

  // PAY-03: a refund's status as Stripe has it now, from a refund webhook or the sweep. The
  // event body is never trusted: the refund is read again from Stripe. Refunds that are not ours,
  // or not recorded as sent yet (submitRefund stores the id; the sweep catches up), are ignored.
  // A transition is conditional (refund-lifecycle), so parallel deliveries apply it once and the
  // failure is notified once.
  async syncRefund(stripeRefundId: string): Promise<void> {
    const refund = await this.refundModel
      .findOne({ stripeRefundId })
      .lean<StoredRefund>()
      .exec();
    if (!refund) {
      this.logger.warn(`Stripe event for an unknown refund ${stripeRefundId}`);
      return;
    }
    if (!this.stripe) return;
    const live = await this.stripe.refunds.retrieve(stripeRefundId);
    const status = toRefundStatus(live);
    if (status === RefundStatus.PENDING) return;
    const changed = await this.applyStatus(
      refund,
      status,
      live.failure_reason ?? null,
    );
    if (changed && status === RefundStatus.FAILED) {
      await this.notifyFailed(refund);
    }
  }

  // Refunds sent to Stripe but still Pending a minute later: re-checked, so statuses settle even
  // when no webhook arrives (a missed delivery, or local development without the Stripe CLI).
  // Returns how many were checked.
  async reconcilePending(now = new Date()): Promise<number> {
    const due = await this.refundModel
      .find({
        status: RefundStatus.PENDING,
        stripeRefundId: { $type: 'string' },
        updatedAt: { $lt: new Date(now.getTime() - RECONCILE_AFTER_MS) },
      })
      // Never checked first (null sorts first), then the least recently checked: refunds Stripe
      // keeps pending go to the back, so they never starve the others.
      .sort({ checkedAt: 1, updatedAt: 1 })
      .limit(RECONCILE_BATCH)
      .select({ stripeRefundId: 1 })
      .lean<{ _id: Types.ObjectId; stripeRefundId: string }[]>()
      .exec();
    for (const { _id, stripeRefundId } of due) {
      try {
        await this.syncRefund(stripeRefundId);
      } catch (error) {
        this.logger.error(
          `Refund ${_id.toString()} could not be checked with Stripe; it is checked again on a later sweep`,
          error instanceof Error ? error.stack : String(error),
        );
      }
      // A bookkeeping stamp, not a change the user sees: updatedAt stays as it was.
      await this.refundModel
        .updateOne({ _id }, { $set: { checkedAt: now } }, { timestamps: false })
        .exec();
    }
    return due.length;
  }

  // HOLD_SWEEP_CRON (every minute). Only scheduled when ScheduleModule is registered, which
  // AppModule skips in tests; tests call submitUnsubmitted and reconcilePending directly.
  @Cron(HOLD_SWEEP_CRON)
  async runScheduledSweep(): Promise<void> {
    await this.submitUnsubmitted();
    await this.reconcilePending();
  }

  // ---------- Reading ----------

  // PAY-03: the booking's refund for its details page, or null when it has none.
  // PAY-03 / ACC-11: one of the traveler's refunds (GET /api/refunds/:id), with the booking and
  // payment it belongs to. Stored state only; Stripe is never called here (the webhook and the
  // sweep keep the status current). Unknown, malformed or someone else's refund → 404.
  async getForUser(
    refundId: string,
    userId: string,
  ): Promise<RefundDetailView> {
    if (!isValidObjectId(refundId) || !isValidObjectId(userId)) {
      throw refundNotFound();
    }
    const refund = await this.refundModel
      .findOne({ _id: refundId, userId: new Types.ObjectId(userId) })
      .lean<StoredRefund>()
      .exec();
    if (!refund) throw refundNotFound();
    return {
      ...toRefundView(refund),
      bookingType: refund.bookingType,
      bookingId: refund.bookingId.toString(),
      paymentId: refund.paymentId.toString(),
    };
  }

  async getForBooking(
    bookingType: BookingType,
    bookingId: Types.ObjectId | string,
  ): Promise<RefundView | null> {
    if (!isValidObjectId(bookingId)) return null;
    const refund = await this.refundModel
      .findOne({
        bookingType,
        bookingId: new Types.ObjectId(bookingId.toString()),
      })
      .sort({ createdAt: -1, _id: -1 })
      .lean<StoredRefund>()
      .exec();
    return refund ? toRefundView(refund) : null;
  }

  // PAY-03 / FLT-27: every refund of the booking, newest first. A changed flight booking can have
  // several: a lower fare's, and a cancellation's split over the payments that paid for it.
  async listForBooking(
    bookingType: BookingType,
    bookingId: Types.ObjectId | string,
  ): Promise<RefundView[]> {
    if (!isValidObjectId(bookingId)) return [];
    const refunds = await this.refundModel
      .find({
        bookingType,
        bookingId: new Types.ObjectId(bookingId.toString()),
      })
      .sort({ createdAt: -1, _id: -1 })
      .lean<StoredRefund[]>()
      .exec();
    return refunds.map(toRefundView);
  }

  // ---------- Internals ----------

  private async markFailed(
    refund: StoredRefund,
    reason: string,
  ): Promise<void> {
    if (await this.applyStatus(refund, RefundStatus.FAILED, reason)) {
      await this.notifyFailed(refund);
    }
  }

  // A conditional transition: only from the statuses allowed to reach `to` (refund-lifecycle).
  // Returns whether this call changed the refund.
  private async applyStatus(
    refund: { _id: Types.ObjectId; status: RefundStatus },
    to: RefundStatus,
    failureReason: string | null,
  ): Promise<boolean> {
    if (refund.status === to) return false;
    const result = await this.refundModel
      .updateOne(
        { _id: refund._id, status: { $in: refundAllowedFrom(to) } },
        {
          $set: {
            status: to,
            failureReason:
              to === RefundStatus.FAILED
                ? (failureReason ?? 'The refund failed').slice(0, 500)
                : null,
          },
        },
      )
      .exec();
    if (result.modifiedCount === 1) {
      refund.status = to;
      return true;
    }
    return false;
  }

  private async notifyIssued(refund: StoredRefund): Promise<void> {
    const amount = formatAmount(refund.amountMinor, refund.currency);
    const booking = BOOKING_LABEL[refund.bookingType];
    const message =
      refund.reason === RefundReason.LATE_PAYMENT_NO_INVENTORY
        ? `Your payment for your ${booking} arrived after its hold ended, so it could not be confirmed. ${amount} is being refunded in full to your card.`
        : refund.reason === RefundReason.DUPLICATE_PAYMENT
          ? `Your ${booking} was already paid, so your second payment of ${amount} is being refunded in full to your card.`
          : refund.reason === RefundReason.FLIGHT_CHANGE
            ? `Your new flight costs less: ${amount} for your changed ${booking} has been refunded to your card.`
            : `A refund of ${amount} for your ${booking} has been issued to your card.`;
    await this.notify(refund, { title: 'Refund issued', message });
  }

  private async notifyFailed(refund: StoredRefund): Promise<void> {
    await this.notify(refund, {
      title: 'Refund failed',
      message: `The refund of ${formatAmount(refund.amountMinor, refund.currency)} for your ${BOOKING_LABEL[refund.bookingType]} could not be completed. Please contact support.`,
    });
  }

  // GEN-01: refunds are notified (and emailed, EMAILED_NOTIFICATION_TYPES). A notification that
  // cannot be stored is logged and never undoes the refund.
  private async notify(
    refund: StoredRefund,
    content: { title: string; message: string },
  ): Promise<void> {
    try {
      await this.notificationsService.notify(refund.userId, {
        type: NotificationType.REFUND_ISSUED,
        ...content,
        payload: {
          bookingType: refund.bookingType,
          bookingId: refund.bookingId.toString(),
        },
      });
    } catch (error) {
      this.logger.error(
        `Refund ${refund._id.toString()} was processed, but its notification failed`,
        error instanceof Error ? error.stack : String(error),
      );
    }
  }
}
