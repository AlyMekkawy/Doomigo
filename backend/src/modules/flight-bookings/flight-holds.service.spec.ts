import { ConflictException, NotFoundException } from '@nestjs/common';
import { getConnectionToken, getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';

import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../../config/business.constants';
import { FlightStatus } from '../flights/flights.enums';
import { FlightsService } from '../flights/flights.service';
import { NotificationType } from '../notifications/notifications.enums';
import { NotificationsService } from '../notifications/notifications.service';
import {
  HoldReleaseReason,
  HoldStatus,
  TripDirection,
  TripType,
} from './flight-bookings.enums';
import { FlightHoldsService } from './flight-holds.service';
import { FlightBooking } from './schemas/flight-booking.schema';
import { FlightHold } from './schemas/flight-hold.schema';

describe('FlightHoldsService (FLT-22)', () => {
  let service: FlightHoldsService;
  const holdModel = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    find: jest.fn(),
  };
  const bookingModel = { findOneAndUpdate: jest.fn() };
  const flightsService = {
    findFlightsForHold: jest.fn(),
    reserveSeats: jest.fn(),
    releaseSeats: jest.fn(),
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
  const userId = new Types.ObjectId().toString();
  const outboundId = new Types.ObjectId().toString();
  const returnId = new Types.ObjectId().toString();
  const cabinA = new Types.ObjectId().toString();
  const cabinB = new Types.ObjectId().toString();
  const chain = (value: unknown) => {
    const query = {
      select: jest.fn(),
      lean: jest.fn(),
      exec: jest.fn().mockResolvedValue(value),
    };
    query.select.mockReturnValue(query);
    query.lean.mockReturnValue(query);
    return query;
  };

  const flight = (
    id: string,
    cabinId: string,
    origin: string,
    destination: string,
    departure: string,
  ) => ({
    id,
    airlineActive: true,
    originAirportId: origin,
    destinationAirportId: destination,
    departureUtc: new Date(departure),
    arrivalUtc: new Date(new Date(departure).getTime() + 4 * 3600e3),
    status: FlightStatus.SCHEDULED,
    cabins: [{ id: cabinId, cabinClass: CabinClass.ECONOMY }],
  });
  const roundTrip = {
    tripType: TripType.ROUND_TRIP,
    items: [
      { direction: TripDirection.RETURN, flightId: returnId, cabinId: cabinB },
      {
        direction: TripDirection.OUTBOUND,
        flightId: outboundId,
        cabinId: cabinA,
      },
    ],
    passengerCounts: { adults: 2, children: 1, infants: 1 },
  };

  beforeEach(async () => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    flightsService.findFlightsForHold.mockResolvedValue(
      new Map([
        [
          outboundId,
          flight(outboundId, cabinA, 'CAI', 'DXB', '2026-12-01T08:00:00Z'),
        ],
        [
          returnId,
          flight(returnId, cabinB, 'DXB', 'CAI', '2026-12-08T08:00:00Z'),
        ],
      ]),
    );
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FlightHoldsService,
        { provide: getModelToken(FlightHold.name), useValue: holdModel },
        { provide: getModelToken(FlightBooking.name), useValue: bookingModel },
        { provide: getConnectionToken(), useValue: connection },
        { provide: FlightsService, useValue: flightsService },
        { provide: NotificationsService, useValue: notificationsService },
      ],
    }).compile();

    service = module.get(FlightHoldsService);
  });

  describe('createHold', () => {
    it('reserves every item in the transaction, outbound first, then inserts the hold', async () => {
      holdModel.create.mockImplementation(([doc]: [Record<string, unknown>]) =>
        Promise.resolve([
          { toObject: () => ({ _id: new Types.ObjectId(), ...doc }) },
        ]),
      );

      const view = await service.createHold(userId, roundTrip);

      // 2 adults + 1 child; the lap infant takes no seat.
      expect(flightsService.reserveSeats.mock.calls).toEqual([
        [outboundId, cabinA, 3, expect.any(Date), session],
        [returnId, cabinB, 3, expect.any(Date), session],
      ]);
      const [[doc], options] = holdModel.create.mock.calls[0] as [
        [{ expiresAt: Date; status: HoldStatus }],
        unknown,
      ];
      expect(options).toEqual({ session });
      const reservedAt = flightsService.reserveSeats.mock.calls[0][3] as Date;
      expect(doc.status).toBe(HoldStatus.ACTIVE);
      expect(doc.expiresAt.getTime() - reservedAt.getTime()).toBe(
        FLIGHT_HOLD_MINUTES * 60_000,
      );
      expect(view.items.map((item) => item.direction)).toEqual([
        TripDirection.OUTBOUND,
        TripDirection.RETURN,
      ]);
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it('aborts and inserts nothing when the second reservation fails', async () => {
      flightsService.reserveSeats
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(
          new ConflictException({ code: 'INSUFFICIENT_INVENTORY' }),
        );

      await expect(
        service.createHold(userId, roundTrip),
      ).rejects.toBeInstanceOf(ConflictException);
      expect(holdModel.create).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalledTimes(1);
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('returns 404 and reserves nothing for an inactive airline or an unknown cabin', async () => {
      flightsService.findFlightsForHold.mockResolvedValue(
        new Map([
          [
            outboundId,
            {
              ...flight(
                outboundId,
                cabinA,
                'CAI',
                'DXB',
                '2026-12-01T08:00:00Z',
              ),
              airlineActive: false,
            },
          ],
        ]),
      );
      const oneWay = {
        tripType: TripType.ONE_WAY,
        items: [
          {
            direction: TripDirection.OUTBOUND,
            flightId: outboundId,
            cabinId: cabinA,
          },
        ],
        passengerCounts: { adults: 1, children: 0, infants: 0 },
      };

      await expect(service.createHold(userId, oneWay)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      flightsService.findFlightsForHold.mockResolvedValue(
        new Map([
          [
            outboundId,
            flight(outboundId, cabinB, 'CAI', 'DXB', '2026-12-01T08:00:00Z'),
          ],
        ]),
      );
      await expect(service.createHold(userId, oneWay)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(flightsService.reserveSeats).not.toHaveBeenCalled();
    });
  });

  describe('expireHold', () => {
    const holdId = new Types.ObjectId();
    const now = new Date('2026-11-10T10:00:00.000Z');
    const stored = (bookingId: Types.ObjectId | null = null) => ({
      _id: holdId,
      items: [
        {
          flightId: new Types.ObjectId(outboundId),
          cabinId: new Types.ObjectId(cabinA),
          seatCount: 2,
        },
      ],
      bookingId,
    });

    it('expires only an ACTIVE, expired hold, then releases its seats in the same transaction', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(stored()));

      await expect(service.expireHold(holdId.toString(), now)).resolves.toBe(
        true,
      );

      expect(holdModel.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: holdId.toString(),
          status: HoldStatus.ACTIVE,
          expiresAt: { $lte: now },
        },
        {
          $set: {
            status: HoldStatus.EXPIRED,
            releasedAt: now,
            releaseReason: HoldReleaseReason.EXPIRED,
          },
        },
        { session },
      );
      expect(flightsService.releaseSeats).toHaveBeenCalledWith(
        outboundId,
        cabinA,
        2,
        session,
      );
      expect(session.commitTransaction).toHaveBeenCalledTimes(1);
    });

    it('releases nothing when the hold is no longer ACTIVE', async () => {
      holdModel.findOneAndUpdate.mockReturnValue(chain(null));

      await expect(service.expireHold(holdId.toString(), now)).resolves.toBe(
        false,
      );
      expect(flightsService.releaseSeats).not.toHaveBeenCalled();
    });

    it('expires a linked Pending Payment booking and notifies after commit', async () => {
      const bookingId = new Types.ObjectId();
      const owner = new Types.ObjectId();
      holdModel.findOneAndUpdate.mockReturnValue(chain(stored(bookingId)));
      bookingModel.findOneAndUpdate.mockReturnValue(
        chain({ _id: bookingId, userId: owner }),
      );

      await service.expireHold(holdId.toString(), now);

      expect(bookingModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: bookingId, status: BookingStatus.PENDING_PAYMENT },
        { $set: { status: BookingStatus.EXPIRED } },
        { session },
      );
      expect(notificationsService.notify).toHaveBeenCalledWith(
        owner,
        expect.objectContaining({ type: NotificationType.BOOKING_EXPIRED }),
      );
      const [committed] = session.commitTransaction.mock.invocationCallOrder;
      const [notified] = notificationsService.notify.mock.invocationCallOrder;
      expect(committed).toBeLessThan(notified);
    });
  });
});
