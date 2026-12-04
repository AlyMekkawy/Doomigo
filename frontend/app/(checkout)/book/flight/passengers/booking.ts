// T-01 · Pure logic for the passengers step: the URL, the API shapes, the field rules, the request
// body and the tab-only draft. No React here.

export type Direction = "OUTBOUND" | "RETURN";
export type PassengerType = "ADULT" | "CHILD" | "INFANT";

export type SegmentSelection = { direction: Direction; flightId: string; cabinId: string };
export type Counts = { adults: number; children: number; infants: number };
export type Selection = { segments: SegmentSelection[]; counts: Counts };

/** The parts of GET /api/flights/:id this step reads. */
export type Flight = {
  id: string;
  flightNumber: string;
  status: string;
  airline: { id: string; name: string; code: string };
  originAirport: { code: string; city: { name: string } };
  destinationAirport: { code: string; city: { name: string } };
  departureLocal: string;
  arrivalLocal: string;
  departureLocalDate: string;
  departureUtc: string;
  durationMinutes: number;
  cabins: Cabin[];
};
export type Cabin = {
  id: string;
  cabinClass: string;
  seatsAvailable: number;
  freeBagCount: number;
  maxWeightKgPerBag: number;
  fares: { adultMinor: number; childMinor: number; infantMinor: number };
  currency: string;
};

/** GET /api/airlines/:id/baggage-policy; the body is empty when the airline sells no extra bags. */
export type BaggagePolicy = { extraBagPriceMinor: number; maxExtraBagsPerPassenger: number };

/** One chosen flight, with what limits its extra bags. */
export type Leg = { direction: Direction; flight: Flight; cabin: Cabin; maxBags: number; bagPriceMinor: number | null };

export type PriceLine = { kind: "FARE" | "EXTRA_BAG"; direction: Direction; passengerType?: PassengerType; unitMinor: number; quantity: number; totalMinor: number };
export type Price = { currency: string; lines: PriceLine[]; totalMinor: number };

/** What the traveler types. Weights stay strings so a half-typed number is never rewritten. */
export type Bags = { count: number; weight: string };
export type PassengerForm = { fullName: string; dateOfBirth: string; documentNumber: string; bags: Partial<Record<Direction, Bags>> };

export const CABIN_LABEL: Record<string, string> = { ECONOMY: "Economy", PREMIUM_ECONOMY: "Premium economy", BUSINESS: "Business", FIRST: "First" };
export const TYPE_LABEL: Record<PassengerType, string> = { ADULT: "Adult", CHILD: "Child", INFANT: "Infant" };
export const TYPE_HINT: Record<PassengerType, string> = { ADULT: "12 or older", CHILD: "2 to 11", INFANT: "under 2, travels on a lap" };
export const DIRECTION_LABEL: Record<Direction, string> = { OUTBOUND: "Outbound", RETURN: "Return" };

const MAX_PASSENGERS = 9; // backend MAX_PASSENGERS_PER_BOOKING
export const MAX_NAME_LENGTH = 100;
const DOCUMENT_NUMBER = /^[A-Z0-9-]{4,20}$/;
const OBJECT_ID = /^[a-f0-9]{24}$/i;

type Query = Record<string, string | string[] | undefined>;

/**
 * ?flightId=&cabinId=&adults=&children=&infants= and, for a round trip, &returnFlightId=&returnCabinId=.
 * C-02 and C-03 link here with these names. Null when the link can't describe a booking.
 */
export function parseSelection(query: Query): Selection | null {
  const text = (key: string) => (typeof query[key] === "string" ? (query[key] as string) : undefined);
  const count = (key: string, fallback?: number) => {
    const value = text(key);
    if (value === undefined) return query[key] === undefined ? fallback : undefined;
    return /^\d$/.test(value) ? Number(value) : undefined;
  };
  const id = (key: string) => {
    const value = text(key);
    return value && OBJECT_ID.test(value) ? value : null;
  };

  const adults = count("adults");
  const children = count("children", 0);
  const infants = count("infants", 0);
  if (adults === undefined || children === undefined || infants === undefined) return null;
  if (adults < 1 || infants > adults || adults + children + infants > MAX_PASSENGERS) return null;

  const flightId = id("flightId");
  const cabinId = id("cabinId");
  if (!flightId || !cabinId) return null;
  const segments: SegmentSelection[] = [{ direction: "OUTBOUND", flightId, cabinId }];

  if (query.returnFlightId !== undefined || query.returnCabinId !== undefined) {
    const returnFlightId = id("returnFlightId");
    const returnCabinId = id("returnCabinId");
    if (!returnFlightId || !returnCabinId) return null;
    segments.push({ direction: "RETURN", flightId: returnFlightId, cabinId: returnCabinId });
  }
  return { segments, counts: { adults, children, infants } };
}

/** The same query back, in a fixed order: for sign-in's ?next= and the draft's key. */
export function selectionQuery({ segments, counts }: Selection): string {
  const [out, back] = segments;
  const query = new URLSearchParams({
    flightId: out.flightId,
    cabinId: out.cabinId,
    adults: String(counts.adults),
    children: String(counts.children),
    infants: String(counts.infants),
  });
  if (back) {
    query.set("returnFlightId", back.flightId);
    query.set("returnCabinId", back.cabinId);
  }
  return query.toString();
}

/** One entry per passenger, in the order the form shows them: adults, children, infants. */
export function passengerTypes({ adults, children, infants }: Counts): PassengerType[] {
  return [...Array<PassengerType>(adults).fill("ADULT"), ...Array<PassengerType>(children).fill("CHILD"), ...Array<PassengerType>(infants).fill("INFANT")];
}

export function countsLabel({ adults, children, infants }: Counts): string {
  const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : null);
  return [part(adults, "adult", "adults"), part(children, "child", "children"), part(infants, "infant", "infants")].filter(Boolean).join(", ");
}

/** Age in whole years on a date, both YYYY-MM-DD: the birthday counts on the day itself (backend ageOn). */
export function ageOn(dateOfBirth: string, onDate: string): number {
  const years = Number(onDate.slice(0, 4)) - Number(dateOfBirth.slice(0, 4));
  return onDate.slice(5) < dateOfBirth.slice(5) ? years - 1 : years;
}

export function typeForAge(age: number): PassengerType {
  if (age >= 12) return "ADULT";
  return age >= 2 ? "CHILD" : "INFANT";
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

export const emptyPassenger = (): PassengerForm => ({ fullName: "", dateOfBirth: "", documentNumber: "", bags: {} });

export const fieldId = (index: number, field: string) => `p${index}-${field}`;

export type RuleContext = { types: PassengerType[]; legs: Leg[]; departureDate: string; today: string };

/** Every problem the page can find itself, keyed by the field's element id (FLT-19, FLT-12(b), FLT-08, FLT-04). */
export function validate(passengers: PassengerForm[], { types, legs, departureDate, today }: RuleContext): Record<string, string> {
  const errors: Record<string, string> = {};
  passengers.forEach((p, i) => {
    const name = p.fullName.trim();
    if (!name) errors[fieldId(i, "fullName")] = "Enter the full name.";
    else if (name.length > MAX_NAME_LENGTH) errors[fieldId(i, "fullName")] = `Keep the name to ${MAX_NAME_LENGTH} characters or fewer.`;

    const dob = p.dateOfBirth;
    const dobError = (message: string) => (errors[fieldId(i, "dateOfBirth")] = message);
    if (!dob) dobError("Enter the date of birth.");
    else if (!isCalendarDate(dob) || dob < "1900-01-01") dobError("Enter a real date of birth.");
    else if (dob > today) dobError("The date of birth can't be in the future.");
    else if (dob > departureDate) dobError("The date of birth can't be after the departure date.");
    else {
      const age = ageOn(dob, departureDate);
      const needed = typeForAge(age);
      if (needed !== types[i]) {
        const ticket = needed === "ADULT" ? "an adult" : needed === "INFANT" ? "an infant" : "a child";
        dobError(`On the departure date this passenger is ${age}, so they need ${ticket} ticket. Check the date, or search again with different passenger numbers.`);
      }
    }

    const document = p.documentNumber.trim().toUpperCase();
    if (!document) errors[fieldId(i, "documentNumber")] = "Enter the passport or ID number.";
    else if (!DOCUMENT_NUMBER.test(document)) errors[fieldId(i, "documentNumber")] = "Use 4 to 20 letters, digits or hyphens.";

    for (const leg of legs) {
      const bags = p.bags[leg.direction];
      if (!bags?.count) continue;
      const weight = Number(bags.weight);
      const limit = leg.cabin.maxWeightKgPerBag;
      if (!bags.weight.trim() || !Number.isFinite(weight) || weight < 0.1 || weight > limit) {
        errors[fieldId(i, `weight-${leg.direction}`)] = `Enter a weight from 0.1 to ${limit} kg for each extra bag.`;
      }
    }
  });
  return errors;
}

/** The body of both POST /flight-bookings/summary and POST /flight-bookings. Prices are never sent. */
export function requestBody(selection: Selection, passengers: PassengerForm[]) {
  const types = passengerTypes(selection.counts);
  return {
    tripType: selection.segments.length === 2 ? "ROUND_TRIP" : "ONE_WAY",
    segments: selection.segments,
    passengers: passengers.map((p, i) => ({
      fullName: p.fullName.trim(),
      dateOfBirth: p.dateOfBirth,
      documentNumber: p.documentNumber.trim().toUpperCase(),
      passengerType: types[i],
      extraBags: selection.segments.flatMap(({ direction }) => {
        const bags = p.bags[direction];
        return bags?.count ? [{ direction, count: bags.count, weightKgPerBag: Number(bags.weight) }] : [];
      }),
    })),
  };
}

/**
 * The backend's priceBooking (booking-rules.ts) on the flights already loaded: per leg one FARE line per
 * passenger type, then one EXTRA_BAG line. Shown as an estimate until POST /summary confirms it; seats are
 * only ever held at the server's price. Null when the legs' currencies differ (the server refuses those).
 */
export function estimatePrice(legs: Leg[], counts: Counts, passengers: PassengerForm[]): Price | null {
  if (new Set(legs.map((leg) => leg.cabin.currency)).size !== 1) return null;
  const lines: PriceLine[] = [];
  for (const { direction, cabin, bagPriceMinor } of legs) {
    const fares: [PassengerType, number, number][] = [
      ["ADULT", cabin.fares.adultMinor, counts.adults],
      ["CHILD", cabin.fares.childMinor, counts.children],
      ["INFANT", cabin.fares.infantMinor, counts.infants],
    ];
    for (const [passengerType, unitMinor, quantity] of fares) {
      if (quantity) lines.push({ kind: "FARE", direction, passengerType, unitMinor, quantity, totalMinor: unitMinor * quantity });
    }
    const bags = passengers.reduce((n, p) => n + (p.bags[direction]?.count ?? 0), 0);
    if (bags > 0 && bagPriceMinor !== null) {
      lines.push({ kind: "EXTRA_BAG", direction, unitMinor: bagPriceMinor, quantity: bags, totalMinor: bagPriceMinor * bags });
    }
  }
  return { currency: legs[0].cabin.currency, lines, totalMinor: lines.reduce((sum, line) => sum + line.totalMinor, 0) };
}

/** The same date in another year; 29 Feb becomes 28 Feb in a non-leap year (ageOn then still agrees). */
function shiftYears(date: string, years: number): string {
  const shifted = `${String(Number(date.slice(0, 4)) + years).padStart(4, "0")}${date.slice(4)}`;
  return isCalendarDate(shifted) ? shifted : `${shifted.slice(0, 4)}-02-28`;
}
const nextDay = (date: string) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Dates of birth that fit a ticket type on the departure date (ageOn + typeForAge), so the picker prevents a wrong age. */
export function birthDateRange(type: PassengerType, departureDate: string, today: string): { min: string; max: string } {
  const latest = departureDate < today ? departureDate : today;
  const cap = (date: string) => (date < latest ? date : latest);
  if (type === "ADULT") return { min: "1900-01-01", max: cap(shiftYears(departureDate, -12)) };
  if (type === "CHILD") return { min: nextDay(shiftYears(departureDate, -12)), max: cap(shiftYears(departureDate, -2)) };
  return { min: nextDay(shiftYears(departureDate, -2)), max: latest };
}

/** Changes only when something the price depends on changes: not for a name or document edit. */
export function priceKey(body: ReturnType<typeof requestBody>): string {
  return JSON.stringify([body.segments, body.passengers.map((p) => [p.passengerType, p.extraBags])]);
}

// The API's messages name raw enums and field paths, so each field gets our own wording (09-components).
const SERVER_MESSAGES: Record<string, string> = {
  fullName: "Check the full name.",
  dateOfBirth: "Check the date of birth. It must fit this ticket type on the departure date.",
  documentNumber: "Use 4 to 20 letters, digits or hyphens.",
  extraBags: "Check the extra bags. They must be within the airline's number and weight limits.",
};

/** `details` from a 400, e.g. "passengers.0.dateOfBirth", as errors keyed by element id. */
export function serverErrors(details: unknown): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!details || typeof details !== "object") return errors;
  for (const key of Object.keys(details)) {
    const match = /^passengers\.(\d+)\.(fullName|dateOfBirth|passengerType|documentNumber|extraBags)\b/.exec(key);
    if (!match) continue;
    const field = match[2] === "passengerType" ? "dateOfBirth" : match[2];
    errors[fieldId(Number(match[1]), field)] = SERVER_MESSAGES[field];
  }
  return errors;
}

export function priceLineLabel(line: PriceLine, roundTrip: boolean): string {
  const what = line.kind === "EXTRA_BAG" ? (line.quantity === 1 ? "extra bag" : "extra bags") : `${TYPE_LABEL[line.passengerType ?? "ADULT"].toLowerCase()} fare`;
  return `${line.quantity} × ${what}${roundTrip ? ` (${DIRECTION_LABEL[line.direction].toLowerCase()})` : ""}`;
}

// ---------- Draft ----------
// 09-components: long forms save drafts. Kept in this tab only (sessionStorage), per user and
// selection, and erased once seats are held. It holds what was typed, never anything about the
// session (ACC-19). Storage can be unavailable or full; the form works without it.

export const draftKey = (userId: string, selection: Selection) => `doomigo:passenger-draft:${userId}:${selectionQuery(selection)}`;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The saved passengers, trimmed to today's bag limits, or empty ones. */
export function readDraft(store: () => Store, key: string, types: PassengerType[], legs: Leg[]): PassengerForm[] {
  const blank = types.map(emptyPassenger);
  try {
    const saved: unknown = JSON.parse(store().getItem(key) ?? "null");
    if (!Array.isArray(saved) || saved.length !== types.length) return blank;
    const text = (value: unknown) => (typeof value === "string" ? value : "");
    return saved.map((raw: Partial<PassengerForm> | null) => {
      const bags: PassengerForm["bags"] = {};
      for (const leg of legs) {
        const kept = raw?.bags?.[leg.direction];
        const count = Math.min(Math.max(0, Math.floor(Number(kept?.count) || 0)), leg.maxBags);
        if (count) bags[leg.direction] = { count, weight: text(kept?.weight) };
      }
      return { fullName: text(raw?.fullName), dateOfBirth: text(raw?.dateOfBirth), documentNumber: text(raw?.documentNumber), bags };
    });
  } catch {
    return blank;
  }
}

export function writeDraft(store: () => Store, key: string, passengers: PassengerForm[] | null): void {
  try {
    if (passengers) store().setItem(key, JSON.stringify(passengers));
    else store().removeItem(key);
  } catch {
    // Private mode or a full store: the draft is a convenience, never a requirement.
  }
}
