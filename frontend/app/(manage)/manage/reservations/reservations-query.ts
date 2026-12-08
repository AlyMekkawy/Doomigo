import type { BookingStatus } from "@/src/lib/status";

/** M-17 · One row of GET /api/hotels/:id/reservations (HotelReservationRow in hotel-bookings.service.ts). */
export type ReservationRow = {
  id: string;
  bookingReference: string | null;
  status: BookingStatus;
  guest: { id: string; name: string | null };
  guestCount: number;
  rooms: Array<{ roomId: string; roomNumber: string; roomType: string; adults: number; childAges: number[] }>;
  checkInDate: string;
  checkOutDate: string;
  nightCount: number;
  createdAt: string;
  confirmedAt: string | null;
  cancelledAt: string | null;
};

export type ReservationsPage = { items: ReservationRow[]; page: number; limit: number; total: number };

/** The statuses a moderator can see and filter by (MODERATOR_VISIBLE_STATUSES in the backend DTO). */
export const RESERVATION_STATUSES = ["CONFIRMED", "COMPLETED", "CANCELLED"] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

/** GEN-05: ten rows a page. */
export const PAGE_SIZE = 10;

/** The page's filters as they appear in the URL. `arrival` is sent as `checkInDate`. */
export type ReservationsQuery = {
  status?: ReservationStatus;
  arrival?: string;
  from?: string;
  to?: string;
  /** One booking reference, from M-15's booked nights. */
  reference?: string;
  page: number;
};

export type ReservationFilters = Omit<ReservationsQuery, "page">;

type Params = Record<string, string | string[] | undefined>;

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

/** A real calendar date written as YYYY-MM-DD (2026-02-30 is not). */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

const dateParam = (value: string | string[] | undefined) => {
  const text = first(value)?.trim();
  return text && isCalendarDate(text) ? text : undefined;
};

/** Reads the URL. A value the API would reject is dropped, so a hand-edited link still opens. */
export function readReservationsQuery(params: Params): ReservationsQuery {
  const status = first(params.status)?.toUpperCase();
  const page = Number.parseInt(first(params.page) ?? "", 10);
  const from = dateParam(params.from);
  const to = dateParam(params.to);
  const reference = first(params.reference)?.trim().toUpperCase() ?? "";
  return {
    status: RESERVATION_STATUSES.find((s) => s === status),
    arrival: dateParam(params.arrival),
    from,
    to: to && from && to < from ? undefined : to,
    reference: /^[A-Z0-9]{6}$/.test(reference) ? reference : undefined,
    // The backend has no page cap; a skip past 2^53 fails every request instead of redirecting.
    page: page > 1 && Number.isSafeInteger(page * PAGE_SIZE) ? page : 1,
  };
}

export function reservationsHref({ status, arrival, from, to, reference, page }: ReservationsQuery): string {
  const params = new URLSearchParams();
  if (reference) params.set("reference", reference);
  if (status) params.set("status", status);
  if (arrival) params.set("arrival", arrival);
  if (from) params.set("from", from);
  if (to) params.set("to", to);
  if (page > 1) params.set("page", String(page));
  // The bare URL opens on stays from today (page.tsx), so "no filters" needs its own marker.
  return `/manage/reservations?${params.toString() || "view=all"}`;
}

export const hasFilters = (q: ReservationFilters) => Boolean(q.status || q.arrival || q.from || q.to || q.reference);

/** Today as YYYY-MM-DD in a time zone (the hotel's: check-in dates are its local dates). */
export function todayIn(timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  } catch {
    return new Date().toLocaleDateString("en-CA");
  }
}

export const plural = (n: number, one: string, many: string) => `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
