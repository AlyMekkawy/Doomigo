// C-12 · Pure logic for My bookings: the API shapes, the URL state, and how rows are worded and ordered (FLT-25, HTL-20).
import type { BookingStatus } from "@/src/lib/status";

export type Group = "UPCOMING" | "PAST" | "CANCELLED";
export type TypeFilter = "all" | "flight" | "hotel";
export type View = { group: Group; type: TypeFilter; page: number };

export const PAGE_SIZE = 10;
/** The API's largest page (SCHEMA §10.4); "all" fetches each kind this many at a time to merge them. */
export const MAX_LIMIT = 100;

export const GROUPS: { id: Group; label: string }[] = [
  { id: "UPCOMING", label: "Upcoming" },
  { id: "PAST", label: "Past" },
  { id: "CANCELLED", label: "Cancelled" },
];
export const TYPES: { value: TypeFilter; label: string }[] = [
  { value: "all", label: "All" },
  { value: "flight", label: "Flights" },
  { value: "hotel", label: "Hotels" },
];

type Price = { currency: string; totalMinor: number };

/** One item of GET /api/flight-bookings. */
export type FlightItem = {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  tripType: "ONE_WAY" | "ROUND_TRIP";
  segments: { direction: "OUTBOUND" | "RETURN"; flight: { flightNumber: string; airline: { name: string }; originAirportId: string; destinationAirportId: string; departure: { local: string } } }[];
  passengers: { fullName: string }[];
  price: Price;
  cancelledAt: string | null;
};

/** One item of GET /api/hotel-bookings. */
export type HotelItem = {
  id: string;
  status: BookingStatus;
  bookingReference: string | null;
  hotel: { id: string; name: string | null };
  rooms: { roomId: string }[];
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  guestCount: number;
  price: Price;
  cancelledAt: string | null;
};

export type Row =
  | { kind: "flight"; item: FlightItem; sortKey: string }
  | { kind: "hotel"; item: HotelItem; sortKey: string };

// The API's own sort keys (SCHEMA FLT-25, HTL-20): Past is ordered by when the trip ended, the rest by when it starts.
const asRow = {
  flight: (group: Group) => (item: FlightItem): Row => ({ kind: "flight", item, sortKey: item.segments[group === "PAST" ? item.segments.length - 1 : 0]?.flight.departure.local ?? "" }),
  hotel: (group: Group) => (item: HotelItem): Row => ({ kind: "hotel", item, sortKey: group === "PAST" ? item.checkOutDate : item.checkInDate }),
};
export const flightRows = (items: FlightItem[], group: Group) => items.map(asRow.flight(group));
export const hotelRows = (items: HotelItem[], group: Group) => items.map(asRow.hotel(group));

/** Same order as the API's own: soonest first for Upcoming, most recent first for Past and Cancelled. */
export function mergeRows(rows: Row[], group: Group): Row[] {
  const key = (r: Row) => (group === "CANCELLED" ? r.item.cancelledAt ?? r.sortKey : r.sortKey);
  const sign = group === "UPCOMING" ? 1 : -1;
  return [...rows].sort((a, b) => sign * key(a).localeCompare(key(b)));
}

export type NextUp = { kind: "flight"; item: FlightItem; segment: FlightItem["segments"][number]; at: string } | { kind: "hotel"; item: HotelItem; at: string };

/**
 * The soonest departure or check-in still ahead. A stay in progress, or a round trip already flown out,
 * is still "Upcoming" to the API, so the first row isn't always the next trip.
 * `now` is a local "YYYY-MM-DDTHH:mm"; a check-in has only a date, so it counts as
 * the end of that day: today's still shows, and a flight the same day comes first.
 */
export function nextUp(rows: Row[], now: string): NextUp | null {
  const starts = rows.flatMap((row): NextUp[] =>
    row.kind === "flight"
      ? row.item.segments.map((segment) => ({ kind: "flight", item: row.item, segment, at: segment.flight.departure.local }))
      : [{ kind: "hotel", item: row.item, at: `${row.item.checkInDate}T23:59` }],
  );
  return starts.filter((s) => s.at >= now).sort((a, b) => a.at.localeCompare(b.at))[0] ?? null;
}

export function parseView(params: Record<string, string | string[] | undefined>): View {
  const { tab, type, page } = params;
  return {
    group: tab === "past" ? "PAST" : tab === "cancelled" ? "CANCELLED" : "UPCOMING",
    type: type === "flight" || type === "hotel" ? type : "all",
    page: typeof page === "string" && /^[1-9]\d{0,5}$/.test(page) ? Number(page) : 1,
  };
}

export function viewHref({ group, type, page }: View): string {
  const query = new URLSearchParams();
  if (group !== "UPCOMING") query.set("tab", group.toLowerCase());
  if (type !== "all") query.set("type", type);
  if (page > 1) query.set("page", String(page));
  const qs = query.toString();
  return qs ? `/bookings?${qs}` : "/bookings";
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const KIND: Record<TypeFilter, string> = { all: "", flight: " flight", hotel: " hotel" };

/** The empty state names the kind when one is picked, so "no cancelled hotels" isn't read as "nothing cancelled". */
export function emptyCopy(group: Group, type: TypeFilter): { title: string; description: string } {
  const k = KIND[type];
  return {
    UPCOMING: { title: `No upcoming${k} bookings`, description: "Flights and stays you book will show up here." },
    PAST: { title: `No past${k} bookings yet`, description: "Trips you've taken will move here after you travel." },
    CANCELLED: { title: `No cancelled${k} bookings`, description: "Bookings you or a provider cancel will show up here." },
  }[group];
}
