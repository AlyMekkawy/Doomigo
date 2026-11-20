// ITN-14 / ITN-18: the itinerary's budget, converted to one currency. Pure: it works on the
// owner's view (which already carries the linked bookings, ITN-27) and the rates, so it is unit
// tested alone.
import { convertMinor, crossRate } from '../fx/fx-conversion';
import type { FxRates } from '../fx/fx.service';
import { BudgetCategory } from './itineraries.enums';
import type {
  CurrencyAmount,
  OwnerItineraryDetail,
} from './itineraries.service';

// ITN-14: "food, accommodation, in-city transport and activities", plus the intercity transport
// (ITN-16 transport costs and linked flight bookings, ITN-27) as TRANSPORT.
export type BudgetSummaryCategory = BudgetCategory | 'TRANSPORT';

export const BUDGET_SUMMARY_CATEGORIES: readonly BudgetSummaryCategory[] = [
  BudgetCategory.FOOD,
  BudgetCategory.ACCOMMODATION,
  BudgetCategory.LOCAL_TRANSPORT,
  BudgetCategory.ACTIVITY,
  'TRANSPORT',
];

export type BudgetLineSource =
  'BUDGET_ENTRY' | 'ACTIVITY' | 'TRANSPORT_COST' | 'BOOKING';

// One amount that counts, in its own currency.
export interface BudgetLine {
  source: BudgetLineSource;
  id: string; // the entry, activity, transport cost or link id
  dayId: string | null; // null: counted in the total but on no day
  category: BudgetSummaryCategory;
  amountMinor: number;
  currency: string;
}

export interface CategoryAmount {
  category: BudgetSummaryCategory;
  amountMinor: number;
}

export interface BudgetSummary {
  itineraryId: string;
  currency: string;
  // ITN-18: "show the rate date".
  rateDate: string;
  ratesFetchedAt: Date;
  // The last cached rates, used because the daily fetch has been failing.
  stale: boolean;
  totalMinor: number;
  byCategory: CategoryAmount[];
  byDay: {
    dayId: string;
    dayNumber: number;
    date: string;
    cityId: string;
    totalMinor: number;
    byCategory: CategoryAmount[];
  }[];
  // ITN-09: each city group's budget subtotal, converted.
  byCityGroup: {
    cityId: string;
    fromDay: number;
    toDay: number;
    dayCount: number;
    totalMinor: number;
  }[];
  // Transport costs on no day (older documents): in the total, in no day.
  unassignedMinor: number;
  lines: (BudgetLine & { convertedMinor: number })[];
  // 1 unit of `currency` = `rate` units of the summary's currency, for every currency used.
  rates: { currency: string; rate: number }[];
}

/**
 * Every amount that counts (ITN-14): budget entries under their category, activity costs under
 * ACTIVITY, ITN-16 transport costs under TRANSPORT, and linked bookings (ITN-27) under their
 * category with what they count (net of refunds). A linked booking whose date is no longer a
 * day of the itinerary is not counted (ITN-27); a transport cost on no known day still is.
 */
export const collectBudgetLines = (
  detail: OwnerItineraryDetail,
): BudgetLine[] => {
  const dayIds = new Set(detail.days.map((day) => day.id));
  const lines: BudgetLine[] = [];
  for (const day of detail.days) {
    for (const entry of day.budgetEntries) {
      lines.push({
        source: 'BUDGET_ENTRY',
        id: entry.id,
        dayId: day.id,
        category: entry.category,
        amountMinor: entry.amountMinor,
        currency: entry.currency,
      });
    }
    for (const activity of day.activities) {
      if (!activity.cost) continue;
      lines.push({
        source: 'ACTIVITY',
        id: activity.id,
        dayId: day.id,
        category: BudgetCategory.ACTIVITY,
        amountMinor: activity.cost.amountMinor,
        currency: activity.cost.currency,
      });
    }
  }
  for (const cost of detail.transportCosts) {
    lines.push({
      source: 'TRANSPORT_COST',
      id: cost.id,
      dayId: cost.dayId && dayIds.has(cost.dayId) ? cost.dayId : null,
      category: 'TRANSPORT',
      amountMinor: cost.amountMinor,
      currency: cost.currency,
    });
  }
  for (const link of detail.linkedBookings) {
    if (link.dayId === null) continue;
    lines.push({
      source: 'BOOKING',
      id: link.id,
      dayId: link.dayId,
      category:
        link.category === 'ACCOMMODATION'
          ? BudgetCategory.ACCOMMODATION
          : 'TRANSPORT',
      amountMinor: link.countedMinor,
      currency: link.currency,
    });
  }
  return lines;
};

// The unconverted totals per currency (alphabetical), for the 503 when there are no rates.
export const totalsByCurrency = (lines: BudgetLine[]): CurrencyAmount[] => {
  const totals = new Map<string, number>();
  for (const line of lines) {
    totals.set(
      line.currency,
      (totals.get(line.currency) ?? 0) + line.amountMinor,
    );
  }
  return [...totals.keys()]
    .sort()
    .map((currency) => ({ currency, amountMinor: totals.get(currency)! }));
};

const byCategory = (
  lines: { category: BudgetSummaryCategory; convertedMinor: number }[],
): CategoryAmount[] =>
  BUDGET_SUMMARY_CATEGORIES.map((category) => ({
    category,
    amountMinor: lines
      .filter((line) => line.category === category)
      .reduce((sum, line) => sum + line.convertedMinor, 0),
  }));

const sum = (lines: { convertedMinor: number }[]): number =>
  lines.reduce((total, line) => total + line.convertedMinor, 0);

/**
 * ITN-14 / ITN-18: the budget in `currency`. Each line is converted once (fx-conversion
 * rounding) and every total is a sum of converted lines, so the day, group and category totals
 * add up to the grand total exactly. Returns the currencies without a rate instead when any line
 * cannot be converted.
 */
export const buildBudgetSummary = (
  detail: OwnerItineraryDetail,
  currency: string,
  fx: FxRates,
): BudgetSummary | { missingCurrencies: string[] } => {
  const lines = collectBudgetLines(detail);
  // The target and every currency used need a rate (the base's own rate is 1).
  const missing = new Set(
    [currency, ...lines.map((line) => line.currency)].filter(
      (code) => !fx.rates[code],
    ),
  );
  if (missing.size > 0) return { missingCurrencies: [...missing].sort() };
  const converted = lines.map((line) => ({
    ...line,
    convertedMinor: convertMinor(
      line.amountMinor,
      line.currency,
      currency,
      fx.rates,
    )!,
  }));

  const linesOfDay = new Map<string, typeof converted>();
  for (const line of converted) {
    if (line.dayId === null) continue;
    linesOfDay.set(line.dayId, [...(linesOfDay.get(line.dayId) ?? []), line]);
  }
  const dayTotal = (dayId: string) => sum(linesOfDay.get(dayId) ?? []);
  const dayIdByNumber = new Map(
    detail.days.map((day) => [day.dayNumber, day.id]),
  );
  const usedCurrencies = [
    ...new Set(lines.map((line) => line.currency)),
  ].sort();

  return {
    itineraryId: detail.id,
    currency,
    rateDate: fx.rateDate,
    ratesFetchedAt: fx.fetchedAt,
    stale: fx.stale,
    totalMinor: sum(converted),
    byCategory: byCategory(converted),
    byDay: detail.days.map((day) => ({
      dayId: day.id,
      dayNumber: day.dayNumber,
      date: day.date,
      cityId: day.cityId,
      totalMinor: dayTotal(day.id),
      byCategory: byCategory(linesOfDay.get(day.id) ?? []),
    })),
    byCityGroup: detail.cityGroups.map((group) => {
      let totalMinor = 0;
      for (
        let dayNumber = group.fromDay;
        dayNumber <= group.toDay;
        dayNumber++
      ) {
        const dayId = dayIdByNumber.get(dayNumber);
        if (dayId) totalMinor += dayTotal(dayId);
      }
      return {
        cityId: group.cityId,
        fromDay: group.fromDay,
        toDay: group.toDay,
        dayCount: group.dayCount,
        totalMinor,
      };
    }),
    unassignedMinor: sum(converted.filter((line) => line.dayId === null)),
    lines: converted,
    rates: usedCurrencies.map((code) => ({
      currency: code,
      rate: crossRate(code, currency, fx.rates) ?? 0,
    })),
  };
};
