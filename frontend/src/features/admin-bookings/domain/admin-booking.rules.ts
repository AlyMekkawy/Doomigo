import { formatDate, formatDateRange, formatLocalTime } from "../../../lib/format.ts";
import type {
  AdminBookingRow,
  AdminBookingType,
  BookingStatus,
  CabinClass,
  CancelledBy,
  ListAdminBookingsQuery,
  PassengerType,
  RefundStatus,
  TripDirection,
} from "./admin-booking.types.ts";

export const ADMIN_BOOKINGS_PATH = "/manage/bookings";
export const BOOKINGS_PAGE_SIZE = 10;
/** The backend refuses page × limit above MAX_ADMIN_BOOKINGS_WINDOW (10 000). */
export const MAX_BOOKINGS_PAGE = 10_000 / BOOKINGS_PAGE_SIZE;

export const BOOKING_STATUSES: BookingStatus[] = ["PENDING_PAYMENT", "CONFIRMED", "COMPLETED", "CANCELLED", "EXPIRED"];
const TYPES: AdminBookingType[] = ["FLIGHT", "HOTEL"];

export const TYPE_LABELS: Record<AdminBookingType, string> = { FLIGHT: "Flight", HOTEL: "Hotel" };
export const DIRECTION_LABELS: Record<TripDirection, string> = { OUTBOUND: "Outbound", RETURN: "Return" };
export const PASSENGER_LABELS: Record<PassengerType, string> = { ADULT: "Adult", CHILD: "Child", INFANT: "Infant" };
export const CABIN_LABELS: Record<CabinClass, string> = {
  ECONOMY: "Economy",
  PREMIUM_ECONOMY: "Premium economy",
  BUSINESS: "Business",
  FIRST: "First",
};
export const CANCELLED_BY_LABELS: Record<CancelledBy, string> = {
  USER: "The traveler",
  AIRLINE: "The airline",
  HOTEL: "The hotel",
  ADMIN: "An administrator",
  SYSTEM: "Doomigo (automatic)",
};
export const REFUND_LABELS: Record<RefundStatus, { label: string; tone: "warning" | "success" | "danger" }> = {
  PENDING: { label: "Refund pending", tone: "warning" },
  REFUNDED: { label: "Refunded", tone: "success" },
  FAILED: { label: "Refund failed", tone: "danger" },
};

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A real date in YYYY-MM-DD (not 2026-02-30). */
export function isCalendarDate(value: string): boolean {
  const m = CALENDAR_DATE.exec(value);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  if (mo < 1 || mo > 12) return false;
  return d >= 1 && d <= new Date(Date.UTC(y, mo, 0)).getUTCDate();
}

export type RawAdminBookingsSearchParams = {
  type?: string | string[];
  status?: string | string[];
  from?: string | string[];
  to?: string | string[];
  page?: string | string[] | number;
};

function first(value: string | string[] | number | undefined): string | undefined {
  if (typeof value === "number") return String(value);
  return Array.isArray(value) ? value[0] : value;
}

/** URL search params → a valid GET /api/admin/bookings query. Unknown or impossible values are dropped. */
export function normalizeAdminBookingsQuery(raw: RawAdminBookingsSearchParams = {}): ListAdminBookingsQuery {
  const rawType = first(raw.type)?.trim().toUpperCase();
  const type = TYPES.includes(rawType as AdminBookingType) ? (rawType as AdminBookingType) : undefined;
  const rawStatus = first(raw.status)?.trim().toUpperCase();
  const status = BOOKING_STATUSES.includes(rawStatus as BookingStatus) ? (rawStatus as BookingStatus) : undefined;
  const rawFrom = first(raw.from)?.trim();
  const from = rawFrom && isCalendarDate(rawFrom) ? rawFrom : undefined;
  const rawTo = first(raw.to)?.trim();
  const to = rawTo && isCalendarDate(rawTo) && (!from || rawTo >= from) ? rawTo : undefined;
  const page = Number(first(raw.page)?.trim());
  return {
    page: Number.isInteger(page) && page >= 1 ? Math.min(page, MAX_BOOKINGS_PAGE) : 1,
    limit: BOOKINGS_PAGE_SIZE,
    type,
    status,
    from,
    to,
  };
}

/** The page's URL for a query. Defaults are left out; parsing it gives the query back. */
export function buildAdminBookingsHref(query: ListAdminBookingsQuery): string {
  const params = new URLSearchParams();
  if (query.type) params.set("type", query.type.toLowerCase());
  if (query.status) params.set("status", query.status.toLowerCase());
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.page > 1) params.set("page", String(query.page));
  const qs = params.toString();
  return qs ? `${ADMIN_BOOKINGS_PATH}?${qs}` : ADMIN_BOOKINGS_PATH;
}

// The type is a tab, not a filter: Clear filters keeps it.
export const hasBookingFilters = (q: ListAdminBookingsQuery) => Boolean(q.status || q.from || q.to);

export function lastBookingsPage(total: number, limit: number): number {
  return Math.min(MAX_BOOKINGS_PAGE, Math.max(1, Math.ceil(total / limit)));
}

export type DateFilterDraft = { start: string; end: string };
export type DateFilterErrors = { start?: string; end?: string };

/** Same checks as ListAdminBookingsQueryDto: real dates, and the end not before the start. */
export function validateDateFilter(draft: DateFilterDraft): DateFilterErrors {
  const errors: DateFilterErrors = {};
  if (draft.start && !isCalendarDate(draft.start)) errors.start = "Enter a real date.";
  if (draft.end && !isCalendarDate(draft.end)) errors.end = "Enter a real date.";
  if (!errors.start && !errors.end && draft.start && draft.end && draft.end < draft.start) {
    errors.end = "Choose an end date on or after the start date.";
  }
  return errors;
}

/** Flight: "Thu 12 Mar 2026 · 07:30 → 11:45" in airport local time (GEN-06). Hotel: "12–15 Mar 2026". */
export function travelDates(row: Pick<AdminBookingRow, "type" | "travelStart" | "travelEnd" | "travelStartLocal" | "travelEndLocal">): string {
  if (row.type === "HOTEL") return formatDateRange(row.travelStart, row.travelEnd);
  if (!row.travelStartLocal || !row.travelEndLocal) return formatDate(row.travelStart, "UTC");
  const sameDay = row.travelStartLocal.slice(0, 10) === row.travelEndLocal.slice(0, 10);
  const start = `${formatDate(row.travelStartLocal)} · ${formatLocalTime(row.travelStartLocal)}`;
  const end = sameDay ? formatLocalTime(row.travelEndLocal) : `${formatDate(row.travelEndLocal)} · ${formatLocalTime(row.travelEndLocal)}`;
  return `${start} → ${end}`;
}

/** Airline or hotel names, joined; "—" when none were recorded. */
export function providerNames(row: Pick<AdminBookingRow, "providers">): string {
  const names = [...new Set(row.providers.map((p) => p.name))];
  return names.length ? names.join(", ") : "—";
}

/** "Fare · Outbound · Adult" for a flight price line. */
export function priceLineLabel(line: { kind: string; direction?: string; passengerType?: string }): string {
  const parts = [line.kind === "EXTRA_BAG" ? "Extra bags" : "Fare"];
  if (line.direction && line.direction in DIRECTION_LABELS) parts.push(DIRECTION_LABELS[line.direction as TripDirection]);
  if (line.passengerType && line.passengerType in PASSENGER_LABELS) parts.push(PASSENGER_LABELS[line.passengerType as PassengerType]);
  return parts.join(" · ");
}
