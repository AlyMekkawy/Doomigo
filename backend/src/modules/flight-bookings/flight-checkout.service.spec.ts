import { ConflictException, NotFoundException } from '@nestjs/common';
import { Types } from 'mongoose';

import { BookingStatus, CabinClass } from '../../common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../../config/business.constants';
import type { FlightForBooking } from '../flights/flights.service';
import { FlightStatus } from '../flights/flights.enums';
import { NotificationType } from '../notifications/notifications.enums';
import { BookingType } from '../payments/payments.enums';
import {
  FlightCheckoutService,
  flightGroupQuery,
  pendingAndUnexpired,
  quoteCancellation,
} from './flight-checkout.service';
import { FlightBookingGroup, TripDirection } from './flight-bookings.enums';

const MINUTE = 60_000;
const flightId = new Types.ObjectId().toString();
const cabinId = new Types.ObjectId().toString();
const airlineId = new Types.ObjectId().toString();

const flight = (fields: Partial<FlightForBooking> = {}): FlightForBooking => ({
  id: flightId,
  airline: {
    id: airlineId,
    name: 'Nile Air',
    code: 'NL',
    active: true,
    baggagePolicy: null,
    cancellationPolicy: null,
  },
  flightNumber: 'NL100',
  originAirportId: 'CAI',
  destinationAirportId: 'DXB',
  originTimeZone: 'Africa/Cairo',
  destinationTimeZone: 'Asia/Dubai',
  departureLocal: '2030-11-20T10:00',
  arrivalLocal: '2030-11-20T16:00',
  departureLocalDate: '2030-11-20',
  departureUtc: new Date('2030-11-20T08:00:00Z'),
  arrivalUtc: new Date('2030-11-20T12:00:00Z'),
  status: FlightStatus.SCHEDULED,
  cabins: [
    {
      id: cabinId,
      cabinClass: CabinClass.ECONOMY,
      seatsAvailable: 5,
      fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
      currency: 'USD',
      freeBagCount: 1,
      maxWeightKgPerBag: 23,
    },
  ],
  ...fields,
});

const request = (passengers: object[] = [{}]) =>
  ({
    tripType: 'ONE_WAY',
    segments: [{ direction: 'OUTBOUND', flightId, cabinId }],
    passengers: passengers.map((fields) => ({
      fullName: 'Jane Traveler',
      dateOfBirth: '1990-01-01',
      documentNumber: 'A1234567',
      passengerType: 'ADULT',
      ...fields,
    })),
  }) as never;

describe('FlightCheckoutService (FLT-19, FLT-21, FLT-22)', () => {
  const session = {
    startTransaction: jest.fn(),
    commitTransaction: jest.fn(),
    abortTransaction: jest.fn(),
    inTransaction: jest.fn(),
    endSession: jest.fn(),
  };
  const connection = { startSession: jest.fn() };
  const bookingModel = {
    create: jest.fn(),
    findOneAndUpdate: jest.fn(),
    find: jest.fn(),
    findOne: jest.fn(),
    exists: jest.fn(),
  };
  const flightsService = {
    findFlightsForBooking: jest.fn(),
    claimActiveAirline: jest.fn(),
    reserveSeats: jest.fn(),
    releaseSeats: jest.fn(),
  };
  const notificationsService = { notify: jest.fn() };
  const paymentsService = { onBookingExpired: jest.fn() };
  const refundsService = { listForBooking: jest.fn() };
  const seatAssignmentModel = { deleteMany: jest.fn() };
  // FLT-27: no flight change is waiting for payment in these tests.
  const changeHolds = {
    expireDue: jest.fn(),
    findPending: jest.fn(),
    expireForCancelledFlights: jest.fn(),
  };
  let service: FlightCheckoutService;

  const chain = (value: unknown) => ({
    select: jest.fn().mockReturnThis(),
    lean: jest.fn().mockReturnThis(),
    exec: jest.fn().mockResolvedValue(value),
  });

  beforeEach(() => {
    jest.resetAllMocks();
    connection.startSession.mockResolvedValue(session);
    session.inTransaction.mockReturnValue(true);
    flightsService.findFlightsForBooking.mockResolvedValue(
      new Map([[flightId, flight()]]),
    );
    flightsService.claimActiveAirline.mockResolvedValue(true);
    flightsService.reserveSeats.mockResolvedValue(undefined);
    flightsService.releaseSeats.mockResolvedValue(undefined);
    bookingModel.create.mockImplementation(([doc]: [object]) =>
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
    notificationsService.notify.mockResolvedValue(undefined);
    paymentsService.onBookingExpired.mockResolvedValue(undefined);
    service = new FlightCheckoutService(
      bookingModel as never,
      connection as never,
      flightsService as never,
      notificationsService as never,
      paymentsService as never,
      seatAssignmentModel as never,
      refundsService as never,
      { registerDeactivationHandler: jest.fn() } as never,
      changeHolds as never,
      { findAirportsByCodes: jest.fn() } as never,
    );
    refundsService.listForBooking.mockResolvedValue([]);
    changeHolds.expireDue.mockResolvedValue(0);
    changeHolds.findPending.mockResolvedValue(null);
    changeHolds.expireForCancelledFlights.mockResolvedValue(0);
  });

  describe('book (FLT-22)', () => {
    it('claims the airline, then reserves the seats, then creates the Pending Payment booking, all in one transaction', async () => {
      // A flight soon enough that an infant can already be born (and still be under 2 then).
      flightsService.findFlightsForBooking.mockResolvedValue(
        new Map([
          [
            flightId,
            flight({
              departureLocalDate: '2027-01-20',
              departureUtc: new Date('2027-01-20T08:00:00Z'),
              arrivalUtc: new Date('2027-01-20T12:00:00Z'),
            }),
          ],
        ]),
      );
      const before = Date.now();
      const view = await service.book(
        '0'.repeat(24),
        request([{}, { passengerType: 'INFANT', dateOfBirth: '2026-06-01' }]),
      );

      const order = [
        flightsService.claimActiveAirline.mock.invocationCallOrder[0],
        flightsService.reserveSeats.mock.invocationCallOrder[0],
        bookingModel.create.mock.invocationCallOrder[0],
        session.commitTransaction.mock.invocationCallOrder[0],
      ];
      expect([...order].sort((a, b) => a - b)).toEqual(order);
      expect(flightsService.claimActiveAirline).toHaveBeenCalledWith(
        airlineId,
        session,
      );
      // 1 adult + 1 infant: infants take no seat (FLT-12(b)).
      expect(flightsService.reserveSeats).toHaveBeenCalledWith(
        flightId,
        cabinId,
        1,
        expect.any(Date),
        session,
      );
      expect(bookingModel.create).toHaveBeenCalledWith(
        [expect.objectContaining({ status: BookingStatus.PENDING_PAYMENT })],
        { session },
      );
      expect(view.status).toBe(BookingStatus.PENDING_PAYMENT);
      const hold = view.holdExpiresAt!.getTime();
      expect(hold).toBeGreaterThanOrEqual(
        before + FLIGHT_HOLD_MINUTES * MINUTE,
      );
      expect(hold).toBeLessThanOrEqual(
        Date.now() + FLIGHT_HOLD_MINUTES * MINUTE,
      );
    });

    it('creates nothing and reserves nothing when the airline can no longer be claimed as active (ACC-15)', async () => {
      flightsService.claimActiveAirline.mockResolvedValue(false);

      await expect(service.book('0'.repeat(24), request())).rejects.toThrow(
        NotFoundException,
      );
      expect(flightsService.reserveSeats).not.toHaveBeenCalled();
      expect(bookingModel.create).not.toHaveBeenCalled();
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('creates no booking when a reservation fails, and the error is passed on', async () => {
      flightsService.reserveSeats.mockRejectedValue(
        new ConflictException({ code: 'INSUFFICIENT_INVENTORY' }),
      );

      await expect(service.book('0'.repeat(24), request())).rejects.toThrow(
        ConflictException,
      );
      expect(bookingModel.create).not.toHaveBeenCalled();
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });

    it('never holds past the departure of a flight leaving within the hold time', async () => {
      const departure = new Date(Date.now() + 3 * MINUTE);
      flightsService.findFlightsForBooking.mockResolvedValue(
        new Map([
          [
            flightId,
            flight({
              departureUtc: departure,
              arrivalUtc: new Date(departure.getTime() + 60 * MINUTE),
            }),
          ],
        ]),
      );

      const view = await service.book('0'.repeat(24), request());

      expect(view.holdExpiresAt).toEqual(departure);
    });

    it('turns a transaction that keeps conflicting into 409 CONFLICT, not a 500', async () => {
      flightsService.reserveSeats.mockRejectedValue(
        Object.assign(new Error('WriteConflict'), { code: 112 }),
      );

      const error = (await service
        .book('0'.repeat(24), request())
        .catch((caught: unknown) => caught)) as ConflictException;

      expect(error).toBeInstanceOf(ConflictException);
      expect(error.getResponse()).toMatchObject({ code: 'CONFLICT' });
      expect(bookingModel.create).not.toHaveBeenCalled();
    });
  });

  describe('notifyScheduleChange (FLT-05, GEN-01)', () => {
    const change = {
      flightId: flightId.toString(),
      flightNumber: 'NL100',
      previousDepartureUtc: new Date('2027-03-01T06:00:00.000Z'),
      newDepartureUtc: new Date('2027-03-01T08:30:00.000Z'),
      previousArrivalUtc: new Date('2027-03-01T10:00:00.000Z'),
      newArrivalUtc: new Date('2027-03-01T12:30:00.000Z'),
      previousDepartureLocal: '2027-03-01T08:00',
      newDepartureLocal: '2027-03-01T10:30',
      previousArrivalLocal: '2027-03-01T14:00',
      newArrivalLocal: '2027-03-01T16:30',
      originTimeZone: 'Africa/Cairo',
      destinationTimeZone: 'Asia/Dubai',
    };
    const owner = (n: number) =>
      new Types.ObjectId(`00000000000000000000000${n}`);

    it('tells the owner of every Confirmed booking on the flight, in local times', async () => {
      const bookings = [
        {
          _id: new Types.ObjectId(),
          userId: owner(1),
          bookingReference: 'ABC123',
        },
        {
          _id: new Types.ObjectId(),
          userId: owner(2),
          bookingReference: 'DEF456',
        },
      ];
      bookingModel.find.mockReturnValue(chain(bookings));
      notificationsService.notify.mockResolvedValue(undefined);

      await expect(service.notifyScheduleChange(change)).resolves.toBe(2);

      expect(bookingModel.find).toHaveBeenCalledWith({
        'segments.flightId': new Types.ObjectId(flightId),
        status: BookingStatus.CONFIRMED,
      });
      expect(notificationsService.notify).toHaveBeenCalledTimes(2);
      expect(notificationsService.notify).toHaveBeenCalledWith(owner(1), {
        type: NotificationType.FLIGHT_SCHEDULE_CHANGED,
        title: 'Flight NL100 schedule changed',
        message: expect.stringMatching(
          /ABC123.*departure 2027-03-01 08:00 → 2027-03-01 10:30 \(Africa\/Cairo\).*arrival 2027-03-01 14:00 → 2027-03-01 16:30 \(Asia\/Dubai\)/,
        ),
        payload: {
          bookingType: BookingType.FLIGHT,
          bookingId: bookings[0]._id.toString(),
          flightId: flightId.toString(),
        },
      });
    });

    it('keeps going when one notification fails', async () => {
      bookingModel.find.mockReturnValue(
        chain([
          { _id: new Types.ObjectId(), userId: owner(1) },
          { _id: new Types.ObjectId(), userId: owner(2) },
        ]),
      );
      notificationsService.notify
        .mockRejectedValueOnce(new Error('down'))
        .mockResolvedValueOnce(undefined);

      await expect(service.notifyScheduleChange(change)).resolves.toBe(1);
      expect(notificationsService.notify).toHaveBeenCalledTimes(2);
    });

    it('registers itself with FlightsService on startup', () => {
      const registerBookingNotifier = jest.fn();
      Object.assign(flightsService, { registerBookingNotifier });
      Object.assign(paymentsService, { registerBookingHandler: jest.fn() });

      service.onModuleInit();

      expect(registerBookingNotifier).toHaveBeenCalledWith({
        applyScheduleChange: expect.any(Function),
        notifyScheduleChange: expect.any(Function),
      });
    });
  });

  describe('applyScheduleChange (FLT-05, GEN-06)', () => {
    it("moves the moved flight's segment on Pending and Confirmed bookings and pending changes, in the flight's session", async () => {
      const flightId = new Types.ObjectId();
      const update = {
        flightId: flightId.toString(),
        departureUtc: new Date('2030-11-20T10:00:00.000Z'),
        arrivalUtc: new Date('2030-11-20T16:30:00.000Z'),
      };
      const updateMany = jest.fn().mockReturnValue(chain({}));
      const moveFlightTimes = jest.fn().mockResolvedValue(undefined);
      Object.assign(bookingModel, { updateMany });
      Object.assign(changeHolds, { moveFlightTimes });
      const txn = { id: 'session' } as never;

      await service.applyScheduleChange(update, txn);

      expect(updateMany).toHaveBeenCalledWith(
        {
          'segments.flightId': flightId,
          status: {
            $in: [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
          },
        },
        {
          $set: {
            'segments.$[moved].flightSnapshot.departureUtc':
              update.departureUtc,
            'segments.$[moved].flightSnapshot.arrivalUtc': update.arrivalUtc,
          },
        },
        // Only the segment on this flight: a round trip's other leg keeps its times.
        { arrayFilters: [{ 'moved.flightId': flightId }], session: txn },
      );
      expect(moveFlightTimes).toHaveBeenCalledWith(update, txn);
    });
  });

  describe('summary (FLT-21)', () => {
    it('writes nothing: no claim, no reservation, no booking, no transaction', async () => {
      const summary = await service.summary(request());

      expect(summary.price.totalMinor).toBe(10000);
      expect(flightsService.claimActiveAirline).not.toHaveBeenCalled();
      expect(flightsService.reserveSeats).not.toHaveBeenCalled();
      expect(bookingModel.create).not.toHaveBeenCalled();
      expect(connection.startSession).not.toHaveBeenCalled();
    });

    it('reports 409 when the cabin has fewer seats left than needed', async () => {
      await expect(
        service.summary(request(Array.from({ length: 6 }, () => ({})))),
      ).rejects.toThrow(ConflictException);
    });
  });

  describe('expireBooking (FLT-22)', () => {
    const now = new Date('2030-01-01T00:00:00Z');
    const expired = {
      _id: new Types.ObjectId(),
      userId: new Types.ObjectId(),
      passengerCounts: { adults: 2, children: 1, infants: 1 },
      segments: [
        {
          flightId: new Types.ObjectId(flightId),
          cabinId: new Types.ObjectId(cabinId),
        },
      ],
    };

    it('moves only a Pending Payment booking whose hold has passed to EXPIRED, then releases its seats', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(expired));

      await expect(
        service.expireBooking(expired._id.toString(), now),
      ).resolves.toBe(true);

      expect(bookingModel.findOneAndUpdate).toHaveBeenCalledWith(
        {
          _id: expired._id.toString(),
          status: BookingStatus.PENDING_PAYMENT,
          holdExpiresAt: { $lte: now },
        },
        { $set: { status: BookingStatus.EXPIRED } },
        { session },
      );
      // 2 adults + 1 child; the infant had no seat.
      expect(flightsService.releaseSeats).toHaveBeenCalledWith(
        flightId,
        cabinId,
        3,
        session,
      );
    });

    it('releases nothing and notifies no one when the booking was not due (already expired, paid, or still held)', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(null));

      await expect(service.expireBooking('x', now)).resolves.toBe(false);

      expect(flightsService.releaseSeats).not.toHaveBeenCalled();
      expect(notificationsService.notify).not.toHaveBeenCalled();
      expect(paymentsService.onBookingExpired).not.toHaveBeenCalled();
    });

    it('notifies the owner and calls the PAY-01 hook only after the commit', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(expired));

      await service.expireBooking(expired._id.toString(), now);

      expect(notificationsService.notify).toHaveBeenCalledWith(
        expired.userId,
        expect.objectContaining({
          type: NotificationType.BOOKING_EXPIRED,
          payload: {
            bookingType: BookingType.FLIGHT,
            bookingId: expired._id.toString(),
          },
        }),
      );
      expect(paymentsService.onBookingExpired).toHaveBeenCalledWith(
        BookingType.FLIGHT,
        expired._id.toString(),
      );
      const committed = session.commitTransaction.mock.invocationCallOrder[0];
      expect(
        notificationsService.notify.mock.invocationCallOrder[0],
      ).toBeGreaterThan(committed);
      expect(
        paymentsService.onBookingExpired.mock.invocationCallOrder[0],
      ).toBeGreaterThan(committed);
    });

    it('keeps the booking expired when the notification or the payment hook fails', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(expired));
      notificationsService.notify.mockRejectedValue(new Error('down'));
      paymentsService.onBookingExpired.mockRejectedValue(new Error('down'));

      await expect(service.expireBooking('x', now)).resolves.toBe(true);
    });

    it('does not commit the expiry if releasing the seats fails (the booking stays Pending Payment)', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(expired));
      flightsService.releaseSeats.mockRejectedValue(new Error('inconsistent'));

      await expect(service.expireBooking('x', now)).rejects.toThrow(
        'inconsistent',
      );
      expect(session.commitTransaction).not.toHaveBeenCalled();
      expect(session.abortTransaction).toHaveBeenCalled();
    });

    it('deletes the seats chosen on the booking in the same transaction, and commits nothing if that fails (FLT-28)', async () => {
      bookingModel.findOneAndUpdate.mockReturnValue(chain(expired));

      await service.expireBooking(expired._id.toString(), now);

      expect(seatAssignmentModel.deleteMany).toHaveBeenCalledWith(
        { bookingId: expired._id },
        { session },
      );
      expect(
        seatAssignmentModel.deleteMany.mock.invocationCallOrder[0],
      ).toBeLessThan(session.commitTransaction.mock.invocationCallOrder[0]);

      session.commitTransaction.mockClear();
      seatAssignmentModel.deleteMany.mockRejectedValue(new Error('down'));
      await expect(service.expireBooking('x', now)).rejects.toThrow('down');
      expect(session.commitTransaction).not.toHaveBeenCalled();
    });
  });

  it('pendingAndUnexpired only matches Pending Payment bookings still inside their hold (for FLT-23 / PAY-01)', () => {
    const now = new Date();
    expect(pendingAndUnexpired(now)).toEqual({
      status: BookingStatus.PENDING_PAYMENT,
      holdExpiresAt: { $gt: now },
    });
  });

  describe('flightGroupQuery (FLT-25)', () => {
    const now = new Date('2026-11-17T10:00:00.000Z');
    const departures = 'segments.flightSnapshot.departureUtc';

    it('Upcoming: Confirmed with some flight still to depart, first departure first', () => {
      expect(flightGroupQuery(FlightBookingGroup.UPCOMING, now)).toEqual({
        filter: {
          status: BookingStatus.CONFIRMED,
          [departures]: { $gt: now },
        },
        sort: { [departures]: 1, _id: 1 },
      });
    });

    it('Past: Completed, or Confirmed with every flight departed, last departure first', () => {
      expect(flightGroupQuery(FlightBookingGroup.PAST, now)).toEqual({
        filter: {
          $or: [
            { status: BookingStatus.COMPLETED },
            {
              status: BookingStatus.CONFIRMED,
              [departures]: { $not: { $gt: now } },
            },
          ],
        },
        sort: { [departures]: -1, _id: -1 },
      });
    });

    it('Cancelled: most recently cancelled first', () => {
      expect(flightGroupQuery(FlightBookingGroup.CANCELLED, now)).toEqual({
        filter: { status: BookingStatus.CANCELLED },
        sort: { cancelledAt: -1, _id: -1 },
      });
    });

    it('never lists Pending Payment or Expired bookings', () => {
      for (const group of Object.values(FlightBookingGroup)) {
        const text = JSON.stringify(flightGroupQuery(group, now).filter);
        expect(text).not.toContain(BookingStatus.PENDING_PAYMENT);
        expect(text).not.toContain(BookingStatus.EXPIRED);
      }
    });
  });

  describe('quoteCancellation (FLT-26)', () => {
    const now = new Date('2026-12-01T00:00:00.000Z');
    const inHours = (hours: number) =>
      new Date(now.getTime() + hours * 3_600_000);
    const airlineId = new Types.ObjectId();
    const outboundId = new Types.ObjectId();
    const returnId = new Types.ObjectId();
    const booking = (fields: Record<string, unknown> = {}) =>
      ({
        _id: new Types.ObjectId(),
        status: BookingStatus.CONFIRMED,
        segments: [
          {
            direction: TripDirection.OUTBOUND,
            flightId: outboundId,
            cabinId: new Types.ObjectId(),
            flightSnapshot: {
              airlineId,
              airlineName: 'Nile Air',
              departureUtc: inHours(100),
            },
          },
          {
            direction: TripDirection.RETURN,
            flightId: returnId,
            cabinId: new Types.ObjectId(),
            flightSnapshot: {
              airlineId,
              airlineName: 'Nile Air',
              departureUtc: inHours(300),
            },
          },
        ],
        policySnapshots: [
          {
            airlineId,
            airlineName: 'Nile Air',
            cancellationPolicy: {
              refundable: true,
              version: 3,
              tiers: [
                { minHoursBefore: 72, refundPercent: 100, flatFeeMinor: 0 },
                { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
              ],
            },
          },
        ],
        priceSnapshot: { currency: 'USD', totalMinor: 20000 },
        ...fields,
      }) as never;
    const live = (
      outbound: { departureUtc: Date; status?: FlightStatus },
      returnStatus = FlightStatus.SCHEDULED,
    ) =>
      new Map([
        [
          outboundId.toString(),
          {
            status: FlightStatus.SCHEDULED,
            ...outbound,
          } as unknown as FlightForBooking,
        ],
        [
          returnId.toString(),
          {
            status: returnStatus,
            departureUtc: inHours(300),
          } as unknown as FlightForBooking,
        ],
      ]);

    it("quotes the outbound airline's tier on the whole amount paid", () => {
      const { quote } = quoteCancellation(
        booking(),
        live({ departureUtc: inHours(100) }),
        now,
      );

      expect(quote).toMatchObject({
        cancellable: true,
        reason: null,
        paidMinor: 20000,
        refundMinor: 20000,
        refundPercent: 100,
        hoursBeforeDeparture: 100,
        policy: {
          airlineName: 'Nile Air',
          refundable: true,
          tiers: [
            { daysBeforeDeparture: 3, refundPercent: 100 },
            { daysBeforeDeparture: 1, refundPercent: 50 },
          ],
        },
      });
    });

    it("uses the flight's current departure, not the booking's snapshot (FLT-05 moved it)", () => {
      // The snapshot says 100 h away (100% tier); the flight now leaves in 30 h (50% tier).
      const { quote, refund } = quoteCancellation(
        booking(),
        live({ departureUtc: inHours(30) }),
        now,
      );

      expect(quote).toMatchObject({ refundMinor: 10000, refundPercent: 50 });
      expect(refund).toMatchObject({
        matchedTierMinHours: 24,
        policyVersion: 3,
      });
    });

    it('blocks a departed outbound, even if the snapshot says it is ahead', () => {
      const { quote } = quoteCancellation(
        booking(),
        live({ departureUtc: inHours(-1) }),
        now,
      );

      expect(quote).toMatchObject({
        cancellable: false,
        reason: 'DEPARTED',
        refundMinor: 0,
      });
    });

    it('blocks a booking with a flight the airline cancelled (FLT-06 refunds it in full)', () => {
      const { quote } = quoteCancellation(
        booking(),
        live({ departureUtc: inHours(100) }, FlightStatus.CANCELLED),
        now,
      );

      expect(quote).toMatchObject({
        cancellable: false,
        reason: 'FLIGHT_CANCELLED',
      });
    });

    it.each([
      BookingStatus.PENDING_PAYMENT,
      BookingStatus.CANCELLED,
      BookingStatus.EXPIRED,
      BookingStatus.COMPLETED,
    ])('blocks a %s booking (GEN-11)', (status) => {
      const { quote } = quoteCancellation(
        booking({ status }),
        live({ departureUtc: inHours(100) }),
        now,
      );

      expect(quote).toMatchObject({
        cancellable: false,
        reason: 'NOT_CONFIRMED',
        refundMinor: 0,
      });
    });
  });
});
