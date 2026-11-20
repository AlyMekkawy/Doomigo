// GEN-11: "Flight bookings and hotel reservations shall follow the lifecycle Pending Payment ->
// Confirmed -> Completed, with Pending Payment -> Expired (hold timeout) and Confirmed ->
// Cancelled (user or provider cancellation) as the only other transitions."
// The Confirmed -> Completed step: a flight booking once its last flight has landed, a hotel
// reservation once check-out time has passed in the hotel's zone. Bookings are inserted directly
// and the sweeps are called with an explicit `now` (ScheduleModule is off in tests).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FlightCheckoutService } from '../src/modules/flight-bookings/flight-checkout.service';
import { HotelCheckoutService } from '../src/modules/hotel-bookings/hotel-checkout.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('Booking completion (e2e, GEN-11)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerId: Types.ObjectId;
  let traveler: string;
  const airlineId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();
  let referenceSeq = 0;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const flights = () => testApp.app.get(FlightCheckoutService);
  const hotels = () => testApp.app.get(HotelCheckoutService);
  const nextReference = () => {
    referenceSeq += 1;
    return `GC${String(referenceSeq).padStart(4, '0')}`;
  };

  // ---------- Flight fixtures ----------

  // A leg departing at `departureUtc`, landing 4 hours later.
  const segment = (direction: 'OUTBOUND' | 'RETURN', departureUtc: Date) => ({
    direction,
    flightId: new Types.ObjectId(),
    cabinId: new Types.ObjectId(),
    cabinClass: 'ECONOMY',
    flightSnapshot: {
      airlineId,
      airlineName: 'Nile Air',
      airlineCode: 'NL',
      flightNumber: 'NL1234',
      originAirportId: direction === 'OUTBOUND' ? 'CAI' : 'DXB',
      originTimeZone: direction === 'OUTBOUND' ? 'Africa/Cairo' : 'Asia/Dubai',
      destinationAirportId: direction === 'OUTBOUND' ? 'DXB' : 'CAI',
      destinationTimeZone:
        direction === 'OUTBOUND' ? 'Asia/Dubai' : 'Africa/Cairo',
      departureUtc,
      arrivalUtc: new Date(departureUtc.getTime() + 4 * HOUR),
    },
  });

  const insertFlightBooking = async (
    status: string,
    segments: ReturnType<typeof segment>[],
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    const reference = status === 'PENDING_PAYMENT' ? null : nextReference();
    await col('flight_bookings').insertOne({
      _id,
      userId: travelerId,
      tripType: segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
      segments,
      passengers: [
        {
          _id: new Types.ObjectId(),
          fullName: 'Layla Hassan',
          passengerType: 'ADULT',
          dateOfBirth: '1990-05-17',
          documentNumber: 'A1234567',
          extraBags: [],
          ticketNumber: reference ? `${reference}-1` : null,
        },
      ],
      passengerCounts: { adults: 1, children: 0, infants: 0 },
      priceSnapshot: { currency: 'USD', lines: [], totalMinor: 20000 },
      status,
      holdExpiresAt:
        status === 'PENDING_PAYMENT' ? new Date(now.getTime() + HOUR) : null,
      bookingReference: reference,
      confirmedAt: reference ? now : null,
      completedAt: null,
      paymentStatus: reference ? 'SUCCEEDED' : null,
      policySnapshots: [],
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };
  const flightBooking = (id: Types.ObjectId) =>
    col('flight_bookings').findOne({ _id: id });

  // ---------- Hotel fixtures ----------

  const insertStay = async (
    checkOutDate: string,
    policy: { checkOutTime: string; timeZone: string } | null,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    const checkInDate = new Date(Date.parse(`${checkOutDate}T00:00:00Z`) - DAY)
      .toISOString()
      .slice(0, 10);
    await col('hotel_bookings').insertOne({
      _id,
      userId: travelerId,
      hotelId,
      rooms: [
        {
          roomId: new Types.ObjectId(),
          roomNumber: '101',
          roomType: 'DOUBLE',
          maxOccupancy: 2,
          adults: 2,
          childAges: [],
          pricePerNightMinor: 10000,
          nights: [{ localDate: checkInDate, priceMinor: 10000 }],
          subtotalMinor: 10000,
        },
      ],
      checkInDate,
      checkOutDate,
      nightCount: 1,
      guestCount: 2,
      status: 'CONFIRMED',
      holdExpiresAt: now,
      priceSnapshot: { currency: 'USD', totalMinor: 10000 },
      policySnapshot: policy && { cancellationPolicy: null, ...policy },
      policyAcceptedAt: now,
      bookingReference: nextReference(),
      confirmedAt: now,
      completedAt: null,
      paymentStatus: 'SUCCEEDED',
      latestPaymentId: null,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      refundDueMinor: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };
  const stay = (id: Types.ObjectId) =>
    col('hotel_bookings').findOne({ _id: id });
  const reviewNotifications = (id: Types.ObjectId) =>
    col('notifications')
      .find({ type: 'REVIEW_ELIGIBLE', 'payload.bookingId': id.toString() })
      .toArray();

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'traveler@example.com', password: PASSWORD });
    traveler = cookieHeader(res);
    await col('hotels').insertOne({
      _id: hotelId,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
  });

  beforeEach(async () => {
    for (const name of ['flight_bookings', 'hotel_bookings', 'notifications']) {
      await col(name).deleteMany({});
    }
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('flight bookings: Completed once the last flight has landed', () => {
    it('completes a one-way booking whose flight has landed, and only that one', async () => {
      const now = new Date();
      const landed = await insertFlightBooking('CONFIRMED', [
        segment('OUTBOUND', new Date(now.getTime() - 5 * HOUR)),
      ]);
      // Departed 2 hours ago, lands in 2: still in the air.
      const inTheAir = await insertFlightBooking('CONFIRMED', [
        segment('OUTBOUND', new Date(now.getTime() - 2 * HOUR)),
      ]);
      const upcoming = await insertFlightBooking('CONFIRMED', [
        segment('OUTBOUND', new Date(now.getTime() + DAY)),
      ]);

      expect(await flights().completeFinishedBookings(now)).toBe(1);

      expect(await flightBooking(landed)).toMatchObject({
        status: 'COMPLETED',
        completedAt: now,
      });
      expect((await flightBooking(inTheAir))?.status).toBe('CONFIRMED');
      expect((await flightBooking(upcoming))?.status).toBe('CONFIRMED');
    });

    it('completes a round trip only once its return has landed', async () => {
      const start = new Date();
      const roundTrip = await insertFlightBooking('CONFIRMED', [
        segment('OUTBOUND', new Date(start.getTime() - 3 * DAY)),
        segment('RETURN', new Date(start.getTime() + DAY)),
      ]);

      expect(await flights().completeFinishedBookings(start)).toBe(0);
      expect((await flightBooking(roundTrip))?.status).toBe('CONFIRMED');

      // The return departs in a day and lands 4 hours later.
      const afterReturn = new Date(start.getTime() + DAY + 4 * HOUR);
      expect(await flights().completeFinishedBookings(afterReturn)).toBe(1);
      expect((await flightBooking(roundTrip))?.status).toBe('COMPLETED');
    });

    it('never completes a Pending Payment, Expired or Cancelled booking, and completes each booking once', async () => {
      const now = new Date();
      const flown = () => [
        segment('OUTBOUND', new Date(now.getTime() - 2 * DAY)),
      ];
      const others = [
        await insertFlightBooking('PENDING_PAYMENT', flown()),
        await insertFlightBooking('EXPIRED', flown()),
        await insertFlightBooking('CANCELLED', flown(), {
          cancelledAt: now,
          cancelledBy: 'USER',
        }),
      ];
      await insertFlightBooking('CONFIRMED', flown());

      expect(await flights().completeFinishedBookings(now)).toBe(1);
      expect(await flights().completeFinishedBookings(now)).toBe(0);

      const statuses = await Promise.all(
        others.map(async (id) => (await flightBooking(id))?.status),
      );
      expect(statuses).toEqual(['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED']);
    });

    it('keeps the e-ticket of a Completed booking, lists it as Past, and refuses to cancel it', async () => {
      const id = await insertFlightBooking('CONFIRMED', [
        segment('OUTBOUND', new Date(Date.now() - 2 * DAY)),
      ]);
      await flights().completeFinishedBookings(new Date());

      const ticket = await http()
        .get(`/api/flight-bookings/${id.toString()}/e-ticket`)
        .set('Cookie', traveler);
      const past = await http()
        .get('/api/flight-bookings')
        .query({ group: 'PAST' })
        .set('Cookie', traveler);
      const cancel = await http()
        .post(`/api/flight-bookings/${id.toString()}/cancel`)
        .set('Cookie', traveler)
        .send({ confirm: true, expectedRefundMinor: 0 });

      expect(ticket.status).toBe(200);
      expect(ticket.headers['content-type']).toMatch(/application\/pdf/);
      expect(past.body.items).toEqual([
        expect.objectContaining({ id: id.toString(), status: 'COMPLETED' }),
      ]);
      expect(cancel.status).toBe(409);
      expect((await flightBooking(id))?.status).toBe('COMPLETED');
    });

    // The flight as it is now (FLT-05 may have moved it since the booking snapshotted it).
    // Its cabin holds the booking's one confirmed seat, as the inventory would.
    let liveFlightSeq = 0;
    const insertLiveFlight = (
      leg: ReturnType<typeof segment>,
      arrivalUtc: Date,
      status = 'SCHEDULED',
    ) => {
      liveFlightSeq += 1;
      const departureUtc = new Date(arrivalUtc.getTime() - 4 * HOUR);
      return col('flights').insertOne({
        _id: leg.flightId,
        airlineId,
        flightNumber: `NL${7000 + liveFlightSeq}`,
        originAirportId: leg.flightSnapshot.originAirportId,
        destinationAirportId: leg.flightSnapshot.destinationAirportId,
        departureLocalDate: departureUtc.toISOString().slice(0, 10),
        departureUtc,
        arrivalUtc,
        status,
        cabins: [
          {
            _id: leg.cabinId,
            cabinClass: 'ECONOMY',
            capacity: 5,
            seatsAvailable: 4,
            heldCount: 0,
            confirmedCount: 1,
            priceMinor: 20000,
            fares: { adultMinor: 20000, childMinor: 20000, infantMinor: 2000 },
            currency: 'USD',
            freeBagCount: 1,
            maxWeightKgPerBag: 23,
          },
        ],
      });
    };

    it("decides on the flight's current arrival: a flight moved later never completes its bookings early", async () => {
      // Booked when it was due to land 2 days ago; the airline has since moved it 2 days ahead.
      const leg = segment('OUTBOUND', new Date(Date.now() - 2 * DAY));
      const id = await insertFlightBooking('CONFIRMED', [leg]);
      const movedArrival = new Date(Date.now() + 2 * DAY);
      await insertLiveFlight(leg, movedArrival);

      await flights().completeFinishedBookings(new Date());
      expect((await flightBooking(id))?.status).toBe('CONFIRMED');

      // Once the moved flight has really landed, the booking completes.
      await flights().completeFinishedBookings(
        new Date(movedArrival.getTime() + HOUR),
      );
      expect(await flightBooking(id)).toMatchObject({
        status: 'COMPLETED',
        completedAt: expect.any(Date),
      });
    });

    it('never completes a booking whose flight the airline cancelled: FLT-06 cancels and refunds it in full', async () => {
      const leg = segment('OUTBOUND', new Date(Date.now() - 2 * DAY));
      const id = await insertFlightBooking('CONFIRMED', [leg]);
      await insertLiveFlight(
        leg,
        new Date(Date.now() - 2 * DAY + 4 * HOUR),
        'CANCELLED',
      );
      // Its payment, so the FLT-06 settlement can record the refund (PAY-03).
      await col('payments').insertOne({
        userId: travelerId,
        bookingType: 'FLIGHT',
        bookingId: id,
        attemptNumber: 1,
        amountMinor: 20000,
        currency: 'USD',
        status: 'SUCCEEDED',
        stripePaymentIntentId: `pi_${id.toString()}`,
        idempotencyKey: `pay-${id.toString()}`,
        failureReason: null,
        verifiedAt: new Date(),
        statusHistory: [],
        createdAt: new Date(),
        updatedAt: new Date(),
      });

      await flights().completeFinishedBookings(new Date());
      expect((await flightBooking(id))?.status).toBe('CONFIRMED');

      // FLT-06's sweep then settles it: cancelled by the airline with a 100% refund.
      await flights().settleBookingsOfCancelledFlights();
      expect(await flightBooking(id)).toMatchObject({
        status: 'CANCELLED',
        cancelledBy: 'AIRLINE',
        refundDueMinor: 20000,
      });
      expect(await col('refunds').findOne({ bookingId: id })).toMatchObject({
        amountMinor: 20000,
        reason: 'PROVIDER_CANCELLATION',
      });
    });

    it('a round trip waits for its moved return flight, even when its outbound has landed', async () => {
      const outbound = segment('OUTBOUND', new Date(Date.now() - 5 * DAY));
      const inbound = segment('RETURN', new Date(Date.now() - 2 * DAY));
      const id = await insertFlightBooking('CONFIRMED', [outbound, inbound]);
      await insertLiveFlight(
        outbound,
        new Date(Date.now() - 5 * DAY + 4 * HOUR),
      );
      await insertLiveFlight(inbound, new Date(Date.now() + DAY));

      await flights().completeFinishedBookings(new Date());

      expect((await flightBooking(id))?.status).toBe('CONFIRMED');
    });
  });

  describe("hotel reservations: Completed once check-out time has passed in the hotel's zone", () => {
    it('completes at check-out time, not a minute before, and notifies the guest once (in-app)', async () => {
      // Cairo is UTC+2 in January: 12:00 local is 10:00 UTC.
      const id = await insertStay('2027-01-10', {
        checkOutTime: '12:00',
        timeZone: 'Africa/Cairo',
      });

      expect(
        await hotels().completeFinishedStays(
          new Date('2027-01-10T09:59:00.000Z'),
        ),
      ).toBe(0);
      expect((await stay(id))?.status).toBe('CONFIRMED');

      const at = new Date('2027-01-10T10:00:00.000Z');
      expect(await hotels().completeFinishedStays(at)).toBe(1);
      expect(await stay(id)).toMatchObject({
        status: 'COMPLETED',
        completedAt: at,
      });
      const notifications = await reviewNotifications(id);
      expect(notifications).toHaveLength(1);
      expect(notifications[0]).toMatchObject({
        userId: travelerId,
        type: 'REVIEW_ELIGIBLE',
        title: 'How was your stay at Nile Palace?',
        payload: { bookingType: 'HOTEL', bookingId: id.toString() },
      });
    });

    it("uses each reservation's own hotel zone", async () => {
      // 11:00 on 10 Jan: 21:00 UTC on 9 Jan in Kiritimati (UTC+14), 22:00 UTC on 10 Jan in
      // Pago Pago (UTC-11).
      const ahead = await insertStay('2027-01-10', {
        checkOutTime: '11:00',
        timeZone: 'Pacific/Kiritimati',
      });
      const behind = await insertStay('2027-01-10', {
        checkOutTime: '11:00',
        timeZone: 'Pacific/Pago_Pago',
      });

      await hotels().completeFinishedStays(
        new Date('2027-01-10T12:00:00.000Z'),
      );

      expect((await stay(ahead))?.status).toBe('COMPLETED');
      expect((await stay(behind))?.status).toBe('CONFIRMED');
    });

    it('falls back to 12:00 UTC without a policy snapshot', async () => {
      const id = await insertStay('2027-01-10', null);

      await hotels().completeFinishedStays(
        new Date('2027-01-10T11:59:00.000Z'),
      );
      expect((await stay(id))?.status).toBe('CONFIRMED');
      await hotels().completeFinishedStays(
        new Date('2027-01-10T12:00:00.000Z'),
      );
      expect((await stay(id))?.status).toBe('COMPLETED');
    });

    it('never completes a Cancelled, Pending Payment or Expired reservation', async () => {
      const policy = { checkOutTime: '12:00', timeZone: 'Africa/Cairo' };
      const ids = [
        await insertStay('2027-01-10', policy, {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancelledBy: 'USER',
        }),
        await insertStay('2027-01-10', policy, {
          status: 'PENDING_PAYMENT',
          bookingReference: null,
        }),
        await insertStay('2027-01-10', policy, {
          status: 'EXPIRED',
          bookingReference: null,
        }),
      ];

      expect(
        await hotels().completeFinishedStays(
          new Date('2027-01-11T00:00:00.000Z'),
        ),
      ).toBe(0);
      const statuses = await Promise.all(
        ids.map(async (id) => (await stay(id))?.status),
      );
      expect(statuses).toEqual(['CANCELLED', 'PENDING_PAYMENT', 'EXPIRED']);
      expect(await col('notifications').countDocuments({})).toBe(0);
    });

    it('completes and notifies once however many sweeps race', async () => {
      const id = await insertStay('2027-01-10', {
        checkOutTime: '12:00',
        timeZone: 'Africa/Cairo',
      });
      const at = new Date('2027-01-10T10:30:00.000Z');

      const counts = await Promise.all(
        Array.from({ length: 5 }, () => hotels().completeFinishedStays(at)),
      );

      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
      expect((await stay(id))?.status).toBe('COMPLETED');
      expect(await reviewNotifications(id)).toHaveLength(1);
    });

    it("lists a Completed stay as Past in the guest's reservations (HTL-20)", async () => {
      // A stay in the future by the clock, completed by an explicit `now`: listed by status.
      const id = await insertStay('2099-01-10', {
        checkOutTime: '12:00',
        timeZone: 'Africa/Cairo',
      });
      await hotels().completeFinishedStays(
        new Date('2099-01-10T10:00:00.000Z'),
      );

      const past = await http()
        .get('/api/hotel-bookings')
        .query({ group: 'PAST' })
        .set('Cookie', traveler);
      const upcoming = await http()
        .get('/api/hotel-bookings')
        .query({ group: 'UPCOMING' })
        .set('Cookie', traveler);

      expect(past.body.items).toEqual([
        expect.objectContaining({ id: id.toString(), status: 'COMPLETED' }),
      ]);
      expect(upcoming.body.total).toBe(0);
    });
  });
});
