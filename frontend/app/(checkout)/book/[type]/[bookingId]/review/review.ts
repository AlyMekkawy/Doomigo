// T-03 · Pure logic for the review step: the API shapes and how policies and prices are worded.

export type BookingType = "flight" | "hotel";
export type BookingStatus = "PENDING_PAYMENT" | "CONFIRMED" | "COMPLETED" | "CANCELLED" | "EXPIRED";

type Price = { currency: string; totalMinor: number };
type Direction = "OUTBOUND" | "RETURN";
type PassengerType = "ADULT" | "CHILD" | "INFANT";

/** A time in an airport's own zone (GEN-06). */
type LocalTime = { local: string };

/** The parts of GET /api/flight-bookings/:id this step reads. */
export type FlightBooking = {
  status: BookingStatus;
  holdExpiresAt: string | null;
  segments: {
    direction: Direction;
    flight: { id: string; flightNumber: string; airline: { id: string; name: string }; originAirportId: string; destinationAirportId: string; departure: LocalTime; arrival: LocalTime };
    cabin: { cabinClass: string };
  }[];
  passengers: {
    fullName: string;
    passengerType: PassengerType;
    dateOfBirth: string;
    documentNumber: string;
    extraBags: { direction: Direction; count: number; weightKgPerBag: number }[];
  }[];
  price: Price & { lines: { kind: "FARE" | "EXTRA_BAG"; direction: Direction; passengerType?: PassengerType; quantity: number; totalMinor: number }[] };
};

/** The parts of GET /api/hotel-bookings/:id this step reads. */
export type HotelBooking = {
  status: BookingStatus;
  holdExpiresAt: string | null;
  hotel: { id: string; name: string | null };
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  rooms: { roomId: string; roomNumber: string; roomType: string; adults: number; childAges: number[]; pricePerNightMinor: number; subtotalMinor: number }[];
  price: Price;
};

type Acceptance = { accepted: boolean; policyAcceptedAt: string | null };
type Cancellation<Tier> = { refundable: boolean; tiers: Tier[] };

/** GET /api/bookings/:type/:id/policies: the policies in force when the hold was made. */
export type FlightPolicies = Acceptance & {
  bookingType: "FLIGHT";
  airlines: {
    airlineId: string;
    airlineName: string;
    cancellation: Cancellation<{ daysBeforeDeparture: number; refundPercent: number; flatFeeMinor: number }>;
    baggage: { extraBagPriceMinor: number | null; maxExtraBagsPerPassenger: number };
  }[];
  freeBaggage: { direction: Direction; flightNumber: string; freeBagCount: number | null; maxWeightKgPerBag: number | null }[];
};
export type HotelPolicies = Acceptance & {
  bookingType: "HOTEL";
  hotel: { checkInTime: string; checkOutTime: string; houseRules: string | null; cancellation: Cancellation<{ daysBeforeCheckIn: number; refundPercent: number; flatFeeMinor: number }> };
};

export type Review =
  | { type: "flight"; booking: FlightBooking; policies: FlightPolicies }
  | { type: "hotel"; booking: HotelBooking; policies: HotelPolicies };

export const DIRECTION_LABEL: Record<Direction, string> = { OUTBOUND: "Outbound", RETURN: "Return" };
export const CABIN_LABEL: Record<string, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };
export const TYPE_LABEL: Record<PassengerType, string> = { ADULT: "Adult", CHILD: "Child", INFANT: "Infant" };

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "DOUBLE_DELUXE" → "Double deluxe": room types are free text, often written like enums. */
export function roomTypeLabel(roomType: string): string {
  const words = roomType.replace(/_/g, " ").trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : "Room";
}

export function guestsLabel(adults: number, childAges: number[]): string {
  const parts = [plural(adults, "adult")];
  if (childAges.length) parts.push(`${plural(childAges.length, "child", "children")} (${childAges.length === 1 ? "age" : "ages"} ${childAges.join(", ")})`);
  return adults ? parts.join(", ") : parts.slice(1).join(", ");
}

export function priceLineLabel(line: FlightBooking["price"]["lines"][number], roundTrip: boolean): string {
  const what = line.kind === "EXTRA_BAG" ? (line.quantity === 1 ? "extra bag" : "extra bags") : `${TYPE_LABEL[line.passengerType ?? "ADULT"].toLowerCase()} fare`;
  return `${line.quantity} × ${what}${roundTrip ? ` (${DIRECTION_LABEL[line.direction].toLowerCase()})` : ""}`;
}

/**
 * The refund tiers as sentences, highest threshold first (FLT-09, HTL-10): the tier with the highest
 * threshold not above the time left applies; below the lowest one nothing is refunded. The backend
 * refunds percent of the amount paid minus the tier's flat fee, so the fee is always said.
 */
export function cancellationLines(
  refundable: boolean,
  tiers: { days: number; refundPercent: number; flatFeeMinor: number }[],
  event: "departure" | "check-in",
  money: (minor: number) => string,
): string[] {
  if (!refundable || tiers.length === 0) return ["Non-refundable. You get no money back if you cancel."];
  const sorted = [...tiers].sort((a, b) => b.days - a.days);
  const refund = ({ refundPercent, flatFeeMinor }: { refundPercent: number; flatFeeMinor: number }) =>
    refundPercent <= 0 ? "no refund" : `${refundPercent}% refund${flatFeeMinor > 0 ? `, minus a ${money(flatFeeMinor)} fee` : ""}`;
  const lines = sorted.map((tier, i) => {
    if (tier.days > 0) return `${plural(tier.days, "day")} or more before ${event}: ${refund(tier)}.`;
    return i === 0
      ? `Any time before ${event}: ${refund(tier)}.`
      : `Less than ${plural(sorted[i - 1].days, "day")} before ${event}: ${refund(tier)}.`;
  });
  const lowest = sorted[sorted.length - 1].days;
  if (lowest > 0) lines.push(`Less than ${plural(lowest, "day")} before ${event}: no refund.`);
  return lines;
}

/** Time left as "9:41", rounded up so "0:00" only shows once it has really run out. */
export function formatCountdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
