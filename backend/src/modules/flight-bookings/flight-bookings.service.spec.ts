import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { keptRevenueExpr } from '../../common/booking/booking-analytics';
import { BookingStatus } from '../../common/enums/shared.enums';
import { FlightsService } from '../flights/flights.service';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightBooking } from './schemas/flight-booking.schema';

const chain = (result: unknown) => {
  const query = {
    sort: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(result),
  };
  return query;
};

const snapshot = (
  airlineId: Types.ObjectId,
  airlineName: string,
  dep: string,
  arr: string,
  originTimeZone = 'UTC',
  destinationTimeZone = 'UTC',
) => ({
  flightSnapshot: {
    airlineId,
    airlineName,
    originTimeZone,
    destinationTimeZone,
    departureUtc: new Date(dep),
    arrivalUtc: new Date(arr),
  },
});

describe('FlightBookingsService', () => {
  let service: FlightBookingsService;
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    aggregate: jest.fn(),
  };
  const flightsService = { findFlightTimes: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: model },
        { provide: FlightsService, useValue: flightsService },
      ],
    }).compile();

    service = module.get(FlightBookingsService);
  });

  describe('listForAdmin (ACC-17)', () => {
    it('filters by status and booking-date window, newest first, limited to take', async () => {
      const find = chain([]);
      model.find.mockReturnValue(find);
      model.countDocuments.mockReturnValue(chain(4));
      const createdFrom = new Date('2026-10-01T00:00:00Z');
      const createdBefore = new Date('2026-10-04T00:00:00Z');

      const result = await service.listForAdmin({
        status: BookingStatus.CANCELLED,
        createdFrom,
        createdBefore,
        take: 40,
      });

      const expected = {
        status: BookingStatus.CANCELLED,
        createdAt: { $gte: createdFrom, $lt: createdBefore },
      };
      expect(model.find).toHaveBeenCalledWith(expected);
      expect(model.countDocuments).toHaveBeenCalledWith(expected);
      expect(find.sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
      expect(find.limit).toHaveBeenCalledWith(40);
      expect(result).toEqual({ rows: [], total: 4 });
    });

    it('uses an open-ended date bound and no filter when none is given', async () => {
      model.find.mockReturnValue(chain([]));
      model.countDocuments.mockReturnValue(chain(0));
      const createdBefore = new Date('2026-10-04T00:00:00Z');

      await service.listForAdmin({ createdBefore, take: 20 });
      await service.listForAdmin({ take: 20 });

      expect(model.find).toHaveBeenNthCalledWith(1, { createdAt: { $lt: createdBefore } });
      expect(model.find).toHaveBeenNthCalledWith(2, {});
    });

    it('maps snapshots to distinct airlines and the overall travel window', async () => {
      const sky = new Types.ObjectId();
      const blue = new Types.ObjectId();
      const id = new Types.ObjectId();
      const userId = new Types.ObjectId();
      const createdAt = new Date('2026-10-03T00:00:00Z');
      model.find.mockReturnValue(
        chain([
          {
            _id: id,
            userId,
            bookingReference: null,
            segments: [
              snapshot(sky, 'Sky Air', '2026-11-10T08:00:00Z', '2026-11-10T13:00:00Z', 'Africa/Cairo', 'Europe/London'),
              snapshot(blue, 'Blue Wings', '2026-11-17T09:30:00Z', '2026-11-17T14:30:00Z', 'Europe/London', 'Asia/Dubai'),
              snapshot(sky, 'Sky Air', '2026-11-18T09:30:00Z', '2026-11-18T10:30:00Z', 'Asia/Dubai', 'Africa/Cairo'),
            ],
            priceSnapshot: { totalMinor: 60_000, currency: 'USD' },
            status: BookingStatus.PENDING_PAYMENT,
            createdAt,
          },
        ]),
      );
      model.countDocuments.mockReturnValue(chain(1));

      const { rows } = await service.listForAdmin({ take: 20 });

      expect(rows).toEqual([
        {
          id: id.toString(),
          userId: userId.toString(),
          reference: null,
          airlines: [
            { id: sky.toString(), name: 'Sky Air' },
            { id: blue.toString(), name: 'Blue Wings' },
          ],
          travelStart: new Date('2026-11-10T08:00:00Z'),
          travelEnd: new Date('2026-11-18T10:30:00Z'),
          // GEN-06: the first departure in its origin's zone, the last arrival in its destination's.
          travelStartLocal: { local: '2026-11-10T10:00', timeZone: 'Africa/Cairo', utcOffset: '+02:00' },
          travelEndLocal: { local: '2026-11-18T12:30', timeZone: 'Africa/Cairo', utcOffset: '+02:00' },
          amount: { totalMinor: 60_000, currency: 'USD' },
          status: BookingStatus.PENDING_PAYMENT,
          createdAt,
        },
      ]);
    });

    it("reads the airports' zones from the snapshots, whatever order the segments are stored in (GEN-06)", async () => {
      const airline = new Types.ObjectId();
      const find = chain([
        {
          _id: new Types.ObjectId(),
          userId: new Types.ObjectId(),
          bookingReference: 'ABC123',
          segments: [
            // The return leg is stored first: New York (UTC-4 in summer) to Paris.
            snapshot(airline, 'Sky Air', '2027-07-20T22:00:00Z', '2027-07-21T06:00:00Z', 'America/New_York', 'Europe/Paris'),
            // The outbound leg: Paris (UTC+2 in summer) to New York.
            snapshot(airline, 'Sky Air', '2027-07-10T08:00:00Z', '2027-07-10T16:00:00Z', 'Europe/Paris', 'America/New_York'),
          ],
          priceSnapshot: { totalMinor: 1, currency: 'USD' },
          status: BookingStatus.CONFIRMED,
          createdAt: new Date('2027-06-01T00:00:00Z'),
        },
      ]);
      model.find.mockReturnValue(find);
      model.countDocuments.mockReturnValue(chain(1));

      const { rows } = await service.listForAdmin({ take: 10 });

      expect(find.select).toHaveBeenCalledWith(
        expect.objectContaining({
          'segments.flightSnapshot.originTimeZone': 1,
          'segments.flightSnapshot.destinationTimeZone': 1,
        }),
      );
      expect(rows[0]).toMatchObject({
        travelStart: new Date('2027-07-10T08:00:00Z'),
        travelEnd: new Date('2027-07-21T06:00:00Z'),
        travelStartLocal: { local: '2027-07-10T10:00', timeZone: 'Europe/Paris', utcOffset: '+02:00' },
        travelEndLocal: { local: '2027-07-21T08:00', timeZone: 'Europe/Paris', utcOffset: '+02:00' },
      });
    });
  });

  // BON-01: the database does the counting (the arithmetic is covered by the e2e suite on a real
  // MongoDB); these pin the filter it is given and how its result is read.
  describe('getAnalytics (BON-01)', () => {
    const facets = (byAirline: unknown[] = [], totals: unknown[] = []) => {
      model.aggregate.mockReturnValue({
        exec: jest.fn().mockResolvedValue([{ byAirline, totals }]),
      });
    };
    const pipeline = () =>
      model.aggregate.mock.calls[0][0] as Record<string, any>[];

    it('dates a booking by its payment, else its creation, and keeps the status filter a filter', async () => {
      facets();
      const from = new Date('2026-10-01T00:00:00.000Z');
      const before = new Date('2026-11-01T00:00:00.000Z');

      await service.getAnalytics({
        periodFrom: from,
        periodBefore: before,
        status: BookingStatus.CANCELLED,
      });

      const range = { $gte: from, $lt: before };
      expect(pipeline()[0]).toEqual({
        $match: {
          $or: [
            { confirmedAt: range },
            { confirmedAt: null, createdAt: range },
          ],
          status: BookingStatus.CANCELLED,
        },
      });
      // Revenue is always "paid and kept", whatever status was asked for.
      expect(pipeline()[1].$addFields.keptMinor).toEqual(keptRevenueExpr);
    });

    it('limits both the bookings and the airline rows to the provider asked for', async () => {
      facets();
      const airlineId = new Types.ObjectId();

      await service.getAnalytics({ providerId: airlineId.toString() });

      expect(pipeline()[0].$match).toEqual({
        'segments.flightSnapshot.airlineId': airlineId,
      });
      const byAirline = pipeline()[2].$facet.byAirline as object[];
      expect(byAirline).toContainEqual({
        $match: { '_id.airline': airlineId },
      });
    });

    it('answers an empty result for a malformed provider id, without querying', async () => {
      const res = await service.getAnalytics({ providerId: 'nope' });

      expect(model.aggregate).not.toHaveBeenCalled();
      expect(res.byAirline.size).toBe(0);
      expect(res.totals.totalBookings).toBe(0);
    });

    it('maps the per-airline rows and the distinct-booking totals', async () => {
      const airlineId = new Types.ObjectId();
      const counts = {
        totalBookings: 2,
        paidBookings: 1,
        cancelledBookings: 1,
        pendingBookings: 0,
        revenueMinor: 15_000,
      };
      facets(
        [{ _id: airlineId, airlineName: 'Nile Air', ...counts }],
        [{ _id: null, ...counts }],
      );

      const res = await service.getAnalytics({});

      expect(res.byAirline.get(airlineId.toString())).toEqual({
        ...counts,
        airlineName: 'Nile Air',
      });
      expect(res.totals).toEqual(counts);
    });
  });
});
