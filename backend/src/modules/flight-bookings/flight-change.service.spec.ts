import { Types } from 'mongoose';

import { BookingStatus, PaymentStatus } from '../../common/enums/shared.enums';
import { BookingType } from '../payments/payments.enums';
import { FlightChangeStatus, TripDirection } from './flight-bookings.enums';
import { FlightChangeService } from './flight-change.service';

// A Mongoose query stand-in: every builder method chains, exec resolves the result.
interface QueryStub {
  session: jest.Mock<QueryStub>;
  select: jest.Mock<QueryStub>;
  lean: jest.Mock<QueryStub>;
  exec: jest.Mock<Promise<unknown>>;
}
const query = (value: unknown): QueryStub => {
  const q: QueryStub = {
    session: jest.fn(() => q),
    select: jest.fn(() => q),
    lean: jest.fn(() => q),
    exec: jest.fn().mockResolvedValue(value),
  };
  return q;
};

// FLT-27: FlightChangeService as PAY-01's handler for FLIGHT_CHANGE payments.
describe('FlightChangeService (FLT-27, PAY-01 handler)', () => {
  const now = new Date('2026-11-18T10:00:00Z');
  const userId = new Types.ObjectId();
  const bookingId = new Types.ObjectId();
  const changeId = new Types.ObjectId();
  const paymentId = new Types.ObjectId();
  const fromFlight = new Types.ObjectId();
  const fromCabin = new Types.ObjectId();
  const toFlight = new Types.ObjectId();
  const toCabin = new Types.ObjectId();

  const stored = (fields: Record<string, unknown> = {}) => ({
    _id: changeId,
    userId,
    bookingId,
    direction: TripDirection.OUTBOUND,
    from: { flightId: fromFlight, cabinId: fromCabin },
    to: {
      direction: TripDirection.OUTBOUND,
      flightId: toFlight,
      cabinId: toCabin,
      cabinClass: 'ECONOMY',
      flightSnapshot: {
        airlineId: new Types.ObjectId(),
        airlineName: 'Nile Air',
        airlineCode: 'NL',
        flightNumber: 'NL200',
        originAirportId: 'CAI',
        originTimeZone: 'Africa/Cairo',
        destinationAirportId: 'DXB',
        destinationTimeZone: 'Asia/Dubai',
        departureUtc: new Date(now.getTime() + 86_400_000),
        arrivalUtc: new Date(now.getTime() + 90_000_000),
      },
    },
    seats: 2,
    newPrice: { currency: 'USD', lines: [], totalMinor: 24000 },
    newPolicySnapshots: [],
    oldLegMinor: 20000,
    newLegMinor: 24000,
    differenceMinor: 4000,
    currency: 'USD',
    status: FlightChangeStatus.PENDING_PAYMENT,
    holdExpiresAt: new Date(now.getTime() + 600_000),
    latestPaymentId: paymentId,
    paymentStatus: PaymentStatus.PENDING,
    createdAt: now,
    ...fields,
  });

  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(() => true),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const bookingModel = {
    findOne: jest.fn(),
    findById: jest.fn(),
    updateOne: jest.fn(),
  };
  const changeModel = {
    findOne: jest.fn(),
    findById: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateOne: jest.fn(),
  };
  const seatAssignmentModel = { deleteMany: jest.fn() };
  const flightsService = {
    confirmSeats: jest.fn(),
    cancelConfirmedSeats: jest.fn(),
  };
  const notificationsService = { notify: jest.fn() };
  const paymentsService = { registerBookingHandler: jest.fn() };
  const holds = { expireInSession: jest.fn(), afterExpired: jest.fn() };
  let service: FlightChangeService;

  beforeEach(() => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    holds.expireInSession.mockResolvedValue([]);
    service = new FlightChangeService(
      bookingModel as never,
      changeModel as never,
      seatAssignmentModel as never,
      connection as never,
      flightsService as never,
      notificationsService as never,
      paymentsService as never,
      {} as never,
      {} as never,
      holds as never,
    );
  });

  it('registers itself as the payment handler of FLIGHT_CHANGE', () => {
    service.onModuleInit();
    expect(paymentsService.registerBookingHandler).toHaveBeenCalledWith(
      BookingType.FLIGHT_CHANGE,
      service,
    );
  });

  describe('getPayable', () => {
    it("is the caller's change waiting for payment, for its fare difference", async () => {
      changeModel.findOne.mockReturnValue(query(stored()));

      await expect(
        service.getPayable(changeId.toString(), userId.toString(), now),
      ).resolves.toEqual({
        amountMinor: 4000,
        currency: 'USD',
        holdExpiresAt: new Date(now.getTime() + 600_000),
        latestPaymentId: paymentId,
      });
      expect(changeModel.findOne).toHaveBeenCalledWith({
        _id: changeId.toString(),
        userId,
      });
    });

    it('refuses an applied change, an expired one, one past its hold and anyone else', async () => {
      const refused = async (change: unknown) => {
        changeModel.findOne.mockReturnValue(query(change));
        try {
          await service.getPayable(changeId.toString(), userId.toString(), now);
        } catch (error) {
          return (
            error as { getResponse: () => { code: string } }
          ).getResponse().code;
        }
        return 'PAYABLE';
      };

      expect(
        await refused(stored({ status: FlightChangeStatus.APPLIED })),
      ).toBe('INVALID_STATE_TRANSITION');
      expect(
        await refused(stored({ status: FlightChangeStatus.EXPIRED })),
      ).toBe('HOLD_EXPIRED');
      expect(await refused(stored({ holdExpiresAt: now }))).toBe(
        'HOLD_EXPIRED',
      );
      expect(await refused(null)).toBe('NOT_FOUND');
    });
  });

  it('claims a payment only while the change waits for payment inside its hold (compare-and-set)', async () => {
    changeModel.updateOne.mockReturnValue(query({ modifiedCount: 1 }));
    const next = new Types.ObjectId();

    await expect(
      service.claimPayment(changeId.toString(), paymentId, next, now),
    ).resolves.toBe(true);
    expect(changeModel.updateOne).toHaveBeenCalledWith(
      {
        _id: changeId.toString(),
        status: FlightChangeStatus.PENDING_PAYMENT,
        holdExpiresAt: { $gt: now },
        latestPaymentId: paymentId,
      },
      { $set: { latestPaymentId: next, paymentStatus: PaymentStatus.PENDING } },
    );
  });

  it("reports an applied change as Confirmed with the booking's reference", async () => {
    changeModel.findById.mockReturnValue(
      query({ status: FlightChangeStatus.APPLIED, bookingId }),
    );
    bookingModel.findById.mockReturnValue(
      query({ bookingReference: 'AB12CD' }),
    );

    await expect(service.getStatus(changeId.toString())).resolves.toEqual({
      status: BookingStatus.CONFIRMED,
      bookingReference: 'AB12CD',
    });
  });

  describe('confirm (the verified payment of the difference)', () => {
    it('applies the change: confirms the held seats, moves the booking, returns the old seats and frees the old seat choices, in one transaction', async () => {
      changeModel.findById.mockReturnValue(query(stored()));
      bookingModel.findOne.mockReturnValue(
        query({
          _id: bookingId,
          segments: [
            { direction: TripDirection.OUTBOUND, flightId: fromFlight },
          ],
        }),
      );
      changeModel.findOneAndUpdate.mockReturnValue(
        query(stored({ status: FlightChangeStatus.APPLIED })),
      );
      bookingModel.updateOne.mockReturnValue(query({ matchedCount: 1 }));

      await expect(
        service.confirm(changeId.toString(), paymentId, now),
      ).resolves.toBe('CONFIRMED');

      expect(flightsService.confirmSeats).toHaveBeenCalledWith(
        toFlight.toString(),
        toCabin.toString(),
        2,
        session,
      );
      const [filter, update] = bookingModel.updateOne.mock.calls[0] as [
        Record<string, unknown>,
        { $set: Record<string, unknown> },
      ];
      expect(filter).toEqual({
        _id: bookingId,
        status: BookingStatus.CONFIRMED,
        'segments.0.flightId': fromFlight,
      });
      expect(update.$set).toMatchObject({
        'segments.0': expect.objectContaining({ flightId: toFlight }),
        priceSnapshot: { currency: 'USD', lines: [], totalMinor: 24000 },
      });
      expect(flightsService.cancelConfirmedSeats).toHaveBeenCalledWith(
        fromFlight.toString(),
        fromCabin.toString(),
        2,
        session,
      );
      expect(seatAssignmentModel.deleteMany).toHaveBeenCalledWith(
        { bookingId, flightId: fromFlight },
        { session },
      );
      expect(session.commitTransaction).toHaveBeenCalled();
    });

    it('a repeated success of the payment that applied it changes nothing', async () => {
      changeModel.findById.mockReturnValue(
        query(stored({ status: FlightChangeStatus.APPLIED })),
      );

      await expect(
        service.confirm(changeId.toString(), paymentId, now),
      ).resolves.toBe('ALREADY_CONFIRMED');
      expect(flightsService.confirmSeats).not.toHaveBeenCalled();
    });

    it('a payment that is not the latest is not confirmable, and the change keeps waiting', async () => {
      changeModel.findById.mockReturnValue(query(stored()));

      await expect(
        service.confirm(changeId.toString(), new Types.ObjectId(), now),
      ).resolves.toBe('NOT_CONFIRMABLE');
      expect(holds.expireInSession).not.toHaveBeenCalled();
    });

    it('a success after the hold, or for a booking no longer Confirmed on the old flight, releases the change (payments refunds it)', async () => {
      changeModel.findById.mockReturnValue(query(stored()));
      const released = [stored({ status: FlightChangeStatus.EXPIRED })];
      holds.expireInSession.mockResolvedValue(released);

      await expect(
        service.confirm(
          changeId.toString(),
          paymentId,
          new Date(now.getTime() + 700_000),
        ),
      ).resolves.toBe('NOT_CONFIRMABLE');
      expect(holds.expireInSession).toHaveBeenCalledWith(
        { _id: changeId },
        expect.any(Date),
        session,
      );

      bookingModel.findOne.mockReturnValue(query(null));
      await expect(
        service.confirm(changeId.toString(), paymentId, now),
      ).resolves.toBe('NOT_CONFIRMABLE');
      expect(holds.afterExpired).toHaveBeenCalledWith(released, null);
      expect(flightsService.confirmSeats).not.toHaveBeenCalled();
      expect(bookingModel.updateOne).not.toHaveBeenCalled();
    });
  });
});
