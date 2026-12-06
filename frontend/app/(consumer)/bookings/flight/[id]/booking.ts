// C-13 · Pure logic for one flight booking: the API shapes and how they are worded (FLT-23, FLT-26, FLT-28, PAY-03).
import type { BookingStatus, PaymentStatus } from "@/src/lib/status";

export type Direction = "OUTBOUND" | "RETURN";
export type PassengerType = "ADULT" | "CHILD" | "INFANT";
export type RefundStatus = "PENDING" | "REFUNDED" | "FAILED";

type Refund = { id: string; amountMinor: number; currency: string; status: RefundStatus; failureReason: string | null };

/** A time in an airport's own zone (GEN-06). */
type LocalTime = { local: string };

/** GET /api/flight-bookings/:id. */
export type FlightBooking = {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  paymentStatus: PaymentStatus | null;
  holdExpiresAt: string | null;
  tripType: "ONE_WAY" | "ROUND_TRIP";
  segments: {
    direction: Direction;
    flight: { id: string; flightNumber: string; airline: { id: string; name: string }; originAirportId: string; destinationAirportId: string; departure: LocalTime; arrival: LocalTime };
    cabin: { cabinClass: string };
  }[];
  passengers: {
    fullName: string;
    passengerType: PassengerType;
    documentNumber: string;
    ticketNumber: string | null;
    extraBags: { direction: Direction; count: number; weightKgPerBag: number }[];
  }[];
  price: { currency: string; totalMinor: number };
  cancelledAt: string | null;
  cancelledBy: "USER" | "AIRLINE" | "ADMIN" | "SYSTEM" | null;
  cancellationReason: string | null;
  refundDueMinor: number | null;
  refunds: Refund[];
  pendingChange: { id: string; direction: Direction; amountDueMinor: number; holdExpiresAt: string | null } | null;
};

/** GET /api/flight-bookings/:id/seats: the parts this page reads (seats are chosen on T-02). */
export type SeatsView = { passengers: { fullName: string; seats: { direction: Direction; seat: string }[] }[] };

/** GET /api/flight-bookings/:id/cancellation. */
export type CancellationQuote = {
  cancellable: boolean;
  reason: "NOT_CONFIRMED" | "FLIGHT_CANCELLED" | "DEPARTED" | null;
  paidMinor: number;
  currency: string;
  refundMinor: number;
  refundPercent: number;
  flatFeeMinor: number;
  policy: { airlineName: string | null; refundable: boolean; tiers: { daysBeforeDeparture: number; refundPercent: number; flatFeeMinor: number }[] };
};

/** A tier's threshold: the API divides hours by 24, so a 12-hour tier arrives as 0.5 days. */
export const beforeDeparture = (days: number): string =>
  Number.isInteger(days) ? `${days}+ ${days === 1 ? "day" : "days"} before departure` : `${Math.round(days * 24)}+ hours before departure`;

export const DIRECTION_LABEL: Record<Direction, string> = { OUTBOUND: "Outbound", RETURN: "Return" };
export const CABIN_LABEL: Record<string, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };
export const TYPE_LABEL: Record<PassengerType, string> = { ADULT: "Adult", CHILD: "Child", INFANT: "Infant" };

export const REFUND_LABEL: Record<RefundStatus, string> = { PENDING: "Refund on its way", REFUNDED: "Refunded", FAILED: "Refund failed" };

export const CANCELLED_BY_LABEL = {
  USER: "You cancelled this booking",
  AIRLINE: "The airline cancelled this booking",
  ADMIN: "Doomigo cancelled this booking",
  SYSTEM: "This booking was cancelled automatically",
} as const;

export const BLOCK_LABEL = {
  NOT_CONFIRMED: "Only a confirmed booking can be cancelled.",
  FLIGHT_CANCELLED: "The airline cancelled a flight on this booking, so it's refunded in full automatically.",
  DEPARTED: "The outbound flight has left, so this booking can no longer be cancelled.",
} as const;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** A passenger's seat on one flight, like "14A", or null. */
export const seatFor = (seats: SeatsView | null, index: number, direction: Direction): string | null =>
  seats?.passengers[index]?.seats.find((s) => s.direction === direction)?.seat ?? null;

export const bagsLabel = (bags: FlightBooking["passengers"][number]["extraBags"]): string =>
  bags.length ? bags.map((b) => `${DIRECTION_LABEL[b.direction]}: ${plural(b.count, "bag")} of ${b.weightKgPerBag} kg`).join(" · ") : "None";
