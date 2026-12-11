/** Pure helpers for M-13 policies: number parsing, the tier checks and the refund preview. */

/** What extra-bag prices are saved in: the backend's BOOKING_CURRENCY default. No endpoint returns it, so change both together. */
export const PRICE_CURRENCY = "EGP";
/** Backend MAX_FREE_BAGS: the most extra bags per passenger (FLT-08). */
export const MAX_EXTRA_BAGS = 10;
/** Backend MAX_CANCELLATION_TIERS and the airline DTO's day limit (FLT-09). The hotel DTO sets neither. */
export const AIRLINE_MAX_TIERS = 20;
export const AIRLINE_MAX_DAYS = 3650;

/**
 * "1250", "1,250" or "1250.5" → minor units (125000, 125000, 125050), or null when it isn't a price.
 * Commas only group thousands: "99,50" is refused, not read as 9,950. Assumes two decimals, as EGP has.
 * The same rule as the room price (M-16).
 */
export function parsePriceMinor(text: string): number | null {
  const clean = text.replace(/\s/g, "");
  if (!/^(\d{1,9}|\d{1,3}(,\d{3}){1,2})(\.\d{1,2})?$/.test(clean)) return null;
  const [whole, fraction = ""] = clean.replace(/,/g, "").split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

/** Minor units back to the text a moderator would type: 5000 → "50", 5050 → "50.50". */
export function priceText(minor: number): string {
  const whole = Math.floor(minor / 100);
  const cents = minor % 100;
  return cents ? `${whole}.${String(cents).padStart(2, "0")}` : String(whole);
}

export function checkPrice(text: string): string | undefined {
  if (!text.trim()) return "Enter the price of one extra bag.";
  const minor = parsePriceMinor(text);
  if (minor === null) return "Enter a price like 25 or 25.50.";
  if (minor <= 0) return "The price must be more than 0.";
  return undefined;
}

/** A whole number written with digits only, or null. */
export function parseWhole(text: string): number | null {
  const clean = text.trim();
  return /^\d{1,6}$/.test(clean) ? Number(clean) : null;
}

export function checkWhole(text: string, { label, min, max }: { label: string; min: number; max: number }): string | undefined {
  if (!text.trim()) return `Enter ${label}.`;
  const value = parseWhole(text);
  if (value === null || value < min || value > max) return `Enter a whole number from ${min} to ${max}.`;
  return undefined;
}

/** One editable tier. `key` keeps React rows stable while tiers are added and removed. */
export type DraftTier = { key: number; days: string; refund: string };
export type TierErrors = { days?: string; refund?: string };
export type Tier = { days: number; refundPercent: number };

let nextKey = 1;
export const newTier = (days = "", refund = ""): DraftTier => ({ key: nextKey++, days, refund });
export const toDrafts = (tiers: Tier[]): DraftTier[] => tiers.map((t) => newTier(String(t.days), String(t.refundPercent)));

/** Per-row errors, keyed by `key`. Duplicate thresholds name the row that already uses them. */
export function checkTiers(rows: DraftTier[], maxDays?: number): Record<number, TierErrors> {
  const out: Record<number, TierErrors> = {};
  const seen = new Map<number, number>();
  rows.forEach((row, index) => {
    const errors: TierErrors = {};
    const days = parseWhole(row.days);
    if (!row.days.trim()) errors.days = "Enter the number of days.";
    else if (days === null) errors.days = "Enter a whole number of days, like 7.";
    else if (maxDays !== undefined && days > maxDays) errors.days = `Enter at most ${maxDays.toLocaleString("en")} days.`;
    else if (seen.has(days)) errors.days = `Tier ${seen.get(days)} already uses ${days} ${days === 1 ? "day" : "days"}. Each tier needs a different number.`;
    else seen.set(days, index + 1);
    errors.refund = checkWhole(row.refund, { label: "the refund percentage", min: 0, max: 100 });
    if (errors.days || errors.refund) out[row.key] = errors;
  });
  return out;
}

/** The rows as numbers; only call after checkTiers found nothing. */
export const toTiers = (rows: DraftTier[]): Tier[] => rows.map((r) => ({ days: Number(r.days.trim()), refundPercent: Number(r.refund.trim()) }));

/**
 * A 400's details (`cancellationTiers.1.refundPercent`) moved onto the rows they belong to, in this
 * page's words: the backend's own messages name API fields. The checks above match the backend's,
 * so this only shows when the two disagree.
 */
export function serverTierErrors(
  details: Record<string, string>,
  rows: DraftTier[],
  { dayField, maxDays, maxTiers }: { dayField: string; maxDays?: number; maxTiers?: number },
): { rows: Record<number, TierErrors>; list?: string } {
  const out: Record<number, TierErrors> = {};
  let list: string | undefined;
  for (const [key, message] of Object.entries(details)) {
    const match = /^cancellationTiers\.(\d+)\.(\w+)$/.exec(key);
    const row = match ? rows[Number(match[1])] : undefined;
    if (row && match) {
      const text =
        match[2] === dayField
          ? { days: maxDays === undefined ? "Enter a whole number of days, 0 or more." : `Enter a whole number of days from 0 to ${maxDays.toLocaleString("en")}.` }
          : { refund: "Enter a whole number from 0 to 100." };
      out[row.key] = { ...out[row.key], ...text };
    } else if (key.startsWith("cancellationTiers")) {
      list = /different/i.test(message)
        ? "Each tier needs a different number of days."
        : /at most/i.test(message) && maxTiers !== undefined
          ? `Keep at most ${maxTiers} tiers.`
          : "Check the tiers and try again.";
    }
  }
  return { rows: out, list };
}

const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const refund = (percent: number) => (percent === 0 ? "no refund" : `${percent}% refund`);

/**
 * The refund rule in words, as the backend applies it: the tier with the highest threshold not above
 * the days left applies; with no tier, no refund. "7 days or more before departure: 100% refund", …
 */
export function describeTiers(tiers: Tier[], event: "departure" | "check-in"): string[] {
  if (tiers.length === 0) return ["No tiers: cancellations get no refund."];
  const sorted = [...tiers].sort((a, b) => b.days - a.days);
  const lines = sorted.map((tier, i) => {
    const upper = i === 0 ? null : sorted[i - 1].days - 1;
    const range =
      upper === null
        ? `${days(tier.days)} or more before ${event}`
        : upper === tier.days
          ? `${days(tier.days)} before ${event}`
          : `${tier.days} to ${days(upper)} before ${event}`;
    return `${range[0].toUpperCase()}${range.slice(1)}: ${refund(tier.refundPercent)}`;
  });
  const lowest = sorted[sorted.length - 1].days;
  if (lowest > 0) lines.push(`Less than ${days(lowest)} before ${event}: no refund`);
  return lines;
}

/** "Version 3 · updated Wed 2 Dec 2026", or "Not set yet". */
export const versionLine = (version: number | null | undefined, updatedAt: string | null | undefined, format: (iso: string) => string) =>
  version ? `Version ${version}${updatedAt ? ` · updated ${format(updatedAt)}` : ""}` : "Not set yet";
