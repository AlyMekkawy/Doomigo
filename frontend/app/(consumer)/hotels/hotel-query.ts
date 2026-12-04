// C-04 · The hotel search query. The URL uses the API's own parameter names (GET /api/hotels/search),
// so the itinerary planner (W-01, ITN-25) can link here prefilled. Pure: used by the server page and
// the client. Values stay strings, exactly as in the URL: a hand-edited bad value reaches the API and
// comes back as a field error instead of being silently changed.

export const PARAMS = [
  "cityId",
  "countryCode",
  "checkInDate",
  "checkOutDate",
  "guests",
  "rooms",
  "minPriceMinor",
  "maxPriceMinor",
  "minRating",
  "sortBy",
  "sortOrder",
  "page",
  // The trip the planner (W-01, ITN-25) opened this search from: page context only, never sent to the API.
  "tripId",
] as const;

export type Param = (typeof PARAMS)[number];
export type HotelQuery = Partial<Record<Param, string>>;

/** Shown in the form when the URL has none. The API's own default for rooms is also 1. */
export const DEFAULT_GUESTS = 2;
export const DEFAULT_ROOMS = 1;
/** Backend bounds (business.constants.ts: MAX_GUESTS_PER_SEARCH, MAX_ROOMS_PER_RESERVATION, MAX_AMOUNT_MINOR). */
export const MAX_GUESTS = 36;
export const MAX_ROOMS = 9;
export const MAX_AMOUNT_MINOR = 1_000_000_000_000;
/** GEN-05: 10 results per page (the API default). */
export const PAGE_SIZE = 10;

/** The known parameters from Next's searchParams; blanks are dropped. */
export function parseQuery(params: Record<string, string | string[] | undefined>): HotelQuery {
  const query: HotelQuery = {};
  for (const name of PARAMS) {
    const raw = params[name];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (value) query[name] = value;
  }
  return query;
}

/** Query string in a stable order. `page` 1 is left out, so page one has a single URL. */
export function queryString(query: HotelQuery): string {
  const params = new URLSearchParams();
  for (const name of PARAMS) {
    const value = query[name];
    if (value && !(name === "page" && value === "1")) params.set(name, value);
  }
  return params.toString();
}

export function hotelsHref(query: HotelQuery): string {
  const qs = queryString(query);
  return qs ? `/hotels?${qs}` : "/hotels";
}

/** A search runs only with a location and both dates; otherwise the page waits for the form. */
export function isSearchable(query: HotelQuery): boolean {
  return Boolean((query.cityId || query.countryCode) && query.checkInDate && query.checkOutDate);
}

/** What GET /api/hotels/search receives: the URL's values plus the form's defaults. */
export function apiQuery(query: HotelQuery): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of PARAMS) {
    const value = query[name];
    if (value && name !== "tripId") out[name] = value; // the API rejects unknown parameters
  }
  out.guests ??= String(DEFAULT_GUESTS);
  out.rooms ??= String(DEFAULT_ROOMS);
  out.limit = String(PAGE_SIZE);
  return out;
}

/** Whole number from a URL value, or the fallback. */
export function toInt(value: string | undefined, fallback: number): number {
  return value && /^\d+$/.test(value) ? Number(value) : fallback;
}

/** A currency's minor-unit digits, the same rule as formatMoney (2 for EGP and USD; 2 when unknown). */
export function fractionDigits(currency: string | undefined): number {
  if (!currency) return 2;
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

export const toMinor = (amount: number, digits: number) => Math.round(amount * 10 ** digits);
export const fromMinor = (minor: number, digits: number) => minor / 10 ** digits;

/** Nights between two YYYY-MM-DD dates (0 when either is missing or invalid). */
export function nightsBetween(checkIn: string | undefined, checkOut: string | undefined): number {
  if (!checkIn || !checkOut) return 0;
  const nights = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(nights) && nights > 0 ? nights : 0;
}

/** Today as YYYY-MM-DD in the visitor's zone (as DateRangePicker blocks past dates). */
export const today = () => new Date().toLocaleDateString("en-CA");
