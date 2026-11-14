import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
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
  const model = { find: jest.fn(), countDocuments: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: model },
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

  describe('getAnalytics (BON-01)', () => {
    it('aggregates bookings and revenue per airline correctly', async () => {
      const sky = new Types.ObjectId();
      const blue = new Types.ObjectId();

      const bookings = [
        // Confirmed single airline
        {
          _id: new Types.ObjectId(),
          status: BookingStatus.CONFIRMED,
          priceSnapshot: { totalMinor: 25_000, lines: [] },
          segments: [
            {
              direction: 'OUTBOUND',
              flightSnapshot: { airlineId: sky, airlineName: 'Sky Air' },
            },
          ],
        },
        // Completed single airline
        {
          _id: new Types.ObjectId(),
          status: BookingStatus.COMPLETED,
          priceSnapshot: { totalMinor: 15_000, lines: [] },
          segments: [
            {
              direction: 'OUTBOUND',
              flightSnapshot: { airlineId: sky, airlineName: 'Sky Air' },
            },
          ],
        },
        // Cancelled booking
        {
          _id: new Types.ObjectId(),
          status: BookingStatus.CANCELLED,
          priceSnapshot: { totalMinor: 10_000, lines: [] },
          segments: [
            {
              direction: 'OUTBOUND',
              flightSnapshot: { airlineId: sky, airlineName: 'Sky Air' },
            },
          ],
        },
        // Multi-airline round trip with price lines
        {
          _id: new Types.ObjectId(),
          status: BookingStatus.CONFIRMED,
          priceSnapshot: {
            totalMinor: 50_000,
            lines: [
              { direction: 'OUTBOUND', totalMinor: 30_000 },
              { direction: 'RETURN', totalMinor: 20_000 },
            ],
          },
          segments: [
            {
              direction: 'OUTBOUND',
              flightSnapshot: { airlineId: sky, airlineName: 'Sky Air' },
            },
            {
              direction: 'RETURN',
              flightSnapshot: { airlineId: blue, airlineName: 'Blue Wings' },
            },
          ],
        },
      ];

      model.find.mockReturnValue(chain(bookings));

      const res = await service.getAnalytics({});

      const skyRow = res.get(sky.toString());
      expect(skyRow).toBeDefined();
      expect(skyRow?.totalBookings).toBe(4);
      expect(skyRow?.confirmedBookings).toBe(3);
      expect(skyRow?.cancelledBookings).toBe(1);
      expect(skyRow?.revenueMinor).toBe(25_000 + 15_000 + 30_000); // 70_000

      const blueRow = res.get(blue.toString());
      expect(blueRow).toBeDefined();
      expect(blueRow?.totalBookings).toBe(1);
      expect(blueRow?.confirmedBookings).toBe(1);
      expect(blueRow?.revenueMinor).toBe(20_000);
    });

    it('passes date range and providerId filters to query', async () => {
      const from = new Date('2026-10-01T00:00:00.000Z');
      const before = new Date('2026-11-01T00:00:00.000Z');
      const providerId = new Types.ObjectId().toString();

      model.find.mockReturnValue(chain([]));

      await service.getAnalytics({
        createdFrom: from,
        createdBefore: before,
        status: BookingStatus.CONFIRMED,
        providerId,
      });

      expect(model.find).toHaveBeenCalledWith({
        status: BookingStatus.CONFIRMED,
        createdAt: { $gte: from, $lt: before },
        'segments.flightSnapshot.airlineId': new Types.ObjectId(providerId),
      });
    });
  });
});
