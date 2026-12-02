/** Pure helpers for the M-16 room form: price parsing and bookable date-range checks. */

/** Backend MAX_AVAILABILITY_RANGE_DAYS: one range covers at most this many nights, both ends included. */
export const MAX_RANGE_NIGHTS = 366;

/**
 * "1250", "1,250" or "1250.5" → minor units (125000, 125000, 125050), or null when it isn't a price.
 * Assumes a currency with two decimals: the booking currency isn't exposed to the frontend, and both
 * candidates (EGP and USD) use two.
 */
export function parsePriceMinor(text: string): number | null {
  const clean = text.replace(/[\s,]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Nights in a range whose last night is included: "2026-12-01" to "2026-12-01" is 1 night. */
export function rangeNights(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

export type DraftRange = { key: number; start: string; end: string };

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
