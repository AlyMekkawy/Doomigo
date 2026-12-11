// Itinerary shapes from the API (backend itineraries.service.ts ItineraryDetail) and the pure
// budget maths the read-only views share. No imports, so `npm run check:lib` can run it.

export type Money = { amountMinor: number; currency: string };

export type ItineraryActivity = {
  id: string;
  title: string;
  description: string | null;
  startTime: string | null;
  cost: Money | null;
  images: { id: string; url: string }[];
};

export type BudgetCategory = "FOOD" | "ACCOMMODATION" | "LOCAL_TRANSPORT" | "ACTIVITY";

export type ItineraryDay = {
  id: string;
  dayNumber: number;
  date: string;
  cityId: string;
  notes: string | null;
  activities: ItineraryActivity[];
  budgetEntries: { id: string; category: BudgetCategory; description: string | null; amountMinor: number; currency: string }[];
};

export type CityGroup = { cityId: string; fromDay: number; toDay: number; dayCount: number; budgetSubtotals: Money[] };

export type TransportMode = "FLIGHT" | "TRAIN" | "BUS" | "CAR" | "FERRY" | "OTHER";

export type TransportCost = {
  id: string;
  fromCityId: string;
  toCityId: string;
  dayId: string | null;
  mode: TransportMode | null;
  description: string | null;
  amountMinor: number;
  currency: string;
};

export type ItineraryDetail = {
  id: string;
  title: string;
  description: string | null;
  countryIds: string[];
  startDate: string;
  visibility: "PRIVATE" | "PUBLIC";
  displayCurrency: string;
  days: ItineraryDay[];
  cityGroups: CityGroup[];
  transportCosts: TransportCost[];
  clonedFrom: { itineraryId: string; authorName: string; title: string } | null;
};

/** GET /api/itineraries/public/:id adds the author and the moderation flag. */
export type PublicItinerary = ItineraryDetail & { author: { id: string; name: string }; isHidden: boolean };

export const TRANSPORT_MODE_LABEL: Record<TransportMode, string> = {
  FLIGHT: "Flight", TRAIN: "Train", BUS: "Bus", CAR: "Car", FERRY: "Ferry", OTHER: "Other",
};

export type BudgetLine = "ACCOMMODATION" | "TRAVEL" | "LOCAL_TRANSPORT" | "ACTIVITIES" | "FOOD";

export const BUDGET_LINE_LABEL: Record<BudgetLine, string> = {
  ACCOMMODATION: "Accommodation",
  TRAVEL: "Travel between cities",
  LOCAL_TRANSPORT: "Local transport",
  ACTIVITIES: "Activities",
  FOOD: "Food",
};

/** The API's converted budget (ITN-18), only the fields shown. */
export type ConvertedBudget = {
  currency: string;
  rateDate: string;
  totalMinor: number;
  byCategory: { category: string; amountMinor: number }[];
  byCityGroup: { fromDay: number; totalMinor: number }[];
};

export type BudgetSummary = {
  /** One total per currency, largest first, as entered (converted figures come from the API). */
  totals: Money[];
  /** Per line, the amount in each currency; lines with nothing are left out. */
  lines: { line: BudgetLine; amounts: Money[] }[];
};

const add = (bucket: Map<string, number>, currency: string, amountMinor: number) =>
  bucket.set(currency, (bucket.get(currency) ?? 0) + amountMinor);

const toMoney = (bucket: Map<string, number>): Money[] =>
  [...bucket].map(([currency, amountMinor]) => ({ currency, amountMinor })).sort((a, b) => b.amountMinor - a.amountMinor);

/**
 * Everything the itinerary plans to spend, by line and currency: activity costs, budget entries
 * (ITN-12) and transport between cities (ITN-15). Each amount counts once.
 */
export function summariseBudget(itinerary: Pick<ItineraryDetail, "days" | "transportCosts">): BudgetSummary {
  const lines = new Map<BudgetLine, Map<string, number>>();
  const total = new Map<string, number>();
  const put = (line: BudgetLine, m: Money) => {
    if (!lines.has(line)) lines.set(line, new Map());
    add(lines.get(line)!, m.currency, m.amountMinor);
    add(total, m.currency, m.amountMinor);
  };
  const ENTRY_LINE: Record<BudgetCategory, BudgetLine> = {
    ACCOMMODATION: "ACCOMMODATION", LOCAL_TRANSPORT: "LOCAL_TRANSPORT", ACTIVITY: "ACTIVITIES", FOOD: "FOOD",
  };

  for (const day of itinerary.days) {
    for (const activity of day.activities) if (activity.cost) put("ACTIVITIES", activity.cost);
    for (const entry of day.budgetEntries) put(ENTRY_LINE[entry.category], entry);
  }
  for (const t of itinerary.transportCosts) put("TRAVEL", t);

  const order: BudgetLine[] = ["ACCOMMODATION", "TRAVEL", "LOCAL_TRANSPORT", "ACTIVITIES", "FOOD"];
  return {
    totals: toMoney(total),
    lines: order.filter((l) => lines.has(l)).map((line) => ({ line, amounts: toMoney(lines.get(line)!) })),
  };
}
