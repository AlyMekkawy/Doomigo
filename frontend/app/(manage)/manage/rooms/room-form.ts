/** Pure helpers for the M-16 room forms (new and edit): prices, and bookable date-range checks. */

import { formatDateRange } from "@/src/lib/format";

/** Backend MAX_AVAILABILITY_RANGE_DAYS: one range covers at most this many nights, both ends included. */
export const MAX_RANGE_NIGHTS = 366;

/** What room prices are saved in: the backend's BOOKING_CURRENCY default. No endpoint returns it, so change both together. */
export const PRICE_CURRENCY = "EGP";

/**
 * "1250", "1,250" or "1250.5" → minor units (125000, 125000, 125050), or null when it isn't a price.
 * Commas only group thousands: "99,50" is refused, not read as 9,950. Assumes two decimals, as EGP has.
 */
export function parsePriceMinor(text: string): number | null {
  const clean = text.replace(/\s/g, "");
  if (!/^(\d{1,9}|\d{1,3}(,\d{3}){1,2})(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.replace(/,/g, "").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** What's wrong with a typed price per night, or undefined when it can be saved. */
export function checkPrice(text: string): string | undefined {
  if (!text.trim()) return "Enter the price per night.";
  const minor = parsePriceMinor(text);
  if (minor === null) return "Enter a price like 1250 or 1250.50.";
  return minor < 1 ? "Enter a price above 0." : undefined;
}

/** Minor units → what parsePriceMinor reads back: 12000 → "120", 12050 → "120.50". */
export function priceText(minor: number): string {
  const cents = minor % 100;
  return cents ? `${Math.floor(minor / 100)}.${String(cents).padStart(2, "0")}` : String(minor / 100);
}

/** Nights in a range whose last night is included: "2026-12-01" to "2026-12-01" is 1 night. */
export function rangeNights(start: string, end: string): number {
  return Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1;
}

const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);

/** A range of any length as pieces the availability endpoints accept (MAX_RANGE_NIGHTS each). */
export function splitRange(start: string, end: string): Array<{ startDate: string; endDate: string }> {
  const out: Array<{ startDate: string; endDate: string }> = [];
  for (let from = start; from <= end; from = addDays(from, MAX_RANGE_NIGHTS)) {
    const to = addDays(from, MAX_RANGE_NIGHTS - 1);
    out.push({ startDate: from, endDate: to < end ? to : end });
  }
  return out;
}

export type DraftRange = { key: number; start: string; end: string };
export type RangeErrors = { start?: string; end?: string };
/** Nights the room already has (open, blocked or booked), both ends included. */
export type TakenRange = { startDate: string; endDate: string };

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

/**
 * What to fix in each range, by key. The form is noValidate, so typed dates skip the inputs' own limits.
 * `taken` are the room's existing nights (edit only): a new range may not share a night with them either.
 */
export function checkRanges(ranges: DraftRange[], today = viewerToday(), taken: TakenRange[] = []): Record<number, RangeErrors> {
  const overlaps = findOverlaps(ranges);
  const out: Record<number, RangeErrors> = {};
  for (const r of ranges) {
    const e: RangeErrors = {};
    const clash = r.start && r.end ? taken.find((t) => t.startDate <= r.end && r.start <= t.endDate) : undefined;
    if (!r.start) e.start = "Choose the first night.";
    else if (r.start < today) e.start = "Choose today or a later date.";
    if (!r.end) e.end = "Choose the last night.";
    else if (r.start && r.end < r.start) e.end = "Choose a last night on or after the first night.";
    else if (r.start && rangeNights(r.start, r.end) > MAX_RANGE_NIGHTS) e.end = `Keep a range to ${MAX_RANGE_NIGHTS} nights or fewer.`;
    else if (overlaps.has(r.key)) e.end = `This range shares nights with range ${overlaps.get(r.key)}. Change the dates so they don't overlap.`;
    else if (clash) e.end = `This room already has ${formatDateRange(clash.startDate, clash.endDate)} set. Choose dates outside it.`;
    if (e.start || e.end) out[r.key] = e;
  }
  return out;
}
