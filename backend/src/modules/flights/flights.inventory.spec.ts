import { ConflictException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { StorageService } from '../../common/media/storage.service';
import { ReferenceDataService } from '../reference-data/reference-data.service';
import { UsersService } from '../users/users.service';
import { FlightStatus } from './flights.enums';
import { FLIGHT_BOOKING_NOTIFIER, FlightsService } from './flights.service';
import { Airline } from './schemas/airline.schema';
import { Flight } from './schemas/flight.schema';

// FLT-22: seat reservation and release (SCHEMA.md §4.2). Kept apart from flights.service.spec.ts.
describe('FlightsService seat inventory (FLT-22)', () => {
  let service: FlightsService;
  const flightModel = { updateOne: jest.fn() };
  const session = {} as import('mongoose').ClientSession;
  const flightId = new Types.ObjectId().toString();
  const cabinId = new Types.ObjectId().toString();
  const now = new Date('2026-11-10T10:00:00.000Z');
  const updateResult = (modifiedCount: number) =>
    flightModel.updateOne.mockReturnValue({
      exec: jest.fn().mockResolvedValue({ modifiedCount }),
    });

  beforeEach(async () => {
    jest.resetAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightsService,
        { provide: getModelToken(Airline.name), useValue: {} },
        { provide: getModelToken(Flight.name), useValue: flightModel },
        { provide: ReferenceDataService, useValue: {} },
        { provide: UsersService, useValue: {} },
        { provide: StorageService, useValue: {} },
        { provide: FLIGHT_BOOKING_NOTIFIER, useValue: {} },
      ],
    }).compile();

    service = module.get(FlightsService);
  });

  describe('reserveSeats', () => {
    it('is the single conditional update of SCHEMA.md §4.2, in the session', async () => {
      updateResult(1);

      await service.reserveSeats(flightId, cabinId, 3, now, session);

      expect(flightModel.updateOne).toHaveBeenCalledWith(
        {
          _id: flightId,
          status: FlightStatus.SCHEDULED,
          departureUtc: { $gt: now },
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              seatsAvailable: { $gte: 3 },
            },
          },
        },
        {
          $inc: {
            'cabins.$.seatsAvailable': -3,
            'cabins.$.heldCount': 3,
          },
        },
        { session },
      );
    });

    it('throws 409 INSUFFICIENT_INVENTORY when nothing was modified', async () => {
      updateResult(0);

      const error = (await service
        .reserveSeats(flightId, cabinId, 3, now, session)
        .catch((caught: unknown) => caught)) as ConflictException;

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({
        statusCode: 409,
        code: 'INSUFFICIENT_INVENTORY',
      });
    });
  });

  describe('releaseSeats', () => {
    it('moves held seats back to available, only while that many are held', async () => {
      updateResult(1);

      await service.releaseSeats(flightId, cabinId, 2, session);

      expect(flightModel.updateOne).toHaveBeenCalledWith(
        {
          _id: flightId,
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              heldCount: { $gte: 2 },
            },
          },
        },
        {
          $inc: {
            'cabins.$.seatsAvailable': 2,
            'cabins.$.heldCount': -2,
          },
        },
        { session },
      );
    });

    it('throws when fewer seats are held, so the transaction is aborted', async () => {
      updateResult(0);

      await expect(
        service.releaseSeats(flightId, cabinId, 2, session),
      ).rejects.toThrow('Cannot release 2 held seat(s)');
    });
  });

  describe('cancelConfirmedSeats (FLT-06)', () => {
    it('moves confirmed seats back to available in the session, only while that many are confirmed', async () => {
      updateResult(1);

      await service.cancelConfirmedSeats(flightId, cabinId, 2, session);

      // Always back to seatsAvailable: capacity = available + held + confirmed keeps holding,
      // and a Cancelled or departed flight can't be booked anyway.
      expect(flightModel.updateOne).toHaveBeenCalledWith(
        {
          _id: flightId,
          cabins: {
            $elemMatch: {
              _id: new Types.ObjectId(cabinId),
              confirmedCount: { $gte: 2 },
            },
          },
        },
        {
          $inc: {
            'cabins.$.confirmedCount': -2,
            'cabins.$.seatsAvailable': 2,
          },
        },
        { session },
      );
    });

    it('throws when fewer seats are confirmed, so the cancellation is aborted', async () => {
      updateResult(0);

      await expect(
        service.cancelConfirmedSeats(flightId, cabinId, 2, session),
      ).rejects.toThrow('Cannot cancel 2 confirmed seat(s)');
    });

    it('does nothing for 0 seats', async () => {
      await service.cancelConfirmedSeats(flightId, cabinId, 0, session);

      expect(flightModel.updateOne).not.toHaveBeenCalled();
    });
  });
});
