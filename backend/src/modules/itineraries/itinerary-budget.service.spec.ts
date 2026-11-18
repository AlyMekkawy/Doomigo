import { NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import { FxService } from '../fx/fx.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { BudgetCategory } from './itineraries.enums';
import { ItinerariesService } from './itineraries.service';
import { ItineraryBudgetService } from './itinerary-budget.service';

const FX = {
  base: 'USD',
  rates: { USD: 1, EGP: 50, AED: 4 },
  rateDate: '2026-11-18',
  fetchedAt: new Date('2026-11-18T00:05:00.000Z'),
  stale: false,
};

// One day with 100.00 EGP of food.
const detail = {
  id: 'it1',
  displayCurrency: 'USD',
  days: [
    {
      id: 'd1',
      dayNumber: 1,
      date: '2026-12-01',
      cityId: 'cairo',
      budgetEntries: [
        {
          id: 'e1',
          category: BudgetCategory.FOOD,
          description: null,
          amountMinor: 10000,
          currency: 'EGP',
        },
      ],
      activities: [],
    },
  ],
  cityGroups: [
    { cityId: 'cairo', fromDay: 1, toDay: 1, dayCount: 1, budgetSubtotals: [] },
  ],
  transportCosts: [],
  linkedBookings: [],
};

describe('ItineraryBudgetService (ITN-18)', () => {
  let service: ItineraryBudgetService;
  const itinerariesService = { getById: jest.fn() };
  const fxService = { getRates: jest.fn() };
  const usersService = { findDisplayCurrency: jest.fn() };
  const referenceDataService = { isSupportedCurrency: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    itinerariesService.getById.mockResolvedValue(detail);
    fxService.getRates.mockResolvedValue(FX);
    referenceDataService.isSupportedCurrency.mockImplementation(
      (code: string) => Promise.resolve(['USD', 'EGP', 'AED'].includes(code)),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ItineraryBudgetService,
        { provide: ItinerariesService, useValue: itinerariesService },
        { provide: FxService, useValue: fxService },
        { provide: UsersService, useValue: usersService },
        { provide: ReferenceDataService, useValue: referenceDataService },
      ],
    }).compile();
    service = module.get(ItineraryBudgetService);
  });

  it("uses the user's preferred currency (ACC-09)", async () => {
    usersService.findDisplayCurrency.mockResolvedValue('AED');

    const summary = await service.getBudgetSummary('u1', 'it1');

    expect(itinerariesService.getById).toHaveBeenCalledWith('u1', 'it1');
    // 100 EGP = $2 = 8.00 AED
    expect(summary).toMatchObject({ currency: 'AED', totalMinor: 800 });
  });

  it('uses ?currency over the preference', async () => {
    usersService.findDisplayCurrency.mockResolvedValue('AED');

    await expect(
      service.getBudgetSummary('u1', 'it1', 'EGP'),
    ).resolves.toMatchObject({ currency: 'EGP', totalMinor: 10000 });
    expect(usersService.findDisplayCurrency).not.toHaveBeenCalled();
  });

  it("falls back to the itinerary's currency without a (supported) preference", async () => {
    usersService.findDisplayCurrency.mockResolvedValueOnce(null);
    await expect(service.getBudgetSummary('u1', 'it1')).resolves.toMatchObject({
      currency: 'USD',
      totalMinor: 200,
    });

    usersService.findDisplayCurrency.mockResolvedValueOnce('XYZ');
    await expect(service.getBudgetSummary('u1', 'it1')).resolves.toMatchObject({
      currency: 'USD',
    });
  });

  it('rejects an unsupported ?currency with 400 INVALID_CURRENCY', async () => {
    await expect(
      service.getBudgetSummary('u1', 'it1', 'GBP'),
    ).rejects.toMatchObject({
      status: 400,
      response: { code: 'INVALID_CURRENCY' },
    });
    expect(fxService.getRates).not.toHaveBeenCalled();
  });

  it('answers 503 FX_UNAVAILABLE with the unconverted totals when there are no rates', async () => {
    fxService.getRates.mockResolvedValue(null);

    await expect(service.getBudgetSummary('u1', 'it1')).rejects.toMatchObject({
      status: 503,
      response: {
        code: 'FX_UNAVAILABLE',
        details: {
          totalsByCurrency: [{ currency: 'EGP', amountMinor: 10000 }],
          missingCurrencies: [],
        },
      },
    });
  });

  it('answers 503 naming the currencies the rates lack', async () => {
    fxService.getRates.mockResolvedValue({ ...FX, rates: { USD: 1 } });

    await expect(service.getBudgetSummary('u1', 'it1')).rejects.toMatchObject({
      status: 503,
      response: { details: { missingCurrencies: ['EGP'] } },
    });
  });

  it("keeps the itinerary's 404 (unknown, or another user's, ACC-11)", async () => {
    itinerariesService.getById.mockRejectedValue(new NotFoundException());

    await expect(service.getBudgetSummary('u2', 'it1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(fxService.getRates).not.toHaveBeenCalled();
  });
});
