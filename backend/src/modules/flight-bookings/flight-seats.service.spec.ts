import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';

import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FlightStatus } from '../flights/flights.enums';
import { pendingAndUnexpired } from './flight-checkout.service';
import { PassengerType, TripDirection } from './flight-bookings.enums';
import { FlightSeatsService } from './flight-seats.service';

const MINUTE = 60_000;
const userId = new Types.ObjectId().toString();
const bookingId = new Types.ObjectId();
const flightId = new Types.ObjectId();
const cabinId = new Types.ObjectId();
const adultId = new Types.ObjectId();
const infantId = new Types.ObjectId();

const booking = (fields: Record<string, unknown> = {}) => ({
  _id: bookingId,
  status: BookingStatus.PENDING_PAYMENT,
  holdExpiresAt: new Date(Date.now() + 5 * MINUTE),
  segments: [
    {
      direction: TripDirection.OUTBOUND,
      flightId,
      cabinId,
      flightSnapshot: { flightNumber: 'NL100' },
    },
  ],
  passengers: [
    {
      _id: adultId,
      fullName: 'Jane Traveler',
      passengerType: PassengerType.ADULT,
    },
    {
      _id: infantId,
      fullName: 'Baby Traveler',
      passengerType: PassengerType.INFANT,
    },
  ],
  ...fields,
});

const cabin = (fields: Record<string, unknown> = {}) => ({
  status: FlightStatus.SCHEDULED,
  departureUtc: new Date(Date.now() + 48 * 60 * MINUTE),
  cabinClass: CabinClass.ECONOMY,
  capacity: 120, // rows 1-20, A-F
  ...fields,
});

const select = (fields: Record<string, unknown> = {}) =>
  ({
    passengerId: adultId.toString(),
    direction: TripDirection.OUTBOUND,
    seat: '14C',
    ...fields,
  }) as never;

const responseOf = (error: unknown) =>
  (error as ConflictException).getResponse() as {
    code: string;
    details?: Record<string, string[]>;
  };

describe('FlightSeatsService (FLT-28)', () => {
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const bookingModel = {
    exists: jest.fn(),
    findOne: jest.fn(),
    updateOne: jest.fn(),
  };
  const assignmentModel = {
    findOne: jest.fn(),
    find: jest.fn(),
    updateOne: jest.fn(),
    deleteMany: jest.fn(),
  };
  const flightsService = { findCabinForSeats: jest.fn() };
  const checkout = { expireBooking: jest.fn() };
  let service: FlightSeatsService;

  const chain = (value: unknown) => ({
    select: jest.fn().mockReturnThis(),
    session: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  });
  const failing = (error: unknown) => ({
    exec: jest.fn().mockRejectedValue(error),
  });
  const run = (dto = select()) =>
    service
      .selectSeat(userId, bookingId.toString(), dto)
      .catch((caught: unknown) => caught);
  const expectNoWrite = () => {
    expect(bookingModel.updateOne).not.toHaveBeenCalled();
    expect(assignmentModel.updateOne).not.toHaveBeenCalled();
  };

  beforeEach(() => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    bookingModel.exists.mockReturnValue(chain({ _id: bookingId }));
    bookingModel.findOne.mockReturnValue(chain(booking()));
    bookingModel.updateOne.mockReturnValue(chain({ matchedCount: 1 }));
    assignmentModel.findOne.mockReturnValue(chain(null));
    assignmentModel.find.mockReturnValue(chain([]));
    assignmentModel.updateOne.mockReturnValue(chain({ upsertedCount: 1 }));
    assignmentModel.deleteMany.mockReturnValue(chain({ deletedCount: 1 }));
    flightsService.findCabinForSeats.mockResolvedValue(cabin());
    checkout.expireBooking.mockResolvedValue(false);
    service = new FlightSeatsService(
      assignmentModel as never,
      bookingModel as never,
      connection as never,
      flightsService as never,
      checkout as never,
    );
  });

  describe('selectSeat', () => {
    it("claims the user's booking while it still accepts seats, then upserts the passenger's seat, in one transaction", async () => {
      await service.selectSeat(userId, bookingId.toString(), select());

      expect(bookingModel.updateOne).toHaveBeenCalledWith(
        {
          _id: bookingId.toString(),
          userId: new Types.ObjectId(userId),
          $or: [
            pendingAndUnexpired(expect.any(Date) as unknown as Date),
            { status: BookingStatus.CONFIRMED },
          ],
        },
        { $set: { updatedAt: expect.any(Date) as unknown } },
        { session },
      );
      expect(assignmentModel.updateOne).toHaveBeenCalledWith(
        { bookingId, passengerId: adultId, flightId },
        { $set: { cabinId, seat: '14C' } },
        { upsert: true, runValidators: true, session },
      );
      expect(flightsService.findCabinForSeats).toHaveBeenCalledWith(
        flightId.toString(),
        cabinId.toString(),
        session,
      );
      const order = [
        checkout.expireBooking.mock.invocationCallOrder[0],
        bookingModel.updateOne.mock.invocationCallOrder[0],
        assignmentModel.updateOne.mock.invocationCallOrder[0],
        session.commitTransaction.mock.invocationCallOrder[0],
      ];
      expect([...order].sort((a, b) => a - b)).toEqual(order);
    });

    it("returns 404 for someone else's, an unknown or a malformed booking, before any transaction (ACC-11)", async () => {
      bookingModel.exists.mockReturnValue(chain(null));

      expect(await run()).toBeInstanceOf(NotFoundException);
      expect(bookingModel.exists).toHaveBeenCalledWith({
        _id: bookingId.toString(),
        userId: new Types.ObjectId(userId),
      });
      expect(
        await service
          .selectSeat(userId, 'abc', select())
          .catch((caught: unknown) => caught),
      ).toBeInstanceOf(NotFoundException);
      expect(connection.startSession).not.toHaveBeenCalled();
      expect(checkout.expireBooking).not.toHaveBeenCalled();
    });

    it('turns a duplicate key on the seat index into 409 SEAT_TAKEN and commits nothing', async () => {
      assignmentModel.updateOne.mockReturnValue(
        failing(
          Object.assign(new Error('E11000 duplicate key'), {
            code: 11000,
            keyPattern: { flightId: 1, cabinId: 1, seat: 1 },
          }),
        ),
      );

      const error = await run();

      expect(error).toBeInstanceOf(ConflictException);
      expect(responseOf(error).code).toBe('SEAT_TAKEN');
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('turns a transaction that keeps conflicting into 409 CONFLICT, not a 500', async () => {
      assignmentModel.updateOne.mockReturnValue(
        failing(Object.assign(new Error('WriteConflict'), { code: 112 })),
      );

      expect(responseOf(await run()).code).toBe('CONFLICT');
    });

    it('rejects an infant with 400 on passengerId and writes nothing (FLT-12(b))', async () => {
      const error = await run(select({ passengerId: infantId.toString() }));

      expect(error).toBeInstanceOf(BadRequestException);
      expect(responseOf(error).details).toHaveProperty('passengerId');
      expectNoWrite();
    });

    it('returns 404 for a passenger who is not on the booking', async () => {
      const error = await run(
        select({ passengerId: new Types.ObjectId().toString() }),
      );

      expect(error).toBeInstanceOf(NotFoundException);
      expectNoWrite();
    });

    it('rejects a direction the booking does not have with 400', async () => {
      const error = await run(select({ direction: TripDirection.RETURN }));

      expect(responseOf(error).details).toHaveProperty('direction');
      expectNoWrite();
    });

    it.each([
      ['departed', cabin({ departureUtc: new Date(Date.now() - MINUTE) })],
      ['cancelled', cabin({ status: FlightStatus.CANCELLED })],
      ['gone', null],
    ])(
      'rejects a %s flight with 409 FLIGHT_NOT_BOOKABLE (FLT-30)',
      async (_name, value) => {
        flightsService.findCabinForSeats.mockResolvedValue(value);

        expect(responseOf(await run()).code).toBe('FLIGHT_NOT_BOOKABLE');
        expectNoWrite();
      },
    );

    it.each([
      [
        'a Pending Payment booking whose hold has ended',
        {
          status: BookingStatus.PENDING_PAYMENT,
          holdExpiresAt: new Date(Date.now() - MINUTE),
        },
        'HOLD_EXPIRED',
      ],
      ['an Expired booking', { status: BookingStatus.EXPIRED }, 'HOLD_EXPIRED'],
      [
        'a Cancelled booking',
        { status: BookingStatus.CANCELLED },
        'INVALID_STATE_TRANSITION',
      ],
      [
        'a Completed booking',
        { status: BookingStatus.COMPLETED },
        'INVALID_STATE_TRANSITION',
      ],
    ])('rejects %s with 409 %s', async (_name, fields, code) => {
      bookingModel.findOne.mockReturnValue(chain(booking(fields)));

      expect(responseOf(await run()).code).toBe(code);
      expectNoWrite();
    });

    it('allows a Confirmed booking', async () => {
      bookingModel.findOne.mockReturnValue(
        chain(
          booking({ status: BookingStatus.CONFIRMED, holdExpiresAt: null }),
        ),
      );

      await service.selectSeat(userId, bookingId.toString(), select());

      expect(assignmentModel.updateOne).toHaveBeenCalled();
    });

    it('rejects a seat outside the cabin with 400 on seat, writing nothing', async () => {
      const error = await run(select({ seat: '31A' }));

      expect(responseOf(error).details).toHaveProperty('seat');
      expectNoWrite();
    });

    it('changes nothing when the passenger chooses the seat they already have', async () => {
      assignmentModel.findOne.mockReturnValue(chain({ seat: '14C' }));

      await service.selectSeat(userId, bookingId.toString(), select());

      expectNoWrite();
    });
  });

  describe('getSeats', () => {
    it("expires an ended hold first, then shows each flight's seat map and each passenger's seats", async () => {
      assignmentModel.find.mockImplementation(
        (filter: { bookingId?: unknown }) =>
          chain(
            filter.bookingId
              ? [{ flightId, passengerId: adultId, seat: '14C' }]
              : [{ seat: '14C' }, { seat: '2A' }, { seat: '10F' }],
          ),
      );

      const view = await service.getSeats(userId, bookingId.toString());

      expect(checkout.expireBooking).toHaveBeenCalledWith(bookingId.toString());
      expect(checkout.expireBooking.mock.invocationCallOrder[0]).toBeLessThan(
        bookingModel.findOne.mock.invocationCallOrder[0],
      );
      expect(view).toEqual({
        bookingId: bookingId.toString(),
        status: BookingStatus.PENDING_PAYMENT,
        segments: [
          {
            direction: TripDirection.OUTBOUND,
            flightId: flightId.toString(),
            flightNumber: 'NL100',
            cabin: {
              id: cabinId.toString(),
              cabinClass: CabinClass.ECONOMY,
              capacity: 120,
              seatLetters: 'ABCDEF',
              rowCount: 20,
            },
            takenSeats: ['2A', '10F', '14C'],
          },
        ],
        passengers: [
          {
            id: adultId.toString(),
            fullName: 'Jane Traveler',
            passengerType: PassengerType.ADULT,
            seats: [{ direction: TripDirection.OUTBOUND, seat: '14C' }],
          },
          {
            id: infantId.toString(),
            fullName: 'Baby Traveler',
            passengerType: PassengerType.INFANT,
            seats: [],
          },
        ],
      });
    });

    it("returns 404 for someone else's booking (ACC-11)", async () => {
      bookingModel.exists.mockReturnValue(chain(null));

      await expect(
        service.getSeats(userId, bookingId.toString()),
      ).rejects.toThrow(NotFoundException);
      expect(checkout.expireBooking).not.toHaveBeenCalled();
    });
  });

  it("releaseForBooking deletes the booking's seats in the caller's transaction", async () => {
    await service.releaseForBooking(bookingId, session as never);

    expect(assignmentModel.deleteMany).toHaveBeenCalledWith(
      { bookingId },
      { session },
    );
  });
});
