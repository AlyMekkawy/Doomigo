// T-05 · Pure logic for changing a flight: the API shapes and how they are worded (FLT-27).

export type Direction = "OUTBOUND" | "RETURN";
export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "EXPIRED";
type PassengerType = "ADULT" | "CHILD" | "INFANT";

type LocalTime = { local: string; utc: string };
export type Segment = {
  direction: Direction;
  flight: { id: string; flightNumber: string; airline: { id: string; name: string }; originAirportId: string; destinationAirportId: string; departure: LocalTime; arrival: LocalTime };
  cabin: { cabinClass: string };
};

/** The parts of GET /api/flight-bookings/:id this page reads. */
export type Booking = {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  segments: Segment[];
  passengers: { passengerType: PassengerType }[];
  price: { currency: string; totalMinor: number };
  /** A change waiting for payment (its hold still running); a new change replaces it. */
  pendingChange: { id: string; amountDueMinor: number; currency: string; holdExpiresAt: string | null; flight: Segment } | null;
};

/** One item of GET /api/flights/search (a one-way search). */
export type FoundFlight = {
  id: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  arrivalLocal: string;
  airline: { id: string; name: string };
  cabins: { cabinClass: string; seatsAvailable: number; priceMinor: number; currency: string }[];
};
export type SearchResult = { items: FoundFlight[]; total: number };

export type Policies = {
  airlineId: string;
  airlineName: string;
  cancellation: { refundable: boolean; tiers: { daysBeforeDeparture: number; refundPercent: number; flatFeeMinor: number }[] };
  baggage: { extraBagPriceMinor: number | null; maxExtraBagsPerPassenger: number };
};

/** GET /api/flight-bookings/:id/change-flight. */
export type Quote = {
  direction: Direction;
  from: Segment;
  to: Segment & { seatsAvailable: number };
  oldLegMinor: number;
  newLegMinor: number;
  differenceMinor: number;
  newTotalMinor: number;
  currency: string;
  airlineChanged: boolean;
  policies: Policies | null;
};

/** PATCH /api/flight-bookings/:id/change-flight. */
export type ChangeResult = {
  change: { id: string; status: "APPLIED" | "PENDING_PAYMENT"; differenceMinor: number; amountDueMinor: number; refundMinor: number; holdExpiresAt: string | null };
};

export const DIRECTION_LABEL: Record<Direction, string> = { OUTBOUND: "Outbound", RETURN: "Return" };
export const CABIN_LABEL: Record<string, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Passenger counts for the search, so the new flight has seats for everyone who needs one. */
export function passengerCounts(passengers: Booking["passengers"]) {
  const count = (t: PassengerType) => passengers.filter((p) => p.passengerType === t).length;
  return { adults: count("ADULT"), children: count("CHILD"), infants: count("INFANT") };
}

/** The date part of a local time like "2026-03-12T07:30". */
export const localDate = (local: string) => local.slice(0, 10);

/** Where a payable change is paid (T-04's pay route). Keyed by the booking: its one pending change is the one paid. */
export const payPath = (bookingId: string) => `/pay/flight-change/${bookingId}`;

/** Compared in UTC: the local time is the airport's, not the viewer's. */
export const hasDeparted = (segment: Segment, now = Date.now()) => Date.parse(segment.flight.departure.utc) <= now;

/** How the difference reads: what is paid, what is refunded, or that nothing changes. */
export function differenceLabel(differenceMinor: number): string {
  if (differenceMinor > 0) return "You pay";
  if (differenceMinor < 0) return "Refunded to you";
  return "Nothing to pay";
}
