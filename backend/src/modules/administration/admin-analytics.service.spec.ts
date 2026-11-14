import { Test, TestingModule } from '@nestjs/testing';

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

  beforeEach(async () => {
    jest.resetAllMocks();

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

  it('aggregates both flights and hotels, sorts by revenue desc, and computes overall summary', async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky Air' },
      { id: 'a2', name: 'Desert Jet' },
    ]);
    hotelsService.findAllSummaries.mockResolvedValue([
      { id: 'h1', name: 'Nile Palace' },
    ]);

    const flightRows = new Map([
      [
        'a1',
        {
          airlineId: 'a1',
          airlineName: 'Sky Air',
          totalBookings: 5,
          confirmedBookings: 4,
          cancelledBookings: 1,
          pendingBookings: 0,
          revenueMinor: 100_000,
        },
      ],
    ]);
    flightBookingsService.getAnalytics.mockResolvedValue(flightRows);

    const hotelRows = new Map([
      [
        'h1',
        {
          hotelId: 'h1',
          totalBookings: 10,
          confirmedBookings: 8,
          cancelledBookings: 2,
          pendingBookings: 0,
          revenueMinor: 250_000,
        },
      ],
    ]);
    hotelBookingsService.getAnalytics.mockResolvedValue(hotelRows);

    const res = await service.getAnalytics({
      from: '2026-10-01',
      to: '2026-10-31',
      page: 1,
      limit: 10,
    });

    expect(res.period).toEqual({ from: '2026-10-01', to: '2026-10-31' });
    expect(res.total).toBe(3); // a1, a2 (0 bookings), h1
    expect(res.summary).toEqual({
      totalBookings: 15,
      confirmedBookings: 12,
      cancelledBookings: 3,
      pendingBookings: 0,
      totalRevenue: { totalMinor: 350_000, currency: 'USD' },
    });

    // Highest revenue first: h1 (250_000), then a1 (100_000), then a2 (0)
    expect(res.items.map((i) => i.providerId)).toEqual(['h1', 'a1', 'a2']);
    expect(res.items[0]).toMatchObject({
      providerId: 'h1',
      providerName: 'Nile Palace',
      providerType: ProviderType.HOTEL,
      totalBookings: 10,
      confirmedBookings: 8,
      revenue: { totalMinor: 250_000, currency: 'USD' },
    });
    expect(res.items[2]).toMatchObject({
      providerId: 'a2',
      providerName: 'Desert Jet',
      providerType: ProviderType.AIRLINE,
      totalBookings: 0,
      revenue: { totalMinor: 0, currency: 'USD' },
    });
  });

  it('filters by provider type = AIRLINE and excludes hotels', async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky Air' },
    ]);
    flightBookingsService.getAnalytics.mockResolvedValue(
      new Map([
        [
          'a1',
          {
            airlineId: 'a1',
            airlineName: 'Sky Air',
            totalBookings: 3,
            confirmedBookings: 3,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 60_000,
          },
        ],
      ]),
    );

    const res = await service.getAnalytics({
      type: ProviderType.AIRLINE,
      page: 1,
      limit: 10,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].providerType).toBe(ProviderType.AIRLINE);
    expect(hotelsService.findAllSummaries).not.toHaveBeenCalled();
    expect(hotelBookingsService.getAnalytics).not.toHaveBeenCalled();
  });

  it('filters by provider type = HOTEL and excludes airlines', async () => {
    hotelsService.findAllSummaries.mockResolvedValue([
      { id: 'h1', name: 'Nile Palace' },
    ]);
    hotelBookingsService.getAnalytics.mockResolvedValue(
      new Map([
        [
          'h1',
          {
            hotelId: 'h1',
            totalBookings: 2,
            confirmedBookings: 2,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 50_000,
          },
        ],
      ]),
    );

    const res = await service.getAnalytics({
      type: ProviderType.HOTEL,
      page: 1,
      limit: 10,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].providerType).toBe(ProviderType.HOTEL);
    expect(flightsService.findAllSummaries).not.toHaveBeenCalled();
    expect(flightBookingsService.getAnalytics).not.toHaveBeenCalled();
  });

  it('filters by specific providerId', async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky Air' },
      { id: 'a2', name: 'Desert Jet' },
    ]);
    hotelsService.findAllSummaries.mockResolvedValue([
      { id: 'h1', name: 'Nile Palace' },
    ]);

    flightBookingsService.getAnalytics.mockResolvedValue(
      new Map([
        [
          'a1',
          {
            airlineId: 'a1',
            airlineName: 'Sky Air',
            totalBookings: 4,
            confirmedBookings: 4,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 80_000,
          },
        ],
      ]),
    );
    hotelBookingsService.getAnalytics.mockResolvedValue(new Map());

    const res = await service.getAnalytics({
      providerId: 'a1',
      page: 1,
      limit: 10,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].providerId).toBe('a1');
    expect(res.total).toBe(1);
  });

  it('includes inactive or unlisted providers that have bookings in the period and resolves missing names', async () => {
    flightsService.findAllSummaries.mockResolvedValue([]);
    hotelsService.findAllSummaries.mockResolvedValue([]);

    hotelsService.findNamesByIds.mockResolvedValue(
      new Map([['h-old', 'Old Closed Hotel']]),
    );
    hotelBookingsService.getAnalytics.mockResolvedValue(
      new Map([
        [
          'h-old',
          {
            hotelId: 'h-old',
            totalBookings: 1,
            confirmedBookings: 1,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 20_000,
          },
        ],
      ]),
    );
    flightBookingsService.getAnalytics.mockResolvedValue(new Map());

    const res = await service.getAnalytics({
      page: 1,
      limit: 10,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0]).toMatchObject({
      providerId: 'h-old',
      providerName: 'Old Closed Hotel',
      totalBookings: 1,
      revenue: { totalMinor: 20_000, currency: 'USD' },
    });
  });

  it('paginates per GEN-05 with page and limit slicing', async () => {
    flightsService.findAllSummaries.mockResolvedValue([
      { id: 'a1', name: 'Sky 1' },
      { id: 'a2', name: 'Sky 2' },
      { id: 'a3', name: 'Sky 3' },
    ]);
    hotelsService.findAllSummaries.mockResolvedValue([]);

    flightBookingsService.getAnalytics.mockResolvedValue(
      new Map([
        [
          'a1',
          {
            airlineId: 'a1',
            airlineName: 'Sky 1',
            totalBookings: 1,
            confirmedBookings: 1,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 300,
          },
        ],
        [
          'a2',
          {
            airlineId: 'a2',
            airlineName: 'Sky 2',
            totalBookings: 1,
            confirmedBookings: 1,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 200,
          },
        ],
        [
          'a3',
          {
            airlineId: 'a3',
            airlineName: 'Sky 3',
            totalBookings: 1,
            confirmedBookings: 1,
            cancelledBookings: 0,
            pendingBookings: 0,
            revenueMinor: 100,
          },
        ],
      ]),
    );
    hotelBookingsService.getAnalytics.mockResolvedValue(new Map());

    const page1 = await service.getAnalytics({ page: 1, limit: 2 });
    expect(page1.total).toBe(3);
    expect(page1.items.map((i) => i.providerId)).toEqual(['a1', 'a2']);

    const page2 = await service.getAnalytics({ page: 2, limit: 2 });
    expect(page2.total).toBe(3);
    expect(page2.items.map((i) => i.providerId)).toEqual(['a3']);
  });
});
