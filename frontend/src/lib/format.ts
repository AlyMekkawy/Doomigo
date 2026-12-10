// F-05 · Formatting for prices, times, dates and durations. Pure Intl, no dependencies, so
// `npm run check:lib` can run it under plain Node.

const fractionDigits = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;

/**
 * Money from the API's minor units (`totalMinor`, `priceMinor`) as the currency code plus a grouped
 * number, per the Tabular Money Rule: 425000 EGP → "EGP 4,250", 1250 USD → "USD 12.50".
 */
export function formatMoney(minor: number, currency: string): string {
  const digits = fractionDigits(currency);
  const amount = minor / 10 ** digits;
  const shown = Number.isInteger(amount) ? 0 : digits;
  const number = new Intl.NumberFormat("en", { minimumFractionDigits: shown, maximumFractionDigits: digits }).format(amount);
  return `${currency} ${number}`;
}

/** 24-hour time of an instant in a time zone (GEN-06: flights use each airport's zone): "07:30". */
export function formatTime(instant: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(instant));
}

/**
 * Time from a local wall-clock string the API already resolved for an airport
 * (`departureLocal`, `arrivalLocal`: "2026-03-12T07:30"): "07:30". No time zone maths needed.
 */
export function formatLocalTime(local: string): string {
  return local.slice(11, 16);
}

// "YYYY-MM-DD" and "YYYY-MM-DDTHH:mm" without a zone are calendar values: read them as UTC so the
// date never shifts with the viewer's own zone.
const asUtc = (value: string | Date) =>
  value instanceof Date ? value : new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.slice(0, 16)}${value.length <= 10 ? "T00:00" : ""}Z`);

const DATE: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short", year: "numeric" };

/**
 * A calendar date: "Thu 12 Mar 2026". Pass `timeZone` for an instant (UTC ISO with Z);
 * local strings and plain dates ("2026-03-12") are shown as written.
 */
export function formatDate(value: string | Date, timeZone?: string): string {
  const text = new Intl.DateTimeFormat("en-GB", { ...DATE, timeZone: timeZone ?? "UTC" }).format(timeZone ? new Date(value) : asUtc(value));
  return text.replace(",", ""); // en-GB writes "Thu, 12 Mar 2026"
}

/** Two calendar dates as a compact range: "12–15 Mar 2026", "28 Mar – 2 Apr 2026". */
export function formatDateRange(start: string | Date, end: string | Date): string {
  const fmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  return fmt.formatRange(asUtc(start), asUtc(end));
}

/** A duration in minutes: 275 → "4h 35m", 45 → "45m", 120 → "2h". */
export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  if (!h) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

/** Minutes between two instants, for formatDuration: flight length from departureUtc/arrivalUtc. */
export function minutesBetween(start: string | Date, end: string | Date): number {
  return Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60_000);
}
