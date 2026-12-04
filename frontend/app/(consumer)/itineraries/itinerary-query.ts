// C-06 · The public itinerary search query (GET /api/itineraries/public/search). The URL uses the API's
// own parameter names, so other pages can link here prefilled. Pure: used by the server page and the
// client. Values are normalized when read, so a hand-edited or old link never crashes the page and
// never sends the API a value it would reject (the country and city checks need the reference data,
// so the server page does those). Parameters: q, minDays, maxDays, countryId, cityId, page.

export type ItineraryQuery = {
  q?: string;
  minDays?: number;
  maxDays?: number;
  /** Two-letter country code, uppercase. */
  countryId?: string;
  /** Reference city id, a lowercase slug such as "new_york". */
  cityId?: string;
  page: number;
};

/** GEN-05: 10 per page (the API default). */
export const PAGE_SIZE = 10;
/** Backend bounds: MAX_ITINERARY_DAYS, and the search DTO's keyword and city id lengths. */
export const MAX_DAYS = 60;
export const MAX_KEYWORD = 100;
const MAX_CITY_ID = 100;
/** A larger page number is a typo, not a page; a page past the last one is corrected after the response. */
const MAX_PAGE = 100_000;

export type RawParams = Record<string, string | string[] | undefined>;

/** A repeated parameter counts once: its first value. */
const first = (raw: string | string[] | undefined) => (Array.isArray(raw) ? raw[0] : raw);

/** A whole number from `min` to `max`, or undefined. */
function whole(value: string | undefined, min: number, max: number): number | undefined {
  const text = value?.trim();
  if (!text || !/^\d+$/.test(text)) return undefined;
  const n = Number(text);
  return n >= min && n <= max ? n : undefined;
}

/** At most `max` UTF-16 units (what the API's MaxLength counts), without splitting a character. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  let out = "";
  for (const char of text) {
    if (out.length + char.length > max) break;
    out += char;
  }
  return out;
}

/**
 * The URL's search, normalized:
 * - q: trimmed and cut to 100 characters; blank counts as none.
 * - minDays, maxDays: whole numbers from 1 to 60, anything else dropped; a reversed range is swapped.
 * - countryId: two letters, uppercased; anything else dropped.
 * - cityId: lowercased, up to 100 characters.
 * - page: a whole number from 1, otherwise 1.
 * Unknown parameters are ignored.
 */
export function parseQuery(params: RawParams): ItineraryQuery {
  const q = clip(first(params.q)?.trim() ?? "", MAX_KEYWORD).trim();
  let minDays = whole(first(params.minDays), 1, MAX_DAYS);
  let maxDays = whole(first(params.maxDays), 1, MAX_DAYS);
  if (minDays !== undefined && maxDays !== undefined && minDays > maxDays) [minDays, maxDays] = [maxDays, minDays];
  const countryId = first(params.countryId)?.trim().toUpperCase();
  const cityId = first(params.cityId)?.trim().toLowerCase();
  return {
    q: q || undefined,
    minDays,
    maxDays,
    countryId: countryId && /^[A-Z]{2}$/.test(countryId) ? countryId : undefined,
    cityId: cityId && cityId.length <= MAX_CITY_ID ? cityId : undefined,
    page: whole(first(params.page), 1, MAX_PAGE) ?? 1,
  };
}

/** Query string in a stable order. Page 1 is left out, so the first page has a single URL. */
export function queryString(query: ItineraryQuery): string {
  const params = new URLSearchParams();
  if (query.q) params.set("q", query.q);
  if (query.minDays !== undefined) params.set("minDays", String(query.minDays));
  if (query.maxDays !== undefined) params.set("maxDays", String(query.maxDays));
  if (query.countryId) params.set("countryId", query.countryId);
  if (query.cityId) params.set("cityId", query.cityId);
  if (query.page > 1) params.set("page", String(query.page));
  return params.toString();
}

export function itinerariesHref(query: ItineraryQuery): string {
  const qs = queryString(query);
  return qs ? `/itineraries?${qs}` : "/itineraries";
}

/** The query string of the URL as it arrived, to tell whether it needs rewriting to the canonical one. */
export function rawQueryString(params: RawParams): string {
  const out = new URLSearchParams();
  for (const [name, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) out.append(name, item);
  }
  return out.toString();
}

/** What GET /api/itineraries/public/search receives, always 10 per page. */
export function apiQuery(query: ItineraryQuery): Record<string, string> {
  const out: Record<string, string> = {};
  if (query.q) out.q = query.q;
  if (query.minDays !== undefined) out.minDays = String(query.minDays);
  if (query.maxDays !== undefined) out.maxDays = String(query.maxDays);
  if (query.countryId) out.countryId = query.countryId;
  if (query.cityId) out.cityId = query.cityId;
  out.page = String(query.page);
  out.limit = String(PAGE_SIZE);
  return out;
}

/** Filters, as opposed to the keyword: what "Clear filters" removes. */
export const hasFilters = (query: ItineraryQuery) =>
  query.minDays !== undefined || query.maxDays !== undefined || Boolean(query.countryId) || Boolean(query.cityId);

export const daysLabel = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;

/** The trip length chip: "3–7 days", "At least 3 days", "Up to 7 days", or "3 days" when both match. */
export function daysRangeLabel(min: number | undefined, max: number | undefined): string | null {
  if (min !== undefined && max !== undefined) return min === max ? daysLabel(min) : `${min}–${max} days`;
  if (min !== undefined) return `At least ${daysLabel(min)}`;
  if (max !== undefined) return `Up to ${daysLabel(max)}`;
  return null;
}
