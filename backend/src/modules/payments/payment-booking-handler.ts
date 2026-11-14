import type { Types } from 'mongoose';

import type {
  BookingStatus,
  PaymentStatus,
} from '../../common/enums/shared.enums';

// PAY-01: how payments reaches a booking without importing the booking modules. Those modules
// already import PaymentsModule, so payments cannot import them back (ARCHITECTURE.md §5).
// Each booking module registers one handler on PaymentsService when the app starts (the
// callback pattern of onAudit). Payments verifies money; the booking module alone reads and
// writes its booking.

// What a payment may be taken for. Read from the booking, never sent by the client.
export interface PayableBooking {
  amountMinor: number;
  currency: string;
  holdExpiresAt: Date;
  latestPaymentId: Types.ObjectId | null;
}

// CONFIRMED: this call confirmed the booking. ALREADY_CONFIRMED: an earlier delivery of the same
// success did. NOT_CONFIRMABLE: the success came after the hold ended, the booking already
// expired (its inventory released, possibly taken by someone else), or another payment is the
// latest; the money is owed back (TODO(PAY-03): full refund).
export type ConfirmOutcome =
  'CONFIRMED' | 'ALREADY_CONFIRMED' | 'NOT_CONFIRMABLE';

export interface PaymentBookingHandler {
  // The caller's own booking, payable now: PENDING_PAYMENT and inside its hold. Throws the HTTP
  // error to return otherwise: 404 NOT_FOUND (unknown, malformed or someone else's),
  // 409 HOLD_EXPIRED, 409 INVALID_STATE_TRANSITION.
  getPayable(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking>;

  // Compare-and-set on latestPaymentId, only while the booking is payable: of two parallel
  // starts for one booking exactly one wins. Returns whether this call won.
  claimPayment(
    bookingId: string,
    expectedLatestPaymentId: Types.ObjectId | null,
    newPaymentId: Types.ObjectId,
    now: Date,
  ): Promise<boolean>;

  // Mirrors the latest payment's status on the booking (paymentStatus).
  syncPaymentStatus(
    bookingId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void>;

  // FLT-23 / HTL-17: called only after the backend verified with Stripe that this payment
  // succeeded. `succeededAt` is when Stripe recorded the success: the booking is confirmed only
  // if that is within its hold, it is still PENDING_PAYMENT (its seats or nights still held) and
  // this is its latest payment. Must be idempotent: the same success can be delivered many times.
  confirm(
    bookingId: string,
    paymentId: Types.ObjectId,
    succeededAt: Date,
  ): Promise<ConfirmOutcome>;

  // The booking's status and reference, for GET /api/payments/:id.
  getStatus(
    bookingId: string,
  ): Promise<{ status: BookingStatus; bookingReference: string | null } | null>;
}
