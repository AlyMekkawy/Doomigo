import { BadRequestException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { INFANTS_OCCUPY_SEAT } from '../../config/business.constants';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { SearchFlightsQueryDto } from './dto/search-flights-query.dto';
import { FlightStatus } from './flights.enums';
import {
  FLIGHT_BOOKING_NOTIFIER,
  FlightsService,
  SearchedFlight,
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
  const cabin = (seatsAvailable: number, cabinClass = 'ECONOMY') => ({
    _id: new Types.ObjectId(),
    cabinClass,
    capacity: 10,
    seatsAvailable,
    heldCount: 10 - seatsAvailable,
    confirmedCount: 0,
    priceMinor: 10000,
    fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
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
    expect(pipeline[3]).toEqual({ $sort: { departureUtc: 1, _id: 1 } });
    expect(pipeline[4].$facet.items).toEqual([{ $skip: 8 }, { $limit: 4 }]);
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

    const page = await service.searchFlights(query());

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
});
