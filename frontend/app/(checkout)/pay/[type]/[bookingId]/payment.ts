// T-04 · Pure logic for paying: the API shapes, the summary, and what a payment's state means.

/** "flight-change": a FLT-27 change's fare difference, on the URL of the flight booking it changes. */
export type PayType = "flight" | "hotel" | "flight-change";
export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "EXPIRED";
export type PaymentStatus = "PENDING" | "PROCESSING" | "SUCCEEDED" | "FAILED" | "CANCELED" | "EXPIRED";

/** `paymentStatus`: the latest attempt's, null when there was never one. */
type Common = { status: BookingStatus; paymentStatus: PaymentStatus | null; bookingReference: string | null; holdExpiresAt: string | null; price: { currency: string; totalMinor: number } };

/** The parts of GET /api/flight-bookings/:id and /api/hotel-bookings/:id the summary reads. */
export type FlightBooking = Common & {
  segments: { flight: { originAirportId: string; destinationAirportId: string; departure: { local: string } } }[];
  passengers: unknown[];
  /** A FLT-27 change waiting for payment; there is at most one. */
  pendingChange?: { id: string; amountDueMinor: number; currency: string; holdExpiresAt: string | null; paymentStatus: PaymentStatus | null } | null;
};
export type HotelBooking = Common & { hotel: { name: string | null }; checkInDate: string; checkOutDate: string; nightCount: number; rooms: unknown[] };
export type Booking = { type: "flight" | "flight-change"; data: FlightBooking } | { type: "hotel"; data: HotelBooking };

/** Which booking API a pay type reads: a flight change lives on its flight booking. */
export const bookingKind = (type: PayType): "flight" | "hotel" => (type === "hotel" ? "hotel" : "flight");
/** POST /api/payments `bookingType`. */
export const paymentType = (type: PayType) => type.toUpperCase().replace("-", "_");

/** POST /api/payments and /api/payments/:id/retry. */
export type StartedPayment = {
  id: string;
  amountMinor: number;
  currency: string;
  holdExpiresAt: string;
  clientSecret: string;
  publishableKey: string | null;
};

/** GET /api/payments/:id. */
export type PaymentView = {
  id: string;
  bookingType: string;
  bookingId: string;
  status: PaymentStatus;
  amountMinor: number;
  currency: string;
  failureReason: string | null;
  booking: { status: BookingStatus; bookingReference: string | null } | null;
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** `route` names the airports (from, to); the codes are all a flight booking carries. */
export function tripSummary(booking: Booking, formatDate: (value: string) => string, route: (from: string, to: string) => string): { title: string; meta: string; line: string } {
  if (booking.type !== "hotel") {
    const { segments, passengers } = booking.data;
    const [{ flight }] = segments;
    return {
      title: `${route(flight.originAirportId, flight.destinationAirportId)}${segments.length === 2 ? ", return" : ""}`,
      meta: `${formatDate(flight.departure.local)} · ${plural(passengers.length, "passenger")}`,
      line: booking.type === "flight-change" ? "Fare difference" : segments.length === 2 ? "Round-trip flights" : "Flight",
    };
  }
  const { hotel, rooms, nightCount, checkInDate, checkOutDate } = booking.data;
  return {
    title: hotel.name ?? "Your stay",
    meta: `${formatDate(checkInDate)} – ${formatDate(checkOutDate)}`,
    line: `${plural(rooms.length, "room")} · ${plural(nightCount, "night")}`,
  };
}

/**
 * What the confirmation page may say. Only the booking being Confirmed counts as success: Stripe's
 * redirect and even a SUCCEEDED payment don't, until the webhook has confirmed the booking (PAY-01).
 */
export type Outcome =
  | "confirmed"
  | "confirming" // paid or processing, not confirmed yet
  | "waiting" // nothing heard from Stripe yet
  | "failed"
  | "refunding" // paid after the hold ended: refunded in full by the backend
  | "expired"
  | "cancelled";

export function outcomeOf(payment: { status: PaymentStatus | null; booking: { status: BookingStatus } | null }): Outcome {
  const { status, booking } = payment;
  if (booking?.status === "CONFIRMED" || booking?.status === "COMPLETED") return "confirmed";
  // Only a Confirmed booking can be cancelled, so its refund follows the provider's terms.
  if (booking?.status === "CANCELLED") return "cancelled";
  if (booking?.status === "EXPIRED") return status === "SUCCEEDED" ? "refunding" : "expired";
  if (status === "SUCCEEDED" || status === "PROCESSING") return "confirming";
  if (status === "FAILED" || status === "CANCELED") return "failed";
  if (status === "EXPIRED") return "expired";
  return "waiting";
}

/** Nothing later can change these, so polling stops. "failed" is not one: see FAILED_GRACE_MS. */
export const SETTLED: ReadonlySet<Outcome> = new Set<Outcome>(["confirmed", "refunding", "expired", "cancelled"]);

export const POLL_MS = 2_000;
export const POLL_FOR_MS = 60_000;
/**
 * After a decline, a second try on the same PaymentIntent still reads FAILED until the success
 * webhook arrives. So a failure is only reported once it has lasted this long.
 */
export const FAILED_GRACE_MS = 10_000;

/** Time left as "9:41", rounded up so "0:00" only shows once it has really run out. */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
