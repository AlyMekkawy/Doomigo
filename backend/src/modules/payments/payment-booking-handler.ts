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
// success did (also when the booking has since been cancelled: its refund is the cancellation's,
// per the provider's tiers, never a full one). NOT_CONFIRMABLE: the success came after the hold ended, the booking already
// expired (its inventory released, possibly taken by someone else), or another payment is the
// latest; PaymentsService then refunds the payment in full (PAY-03).
export type ConfirmOutcome =
  'CONFIRMED' | 'ALREADY_CONFIRMED' | 'NOT_CONFIRMABLE';

// ---------- PAY-02: the provider's policies shown before payment ----------

interface PoliciesViewBase {
  bookingId: string;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  // PAY-02: "acceptance is stored with a timestamp".
  accepted: boolean;
  policyAcceptedAt: Date | null;
}

// "airline: cancellation and baggage policies", as snapshotted when the seats were held (FLT-22).
// No tiers → non-refundable (FLT-09: "if no tier applies, the refund is 0%"); no extra-bag policy
// → no extra bags (FLT-19). freeBaggage is each flight's cabin allowance (FLT-04), whose weight
// is also each extra bag's limit (FLT-08).
export interface FlightPoliciesView extends PoliciesViewBase {
  bookingType: 'FLIGHT';
  airlines: {
    airlineId: string;
    airlineName: string;
    cancellation: {
      refundable: boolean;
      tiers: { daysBeforeDeparture: number; refundPercent: number; flatFeeMinor: number }[];
    };
    baggage: {
      extraBagPriceMinor: number | null;
      maxExtraBagsPerPassenger: number;
    };
  }[];
  freeBaggage: {
    direction: string;
    flightNumber: string;
    cabinClass: string;
    freeBagCount: number | null;
    maxWeightKgPerBag: number | null;
  }[];
}

// "hotel: cancellation policy and check-in/check-out times", as snapshotted when the rooms were
// held (HTL-18). No tiers → non-refundable.
export interface HotelPoliciesView extends PoliciesViewBase {
  bookingType: 'HOTEL';
  hotel: {
    id: string;
    name: string | null;
    checkInTime: string;
    checkOutTime: string;
    timeZone: string;
    houseRules: string | null;
    cancellation: {
      refundable: boolean;
      tiers: { daysBeforeCheckIn: number; refundPercent: number; flatFeeMinor: number }[];
    };
  };
}

export type BookingPoliciesView = FlightPoliciesView | HotelPoliciesView;

export interface PaymentBookingHandler {
  // PAY-02: the caller's own booking's provider policies (404 for anyone else's, ACC-11).
  getPolicies(bookingId: string, userId: string): Promise<BookingPoliciesView>;

  // PAY-02: "require an acceptance checkbox … acceptance is stored with a timestamp". Stamps
  // policyAcceptedAt on the caller's own booking, only while it is PENDING_PAYMENT and inside its
  // hold; accepting again keeps the first timestamp. Never changes the booking's status: only a
  // verified payment confirms it. 409 HOLD_EXPIRED / INVALID_STATE_TRANSITION otherwise.
  acceptPolicies(
    bookingId: string,
    userId: string,
    now: Date,
  ): Promise<BookingPoliciesView>;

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
