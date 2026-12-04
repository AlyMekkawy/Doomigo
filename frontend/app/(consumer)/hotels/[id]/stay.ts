/*
 * C-05 · Hotel details: API shapes and pure helpers (no React), shared by the server page and the
 * client components. Field names are the API's (GET /hotels/:id, /rooms/available, /reviews).
 */
import type { Role } from "@/src/config/navigation";

// ---------- API shapes ----------

export type Page<T> = { items: T[]; page: number; limit: number; total: number };

export type HotelImage = { id: string; url: string };

/** Hotel tiers are stored as days × 24 with no fee (HTL-10); the rule is SCHEMA §0.4. */
export type CancellationTier = { minHoursBefore: number; refundPercent: number; flatFeeMinor: number };
export type CancellationPolicy = { refundable: boolean; tiers: CancellationTier[]; description?: string };

/** One free room for the stay (HTL-15); prices are in minor units of `currency`. */
export type Room = {
  id: string;
  roomNumber: string;
  roomType: string;
  bedCount?: number;
  bedConfiguration?: string;
  maxOccupancy: number;
  amenities: string[];
  currency: string;
  pricePerNightMinor: number;
  nightCount: number;
  totalMinor: number;
};

export type ReviewReply = { id: string; text: string; createdAt: string };

export type Review = {
  id: string;
  rating: number;
  /** null when the guest only gave a rating. */
  text: string | null;
  authorName: string;
  createdAt: string;
  editedAt: string | null;
  replies: ReviewReply[];
  /** GEN-10: only on a hidden review shown to its own author (or an admin). */
  isHidden: boolean;
};

export type Hotel = {
  id: string;
  name: string;
  address: string;
  cityId: string;
  countryCode: string | null;
  description?: string;
  starRating?: number;
  amenities: string[];
  images: HotelImage[];
  timeZone: string;
  checkInTime: string;
  checkOutTime: string;
  avgRating: number;
  reviewCount: number;
  houseRules?: string;
  cancellationPolicy: CancellationPolicy | null;
  reviews: Page<Review>;
  /** null without stay dates. */
  availableRooms: Page<Room> | null;
};

/** Who is looking: null for guests. Only travelers book and save (the API enforces it too). */
export type Viewer = { role: Role; emailVerified: boolean } | null;

// ---------- Limits (backend business.constants) ----------

export const PAGE_SIZE = 10;
/** The largest page a list endpoint returns (GEN-05): used to look chosen rooms and saved hotels up in one read. */
export const MAX_PAGE_LIMIT = 100;
export const MAX_ROOMS = 9;
/** How long Reserve holds the rooms (HOTEL_HOLD_MINUTES). */
export const HOLD_MINUTES = 10;
export const MAX_GUESTS = 36;
export const MAX_CHILD_AGE = 17;
export const DEFAULT_GUESTS = 2;

// ---------- The stay in the URL ----------

export type Dates = { start: string; end: string };

/** A chosen room and its guests. A child whose age isn't chosen yet is null. */
export type Pick = { roomId: string; adults: number; childAges: (number | null)[] };

/**
 * C-04's names (checkInDate, checkOutDate, guests, rooms) plus one `room` per chosen room:
 * `<roomId>.<adults>[.<age or x>…]`, e.g. `room=6650…a1.2.7.x` (2 adults, a 7-year-old, an age to choose).
 */
export type StayQuery = { checkInDate?: string; checkOutDate?: string; guests?: string; rooms?: string; picks: Pick[] };

type RawParams = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => {
  const text = (Array.isArray(value) ? value[0] : value)?.trim();
  return text ? text : undefined;
};

const PICK = /^([a-f0-9]{24})\.(\d{1,2})((?:\.(?:\d{1,2}|x))*)$/i;

/** One `room` value, or null when it is malformed (a hand-edited link): never trusted beyond its shape. */
export function parsePick(value: string): Pick | null {
  const match = PICK.exec(value.trim());
  if (!match) return null;
  const adults = Number(match[2]);
  if (adults > MAX_GUESTS) return null; // 0 is fine: HTL-16 needs one adult per reservation, not per room
  const childAges: (number | null)[] = [];
  for (const part of match[3].split(".").slice(1)) {
    if (part.toLowerCase() === "x") childAges.push(null);
    else if (Number(part) <= MAX_CHILD_AGE) childAges.push(Number(part));
    else return null;
  }
  return { roomId: match[1].toLowerCase(), adults, childAges };
}

export const pickParam = (pick: Pick) => [pick.roomId, pick.adults, ...pick.childAges.map((age) => (age === null ? "x" : age))].join(".");

export function parseStay(params: RawParams): StayQuery {
  const rawPicks = params.room === undefined ? [] : Array.isArray(params.room) ? params.room : [params.room];
  const picks: Pick[] = [];
  for (const raw of rawPicks) {
    const pick = parsePick(raw);
    if (pick && !picks.some((p) => p.roomId === pick.roomId) && picks.length < MAX_ROOMS) picks.push(pick);
  }
  return {
    checkInDate: first(params.checkInDate),
    checkOutDate: first(params.checkOutDate),
    guests: first(params.guests),
    rooms: first(params.rooms),
    picks,
  };
}

/** This page's URL for a stay: what reload, sharing and the sign-in return land on. */
export function stayHref(hotelId: string, stay: { dates: Dates | null; guests?: string; rooms?: string; picks: Pick[] }): string {
  const params = new URLSearchParams();
  if (stay.dates) {
    params.set("checkInDate", stay.dates.start);
    params.set("checkOutDate", stay.dates.end);
  }
  if (stay.guests) params.set("guests", stay.guests);
  if (stay.rooms) params.set("rooms", stay.rooms);
  for (const pick of stay.picks) params.append("room", pickParam(pick));
  const query = params.toString();
  return `/hotels/${hotelId}${query ? `?${query}` : ""}`;
}

export const signInHref = (next: string) => `/sign-in?next=${encodeURIComponent(next)}`;

// ---------- Dates ----------

/** Today in the viewer's calendar as "YYYY-MM-DD" (en-CA formats dates that way). */
export const today = () => new Date().toLocaleDateString("en-CA");

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** A range the API can price: real-looking dates, check-in today or later, check-out after it. */
export const isStayRange = (dates: Dates) =>
  DATE.test(dates.start) && DATE.test(dates.end) && dates.start >= today() && dates.end > dates.start;

export function nightsBetween(dates: Dates): number {
  const ms = Date.parse(`${dates.end}T00:00:00Z`) - Date.parse(`${dates.start}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 86_400_000)) : 0;
}

export type DateErrors = { start?: string; end?: string };

/** VALIDATION_FAILED details on the stay dates as messages that say what to do (01-brand-voice). */
export function dateErrorsFrom(details: Record<string, string>, dates: Dates): DateErrors {
  const errors: DateErrors = {};
  // A real date the API refuses is past in the hotel's time zone, which can be ahead of the visitor's.
  if (details.checkInDate) errors.start = DATE.test(dates.start) ? "Choose a later check-in date" : "Choose a check-in date";
  if (details.checkOutDate) errors.end = DATE.test(dates.end) && dates.end <= dates.start ? "Choose a check-out date after check-in" : "Choose a check-out date";
  return errors;
}

// ---------- Guests ----------

export const toInt = (value: string | undefined, fallback: number) => {
  const n = Number(value);
  return Number.isInteger(n) ? n : fallback;
};

export const searchGuests = (guests: string | undefined) => Math.min(MAX_GUESTS, Math.max(1, toInt(guests, DEFAULT_GUESTS)));

/**
 * The search's guests spread across rooms: one adult in each, then the rest dealt round-robin up to
 * each room's maximum. Rooms keep 1 adult even when there are fewer guests than rooms.
 */
export function spreadAdults(total: number, capacities: number[]): number[] {
  const counts = capacities.map(() => 1);
  let left = total - counts.length;
  while (left > 0) {
    let placed = false;
    for (let i = 0; i < counts.length && left > 0; i++) {
      if (counts[i] < capacities[i]) {
        counts[i]++;
        left--;
        placed = true;
      }
    }
    if (!placed) break;
  }
  return counts;
}

/**
 * Free rooms a traveler can't tell apart (same type, beds, size, price and amenities) as one group,
 * in the API's order. The page offers a count per group and books the group's rooms by id.
 */
export function groupRooms(rooms: Room[]): Room[][] {
  const groups = new Map<string, Room[]>();
  for (const room of rooms) {
    const key = [room.roomType, room.bedConfiguration ?? room.bedCount ?? "", room.maxOccupancy, room.currency, room.pricePerNightMinor, room.totalMinor, [...room.amenities].sort().join(",")].join("|");
    groups.set(key, [...(groups.get(key) ?? []), room]);
  }
  return [...groups.values()];
}

// ---------- Labels ----------

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const nightsLabel = (n: number) => plural(n, "night");
export const roomsLabel = (n: number) => plural(n, "room");

export function guestsLabel(adults: number, children: number): string {
  return children ? `${plural(adults, "adult")}, ${plural(children, "child", "children")}` : plural(adults, "adult");
}

const sentence = (text: string) => {
  const words = text.replace(/[_-]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** "DOUBLE" → "Double room", "SUITE" → "Suite": the API's own type, never a made-up name. */
export function roomTypeLabel(type: string): string {
  const label = sentence(type);
  return /\b(room|suite|studio|apartment|villa|dorm|dormitory)\b/i.test(label) ? label : `${label} room`;
}

/** "wifi" → "Wifi", "free_parking" → "Free parking". */
export const amenityLabel = sentence;

export const ageLabel = (age: number) => (age === 0 ? "Under 1" : plural(age, "year"));

export const AGE_OPTIONS = Array.from({ length: MAX_CHILD_AGE + 1 }, (_, age) => ({ value: String(age), label: ageLabel(age) }));

const span = (hours: number) => (hours % 24 === 0 ? plural(hours / 24, "day") : plural(hours, "hour"));

/**
 * The cancellation tiers as lines (SCHEMA §0.4: the tier with the largest threshold not above the
 * hours left applies; below every threshold the refund is 0). `fee` formats a flat fee, which hotel
 * tiers never have today.
 */
export function policyLines(policy: CancellationPolicy, fee: (minor: number) => string | null): string[] {
  if (!policy.refundable || policy.tiers.length === 0) return ["No refund if you cancel."];
  const tiers = [...policy.tiers].sort((a, b) => b.minHoursBefore - a.minHoursBefore);
  const lines = tiers.map((tier, i) => {
    const when =
      tier.minHoursBefore > 0 ? `${span(tier.minHoursBefore)} or more before check-in` : i > 0 ? `Less than ${span(tiers[i - 1].minHoursBefore)} before check-in` : "Any time before check-in";
    const refund = tier.refundPercent >= 100 ? "full refund" : tier.refundPercent <= 0 ? "no refund" : `${tier.refundPercent}% refund`;
    const minus = tier.flatFeeMinor > 0 && tier.refundPercent > 0 ? fee(tier.flatFeeMinor) : null;
    return `${when}: ${refund}${minus ? `, minus ${minus}` : ""}`;
  });
  const last = tiers[tiers.length - 1];
  if (last.minHoursBefore > 0) lines.push(`Less than ${span(last.minHoursBefore)} before check-in: no refund`);
  return lines;
}
