/** Pure helpers for the M-16 room form: price parsing and bookable date-range checks. */

/** Backend MAX_AVAILABILITY_RANGE_DAYS: one range covers at most this many nights, both ends included. */
export const MAX_RANGE_NIGHTS = 366;

/** What room prices are saved in: the backend's BOOKING_CURRENCY default. No endpoint returns it, so change both together. */
export const PRICE_CURRENCY = "USD";

/**
 * "1250", "1,250" or "1250.5" → minor units (125000, 125000, 125050), or null when it isn't a price.
 * Commas only group thousands: "99,50" is refused, not read as 9,950. Assumes two decimals, as USD has.
 */
export function parsePriceMinor(text: string): number | null {
  const clean = text.replace(/\s/g, "");
  if (!/^(\d{1,9}|\d{1,3}(,\d{3}){1,2})(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.replace(/,/g, "").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Nights in a range whose last night is included: "2026-12-01" to "2026-12-01" is 1 night. */
export function rangeNights(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

export type DraftRange = { key: number; start: string; end: string };
export type RangeErrors = { start?: string; end?: string };

/**
 * For each complete range that shares a night with an earlier one, the 1-based position of that earlier
 * range. Ends are included, so 1–5 and 5–8 overlap on the 5th.
 */
export function findOverlaps(ranges: DraftRange[]): Map<number, number> {
  const out = new Map<number, number>();
  ranges.forEach((b, j) => {
    if (!b.start || !b.end) return;
    const i = ranges.findIndex((a, k) => k < j && a.start && a.end && a.start <= b.end && b.start <= a.end);
    if (i >= 0) out.set(b.key, i + 1);
  });
  return out;
}

/** Today in the viewer's calendar, like DateRangePicker. The backend checks the hotel's own time zone. */
const viewerToday = () => new Date().toLocaleDateString("en-CA");

/** What to fix in each range, by key. The form is noValidate, so typed dates skip the inputs' own limits. */
export function checkRanges(ranges: DraftRange[], today = viewerToday()): Record<number, RangeErrors> {
  const overlaps = findOverlaps(ranges);
  const out: Record<number, RangeErrors> = {};
  for (const r of ranges) {
    const e: RangeErrors = {};
    if (!r.start) e.start = "Choose the first night.";
    else if (r.start < today) e.start = "Choose today or a later date.";
    if (!r.end) e.end = "Choose the last night.";
    else if (r.start && r.end < r.start) e.end = "Choose a last night on or after the first night.";
    else if (r.start && rangeNights(r.start, r.end) > MAX_RANGE_NIGHTS) e.end = `Keep a range to ${MAX_RANGE_NIGHTS} nights or fewer.`;
    else if (overlaps.has(r.key)) e.end = `This range shares nights with range ${overlaps.get(r.key)}. Change the dates so they don't overlap.`;
    if (e.start || e.end) out[r.key] = e;
  }
  return out;
}
