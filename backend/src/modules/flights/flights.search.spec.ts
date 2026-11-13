import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import type { Paginated } from '../../common/dto/pagination-query.dto';
import { CabinClass } from '../../common/enums/shared.enums';
import { StorageService } from '../../common/media/storage.service';
import { INFANTS_OCCUPY_SEAT } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { SearchFlightsQueryDto } from './dto/search-flights-query.dto';
import { FlightSearchSortBy, FlightStatus, SortOrder } from './flights.enums';
import {
  FLIGHT_BOOKING_NOTIFIER,
  FlightSearchResult,
  FlightsService,
  RoundTripFlightSearchResult,
  SearchedFlight,
  searchCabinCondition,
  searchSortStage,
  seatsNeededFor,
  toFlightSearchResult,
} from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

// FLT-11: GET /api/flights/search. The query itself runs against MongoDB in
// test/flights-search.e2e-spec.ts; these tests cover validation order and mapping.
describe('FlightsService.searchFlights (FLT-11)', () => {
  let service: FlightsService;
  const aggregate = jest.fn();
  const flightModel = { aggregate };
  const airlineModel = { collection: { name: 'airlines' } };
  const referenceDataService = { validateAirportsExist: jest.fn() };

  const zones = {
    originTimeZone: 'Africa/Cairo',
    destinationTimeZone: 'Asia/Dubai',
  };
  const query = (fields: Partial<SearchFlightsQueryDto> = {}) =>
    Object.assign(new SearchFlightsQueryDto(), {
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departureDate: '2026-12-01',
      adults: 2,
      children: 1,
      infants: 1,
      page: 1,
      limit: 10,
      ...fields,
    });
  const cabin = (
    seatsAvailable: number,
    cabinClass = 'ECONOMY',
    priceMinor = 10000,
  ) => ({
    _id: new Types.ObjectId(),
    cabinClass,
    capacity: 10,
    seatsAvailable,
    heldCount: 10 - seatsAvailable,
    confirmedCount: 0,
    priceMinor,
    fares: {
      adultMinor: priceMinor,
      childMinor: priceMinor,
      infantMinor: Math.floor(priceMinor / 10),
    },
    currency: 'USD',
    freeBagCount: 1,
    maxWeightKgPerBag: 23,
  });
  const searchedFlight = (cabins: ReturnType<typeof cabin>[]) =>
    ({
      _id: new Types.ObjectId(),
      airlineId: new Types.ObjectId(),
      flightNumber: 'MS777',
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departureLocal: '2026-12-01T10:00',
      arrivalLocal: '2026-12-01T14:00',
      departureLocalDate: '2026-12-01',
      departureUtc: new Date('2026-12-01T08:00:00.000Z'),
      arrivalUtc: new Date('2026-12-01T10:00:00.000Z'),
      status: FlightStatus.SCHEDULED,
      cabins,
      lastScheduleChangeAt: null,
      createdAt: new Date('2026-11-01T00:00:00.000Z'),
      updatedAt: new Date('2026-11-01T00:00:00.000Z'),
      airline: {
        _id: new Types.ObjectId(),
        name: 'EgyptAir',
        code: 'MS',
        logo: { url: '/uploads/ms.png' },
      },
    }) as unknown as SearchedFlight;
  const aggregateReturns = (items: SearchedFlight[], total = items.length) =>
    aggregate.mockReturnValue({
      exec: jest
        .fn()
        .mockResolvedValue([{ items, total: total ? [{ count: total }] : [] }]),
    });

  beforeEach(async () => {
    jest.resetAllMocks();
    referenceDataService.validateAirportsExist.mockResolvedValue({
      originAirportId: { timeZone: zones.originTimeZone },
      destinationAirportId: { timeZone: zones.destinationTimeZone },
    });
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: airlineModel },
        { provide: getModelToken(Flight.name), useValue: flightModel },
        { provide: ReferenceDataService, useValue: referenceDataService },
        { provide: UsersService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: FLIGHT_BOOKING_NOTIFIER, useValue: {} },
      ],
    }).compile();
    service = module.get(FlightsService);
  });

  it('rejects identical airports on destinationAirportId before any lookup', async () => {
    const error = await service
      .searchFlights(query({ destinationAirportId: 'CAI' }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(BadRequestException);
    expect((error as BadRequestException).getResponse()).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { destinationAirportId: [expect.any(String)] },
    });
    expect(referenceDataService.validateAirportsExist).not.toHaveBeenCalled();
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('checks both airports against the list (FLT-02) and runs no query when one is unknown', async () => {
    referenceDataService.validateAirportsExist.mockRejectedValue(
      new BadRequestException({ code: 'VALIDATION_FAILED' }),
    );
    await expect(service.searchFlights(query())).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(referenceDataService.validateAirportsExist).toHaveBeenCalledWith({
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
    });
    expect(aggregate).not.toHaveBeenCalled();
  });

  it('matches Scheduled, future flights on the local date with a cabin for the seats needed', async () => {
    aggregateReturns([]);
    const before = Date.now();

    await service.searchFlights(query({ page: 3, limit: 4 }));

    const [pipeline] = aggregate.mock.calls[0] as [Record<string, any>[]];
    const match = pipeline[0].$match;
    expect(match).toMatchObject({
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      status: FlightStatus.SCHEDULED,
      departureLocalDate: '2026-12-01',
      cabins: { $elemMatch: { seatsAvailable: { $gte: 3 } } },
    });
    expect(match.departureUtc.$gt.getTime()).toBeGreaterThanOrEqual(before);
    // ACC-15: only active airlines are joined, and flights without one are dropped.
    expect(pipeline[1].$lookup.from).toBe('airlines');
    expect(pipeline[1].$lookup.pipeline[0].$match.isActive).toBe(true);
    expect(pipeline[2]).toEqual({ $unwind: '$airline' });
    // FLT-15: no price range by default, sorted by departure time ascending.
    expect(match.cabins.$elemMatch).not.toHaveProperty(['fares.adultMinor']);
    expect(pipeline[3].$addFields).toHaveProperty('lowestPriceMinor');
    expect(pipeline[3].$addFields.durationMs).toEqual({
      $subtract: ['$arrivalUtc', '$departureUtc'],
    });
    expect(pipeline[4]).toEqual({ $sort: { departureUtc: 1, _id: 1 } });
    // The sort keys are internal: they are dropped before the items are returned.
    expect(pipeline[5].$facet.items).toEqual([
      { $skip: 8 },
      { $limit: 4 },
      { $unset: ['lowestPriceMinor', 'durationMs'] },
    ]);
  });

  it('FLT-15: puts the price range on the same cabin as the seat check, and sorts as asked', async () => {
    aggregateReturns([]);

    await service.searchFlights(
      query({
        minPriceMinor: 5000,
        maxPriceMinor: 20000,
        sortBy: FlightSearchSortBy.PRICE,
        sortOrder: SortOrder.DESC,
      }),
    );

    const [pipeline] = aggregate.mock.calls[0] as [Record<string, any>[]];
    expect(pipeline[0].$match.cabins).toEqual({
      $elemMatch: {
        seatsAvailable: { $gte: 3 },
        'fares.adultMinor': { $gte: 5000, $lte: 20000 },
      },
    });
    // The price sort key only looks at the cabins the result will list.
    expect(
      pipeline[3].$addFields.lowestPriceMinor.$min.$map.input.$filter.cond,
    ).toEqual({
      $and: [
        { $gte: ['$$cabin.seatsAvailable', 3] },
        { $gte: ['$$cabin.fares.adultMinor', 5000] },
        { $lte: ['$$cabin.fares.adultMinor', 20000] },
      ],
    });
    expect(pipeline[4]).toEqual({
      $sort: { lowestPriceMinor: -1, departureUtc: 1, _id: 1 },
    });
  });

  it('FLT-15: lists only the cabins with enough seats inside the price range', async () => {
    const cheap = cabin(5, 'ECONOMY', 10000);
    const inRange = cabin(5, 'PREMIUM_ECONOMY', 30000);
    const inRangeTooFew = cabin(2, 'BUSINESS', 40000);
    const tooDear = cabin(5, 'FIRST', 90000);
    aggregateReturns([
      searchedFlight([cheap, inRange, inRangeTooFew, tooDear]),
    ]);

    const page = (await service.searchFlights(
      query({ minPriceMinor: 30000, maxPriceMinor: 50000 }),
    )) as Paginated<FlightSearchResult>;

    expect(page.items[0].cabins.map((c) => c.id)).toEqual([
      inRange._id.toString(),
    ]);
  });

  it('returns an empty page when no flight matches (no flights found)', async () => {
    aggregateReturns([], 0);
    await expect(service.searchFlights(query())).resolves.toEqual({
      items: [],
      page: 1,
      limit: 10,
      total: 0,
    });
  });

  it('returns each flight with its airline, local times and only the cabins with enough seats', async () => {
    const enough = cabin(3, 'ECONOMY');
    const tooFew = cabin(2, 'BUSINESS');
    const flight = searchedFlight([enough, tooFew]);
    aggregateReturns([flight], 7);

    const page = (await service.searchFlights(
      query(),
    )) as Paginated<FlightSearchResult>;

    expect(page.total).toBe(7);
    expect(page.items).toHaveLength(1);
    const [result] = page.items;
    expect(result).toMatchObject({
      id: flight._id.toString(),
      flightNumber: 'MS777',
      departureLocal: '2026-12-01T10:00',
      originTimeZone: 'Africa/Cairo',
      destinationTimeZone: 'Asia/Dubai',
      departureUtcOffset: '+02:00',
      arrivalUtcOffset: '+04:00',
      airline: {
        id: flight.airline._id.toString(),
        name: 'EgyptAir',
        code: 'MS',
        logoUrl: '/uploads/ms.png',
      },
    });
    expect(result.cabins.map((c) => c.id)).toEqual([enough._id.toString()]);
    expect(result.cabins[0]).not.toHaveProperty('heldCount');
  });
  describe('FLT-12(c) cabin-class filter', () => {
    it('puts the class on the same cabin as the seat and price checks', async () => {
      aggregateReturns([]);

      await service.searchFlights(
        query({
          cabinClass: CabinClass.BUSINESS,
          maxPriceMinor: 50000,
          sortBy: FlightSearchSortBy.PRICE,
        }),
      );

      const [pipeline] = aggregate.mock.calls[0] as [Record<string, any>[]];
      expect(pipeline[0].$match.cabins).toEqual({
        $elemMatch: {
          cabinClass: CabinClass.BUSINESS,
          seatsAvailable: { $gte: 3 },
          'fares.adultMinor': { $lte: 50000 },
        },
      });
      // The PRICE sort key only looks at the cabin of that class.
      expect(
        pipeline[3].$addFields.lowestPriceMinor.$min.$map.input.$filter.cond,
      ).toEqual({
        $and: [
          { $eq: ['$$cabin.cabinClass', CabinClass.BUSINESS] },
          { $gte: ['$$cabin.seatsAvailable', 3] },
          { $lte: ['$$cabin.fares.adultMinor', 50000] },
        ],
      });
    });

    it('lists only the cabin of that class', async () => {
      const economy = cabin(5, 'ECONOMY', 10000);
      const business = cabin(5, 'BUSINESS', 40000);
      aggregateReturns([searchedFlight([economy, business])]);

      const page = (await service.searchFlights(
        query({ cabinClass: CabinClass.BUSINESS }),
      )) as Paginated<FlightSearchResult>;

      expect(page.items[0].cabins.map((c) => c.id)).toEqual([
        business._id.toString(),
      ]);
    });
  });

  describe('FLT-12(a) round trip', () => {
    it('returns the one-way page, with one query, when there is no returnDate', async () => {
      aggregateReturns([], 0);
      await expect(service.searchFlights(query())).resolves.toEqual({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });
      expect(aggregate).toHaveBeenCalledTimes(1);
    });

    it('also searches the reversed route on returnDate with the same criteria', async () => {
      aggregateReturns([]);

      await service.searchFlights(
        query({
          returnDate: '2026-12-08',
          cabinClass: CabinClass.ECONOMY,
          minPriceMinor: 1000,
          sortBy: FlightSearchSortBy.DURATION,
          page: 2,
          limit: 5,
        }),
      );

      // The airports are validated once, for both directions.
      expect(referenceDataService.validateAirportsExist).toHaveBeenCalledTimes(
        1,
      );
      expect(aggregate).toHaveBeenCalledTimes(2);
      const [outbound, inbound] = aggregate.mock.calls.map(
        ([pipeline]) => pipeline as Record<string, any>[],
      );
      expect(outbound[0].$match).toMatchObject({
        originAirportId: 'CAI',
        destinationAirportId: 'DXB',
        departureLocalDate: '2026-12-01',
      });
      expect(inbound[0].$match).toMatchObject({
        originAirportId: 'DXB',
        destinationAirportId: 'CAI',
        departureLocalDate: '2026-12-08',
        status: FlightStatus.SCHEDULED,
      });
      for (const pipeline of [outbound, inbound]) {
        expect(pipeline[0].$match.cabins).toEqual({
          $elemMatch: {
            cabinClass: CabinClass.ECONOMY,
            seatsAvailable: { $gte: 3 },
            'fares.adultMinor': { $gte: 1000 },
          },
        });
        expect(pipeline[4]).toEqual({
          $sort: { durationMs: 1, departureUtc: 1, _id: 1 },
        });
        expect(pipeline[5].$facet.items.slice(0, 2)).toEqual([
          { $skip: 5 },
          { $limit: 5 },
        ]);
      }
    });

    it('returns both lists, each with its own total and the right local times', async () => {
      const out = searchedFlight([cabin(5)]);
      const back = Object.assign(searchedFlight([cabin(5)]), {
        flightNumber: 'MS778',
        originAirportId: 'DXB',
        destinationAirportId: 'CAI',
        departureLocal: '2026-12-08T09:00',
        arrivalLocal: '2026-12-08T11:00',
        departureLocalDate: '2026-12-08',
        departureUtc: new Date('2026-12-08T05:00:00.000Z'),
        arrivalUtc: new Date('2026-12-08T09:00:00.000Z'),
      }) as SearchedFlight;
      const exec = jest
        .fn()
        .mockResolvedValueOnce([{ items: [out], total: [{ count: 4 }] }])
        .mockResolvedValueOnce([{ items: [back], total: [{ count: 1 }] }]);
      aggregate.mockReturnValue({ exec });

      const result = (await service.searchFlights(
        query({ returnDate: '2026-12-08' }),
      )) as RoundTripFlightSearchResult;

      expect(result.outbound).toMatchObject({ page: 1, limit: 10, total: 4 });
      expect(result.return).toMatchObject({ page: 1, limit: 10, total: 1 });
      expect(result.outbound.items[0]).toMatchObject({
        flightNumber: 'MS777',
        originTimeZone: 'Africa/Cairo',
        destinationTimeZone: 'Asia/Dubai',
      });
      // GEN-06: the return departs from Dubai, so its zones are swapped.
      expect(result.return.items[0]).toMatchObject({
        flightNumber: 'MS778',
        originTimeZone: 'Asia/Dubai',
        destinationTimeZone: 'Africa/Cairo',
        departureUtcOffset: '+04:00',
        arrivalUtcOffset: '+02:00',
      });
    });

    it('returns an empty return list when no flight comes back that day', async () => {
      const exec = jest
        .fn()
        .mockResolvedValueOnce([
          { items: [searchedFlight([cabin(5)])], total: [{ count: 1 }] },
        ])
        .mockResolvedValueOnce([{ items: [], total: [] }]);
      aggregate.mockReturnValue({ exec });

      const result = (await service.searchFlights(
        query({ returnDate: '2026-12-08' }),
      )) as RoundTripFlightSearchResult;

      expect(result.outbound.total).toBe(1);
      expect(result.return).toEqual({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });
    });
  });
});

describe('seatsNeededFor (FLT-11, SCHEMA.md §4.2)', () => {
  it('counts adults and children; infants only when they occupy a seat', () => {
    expect(seatsNeededFor({ adults: 2, children: 1, infants: 2 })).toBe(
      INFANTS_OCCUPY_SEAT ? 5 : 3,
    );
  });

  it('is configured for lap infants (VERIFY-10)', () => {
    expect(INFANTS_OCCUPY_SEAT).toBe(false);
  });
});

describe('toFlightSearchResult', () => {
  it('shows a null logo when the airline has none', () => {
    const flight = {
      _id: new Types.ObjectId(),
      airlineId: new Types.ObjectId(),
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departureUtc: new Date('2026-12-01T08:00:00.000Z'),
      arrivalUtc: new Date('2026-12-01T10:00:00.000Z'),
      status: FlightStatus.SCHEDULED,
      cabins: [],
      airline: { _id: new Types.ObjectId(), name: 'X', code: 'XX', logo: null },
    } as unknown as SearchedFlight;
    const result = toFlightSearchResult(
      flight,
      { originTimeZone: 'Africa/Cairo', destinationTimeZone: 'Asia/Dubai' },
      1,
    );
    expect(result.airline.logoUrl).toBeNull();
    expect(result.cabins).toEqual([]);
  });

  it('FLT-12(c): keeps only the cabins of the requested class', () => {
    const flight = {
      _id: new Types.ObjectId(),
      airlineId: new Types.ObjectId(),
      departureUtc: new Date('2026-12-01T08:00:00.000Z'),
      arrivalUtc: new Date('2026-12-01T10:00:00.000Z'),
      status: FlightStatus.SCHEDULED,
      cabins: ['ECONOMY', 'FIRST'].map((cabinClass) => ({
        _id: new Types.ObjectId(),
        cabinClass,
        capacity: 5,
        seatsAvailable: 5,
        fares: { adultMinor: 100, childMinor: 100, infantMinor: 10 },
      })),
      airline: { _id: new Types.ObjectId(), name: 'X', code: 'XX', logo: null },
    } as unknown as SearchedFlight;
    const zonesHere = {
      originTimeZone: 'Africa/Cairo',
      destinationTimeZone: 'Asia/Dubai',
    };
    expect(
      toFlightSearchResult(
        flight,
        zonesHere,
        1,
        {},
        CabinClass.FIRST,
      ).cabins.map((c) => c.cabinClass),
    ).toEqual(['FIRST']);
    expect(
      toFlightSearchResult(flight, zonesHere, 1).cabins.map(
        (c) => c.cabinClass,
      ),
    ).toEqual(['ECONOMY', 'FIRST']);
  });
});

describe('searchCabinCondition (FLT-11, FLT-12, FLT-15)', () => {
  it('adds the cabin class when one is given (FLT-12(c))', () => {
    expect(searchCabinCondition(2, {}, CabinClass.FIRST)).toEqual({
      cabinClass: CabinClass.FIRST,
      seatsAvailable: { $gte: 2 },
    });
    expect(searchCabinCondition(2, {}, undefined)).not.toHaveProperty(
      'cabinClass',
    );
  });

  it('only checks the seats without a price range', () => {
    expect(searchCabinCondition(2)).toEqual({ seatsAvailable: { $gte: 2 } });
    expect(searchCabinCondition(2, {})).toEqual({
      seatsAvailable: { $gte: 2 },
    });
  });

  it('adds each bound that is given, inclusive, including 0', () => {
    expect(searchCabinCondition(1, { minPriceMinor: 0 })).toEqual({
      seatsAvailable: { $gte: 1 },
      'fares.adultMinor': { $gte: 0 },
    });
    expect(searchCabinCondition(1, { maxPriceMinor: 500 })).toEqual({
      seatsAvailable: { $gte: 1 },
      'fares.adultMinor': { $lte: 500 },
    });
    expect(
      searchCabinCondition(1, { minPriceMinor: 500, maxPriceMinor: 500 }),
    ).toEqual({
      seatsAvailable: { $gte: 1 },
      'fares.adultMinor': { $gte: 500, $lte: 500 },
    });
  });
});

describe('searchSortStage (FLT-15)', () => {
  it.each([
    [
      FlightSearchSortBy.DEPARTURE_TIME,
      SortOrder.ASC,
      { departureUtc: 1, _id: 1 },
    ],
    [
      FlightSearchSortBy.DEPARTURE_TIME,
      SortOrder.DESC,
      { departureUtc: -1, _id: 1 },
    ],
    [
      FlightSearchSortBy.PRICE,
      SortOrder.ASC,
      { lowestPriceMinor: 1, departureUtc: 1, _id: 1 },
    ],
    [
      FlightSearchSortBy.PRICE,
      SortOrder.DESC,
      { lowestPriceMinor: -1, departureUtc: 1, _id: 1 },
    ],
    [
      FlightSearchSortBy.DURATION,
      SortOrder.ASC,
      { durationMs: 1, departureUtc: 1, _id: 1 },
    ],
    [
      FlightSearchSortBy.DURATION,
      SortOrder.DESC,
      { durationMs: -1, departureUtc: 1, _id: 1 },
    ],
  ])('%s %s', (sortBy, sortOrder, expected) => {
    const stage = searchSortStage(sortBy, sortOrder);
    expect(stage).toEqual(expected);
    // Key order matters to MongoDB; every sort ends with _id so equal keys never swap pages.
    expect(Object.keys(stage)).toEqual(Object.keys(expected));
  });
});
