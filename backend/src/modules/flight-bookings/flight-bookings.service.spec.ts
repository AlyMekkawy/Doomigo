import { HttpException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../../config/business.constants';
import { FlightStatus } from '../flights/flights.enums';
import { BookableFlight, FlightsService } from '../flights/flights.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateFlightHoldDto } from './dto/create-flight-hold.dto';
import {
  HoldReleaseReason,
  HoldStatus,
  TripDirection,
  TripType,
} from './flight-bookings.enums';
import { FlightBookingsService } from './flight-bookings.service';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightHold } from './schemas/flight-hold.schema';

const errorOf = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    const http = error as HttpException;
    return { status: http.getStatus(), body: http.getResponse() as Record<string, unknown> };
  }
  throw new Error('expected the call to fail');
};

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

const snapshot = (airlineId: Types.ObjectId, airlineName: string, dep: string, arr: string) => ({
  flightSnapshot: {
    airlineId,
    airlineName,
    departureUtc: new Date(dep),
    arrivalUtc: new Date(arr),
  },
});

describe('FlightBookingsService', () => {
  let service: FlightBookingsService;
  const model = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    updateOne: jest.fn(),
    updateMany: jest.fn(),
  };
  const holdModel = { create: jest.fn(), find: jest.fn(), findOneAndUpdate: jest.fn() };
  const flightsService = {
    findBookableFlights: jest.fn(),
    reserveSeats: jest.fn(),
    releaseHeldSeats: jest.fn(),
  };
  const notificationsService = { notify: jest.fn() };
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightBookingsService,
        { provide: getModelToken(FlightBooking.name), useValue: model },
        { provide: getModelToken(FlightHold.name), useValue: holdModel },
        { provide: getConnectionToken(), useValue: connection },
        { provide: FlightsService, useValue: flightsService },
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    service = module.get(FlightBookingsService);
  });

  describe('createHold (FLT-22)', () => {
    const userId = new Types.ObjectId().toString();
    const outId = new Types.ObjectId().toString();
    const backId = new Types.ObjectId().toString();
    const outCabin = new Types.ObjectId().toString();
    const backCabin = new Types.ObjectId().toString();
    const inDays = (days: number) => new Date(Date.now() + days * 86_400_000);

    const flight = (fields: Partial<BookableFlight>): BookableFlight => ({
      id: outId,
      airlineId: 'a1',
      flightNumber: 'MS777',
      originAirportId: 'CAI',
      destinationAirportId: 'LHR',
      departureUtc: inDays(5),
      arrivalUtc: new Date(inDays(5).getTime() + 5 * 3_600_000),
      status: FlightStatus.SCHEDULED,
      cabins: [{ id: outCabin, cabinClass: CabinClass.ECONOMY }],
      ...fields,
    });
    const back = flight({
      id: backId,
      originAirportId: 'LHR',
      destinationAirportId: 'CAI',
      departureUtc: inDays(10),
      arrivalUtc: inDays(10.2),
      cabins: [{ id: backCabin, cabinClass: CabinClass.BUSINESS }],
    });

    const oneWay = (counts = { adults: 2, children: 1, infants: 1 }): CreateFlightHoldDto => ({
      tripType: TripType.ONE_WAY,
      items: [{ direction: TripDirection.OUTBOUND, flightId: outId, cabinId: outCabin }],
      passengerCounts: counts,
    });
    const roundTrip = (): CreateFlightHoldDto => ({
      tripType: TripType.ROUND_TRIP,
      // Sent RETURN first: the hold still stores OUTBOUND first.
      items: [
        { direction: TripDirection.RETURN, flightId: backId, cabinId: backCabin },
        { direction: TripDirection.OUTBOUND, flightId: outId, cabinId: outCabin },
      ],
      passengerCounts: { adults: 1, children: 0, infants: 0 },
    });

    const arrangeFlights = (...flights: BookableFlight[]) =>
      flightsService.findBookableFlights.mockResolvedValue(
        new Map(flights.map((f) => [f.id, f])),
      );
    const arrangeCreate = () =>
      holdModel.create.mockImplementation(([doc]: [Record<string, unknown>]) =>
        Promise.resolve([
          {
            toObject: () => ({
              _id: new Types.ObjectId(),
              createdAt: new Date(),
              ...doc,
            }),
          },
        ]),
      );

    it('reserves adults + children seats (infants take none) and holds them for 10 minutes', async () => {
      arrangeFlights(flight({}));
      flightsService.reserveSeats.mockResolvedValue(true);
      arrangeCreate();
      const before = Date.now();

      const hold = await service.createHold(userId, oneWay());

      expect(flightsService.reserveSeats).toHaveBeenCalledTimes(1);
      expect(flightsService.reserveSeats).toHaveBeenCalledWith(
        expect.objectContaining({ seatCount: 3 }),
        session,
      );
      const [[[doc]]] = holdModel.create.mock.calls as [[Record<string, any>]][];
      expect(doc.userId.toString()).toBe(userId);
      expect(doc.status).toBe(HoldStatus.ACTIVE);
      const expiresIn = (doc.expiresAt as Date).getTime() - before;
      expect(expiresIn).toBeGreaterThanOrEqual(FLIGHT_HOLD_MINUTES * 60_000);
      expect(expiresIn).toBeLessThan(FLIGHT_HOLD_MINUTES * 60_000 + 5_000);
      expect(session.commitTransaction).toHaveBeenCalled();
      expect(hold).toEqual(
        expect.objectContaining({
          tripType: TripType.ONE_WAY,
          status: HoldStatus.ACTIVE,
          passengerCounts: { adults: 2, children: 1, infants: 1 },
          items: [
            {
              direction: TripDirection.OUTBOUND,
              flightId: outId,
              cabinId: outCabin,
              cabinClass: CabinClass.ECONOMY,
              seatCount: 3,
            },
          ],
        }),
      );
    });

    it('holds both legs of a round trip, outbound first, with each cabin class', async () => {
      arrangeFlights(flight({}), back);
      flightsService.reserveSeats.mockResolvedValue(true);
      arrangeCreate();

      const hold = await service.createHold(userId, roundTrip());

      expect(hold.items.map((i) => [i.direction, i.cabinClass])).toEqual([
        [TripDirection.OUTBOUND, CabinClass.ECONOMY],
        [TripDirection.RETURN, CabinClass.BUSINESS],
      ]);
      expect(flightsService.reserveSeats).toHaveBeenCalledTimes(2);
    });

    it('aborts without inserting a hold when a leg lacks seats (no partial round trip)', async () => {
      arrangeFlights(flight({}), back);
      flightsService.reserveSeats
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);

      const { status, body } = await errorOf(service.createHold(userId, roundTrip()));

      expect(status).toBe(409);
      expect(body.code).toBe('INSUFFICIENT_INVENTORY');
      expect(body.message).toContain('return');
      expect(holdModel.create).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalled();
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it.each([
      ['an unknown flight', () => arrangeFlights(), 404, 'NOT_FOUND'],
      [
        'a cabin not on the flight',
        () => arrangeFlights(flight({ cabins: [] })),
        404,
        'NOT_FOUND',
      ],
      [
        'a cancelled flight',
        () => arrangeFlights(flight({ status: FlightStatus.CANCELLED })),
        409,
        'INSUFFICIENT_INVENTORY',
      ],
      [
        'a flight that has departed',
        () => arrangeFlights(flight({ departureUtc: new Date(Date.now() - 1000) })),
        409,
        'INSUFFICIENT_INVENTORY',
      ],
    ])('rejects %s before reserving anything', async (_label, arrange, status, code) => {
      arrange();

      const error = await errorOf(service.createHold(userId, oneWay()));

      expect(error.status).toBe(status);
      expect(error.body.code).toBe(code);
      expect(flightsService.reserveSeats).not.toHaveBeenCalled();
    });

    it.each([
      ['does not fly back to the origin', { destinationAirportId: 'DXB' }],
      ['leaves from elsewhere', { originAirportId: 'DXB' }],
      ['departs before the outbound arrives', { departureUtc: inDays(5.1) }],
    ])('rejects a return flight that %s', async (_label, fields) => {
      arrangeFlights(flight({}), { ...back, ...fields });

      const { status, body } = await errorOf(service.createHold(userId, roundTrip()));

      expect(status).toBe(400);
      expect(body.details).toEqual({ items: [expect.any(String)] });
      expect(flightsService.reserveSeats).not.toHaveBeenCalled();
    });
  });

  describe('completeFinishedBookings (GEN-11)', () => {
    it('moves Confirmed bookings whose every segment has arrived to Completed, in one conditional update', async () => {
      const now = new Date('2026-11-10T12:00:00Z');
      model.updateMany.mockReturnValue(chain({ modifiedCount: 2 }));

      await expect(service.completeFinishedBookings(now)).resolves.toEqual({
        completed: 2,
      });

      expect(model.updateMany).toHaveBeenCalledWith(
        {
          status: BookingStatus.CONFIRMED,
          'segments.flightSnapshot.arrivalUtc': { $lte: now },
          segments: {
            $not: { $elemMatch: { 'flightSnapshot.arrivalUtc': { $gt: now } } },
          },
        },
        { $set: { status: BookingStatus.COMPLETED, completedAt: now } },
      );
    });
  });

  describe('expireDueHolds (FLT-22, GEN-11)', () => {
    const now = new Date('2026-11-10T12:00:00Z');
    const holdId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const bookingId = new Types.ObjectId();
    const items = [
      {
        direction: TripDirection.OUTBOUND,
        flightId: new Types.ObjectId(),
        cabinId: new Types.ObjectId(),
        cabinClass: CabinClass.ECONOMY,
        seatCount: 2,
      },
    ];
    const expiredHold = (fields: Record<string, unknown> = {}) => ({
      _id: holdId,
      userId,
      items,
      bookingId: null,
      status: HoldStatus.EXPIRED,
      ...fields,
    });

    beforeEach(() => {
      holdModel.find.mockReturnValue(chain([{ _id: holdId }]));
    });

    it('expires the hold with a conditional update and releases its seats', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(expiredHold()));
      flightsService.releaseHeldSeats.mockResolvedValue(true);

      await expect(service.expireDueHolds(now)).resolves.toEqual({ expired: 1 });

      expect(holdModel.find).toHaveBeenCalledWith({
        status: HoldStatus.ACTIVE,
        expiresAt: { $lte: now },
      });
      expect(holdModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: holdId, status: HoldStatus.ACTIVE, expiresAt: { $lte: now } },
        {
          $set: {
            status: HoldStatus.EXPIRED,
            releasedAt: now,
            releaseReason: HoldReleaseReason.EXPIRED,
          },
        },
        expect.objectContaining({ session }),
      );
      expect(flightsService.releaseHeldSeats).toHaveBeenCalledWith(items[0], session);
      expect(model.updateOne).not.toHaveBeenCalled();
      expect(notificationsService.notify).not.toHaveBeenCalled();
    });

    it('skips a hold that is no longer ACTIVE, so seats are never released twice', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(null));

      await expect(service.expireDueHolds(now)).resolves.toEqual({ expired: 0 });

      expect(flightsService.releaseHeldSeats).not.toHaveBeenCalled();
    });

    it('expires a linked Pending Payment booking and notifies its owner after the commit', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(expiredHold({ bookingId })));
      flightsService.releaseHeldSeats.mockResolvedValue(true);
      model.updateOne.mockReturnValue(chain({ modifiedCount: 1 }));
      notificationsService.notify.mockImplementation(() => {
        expect(session.commitTransaction).toHaveBeenCalled();
        return Promise.resolve();
      });

      await service.expireDueHolds(now);

      expect(model.updateOne).toHaveBeenCalledWith(
        { _id: bookingId, status: BookingStatus.PENDING_PAYMENT },
        { $set: { status: BookingStatus.EXPIRED } },
        { session },
      );
      expect(notificationsService.notify).toHaveBeenCalledWith(
        userId,
        expect.objectContaining({
          type: NotificationType.BOOKING_EXPIRED,
          payload: { bookingType: 'FLIGHT', bookingId: bookingId.toString() },
        }),
      );
    });

    it('does not notify when the linked booking was no longer Pending Payment', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(expiredHold({ bookingId })));
      flightsService.releaseHeldSeats.mockResolvedValue(true);
      model.updateOne.mockReturnValue(chain({ modifiedCount: 0 }));

      await expect(service.expireDueHolds(now)).resolves.toEqual({ expired: 1 });
      expect(notificationsService.notify).not.toHaveBeenCalled();
    });

    it('rolls back a hold whose seats cannot be released and carries on with the rest', async () => {
      const otherId = new Types.ObjectId();
      holdModel.find.mockReturnValue(chain([{ _id: holdId }, { _id: otherId }]));
      holdModel.findOneAndUpdate
        .mockReturnValueOnce(chain(expiredHold()))
        .mockReturnValueOnce(chain(expiredHold({ _id: otherId })));
      flightsService.releaseHeldSeats
        .mockResolvedValueOnce(false)
        .mockResolvedValueOnce(true);
      jest.spyOn(service['logger'], 'error').mockImplementation(() => undefined);

      await expect(service.expireDueHolds(now)).resolves.toEqual({ expired: 1 });
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });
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
              snapshot(sky, 'Sky Air', '2026-11-10T08:00:00Z', '2026-11-10T13:00:00Z'),
              snapshot(blue, 'Blue Wings', '2026-11-17T09:30:00Z', '2026-11-17T14:30:00Z'),
              snapshot(sky, 'Sky Air', '2026-11-18T09:30:00Z', '2026-11-18T10:30:00Z'),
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
          amount: { totalMinor: 60_000, currency: 'USD' },
          status: BookingStatus.PENDING_PAYMENT,
          createdAt,
        },
      ]);
    });
  });
});
