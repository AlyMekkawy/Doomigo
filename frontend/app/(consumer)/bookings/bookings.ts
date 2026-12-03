// C-12 · Pure logic for My bookings: the API shapes, the URL state, and how rows are worded and ordered (FLT-25, HTL-20).
import type { BookingStatus } from "@/src/lib/status";

export type Group = "UPCOMING" | "PAST" | "CANCELLED";
export type TypeFilter = "all" | "flight" | "hotel";
export type View = { group: Group; type: TypeFilter; page: number };

export const PAGE_SIZE = 10;
/** Both lists are fetched whole (up to the API's page limit) to merge them into one: "all" is capped at this many per kind. */
export const MERGE_LIMIT = 100;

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

const asRow = {
  flight: (item: FlightItem): Row => ({ kind: "flight", item, sortKey: item.segments[0]?.flight.departure.local ?? "" }),
  hotel: (item: HotelItem): Row => ({ kind: "hotel", item, sortKey: item.checkInDate }),
};
export const flightRows = (items: FlightItem[]) => items.map(asRow.flight);
export const hotelRows = (items: HotelItem[]) => items.map(asRow.hotel);

/** Same order as the API's own: soonest first for Upcoming, most recent first for Past and Cancelled. */
export function mergeRows(rows: Row[], group: Group): Row[] {
  const key = (r: Row) => (group === "CANCELLED" ? r.item.cancelledAt ?? r.sortKey : r.sortKey);
  const sign = group === "UPCOMING" ? 1 : -1;
  return [...rows].sort((a, b) => sign * key(a).localeCompare(key(b)));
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

export const EMPTY: Record<Group, { title: string; description: string }> = {
  UPCOMING: { title: "No upcoming bookings", description: "Flights and stays you book will show up here." },
  PAST: { title: "No past bookings yet", description: "Trips you've taken will move here after you travel." },
  CANCELLED: { title: "No cancelled bookings", description: "Bookings you or a provider cancel will show up here." },
};
