import type { Types } from 'mongoose';

import type { PaymentStatus } from '../../common/enums/shared.enums';

// PAY-01 / HTL-17: how payments reaches a booking without importing the booking module.
// The booking modules already import PaymentsModule (for onBookingExpired), so payments
// cannot import them back (ARCHITECTURE.md §5: no forwardRef). Instead each booking module
// registers one handler on PaymentsService while the app starts (as ProviderAuditRegistrar
// does with onAudit). Payments verifies money; the booking module alone decides booking state.

// What a payment may be taken for: read by the booking module, never sent by the client.
export interface PayableBooking {
  amountMinor: number;
  currency: string;
  holdExpiresAt: Date;
}

// CONFIRMED: this call confirmed the booking. ALREADY_CONFIRMED: an earlier delivery did
// (webhooks repeat). NO_INVENTORY: the booking can no longer be confirmed (its hold expired
// and its inventory was released), so the money must be returned (SCHEMA.md §7.4 step 6).
export type ConfirmOutcome = 'CONFIRMED' | 'ALREADY_CONFIRMED' | 'NO_INVENTORY';

export interface BookingPaymentHandler {
  // The caller's own booking, payable now. Throws the HTTP error to return otherwise:
  // 404 NOT_FOUND (unknown or someone else's), 409 INVALID_STATE_TRANSITION (not Pending
  // Payment), 409 HOLD_EXPIRED, 409 POLICIES_NOT_ACCEPTED (PAY-02).
  getPayable(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<PayableBooking>;

  // Mirrors the latest payment attempt on the booking (paymentStatus, latestPaymentId) while
  // it is Pending Payment.
  recordPaymentStatus(
    bookingId: string,
    paymentId: Types.ObjectId,
    status: PaymentStatus,
  ): Promise<void>;

  // Called once the backend has verified with Stripe that the payment succeeded. Must be
  // idempotent: the same success can be delivered many times.
  confirmPaid(
    bookingId: string,
    paymentId: Types.ObjectId,
  ): Promise<ConfirmOutcome>;
}
