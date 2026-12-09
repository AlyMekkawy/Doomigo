export type Money = { amountMinor: number; currency: string };
export type Activity = {
  id: string;
  title: string;
  description: string | null;
  startTime: string | null;
  cost: Money | null;
  images: { id: string; url: string }[];
};
export type BudgetEntry = Money & { id: string; category: string; description: string | null };
export type Day = {
  id: string;
  dayNumber: number;
  date: string;
  cityId: string;
  notes: string | null;
  activities: Activity[];
  budgetEntries: BudgetEntry[];
};
export type CityGroup = {
  cityId: string;
  fromDay: number;
  toDay: number;
  dayCount: number;
  budgetSubtotals: Money[];
};
export type Transport = Money & {
  id: string;
  fromCityId: string;
  toCityId: string;
  dayId: string | null;
  mode: string | null;
  description: string | null;
};
export type LinkedBooking = {
  currency: string;
  totalMinor: number;
  id: string;
  bookingId: string;
  bookingType: "HOTEL" | "FLIGHT";
  bookingReference: string | null;
  label: string;
  date: string;
  dayId: string | null;
  status: string;
  countedMinor: number;
};
export type Trip = {
  id: string;
  title: string;
  countryIds: string[];
  startDate: string;
  visibility: "PRIVATE" | "PUBLIC";
  displayCurrency: string;
  days: Day[];
  cityGroups: CityGroup[];
  transportCosts: Transport[];
  linkedBookings: LinkedBooking[];
};
export type Summary = {
  currency: string;
  rateDate: string;
  stale: boolean;
  totalMinor: number;
  byCategory: { category: string; amountMinor: number }[];
  byDay: { dayId: string; dayNumber: number; totalMinor: number }[];
  byCityGroup: { fromDay: number; totalMinor: number }[];
};
export type EditorTarget = {
  kind: "trip" | "day" | "activity" | "budget" | "transport" | "booking";
  day?: Day;
  activity?: Activity;
  budget?: BudgetEntry;
  transport?: Transport;
};
export const CATEGORIES = ["FOOD", "ACCOMMODATION", "LOCAL_TRANSPORT", "ACTIVITY"];
export const MODES = ["FLIGHT", "TRAIN", "BUS", "CAR", "FERRY", "OTHER"];
const LABELS: Record<string, string> = {
  LOCAL_TRANSPORT: "In-city transport",
  ACTIVITY: "Activities",
  TRANSPORT: "Intercity transport",
};
export const label = (value: string) =>
  LABELS[value] ?? value.charAt(0) + value.slice(1).toLowerCase().replaceAll("_", " ");

export function editorTitle(target: EditorTarget): string {
  if (target.kind === "trip") return "Trip settings";
  if (target.kind === "booking") return "Link existing booking";
  const existing =
    target.kind === "day"
      ? target.day
      : target.kind === "activity"
        ? target.activity
        : target.kind === "budget"
          ? target.budget
          : target.transport;
  const noun = target.kind === "budget" ? "expense" : target.kind;
  const context = target.day ? ` · Day ${target.day.dayNumber}` : "";
  return `${existing ? "Edit" : "Add"} ${noun}${context}`;
}

export function transportDefaults(trip: Pick<Trip, "cityGroups" | "days">) {
  const from = trip.cityGroups[0];
  const to = trip.cityGroups.find((group) => group.cityId !== from?.cityId);
  return {
    fromCityId: from?.cityId ?? "",
    toCityId: to?.cityId ?? "",
    dayId: trip.days.find((day) => day.dayNumber === to?.fromDay)?.id ?? trip.days[0]?.id ?? "",
  };
}

export function dayDescription(day: Day): string {
  const text = (day.notes?.trim() || day.activities[0]?.title || "Room for your plans").replace(/\s+/g, " ");
  return text.length > 80 ? `${text.slice(0, 77)}…` : text;
}
export const addDays = (date: string, count: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + count * 86400000).toISOString().slice(0, 10);

/** Decimal text to the currency's minor units without silently rounding extra digits. */
export function amountMinor(text: string, currency: string): number {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2;
  if (!/^\d+(\.\d+)?$/.test(text) || (text.split(".")[1]?.length ?? 0) > digits)
    throw new RangeError(`Enter a non-negative amount with at most ${digits} decimal places.`);
  const [whole, fraction = ""] = text.split(".");
  const value = Number(whole) * 10 ** digits + Number(fraction.padEnd(digits, "0"));
  if (!Number.isSafeInteger(value) || value > 1_000_000_000_000)
    throw new RangeError("Enter a smaller amount.");
  return value;
}
export function decimalAmount(money: Money): string {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency: money.currency }).resolvedOptions()
      .maximumFractionDigits ?? 2;
  return (money.amountMinor / 10 ** digits).toFixed(digits);
}
export function movedDays(days: Day[], from: string, to: string): string[] {
  const ids = days.map((day) => day.id);
  const a = ids.indexOf(from),
    b = ids.indexOf(to);
  if (a < 0 || b < 0) return ids;
  ids.splice(b, 0, ...ids.splice(a, 1));
  return ids;
}

/** Place a journey once between matching consecutive city groups; legacy/unmatched costs stay visible separately. */
export function transportBoundary(trip: Pick<Trip, "days" | "cityGroups">, cost: Transport): number | null {
  const day = trip.days.find((entry) => entry.id === cost.dayId);
  if (!day) return null;
  const group = trip.cityGroups.find((from, index) => {
    const to = trip.cityGroups[index + 1];
    return (
      to &&
      from.cityId === cost.fromCityId &&
      to.cityId === cost.toCityId &&
      day.dayNumber >= from.fromDay &&
      day.dayNumber <= to.toDay
    );
  });
  return group?.fromDay ?? null;
}
export function hotelHref(trip: Trip, group: CityGroup): string {
  return `/hotels?${new URLSearchParams({ cityId: group.cityId, checkInDate: addDays(trip.startDate, group.fromDay - 1), checkOutDate: addDays(trip.startDate, group.toDay), guests: "2", rooms: "1", tripId: trip.id })}`;
}
