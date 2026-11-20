import { Test, TestingModule } from '@nestjs/testing';
import { emptyCounts } from '../../common/booking/booking-analytics';

import { FlightBookingsService } from '../flight-bookings/flight-bookings.service';
import { FlightsService } from '../flights/flights.service';
import { HotelBookingsService } from '../hotel-bookings/hotel-bookings.service';
import { HotelsService } from '../hotels/hotels.service';
import { ProviderType } from '../users/users.enums';
import { UsersService } from '../users/users.service';
import { AdministrationService } from './administration.service';

describe('AdministrationService.getAnalytics (BON-01)', () => {
  let service: AdministrationService;

  const flightBookingsService = {
    listForAdmin: jest.fn(),
    getAnalytics: jest.fn(),
  };
  const hotelBookingsService = {
    listForAdmin: jest.fn(),
    getAnalytics: jest.fn(),
  };
  const flightsService = {
    findNamesByIds: jest.fn(),
    findAllSummaries: jest.fn(),
  };
  const hotelsService = {
    findNamesByIds: jest.fn(),
    findAllSummaries: jest.fn(),
  };
  const usersService = { findSummariesByIds: jest.fn() };

  const counts = (
    totalBookings: number,
    paidBookings: number,
    cancelledBookings: number,
    revenueMinor: number,
    pendingBookings = 0,
  ) => ({
    totalBookings,
    paidBookings,
    cancelledBookings,
    pendingBookings,
    revenueMinor,
  });
  const query = (fields: Record<string, unknown> = {}) =>
    ({ page: 1, limit: 10, ...fields }) as never;
  const originalCurrency = process.env.BOOKING_CURRENCY;

  beforeEach(async () => {
    jest.resetAllMocks();
    delete process.env.BOOKING_CURRENCY;
    flightsService.findAllSummaries.mockResolvedValue([]);
    hotelsService.findAllSummaries.mockResolvedValue([]);
    hotelsService.findNamesByIds.mockResolvedValue(new Map());
    flightBookingsService.getAnalytics.mockResolvedValue({
      byAirline: new Map(),
      totals: emptyCounts(),
    });
    hotelBookingsService.getAnalytics.mockResolvedValue({
      byHotel: new Map(),
      totals: emptyCounts(),
    });

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AdministrationService,
        { provide: FlightBookingsService, useValue: flightBookingsService },
        { provide: HotelBookingsService, useValue: hotelBookingsService },
        { provide: FlightsService, useValue: flightsService },
        { provide: HotelsService, useValue: hotelsService },
        { provide: UsersService, useValue: usersService },
      ],
    }).compile();

    service = module.get(AdministrationService);
  });

  afterAll(() => {
    if (originalCurrency === undefined) delete process.env.BOOKING_CURRENCY;
    else process.env.BOOKING_CURRENCY = originalCurrency;
  });

  it('lists every active provider, sorted by revenue, with the period passed on as UTC bounds', async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky Air' },
      { id: 'a2', name: 'Desert Jet' },
    ]);
    hotelsService.findAllSummaries.mockResolvedValue([
      { id: 'h1', name: 'Nile Palace' },
    ]);
    flightBookingsService.getAnalytics.mockResolvedValue({
      byAirline: new Map([
        ['a1', { ...counts(5, 4, 1, 100_000), airlineName: 'Sky Air' }],
      ]),
      totals: counts(5, 4, 1, 100_000),
    });
    hotelBookingsService.getAnalytics.mockResolvedValue({
      byHotel: new Map([['h1', counts(10, 8, 2, 250_000)]]),
      totals: counts(10, 8, 2, 250_000),
    });

    const res = await service.getAnalytics(
      query({ from: '2026-10-01', to: '2026-10-31' }),
    );

    expect(flightBookingsService.getAnalytics).toHaveBeenCalledWith({
      status: undefined,
      providerId: undefined,
      periodFrom: new Date('2026-10-01T00:00:00.000Z'),
      periodBefore: new Date('2026-11-01T00:00:00.000Z'),
    });
    expect(res.period).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(res.items.map((i) => i.providerId)).toEqual(['h1', 'a1', 'a2']);
    expect(res.items[0]).toEqual({
      providerId: 'h1',
      providerName: 'Nile Palace',
      providerType: ProviderType.HOTEL,
      totalBookings: 10,
      paidBookings: 8,
      cancelledBookings: 2,
      pendingBookings: 0,
      revenue: { totalMinor: 250_000, currency: 'USD' },
    });
    expect(res.items[2]).toMatchObject({
      providerId: 'a2',
      totalBookings: 0,
      revenue: { totalMinor: 0, currency: 'USD' },
    });
    expect(res.total).toBe(3);
  });

  it('builds the summary from distinct bookings, not by adding up the provider rows', async () => {
    // One round trip on two airlines: a row for each, but one booking in the summary.
    flightBookingsService.getAnalytics.mockResolvedValue({
      byAirline: new Map([
        ['a1', { ...counts(1, 1, 0, 6_000), airlineName: 'Sky Air' }],
        ['a2', { ...counts(1, 1, 0, 4_000), airlineName: 'Desert Jet' }],
      ]),
      totals: counts(1, 1, 0, 10_000),
    });

    const res = await service.getAnalytics(
      query({ type: ProviderType.AIRLINE }),
    );

    expect(res.items).toHaveLength(2);
    expect(res.summary).toEqual({
      totalBookings: 1,
      paidBookings: 1,
      cancelledBookings: 0,
      pendingBookings: 0,
      totalRevenue: { totalMinor: 10_000, currency: 'USD' },
    });
    expect(hotelBookingsService.getAnalytics).not.toHaveBeenCalled();
  });

  it("uses the provider's own row as the summary when one provider is asked for", async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky Air' },
      { id: 'a2', name: 'Desert Jet' },
    ]);
    flightBookingsService.getAnalytics.mockResolvedValue({
      byAirline: new Map([
        ['a1', { ...counts(1, 1, 0, 6_000), airlineName: 'Sky Air' }],
      ]),
      totals: counts(1, 1, 0, 10_000),
    });

    const res = await service.getAnalytics(
      query({ providerId: 'a1', type: ProviderType.AIRLINE }),
    );

    expect(res.items.map((i) => i.providerId)).toEqual(['a1']);
    expect(res.summary.totalRevenue.totalMinor).toBe(6_000);
    expect(res.summary.totalBookings).toBe(1);
  });

  it('labels every amount with the configured booking currency (PAY-04)', async () => {
    process.env.BOOKING_CURRENCY = 'EGP';
    hotelsService.findAllSummaries.mockResolvedValue([
      { id: 'h1', name: 'Nile Palace' },
    ]);

    const res = await service.getAnalytics(query());

    expect(res.summary.totalRevenue.currency).toBe('EGP');
    expect(res.items[0].revenue.currency).toBe('EGP');
  });

  it('names a deactivated provider that had bookings in the period', async () => {
    hotelBookingsService.getAnalytics.mockResolvedValue({
      byHotel: new Map([['h9', counts(2, 2, 0, 30_000)]]),
      totals: counts(2, 2, 0, 30_000),
    });
    hotelsService.findNamesByIds.mockResolvedValue(
      new Map([['h9', 'Old Palace']]),
    );
    flightBookingsService.getAnalytics.mockResolvedValue({
      byAirline: new Map([
        ['a9', { ...counts(1, 1, 0, 5_000), airlineName: 'Gone Air' }],
      ]),
      totals: counts(1, 1, 0, 5_000),
    });

    const res = await service.getAnalytics(query());

    expect(hotelsService.findNamesByIds).toHaveBeenCalledWith(['h9']);
    expect(res.items.map((i) => i.providerName)).toEqual([
      'Old Palace',
      'Gone Air',
    ]);
  });

  it('pages the providers (GEN-05)', async () => {
    flightsService.findAllSummaries.mockResolvedValue(
      ['A', 'B', 'C'].map((name, i) => ({ id: `a${i}`, name })),
    );

    const res = await service.getAnalytics(
      query({ page: 2, limit: 2, type: ProviderType.AIRLINE }),
    );

    expect(res.items.map((i) => i.providerName)).toEqual(['C']);
    expect(res).toMatchObject({ page: 2, limit: 2, total: 3 });
  });
});
