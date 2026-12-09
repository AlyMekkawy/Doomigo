import { isCalendarDate } from "../../admin-bookings/domain/admin-booking.rules.ts";
import type { BookingStatus } from "../../../lib/status.ts";

/* M-02 · Analytics (BON-01). Types mirror AdminAnalyticsResponse; rules turn the URL into a valid
   GET /api/admin/analytics query and back. */

export type Money = { totalMinor: number; currency: string };
export type AnalyticsProviderType = "AIRLINE" | "HOTEL";

export type ProviderAnalytics = {
  providerId: string;
  providerName: string;
  providerType: AnalyticsProviderType;
  totalBookings: number;
  paidBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  revenue: Money;
};

export type AnalyticsSummary = {
  totalBookings: number;
  paidBookings: number;
  cancelledBookings: number;
  pendingBookings: number;
  totalRevenue: Money;
};

export type AnalyticsResponse = {
  items: ProviderAnalytics[];
  total: number;
  page: number;
  limit: number;
  period: { from: string | null; to: string | null };
  summary: AnalyticsSummary;
};

export type AnalyticsQuery = {
  /** Undefined = open on that side; both undefined = all time. */
  from?: string;
  to?: string;
  type?: AnalyticsProviderType;
  status?: BookingStatus;
  providerId?: string;
  page: number;
};

export const ANALYTICS_PATH = "/manage/analytics";
export const ANALYTICS_PAGE_SIZE = 10;
export const DEFAULT_PERIOD_DAYS = 30;
export const PROVIDER_TYPES: AnalyticsProviderType[] = ["AIRLINE", "HOTEL"];
export const ANALYTICS_STATUSES: BookingStatus[] = ["CONFIRMED", "COMPLETED", "CANCELLED", "PENDING_PAYMENT", "EXPIRED"];

const MONGO_ID = /^[a-f0-9]{24}$/i;
const DAY_MS = 86_400_000;

type Raw = Record<string, string | string[] | undefined>;
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim();

/** "YYYY-MM-DD" in Cairo, the platform's home time zone (as Overview counts its 30 days). */
export const cairoDate = (offsetDays = 0, now = Date.now()) =>
  new Date(now + offsetDays * DAY_MS).toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" });

/**
 * URL search params → a valid query. No `from`/`to` keys at all = the last 30 days; a key that is
 * present but empty means "open on that side", so clearing both dates shows all time.
 */
export function normalizeAnalyticsQuery(raw: Raw, now = Date.now()): AnalyticsQuery {
  const untouched = !("from" in raw) && !("to" in raw);
  const rawFrom = untouched ? cairoDate(1 - DEFAULT_PERIOD_DAYS, now) : first(raw.from);
  const rawTo = untouched ? cairoDate(0, now) : first(raw.to);
  const from = rawFrom && isCalendarDate(rawFrom) ? rawFrom : undefined;
  const to = rawTo && isCalendarDate(rawTo) && (!from || rawTo >= from) ? rawTo : undefined;
  const type = first(raw.type)?.toUpperCase() as AnalyticsProviderType | undefined;
  const status = first(raw.status)?.toUpperCase() as BookingStatus | undefined;
  const providerId = first(raw.providerId);
  const page = Number(first(raw.page));
  return {
    from,
    to,
    type: type && PROVIDER_TYPES.includes(type) ? type : undefined,
    status: status && ANALYTICS_STATUSES.includes(status) ? status : undefined,
    providerId: providerId && MONGO_ID.test(providerId) ? providerId : undefined,
    page: Number.isInteger(page) && page >= 1 ? page : 1,
  };
}

/** The page's URL for a query. Dates are always written (even empty) so "all time" survives a reload. */
export function buildAnalyticsHref(q: AnalyticsQuery): string {
  const params = new URLSearchParams({ from: q.from ?? "", to: q.to ?? "" });
  if (q.type) params.set("type", q.type.toLowerCase());
  if (q.status) params.set("status", q.status.toLowerCase());
  if (q.providerId) params.set("providerId", q.providerId);
  if (q.page > 1) params.set("page", String(q.page));
  return `${ANALYTICS_PATH}?${params}`;
}

export const hasAnalyticsFilters = (q: AnalyticsQuery) => Boolean(q.type || q.status || q.providerId);

/** Whole-number share for tile notes: 0 when there is nothing to divide. */
export const percentOf = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

/** Bar width (0–100) of a part against its whole (a provider's share of all revenue kept); non-zero never drops below 1. */
export function barWidth(value: number, whole: number): number {
  if (whole <= 0 || value <= 0) return 0;
  return Math.min(100, Math.max(1, Math.round((value / whole) * 100)));
}

/** Expired holds: counted in totalBookings but in none of paid, pending or cancelled (the API has no field for them). */
export const expiredOf = (c: Pick<AnalyticsSummary, "totalBookings" | "paidBookings" | "pendingBookings" | "cancelledBookings">) =>
  Math.max(0, c.totalBookings - c.paidBookings - c.pendingBookings - c.cancelledBookings);

/** The header's period phrase: "from 1 Oct 2026 to 31 Oct 2026", "since …", "up to …" or "across all time". */
export function periodPhrase({ from, to }: Pick<AnalyticsQuery, "from" | "to">, format: (date: string) => string): string {
  if (from && to) return `from ${format(from)} to ${format(to)}`;
  if (from) return `since ${format(from)}`;
  if (to) return `up to ${format(to)}`;
  return "across all time";
}
