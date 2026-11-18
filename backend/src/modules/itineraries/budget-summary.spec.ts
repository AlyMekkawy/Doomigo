import { BookingStatus } from '../../common/enums/shared.enums';
import type { FxRates } from '../fx/fx.service';
import {
  buildBudgetSummary,
  collectBudgetLines,
  totalsByCurrency,
} from './budget-summary';
import type { BudgetSummary } from './budget-summary';
import {
  BudgetCategory,
  LinkedBookingType,
  Visibility,
} from './itineraries.enums';
import type { OwnerItineraryDetail } from './itineraries.service';

const FX: FxRates = {
  base: 'USD',
  rates: { USD: 1, EGP: 50, JPY: 150, EUR: 0.5 },
  rateDate: '2026-11-18',
  fetchedAt: new Date('2026-11-18T00:05:00.000Z'),
  stale: false,
};

const entry = (
  id: string,
  category: BudgetCategory,
  amountMinor: number,
  currency: string,
) => ({ id, category, description: null, amountMinor, currency });

const activity = (
  id: string,
  cost: { amountMinor: number; currency: string } | null,
) => ({
  id,
  title: id,
  description: null,
  attractionId: null,
  startTime: null,
  cost,
  images: [],
});

const link = (
  id: string,
  category: 'ACCOMMODATION' | 'TRANSPORT',
  dayId: string | null,
  countedMinor: number,
) => ({
  id,
  bookingType:
    category === 'ACCOMMODATION'
      ? LinkedBookingType.HOTEL
      : LinkedBookingType.FLIGHT,
  bookingId: `b-${id}`,
  bookingReference: 'ABC123',
  status: BookingStatus.CONFIRMED,
  label: id,
  date: '2026-12-01',
  dayId,
  category,
  totalMinor: countedMinor,
  refundDueMinor: null,
  countedMinor,
  currency: 'USD',
  linkedAt: new Date(),
});

// Days 1-2 in Cairo, day 3 in Dubai.
const detail = (): OwnerItineraryDetail => ({
  id: 'it1',
  title: 'Trip',
  description: null,
  countryIds: ['EG', 'AE'],
  startDate: '2026-12-01',
  visibility: Visibility.PRIVATE,
  publishedAt: null,
  displayCurrency: 'USD',
  days: [
    {
      id: 'd1',
      dayNumber: 1,
      date: '2026-12-01',
      cityId: 'cairo',
      notes: null,
      // 100.00 EGP food = $2.00; 5.00 USD in-city transport
      budgetEntries: [
        entry('e1', BudgetCategory.FOOD, 10000, 'EGP'),
        entry('e2', BudgetCategory.LOCAL_TRANSPORT, 500, 'USD'),
      ],
      // ¥300 = $2.00, counted under ACTIVITY; an activity without a cost adds nothing
      activities: [
        activity('a1', { amountMinor: 300, currency: 'JPY' }),
        activity('a2', null),
      ],
    },
    {
      id: 'd2',
      dayNumber: 2,
      date: '2026-12-02',
      cityId: 'cairo',
      notes: null,
      // €1.00 = $2.00 accommodation
      budgetEntries: [entry('e3', BudgetCategory.ACCOMMODATION, 100, 'EUR')],
      activities: [],
    },
    {
      id: 'd3',
      dayNumber: 3,
      date: '2026-12-03',
      cityId: 'dubai',
      notes: null,
      budgetEntries: [],
      activities: [],
    },
  ],
  cityGroups: [
    { cityId: 'cairo', fromDay: 1, toDay: 2, dayCount: 2, budgetSubtotals: [] },
    { cityId: 'dubai', fromDay: 3, toDay: 3, dayCount: 1, budgetSubtotals: [] },
  ],
  transportCosts: [
    // 500.00 EGP = $10.00 on day 3
    {
      id: 't1',
      fromCityId: 'cairo',
      toCityId: 'dubai',
      dayId: 'd3',
      mode: null,
      description: null,
      amountMinor: 50000,
      currency: 'EGP',
    },
    // an older cost on no day: $1.00, in the total only
    {
      id: 't2',
      fromCityId: 'cairo',
      toCityId: 'dubai',
      dayId: null,
      mode: null,
      description: null,
      amountMinor: 100,
      currency: 'USD',
    },
  ],
  linkedBookings: [
    // a hotel on day 3 ($30.00), a flight on day 1 ($20.00), a booking on no day (not counted)
    link('l1', 'ACCOMMODATION', 'd3', 3000),
    link('l2', 'TRANSPORT', 'd1', 2000),
    link('l3', 'TRANSPORT', null, 99999),
  ],
  clonedFrom: null,
  createdAt: new Date(),
  updatedAt: new Date(),
});

const amountOf = (summary: BudgetSummary, category: string) =>
  summary.byCategory.find((row) => row.category === category)?.amountMinor;

describe('budget summary (ITN-14, ITN-18)', () => {
  it('collects entries, activity costs, transport costs and placed bookings, each once', () => {
    const lines = collectBudgetLines(detail());

    expect(
      lines.map((line) => [line.source, line.id, line.dayId, line.category]),
    ).toEqual([
      ['BUDGET_ENTRY', 'e1', 'd1', 'FOOD'],
      ['BUDGET_ENTRY', 'e2', 'd1', 'LOCAL_TRANSPORT'],
      ['ACTIVITY', 'a1', 'd1', 'ACTIVITY'],
      ['BUDGET_ENTRY', 'e3', 'd2', 'ACCOMMODATION'],
      ['TRANSPORT_COST', 't1', 'd3', 'TRANSPORT'],
      ['TRANSPORT_COST', 't2', null, 'TRANSPORT'],
      ['BOOKING', 'l1', 'd3', 'ACCOMMODATION'],
      ['BOOKING', 'l2', 'd1', 'TRANSPORT'],
    ]);
  });

  it('converts every line to the currency and totals by category, day and city group', () => {
    const summary = buildBudgetSummary(detail(), 'USD', FX) as BudgetSummary;

    expect(summary.currency).toBe('USD');
    expect(summary.rateDate).toBe('2026-11-18');
    // 2 + 5 + 2 + 2 + 10 + 1 + 30 + 20 = $72.00
    expect(summary.totalMinor).toBe(7200);
    expect(amountOf(summary, 'FOOD')).toBe(200);
    expect(amountOf(summary, 'LOCAL_TRANSPORT')).toBe(500);
    expect(amountOf(summary, 'ACTIVITY')).toBe(200);
    expect(amountOf(summary, 'ACCOMMODATION')).toBe(200 + 3000);
    expect(amountOf(summary, 'TRANSPORT')).toBe(1000 + 100 + 2000);
    expect(summary.byDay.map((day) => [day.dayId, day.totalMinor])).toEqual([
      ['d1', 200 + 500 + 200 + 2000],
      ['d2', 200],
      ['d3', 1000 + 3000],
    ]);
    expect(
      summary.byCityGroup.map((group) => [group.cityId, group.totalMinor]),
    ).toEqual([
      ['cairo', 2900 + 200],
      ['dubai', 4000],
    ]);
    expect(summary.unassignedMinor).toBe(100);
    expect(summary.rates).toEqual([
      { currency: 'EGP', rate: 1 / 50 },
      { currency: 'EUR', rate: 2 },
      { currency: 'JPY', rate: 1 / 150 },
      { currency: 'USD', rate: 1 },
    ]);
  });

  it('adds up exactly: days + unassigned = categories = total = lines', () => {
    for (const currency of ['USD', 'EGP', 'JPY', 'EUR']) {
      const summary = buildBudgetSummary(
        detail(),
        currency,
        FX,
      ) as BudgetSummary;
      const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

      expect(
        sum(summary.byDay.map((day) => day.totalMinor)) +
          summary.unassignedMinor,
      ).toBe(summary.totalMinor);
      expect(sum(summary.byCategory.map((row) => row.amountMinor))).toBe(
        summary.totalMinor,
      );
      expect(sum(summary.lines.map((line) => line.convertedMinor))).toBe(
        summary.totalMinor,
      );
      for (const day of summary.byDay) {
        expect(sum(day.byCategory.map((row) => row.amountMinor))).toBe(
          day.totalMinor,
        );
      }
    }
  });

  it("uses each currency's own decimals (JPY has none)", () => {
    const summary = buildBudgetSummary(detail(), 'JPY', FX) as BudgetSummary;

    // $72.00 at 150 JPY per USD = ¥10800
    expect(summary.totalMinor).toBe(10800);
    const food = summary.lines.find((line) => line.id === 'e1')!;
    expect(food).toMatchObject({
      amountMinor: 10000,
      currency: 'EGP',
      convertedMinor: 300,
    });
  });

  it('lists every category and every day, with 0 when nothing is spent', () => {
    const empty = { ...detail(), transportCosts: [], linkedBookings: [] };
    empty.days = empty.days.map((day) => ({
      ...day,
      budgetEntries: [],
      activities: [],
    }));

    const summary = buildBudgetSummary(empty, 'EGP', FX) as BudgetSummary;

    expect(summary.totalMinor).toBe(0);
    expect(summary.byCategory.map((row) => row.category)).toEqual([
      'FOOD',
      'ACCOMMODATION',
      'LOCAL_TRANSPORT',
      'ACTIVITY',
      'TRANSPORT',
    ]);
    expect(summary.byDay.every((day) => day.totalMinor === 0)).toBe(true);
    expect(summary.rates).toEqual([]);
  });

  it('reports the currencies without a rate instead of guessing', () => {
    const noJpy = { ...FX, rates: { USD: 1, EGP: 50, EUR: 0.5 } };

    expect(buildBudgetSummary(detail(), 'USD', noJpy)).toEqual({
      missingCurrencies: ['JPY'],
    });
    expect(buildBudgetSummary(detail(), 'GBP', FX)).toEqual({
      missingCurrencies: ['GBP'],
    });
  });

  it('totals the unconverted amounts per currency', () => {
    expect(totalsByCurrency(collectBudgetLines(detail()))).toEqual([
      { currency: 'EGP', amountMinor: 60000 },
      { currency: 'EUR', amountMinor: 100 },
      { currency: 'JPY', amountMinor: 300 },
      { currency: 'USD', amountMinor: 500 + 100 + 3000 + 2000 },
    ]);
  });
});
