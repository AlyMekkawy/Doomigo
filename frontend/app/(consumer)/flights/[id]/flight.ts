// C-03 · Pure logic for the flight details page: the API shapes, the travelers carried from search, and the booking link (FLT-17, GEN-06).

export type CabinClass = "ECONOMY" | "PREMIUM_ECONOMY" | "BUSINESS" | "FIRST";
export type Travelers = { adults: number; children: number; infants: number; returnFlightId?: string; returnCabinId?: string };

type Airport = { code: string; name: string; city: { name: string }; country: { name: string } };

/** GET /api/flights/:id. */
export type Flight = {
  id: string;
  flightNumber: string;
  status: "SCHEDULED" | "CANCELLED" | "DEPARTED";
  airline: { id: string; name: string; code: string };
  originAirport: Airport;
  destinationAirport: Airport;
  departureLocal: string;
  arrivalLocal: string;
  originTimeZone: string;
  destinationTimeZone: string;
  durationMinutes: number;
  cabins: {
    id: string;
    cabinClass: CabinClass;
    seatsAvailable: number;
    priceMinor: number;
    fares: { adultMinor: number; childMinor: number; infantMinor: number };
    currency: string;
    freeBagCount: number;
    maxWeightKgPerBag: number;
  }[];
  cancellationPolicy: { refundable: boolean; tiers: { daysBeforeDeparture: number; refundPercent: number }[] };
};

/** GET /api/airlines/:id/baggage-policy. An empty body means no extra bags are sold. */
export type BaggagePolicy = { extraBagPriceMinor: number; maxExtraBagsPerPassenger: number } | undefined;

export const CABIN_LABEL: Record<CabinClass, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };
export const STATUS_NOTICE = {
  CANCELLED: { title: "This flight was cancelled", body: "It can't be booked. Search for another flight on this route." },
  DEPARTED: { title: "This flight has left", body: "It can't be booked any more. Search for another flight on this route." },
} as const;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const MAX_PASSENGERS = 9;

type Query = Record<string, string | string[] | undefined>;

/** The passengers search carried over (defaults to one adult); a malformed count falls back to the default. */
export function parseTravelers(query: Query): Travelers {
  const num = (key: string, fallback: number) => {
    const v = query[key];
    return typeof v === "string" && /^\d$/.test(v) ? Number(v) : fallback;
  };
  const id = (key: string) => {
    const v = query[key];
    return typeof v === "string" && /^[a-f0-9]{24}$/i.test(v) ? v : undefined;
  };
  const adults = Math.max(1, num("adults", 1));
  const children = num("children", 0);
  const infants = Math.min(num("infants", 0), adults); // an infant sits on an adult's lap (FLT-12)
  const safe = adults + children + infants > MAX_PASSENGERS ? { adults: 1, children: 0, infants: 0 } : { adults, children, infants };
  const returnFlightId = id("returnFlightId");
  const returnCabinId = id("returnCabinId");
  return { ...safe, ...(returnFlightId && returnCabinId ? { returnFlightId, returnCabinId } : {}) };
}

/** "1 free bag up to 23 kg", or a plain "No free checked bags" instead of "0 bags up to 0 kg". */
export const freeBags = (c: { freeBagCount: number; maxWeightKgPerBag: number }) =>
  c.freeBagCount ? `${plural(c.freeBagCount, "free bag")} up to ${c.maxWeightKgPerBag} kg` : "No free checked bags";

/** Refund tiers as ranges, most notice first: "14 days or more", "7 to 14 days", "Less than 7 days". */
export function tierLines(tiers: { daysBeforeDeparture: number; refundPercent: number }[]): string[] {
  const sorted = [...tiers].sort((a, b) => b.daysBeforeDeparture - a.daysBeforeDeparture);
  return sorted.map((t, i) => {
    const prev = sorted[i - 1]?.daysBeforeDeparture;
    const when = prev === undefined ? `${plural(t.daysBeforeDeparture, "day")} or more` : t.daysBeforeDeparture === 0 ? `Less than ${plural(prev, "day")}` : `${t.daysBeforeDeparture} to ${plural(prev, "day")}`;
    return `${when} before departure: ${t.refundPercent}% refund.`;
  });
}

/** Days between two local wall-clock dates, for a "+1" on an arrival the next day. */
export const daysLater = (fromLocal: string, toLocal: string) => Math.round((Date.parse(toLocal.slice(0, 10)) - Date.parse(fromLocal.slice(0, 10))) / 864e5);

/** Seats needed: adults and children sit, infants don't (FLT-12). */
export const seatsNeeded = (t: Travelers) => t.adults + t.children;

/** What this cabin costs for everyone, before bags (FLT-12: infants pay their own fare and take no seat). */
export function cabinTotal(cabin: Flight["cabins"][number], t: Travelers): number {
  return cabin.fares.adultMinor * t.adults + cabin.fares.childMinor * t.children + cabin.fares.infantMinor * t.infants;
}

export function travelersLabel(t: Travelers): string {
  return [plural(t.adults, "adult"), t.children ? plural(t.children, "child", "children") : "", t.infants ? plural(t.infants, "infant") : ""].filter(Boolean).join(", ");
}

/** T-01's link: the exact query its parser reads. */
export function bookQuery(flightId: string, cabinId: string, t: Travelers): string {
  const query = new URLSearchParams({ flightId, cabinId, adults: String(t.adults), children: String(t.children), infants: String(t.infants) });
  if (t.returnFlightId && t.returnCabinId) {
    query.set("returnFlightId", t.returnFlightId);
    query.set("returnCabinId", t.returnCabinId);
  }
  return query.toString();
}
