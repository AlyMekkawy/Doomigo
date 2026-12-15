// PAY-01 (with FLT-23 and HTL-17): paying for Pending Payment flight bookings and hotel
// reservations with Stripe (test mode). Stripe is replaced by an in-memory fake (FakeStripe); its
// webhook signatures use Stripe's real offline code. Bookings are made through the real booking
// routes; the expiry sweeps are called directly, so no test waits for the clock.
import { Connection, Types } from 'mongoose';
import { PDFParse } from 'pdf-parse';
import request from 'supertest';

import { getBookingCurrency } from '../src/config/business.constants';
import { FlightCheckoutService } from '../src/modules/flight-bookings/flight-checkout.service';
import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { HotelCheckoutService } from '../src/modules/hotel-bookings/hotel-checkout.service';
import {
  BookingType,
  RefundReason,
} from '../src/modules/payments/payments.enums';
import { RefundsService } from '../src/modules/payments/refunds.service';
import { STRIPE_CLIENT } from '../src/modules/payments/stripe.provider';
import { cookieHeader } from './utils/cookies';
import { FakeStripe, TEST_WEBHOOK_SECRET } from './utils/fake-stripe';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const HOTEL_ZONE = 'Africa/Cairo';

const localToday = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const day = (offset: number) => {
  const date = new Date(`${localToday(HOTEL_ZONE)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

describe('Payments (e2e, PAY-01, FLT-23, HTL-17)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let traveler: string;
  let other: string;
  let unverified: string;
  let travelerId: Types.ObjectId;
  const airlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const pay = (body: object, cookie = traveler) =>
    http().post('/api/payments').set('Cookie', cookie).send(body);
  const paymentDoc = (id: string) =>
    col('payments').findOne({ _id: new Types.ObjectId(id) });

  // ---------- Flight fixture: a flight of `seats` seats, booked by the traveler ----------

  const insertFlight = async (seats = 5) => {
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(Date.now() + 48 * HOUR);
    const arrival = new Date(departure.getTime() + 4 * HOUR);
    const departureLocal = utcToLocalDateTime(departure, 'Africa/Cairo');
    await col('flights').insertOne({
      _id: flightId,
      airlineId,
      flightNumber: `NL${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departureLocal,
      arrivalLocal: utcToLocalDateTime(arrival, 'Asia/Dubai'),
      departureLocalDate: departureLocal.slice(0, 10),
      departureUtc: departure,
      arrivalUtc: arrival,
      status: 'SCHEDULED',
      cabins: [
        {
          _id: cabinId,
          cabinClass: 'ECONOMY',
          capacity: seats,
          seatsAvailable: seats,
          heldCount: 0,
          confirmedCount: 0,
          priceMinor: 10000,
          fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });
    return { flightId: flightId.toString(), cabinId: cabinId.toString() };
  };
  // PAY-02: payment is blocked until the policies are accepted, so the fixtures accept them as
  // the checkout does; tests of the gate itself pass { accept: false }.
  const acceptPolicies = (type: string, id: string, cookie = traveler) =>
    http()
      .post(`/api/bookings/${type}/${id}/accept-policies`)
      .set('Cookie', cookie)
      .send({ accepted: true });
  const bookFlight = async (
    cookie = traveler,
    passengers = 2,
    { accept = true } = {},
  ) => {
    const flight = await insertFlight();
    const res = await http()
      .post('/api/flight-bookings')
      .set('Cookie', cookie)
      .send({
        tripType: 'ONE_WAY',
        segments: [{ direction: 'OUTBOUND', ...flight }],
        passengers: Array.from({ length: passengers }, (_, i) => ({
          fullName: `Traveler ${i + 1}`,
          dateOfBirth: '1990-05-17',
          documentNumber: `A123456${i}`,
          passengerType: 'ADULT',
        })),
      });
    expect(res.status).toBe(201);
    if (accept) {
      expect(
        (await acceptPolicies('FLIGHT', res.body.id as string, cookie)).status,
      ).toBe(200);
    }
    return { id: res.body.id as string, ...flight };
  };

  // ---------- Hotel fixture: one room for two nights, reserved by the traveler ----------

  const bookHotel = async (
    cookie = traveler,
    hotelFields: Record<string, unknown> = {},
    { accept = true } = {},
  ) => {
    const hotelId = new Types.ObjectId();
    const roomId = new Types.ObjectId();
    const now = new Date();
    await col('hotels').insertOne({
      _id: hotelId,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: HOTEL_ZONE,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      ...hotelFields,
    });
    await col('rooms').insertOne({
      _id: roomId,
      hotelId,
      roomNumber: '101',
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      amenities: [],
      images: [],
      basePriceMinor: 15000,
      currency: 'USD',
      status: 'ACTIVE',
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    for (const localDate of [day(10), day(11)]) {
      await col('room_availabilities').insertOne({
        roomId,
        hotelId,
        localDate,
        status: 'AVAILABLE',
        priceMinor: 15000,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: null,
        createdAt: now,
        updatedAt: now,
      });
    }
    const res = await http()
      .post('/api/hotel-bookings')
      .set('Cookie', cookie)
      .send({
        hotelId: hotelId.toString(),
        checkInDate: day(10),
        checkOutDate: day(12),
        rooms: [{ roomId: roomId.toString(), adults: 2 }],
      });
    expect(res.status).toBe(201);
    if (accept) {
      expect(
        (await acceptPolicies('HOTEL', res.body.id as string, cookie)).status,
      ).toBe(200);
    }
    return { id: res.body.id as string, roomId, hotelId };
  };

  beforeAll(async () => {
    stripe = new FakeStripe();
    testApp = await createTestApp({
      env: {
        STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        STRIPE_PUBLISHABLE_KEY: 'pk_test_doomigo',
      },
      override: (builder) =>
        builder.overrideProvider(STRIPE_CLIENT).useValue(stripe),
    });
    connection = testApp.connection;
    await connection.model('Airport').create([
      {
        _id: 'CAI',
        name: 'Cairo',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'DXB',
        name: 'Dubai',
        cityId: 'dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
    ]);
    await col('airlines').insertOne({
      _id: airlineId,
      name: 'Nile Air',
      code: 'NL',
      isActive: true,
      baggagePolicy: null,
    });
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'unverified@example.com',
      password: PASSWORD,
      emailVerifiedAt: null,
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    unverified = await login('unverified@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // ==========================================
  // PAY-02: GET /api/bookings/:type/:id/policies
  // ==========================================

  describe('GET /api/bookings/:type/:id/policies (PAY-02)', () => {
    const policiesOf = (type: string, id: string, cookie = traveler) =>
      http().get(`/api/bookings/${type}/${id}/policies`).set('Cookie', cookie);
    // A policy in the stored shape (FLT-09 / HTL-10: hours before departure or check-in).
    const tiers = (...pairs: [number, number][]) => ({
      version: 1,
      updatedAt: new Date(),
      refundable: true,
      tiers: pairs.map(([days, percent]) => ({
        minHoursBefore: days * 24,
        refundPercent: percent,
        flatFeeMinor: 0,
      })),
    });

    afterEach(async () => {
      await col('airlines').updateOne(
        { _id: airlineId },
        { $set: { baggagePolicy: null, cancellationPolicy: null } },
      );
    });

    it("shows the airline's cancellation and baggage policies as they were at the hold", async () => {
      await col('airlines').updateOne(
        { _id: airlineId },
        {
          $set: {
            cancellationPolicy: tiers([7, 100], [1, 50]),
            baggagePolicy: {
              version: 1,
              updatedAt: new Date(),
              extraBag: { priceMinor: 2500, maxExtraBagsPerPassenger: 2 },
            },
          },
        },
      );
      const booking = await bookFlight(traveler, 2, { accept: false });
      // The airline changes its policies after the hold: the booking keeps the old ones.
      await col('airlines').updateOne(
        { _id: airlineId },
        { $set: { cancellationPolicy: tiers([0, 0]) } },
      );

      const res = await policiesOf('FLIGHT', booking.id);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        bookingType: 'FLIGHT',
        bookingId: booking.id,
        status: 'PENDING_PAYMENT',
        holdExpiresAt: expect.any(String),
        accepted: false,
        policyAcceptedAt: null,
        airlines: [
          {
            airlineId: airlineId.toString(),
            airlineName: 'Nile Air',
            cancellation: {
              refundable: true,
              tiers: [
                { daysBeforeDeparture: 7, refundPercent: 100 },
                { daysBeforeDeparture: 1, refundPercent: 50 },
              ],
            },
            baggage: { extraBagPriceMinor: 2500, maxExtraBagsPerPassenger: 2 },
          },
        ],
        freeBaggage: [
          {
            direction: 'OUTBOUND',
            flightNumber: expect.stringMatching(/^NL\d+$/),
            cabinClass: 'ECONOMY',
            freeBagCount: 1,
            maxWeightKgPerBag: 23,
          },
        ],
      });
    });

    it('an airline without policies is shown as non-refundable with no extra bags', async () => {
      const booking = await bookFlight();

      const res = await policiesOf('flight', booking.id);

      expect(res.status).toBe(200);
      expect(res.body.airlines[0]).toMatchObject({
        cancellation: { refundable: false, tiers: [] },
        baggage: { extraBagPriceMinor: null, maxExtraBagsPerPassenger: 0 },
      });
    });

    it("shows the hotel's cancellation tiers and check-in/out times as they were at the hold", async () => {
      const booking = await bookHotel(
        traveler,
        {
          cancellationPolicy: tiers([3, 100]),
          houseRules: 'No smoking',
        },
        { accept: false },
      );
      // The moderator changes the hotel after the hold: the reservation keeps the old policies.
      await col('hotels').updateOne(
        { _id: booking.hotelId },
        {
          $set: {
            cancellationPolicy: tiers([0, 0]),
            checkInTime: '16:00',
          },
        },
      );

      const res = await policiesOf('hotel', booking.id);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        bookingType: 'HOTEL',
        bookingId: booking.id,
        status: 'PENDING_PAYMENT',
        holdExpiresAt: expect.any(String),
        accepted: false,
        policyAcceptedAt: null,
        hotel: {
          id: booking.hotelId.toString(),
          name: 'Nile Palace',
          checkInTime: '14:00',
          checkOutTime: '12:00',
          timeZone: 'Africa/Cairo',
          houseRules: 'No smoking',
          cancellation: {
            refundable: true,
            tiers: [{ daysBeforeCheckIn: 3, refundPercent: 100 }],
          },
        },
      });
    });

    it('a hotel without a cancellation policy is shown as non-refundable', async () => {
      const booking = await bookHotel();

      const res = await policiesOf('HOTEL', booking.id);

      expect(res.body.hotel.cancellation).toEqual({
        refundable: false,
        tiers: [],
      });
    });

    it('shows an ended hold as expired', async () => {
      const booking = await bookHotel();
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(booking.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
      );

      const res = await policiesOf('HOTEL', booking.id);

      expect(res.body.status).toBe('EXPIRED');
    });

    it("hides someone else's, unknown or malformed bookings, and unknown types, behind 404", async () => {
      const booking = await bookHotel();

      const theirs = await policiesOf('HOTEL', booking.id, other);
      const wrongType = await policiesOf('FLIGHT', booking.id);
      const badType = await policiesOf('CAR', booking.id);
      const unknown = await policiesOf(
        'HOTEL',
        new Types.ObjectId().toString(),
      );
      const malformed = await policiesOf('HOTEL', 'nope');
      const guest = await http().get(
        `/api/bookings/HOTEL/${booking.id}/policies`,
      );

      expect(
        [theirs, wrongType, badType, unknown, malformed].map(
          (res) => res.status,
        ),
      ).toEqual([404, 404, 404, 404, 404]);
      expect(guest.status).toBe(401);
    });
  });

  // ==========================================
  // PAY-02: POST /api/bookings/:type/:id/accept-policies
  // ==========================================

  describe('POST /api/bookings/:type/:id/accept-policies (PAY-02)', () => {
    const accept = (
      type: string,
      id: string,
      body: object = { accepted: true },
      cookie = traveler,
    ) =>
      http()
        .post(`/api/bookings/${type}/${id}/accept-policies`)
        .set('Cookie', cookie)
        .send(body);

    it.each(['FLIGHT', 'HOTEL'] as const)(
      'payment of a %s booking is blocked until its policies are accepted (409 POLICIES_NOT_ACCEPTED)',
      async (bookingType) => {
        const booking =
          bookingType === 'FLIGHT'
            ? await bookFlight(traveler, 2, { accept: false })
            : await bookHotel(traveler, {}, { accept: false });

        const blocked = await pay({ bookingType, bookingId: booking.id });
        const accepted = await accept(bookingType.toLowerCase(), booking.id);
        const allowed = await pay({ bookingType, bookingId: booking.id });

        expect(blocked.status).toBe(409);
        expect(blocked.body.code).toBe('POLICIES_NOT_ACCEPTED');
        expect(
          await col('payments').countDocuments({
            bookingId: new Types.ObjectId(booking.id),
          }),
        ).toBe(1);
        expect(accepted.status).toBe(200);
        expect(accepted.body).toMatchObject({
          bookingType,
          bookingId: booking.id,
          accepted: true,
          policyAcceptedAt: expect.any(String),
        });
        expect(allowed.status).toBe(201);
      },
    );

    it('stores the acceptance with its timestamp, and accepting again keeps the first one', async () => {
      const booking = await bookHotel(traveler, {}, { accept: false });
      const before = Date.now();

      const first = await accept('HOTEL', booking.id);
      const stored = await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(booking.id),
      });
      const again = await accept('HOTEL', booking.id);

      const at = stored!.policyAcceptedAt as Date;
      expect(at.getTime()).toBeGreaterThanOrEqual(before);
      expect(at.getTime()).toBeLessThanOrEqual(Date.now());
      expect(first.body.policyAcceptedAt).toBe(at.toISOString());
      expect(again.status).toBe(200);
      expect(again.body.policyAcceptedAt).toBe(at.toISOString());
    });

    it('parallel acceptances store one timestamp', async () => {
      const booking = await bookFlight(traveler, 2, { accept: false });

      const results = await Promise.all(
        Array.from({ length: 6 }, () => accept('FLIGHT', booking.id)),
      );

      expect(results.every((res) => res.status === 200)).toBe(true);
      expect(
        new Set(results.map((res) => res.body.policyAcceptedAt)).size,
      ).toBe(1);
    });

    it('accepting never confirms: the booking stays Pending Payment until a verified payment', async () => {
      const booking = await bookFlight(traveler, 2, { accept: false });

      await accept('FLIGHT', booking.id);
      const started = await pay({
        bookingType: 'FLIGHT',
        bookingId: booking.id,
      });

      expect(started.status).toBe(201);
      expect(
        await col('flight_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({
        status: 'PENDING_PAYMENT',
        bookingReference: null,
        confirmedAt: null,
      });
      const flight = await col('flights').findOne({
        _id: new Types.ObjectId(booking.flightId),
      });
      expect(flight!.cabins[0]).toMatchObject({
        heldCount: 2,
        confirmedCount: 0,
      });
    });

    it('refuses after the hold ended (409 HOLD_EXPIRED) and stores nothing', async () => {
      const booking = await bookHotel(traveler, {}, { accept: false });
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(booking.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
      );

      const res = await accept('HOTEL', booking.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('HOLD_EXPIRED');
      expect(
        (await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }))!.policyAcceptedAt,
      ).toBeNull();
    });

    it('refuses a booking that is not Pending Payment (409 INVALID_STATE_TRANSITION)', async () => {
      const booking = await bookFlight(traveler, 2, { accept: false });
      await col('flight_bookings').updateOne(
        { _id: new Types.ObjectId(booking.id) },
        { $set: { status: 'CONFIRMED' } },
      );

      const res = await accept('FLIGHT', booking.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it.each([
      ['not ticked', { accepted: false }],
      ['missing', {}],
      ['a string', { accepted: 'yes' }],
      ['an unknown field', { accepted: true, policyAcceptedAt: '2020-01-01' }],
    ])('rejects a checkbox that is %s (400)', async (_label, body) => {
      const booking = await bookHotel(traveler, {}, { accept: false });

      const res = await accept('HOTEL', booking.id, body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it("hides someone else's or unknown bookings (404); needs a session and a verified email", async () => {
      const booking = await bookHotel(traveler, {}, { accept: false });

      const theirs = await accept(
        'HOTEL',
        booking.id,
        { accepted: true },
        other,
      );
      const badType = await accept('CAR', booking.id);
      const unknown = await accept('HOTEL', new Types.ObjectId().toString());
      const notVerified = await accept(
        'HOTEL',
        booking.id,
        { accepted: true },
        unverified,
      );
      const guest = await http()
        .post(`/api/bookings/HOTEL/${booking.id}/accept-policies`)
        .send({ accepted: true });

      expect([theirs.status, badType.status, unknown.status]).toEqual([
        404, 404, 404,
      ]);
      expect(notVerified.status).toBe(403);
      expect(notVerified.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(guest.status).toBe(401);
      expect(
        (await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }))!.policyAcceptedAt,
      ).toBeNull();
    });
  });

  // ==========================================
  // POST /api/payments
  // ==========================================

  describe('POST /api/payments: start a payment', () => {
    it.each(['FLIGHT', 'HOTEL'] as const)(
      "creates a PaymentIntent for the %s booking's own total, stores no client secret",
      async (bookingType) => {
        const booking =
          bookingType === 'FLIGHT' ? await bookFlight() : await bookHotel();
        const total = bookingType === 'FLIGHT' ? 20000 : 30000;

        const res = await pay({ bookingType, bookingId: booking.id });

        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
          bookingType,
          bookingId: booking.id,
          attemptNumber: 1,
          amountMinor: total,
          currency: 'USD',
          status: 'PENDING',
          clientSecret: expect.stringMatching(/_secret_/),
          publishableKey: 'pk_test_doomigo',
        });
        const stored = await paymentDoc(res.body.id as string);
        expect(stored).toMatchObject({
          userId: travelerId,
          amountMinor: total,
          status: 'PENDING',
          stripePaymentIntentId: expect.stringMatching(/^pi_fake_/),
        });
        expect(JSON.stringify(stored)).not.toContain('secret');
        const intent = stripe.intents.get(
          stored!.stripePaymentIntentId as string,
        )!;
        expect(intent).toMatchObject({ amount: total, currency: 'usd' });
        const collection =
          bookingType === 'FLIGHT' ? 'flight_bookings' : 'hotel_bookings';
        expect(
          await col(collection).findOne({
            _id: new Types.ObjectId(booking.id),
          }),
        ).toMatchObject({
          paymentStatus: 'PENDING',
          latestPaymentId: new Types.ObjectId(res.body.id as string),
          status: 'PENDING_PAYMENT',
        });
      },
    );

    it('rejects a client-sent amount and malformed input (400)', async () => {
      const { id } = await bookHotel();

      const withAmount = await pay({
        bookingType: 'HOTEL',
        bookingId: id,
        amountMinor: 1,
      });
      const badType = await pay({ bookingType: 'CAR', bookingId: id });
      const badId = await pay({ bookingType: 'HOTEL', bookingId: 'nope' });

      expect([withAmount.status, badType.status, badId.status]).toEqual([
        400, 400, 400,
      ]);
      expect(
        await col('payments').countDocuments({
          bookingId: new Types.ObjectId(id),
        }),
      ).toBe(0);
    });

    it("hides someone else's or an unknown booking behind 404 (ACC-11)", async () => {
      const { id } = await bookHotel();

      const theirs = await pay({ bookingType: 'HOTEL', bookingId: id }, other);
      const unknown = await pay({
        bookingType: 'HOTEL',
        bookingId: new Types.ObjectId().toString(),
      });
      const wrongType = await pay({ bookingType: 'FLIGHT', bookingId: id });

      expect([theirs.status, unknown.status, wrongType.status]).toEqual([
        404, 404, 404,
      ]);
    });

    it('requires a session and a verified email (ACC-02)', async () => {
      const { id } = await bookHotel();

      const guest = await http()
        .post('/api/payments')
        .send({ bookingType: 'HOTEL', bookingId: id });
      const notVerified = await pay(
        { bookingType: 'HOTEL', bookingId: id },
        unverified,
      );

      expect(guest.status).toBe(401);
      expect(notVerified.status).toBe(403);
      expect(notVerified.body.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('refuses after the hold ended (409 HOLD_EXPIRED) and creates nothing', async () => {
      const { id } = await bookHotel();
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
      );

      const res = await pay({ bookingType: 'HOTEL', bookingId: id });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('HOLD_EXPIRED');
      expect(
        await col('payments').countDocuments({
          bookingId: new Types.ObjectId(id),
        }),
      ).toBe(0);
    });

    it('refuses a booking that is not Pending Payment (409 INVALID_STATE_TRANSITION)', async () => {
      const { id } = await bookFlight();
      await col('flight_bookings').updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { status: 'CONFIRMED' } },
      );

      const res = await pay({ bookingType: 'FLIGHT', bookingId: id });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('refuses a second start while the first is pending (409 PAYMENT_IN_PROGRESS)', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });

      const second = await pay({ bookingType: 'HOTEL', bookingId: id });

      expect(first.status).toBe(201);
      expect(second.status).toBe(409);
      expect(second.body).toMatchObject({
        code: 'PAYMENT_IN_PROGRESS',
        details: { paymentId: [first.body.id] },
      });
    });

    it('lets exactly one of many parallel starts through', async () => {
      const { id } = await bookFlight();
      const before = stripe.paymentIntents.create.mock.calls.length;

      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          pay({ bookingType: 'FLIGHT', bookingId: id }),
        ),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(9);
      const attempts = await col('payments')
        .find({ bookingId: new Types.ObjectId(id) })
        .toArray();
      // The losers' attempts never reached Stripe and are cancelled.
      expect(
        attempts.filter((attempt) => attempt.status === 'PENDING'),
      ).toHaveLength(1);
      expect(
        attempts
          .filter((attempt) => attempt.status !== 'PENDING')
          .every(
            (attempt) =>
              attempt.status === 'CANCELED' &&
              attempt.stripePaymentIntentId === null,
          ),
      ).toBe(true);
      expect(stripe.paymentIntents.create.mock.calls.length - before).toBe(1);
      expect(
        await col('flight_bookings').findOne({ _id: new Types.ObjectId(id) }),
      ).toMatchObject({
        latestPaymentId: new Types.ObjectId(
          results.find((res) => res.status === 201)!.body.id as string,
        ),
      });
    });

    it('marks the attempt FAILED and answers 502 when Stripe is unreachable; the next start works', async () => {
      const { id } = await bookHotel();
      stripe.failNextCreate = true;

      const failed = await pay({ bookingType: 'HOTEL', bookingId: id });
      const next = await pay({ bookingType: 'HOTEL', bookingId: id });

      expect(failed.status).toBe(502);
      expect(failed.body.code).toBe('PAYMENT_PROVIDER_ERROR');
      const attempts = await col('payments')
        .find({ bookingId: new Types.ObjectId(id) })
        .sort({ attemptNumber: 1 })
        .toArray();
      expect(attempts.map((attempt) => attempt.status)).toEqual([
        'CANCELED',
        'PENDING',
      ]);
      expect(next.status).toBe(201);
      expect(next.body.attemptNumber).toBe(2);
    });
  });

  // ==========================================
  // POST /api/payments/:id/retry
  // ==========================================

  describe('POST /api/payments/:id/retry: "the user may retry until the hold expires"', () => {
    const retry = (paymentId: string, cookie = traveler) =>
      http()
        .post(`/api/payments/${paymentId}/retry`)
        .set('Cookie', cookie)
        .send();
    const intentOf = async (paymentId: string) =>
      (await paymentDoc(paymentId))!.stripePaymentIntentId as string;
    // As the webhook would record a declined card (commit 4 records it for real).
    const decline = async (paymentId: string) => {
      stripe.decline(await intentOf(paymentId));
      await col('payments').updateOne(
        { _id: new Types.ObjectId(paymentId) },
        { $set: { status: 'FAILED' } },
      );
    };

    it('retries a declined payment: the old PaymentIntent is cancelled and attempt 2 starts', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });
      await decline(first.body.id as string);
      const oldIntent = await intentOf(first.body.id as string);

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        bookingId: id,
        attemptNumber: 2,
        amountMinor: 30000,
        status: 'PENDING',
        clientSecret: expect.stringMatching(/_secret_/),
      });
      expect(res.body.id).not.toBe(first.body.id);
      expect(stripe.intents.get(oldIntent)!.status).toBe('canceled');
      expect(await paymentDoc(first.body.id as string)).toMatchObject({
        status: 'CANCELED',
      });
      expect(
        await col('hotel_bookings').findOne({ _id: new Types.ObjectId(id) }),
      ).toMatchObject({
        latestPaymentId: new Types.ObjectId(res.body.id as string),
        paymentStatus: 'PENDING',
      });
    });

    it('retries an abandoned checkout (PENDING) by cancelling its PaymentIntent first', async () => {
      const { id } = await bookFlight();
      const first = await pay({ bookingType: 'FLIGHT', bookingId: id });
      const oldIntent = await intentOf(first.body.id as string);

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(201);
      expect(stripe.intents.get(oldIntent)!.status).toBe('canceled');
      expect(await paymentDoc(first.body.id as string)).toMatchObject({
        status: 'CANCELED',
      });
    });

    it('never charges twice: if Stripe already took the old payment, it is recorded and no new attempt starts', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });
      stripe.succeed(await intentOf(first.body.id as string));
      const before = stripe.paymentIntents.create.mock.calls.length;

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
      expect(await paymentDoc(first.body.id as string)).toMatchObject({
        status: 'SUCCEEDED',
      });
      expect(stripe.paymentIntents.create.mock.calls.length).toBe(before);
    });

    it('only the latest attempt can be retried (409 INVALID_STATE_TRANSITION)', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });
      await decline(first.body.id as string);
      const second = await retry(first.body.id as string);
      expect(second.status).toBe(201);

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('refuses a payment Stripe is still processing (409 PAYMENT_IN_PROGRESS)', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });
      await col('payments').updateOne(
        { _id: new Types.ObjectId(first.body.id as string) },
        { $set: { status: 'PROCESSING' } },
      );

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
    });

    it('refuses after the hold ended (409 HOLD_EXPIRED)', async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });
      await decline(first.body.id as string);
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
      );

      const res = await retry(first.body.id as string);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('HOLD_EXPIRED');
    });

    it("hides someone else's, unknown or malformed payments behind 404 (ACC-11)", async () => {
      const { id } = await bookHotel();
      const first = await pay({ bookingType: 'HOTEL', bookingId: id });

      const theirs = await retry(first.body.id as string, other);
      const unknown = await retry(new Types.ObjectId().toString());
      const malformed = await retry('nope');

      expect([theirs.status, unknown.status, malformed.status]).toEqual([
        404, 404, 404,
      ]);
    });

    it('lets exactly one of many parallel retries through', async () => {
      const { id } = await bookFlight();
      const first = await pay({ bookingType: 'FLIGHT', bookingId: id });
      await decline(first.body.id as string);

      const results = await Promise.all(
        Array.from({ length: 8 }, () => retry(first.body.id as string)),
      );

      const created = results.filter((res) => res.status === 201);
      expect(created).toHaveLength(1);
      expect(results.every((res) => [201, 409].includes(res.status))).toBe(
        true,
      );
      expect(
        await col('payments').countDocuments({
          bookingId: new Types.ObjectId(id),
          status: 'PENDING',
        }),
      ).toBe(1);
    });
  });

  // ==========================================
  // GET /api/payments/:id
  // ==========================================

  describe('GET /api/payments/:id: the status the checkout polls', () => {
    const getPayment = (id: string, cookie = traveler) =>
      http().get(`/api/payments/${id}`).set('Cookie', cookie);

    it("shows the owner's payment with its booking's status and reference", async () => {
      const { id } = await bookFlight();
      const started = await pay({ bookingType: 'FLIGHT', bookingId: id });

      const res = await getPayment(started.body.id as string);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: started.body.id,
        bookingType: 'FLIGHT',
        bookingId: id,
        attemptNumber: 1,
        amountMinor: 20000,
        currency: 'USD',
        status: 'PENDING',
        failureReason: null,
        verifiedAt: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        booking: { status: 'PENDING_PAYMENT', bookingReference: null },
      });
      expect(JSON.stringify(res.body)).not.toMatch(/secret|pi_fake/);
    });

    it('shows why a payment failed', async () => {
      const { id } = await bookHotel();
      const started = await pay({ bookingType: 'HOTEL', bookingId: id });
      await col('payments').updateOne(
        { _id: new Types.ObjectId(started.body.id as string) },
        {
          $set: { status: 'FAILED', failureReason: 'Your card was declined.' },
        },
      );

      const res = await getPayment(started.body.id as string);

      expect(res.body).toMatchObject({
        status: 'FAILED',
        failureReason: 'Your card was declined.',
        booking: { status: 'PENDING_PAYMENT' },
      });
    });

    it("hides someone else's, unknown or malformed payments behind 404 (ACC-11); guests get 401", async () => {
      const { id } = await bookHotel();
      const started = await pay({ bookingType: 'HOTEL', bookingId: id });

      const theirs = await getPayment(started.body.id as string, other);
      const unknown = await getPayment(new Types.ObjectId().toString());
      const malformed = await getPayment('nope');
      const guest = await http().get(
        `/api/payments/${started.body.id as string}`,
      );

      expect([
        theirs.status,
        unknown.status,
        malformed.status,
        guest.status,
      ]).toEqual([404, 404, 404, 401]);
    });
  });

  // ==========================================
  // POST /api/payments/webhook + FLT-23 / HTL-17 confirmation
  // ==========================================

  describe('webhook and confirmation (PAY-01, FLT-23, HTL-17)', () => {
    const deliver = (delivery: { payload: string; signature: string }) =>
      http()
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('Stripe-Signature', delivery.signature)
        .send(delivery.payload);
    const intentOf = async (paymentId: string) =>
      (await paymentDoc(paymentId))!.stripePaymentIntentId as string;
    const notificationsOf = (type: string) =>
      col('notifications').find({ userId: travelerId, type }).toArray();
    const startAndPay = async (bookingType: 'FLIGHT' | 'HOTEL') => {
      const booking: {
        id: string;
        flightId?: string;
        roomId?: Types.ObjectId;
      } = bookingType === 'FLIGHT' ? await bookFlight() : await bookHotel();
      const started = await pay({ bookingType, bookingId: booking.id });
      expect(started.status).toBe(201);
      const intentId = await intentOf(started.body.id as string);
      return { booking, paymentId: started.body.id as string, intentId };
    };

    beforeEach(async () => {
      await col('notifications').deleteMany({});
    });

    it('FLT-23: a verified success confirms the flight booking, books its seats and sends the details', async () => {
      const { booking, paymentId, intentId } = await startAndPay('FLIGHT');
      stripe.succeed(intentId);

      const res = await deliver(
        stripe.event('payment_intent.succeeded', intentId),
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
      const stored = await col('flight_bookings').findOne({
        _id: new Types.ObjectId(booking.id),
      });
      expect(stored).toMatchObject({
        status: 'CONFIRMED',
        paymentStatus: 'SUCCEEDED',
        confirmedAt: expect.any(Date),
        bookingReference: expect.stringMatching(/^[A-Z0-9]{6}$/),
      });
      const reference = stored!.bookingReference as string;
      expect(
        (stored!.passengers as { ticketNumber: string }[]).map(
          (p) => p.ticketNumber,
        ),
      ).toEqual([`${reference}-1`, `${reference}-2`]);
      const flight = await col('flights').findOne({
        _id: new Types.ObjectId(booking.flightId!),
      });
      expect(flight!.cabins[0]).toMatchObject({
        capacity: 5,
        seatsAvailable: 3,
        heldCount: 0,
        confirmedCount: 2,
      });
      expect(await paymentDoc(paymentId)).toMatchObject({
        status: 'SUCCEEDED',
        verifiedAt: expect.any(Date),
      });
      const sent = await notificationsOf('BOOKING_CONFIRMED');
      expect(sent).toHaveLength(1);
      expect(sent[0].title).toContain(reference);
      expect(sent[0].message).toContain('NL');
      expect(sent[0].payload).toEqual({
        bookingType: 'FLIGHT',
        bookingId: booking.id,
      });

      // "show a confirmation page": the booking and the payment both show the reference.
      const page = await http()
        .get(`/api/flight-bookings/${booking.id}`)
        .set('Cookie', traveler);
      expect(page.body).toMatchObject({
        status: 'CONFIRMED',
        bookingReference: reference,
        confirmedAt: expect.any(String),
        paymentStatus: 'SUCCEEDED',
        passengers: [
          { ticketNumber: `${reference}-1` },
          { ticketNumber: `${reference}-2` },
        ],
      });
      const polled = await http()
        .get(`/api/payments/${paymentId}`)
        .set('Cookie', traveler);
      expect(polled.body).toMatchObject({
        status: 'SUCCEEDED',
        booking: { status: 'CONFIRMED', bookingReference: reference },
      });
    });

    it('HTL-17: a verified success confirms the reservation, books every night and sends the details', async () => {
      const { booking, intentId } = await startAndPay('HOTEL');
      stripe.succeed(intentId);

      const res = await deliver(
        stripe.event('payment_intent.succeeded', intentId),
      );

      expect(res.status).toBe(200);
      const stored = await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(booking.id),
      });
      expect(stored).toMatchObject({
        status: 'CONFIRMED',
        paymentStatus: 'SUCCEEDED',
        bookingReference: expect.stringMatching(/^[A-Z0-9]{6}$/),
      });
      const nights = await col('room_availabilities')
        .find({ roomId: booking.roomId! })
        .toArray();
      expect(nights.map((night) => night.status)).toEqual(['BOOKED', 'BOOKED']);
      expect(nights.every((night) => night.heldUntil === null)).toBe(true);
      expect(
        nights.every((night) => night.bookingId?.toString() === booking.id),
      ).toBe(true);
      const sent = await notificationsOf('BOOKING_CONFIRMED');
      expect(sent).toHaveLength(1);
      expect(sent[0].message).toContain('Nile Palace');
      expect(sent[0].message).toContain(stored!.bookingReference as string);
      const page = await http()
        .get(`/api/hotel-bookings/${booking.id}`)
        .set('Cookie', traveler);
      expect(page.body).toMatchObject({
        status: 'CONFIRMED',
        bookingReference: stored!.bookingReference,
      });

      // A confirmed reservation is never released by the expiry sweep.
      await testApp.app
        .get(HotelCheckoutService)
        .sweepExpiredBookings(new Date(Date.now() + HOUR));
      expect(
        (
          await col('room_availabilities')
            .find({ roomId: booking.roomId! })
            .toArray()
        ).map((night) => night.status),
      ).toEqual(['BOOKED', 'BOOKED']);
    });

    it('nothing but a verified success confirms: a forged body or signature is rejected', async () => {
      const { booking, intentId } = await startAndPay('HOTEL');
      stripe.succeed(intentId);
      const genuine = stripe.event('payment_intent.succeeded', intentId);

      const forged = await deliver({ ...genuine, signature: 't=1,v1=forged' });
      const tampered = await deliver({
        payload: genuine.payload.replace(
          'payment_intent.succeeded',
          'payment_intent.created',
        ),
        signature: genuine.signature,
      });
      const unsigned = await http()
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .send(genuine.payload);

      expect([forged.status, tampered.status, unsigned.status]).toEqual([
        400, 400, 400,
      ]);
      expect(forged.body.code).toBe('INVALID_STRIPE_SIGNATURE');
      expect(
        await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT' });
    });

    it('a success not reported by Stripe itself is never trusted (the PaymentIntent is re-read)', async () => {
      const { booking, intentId } = await startAndPay('FLIGHT');
      // Signed, but Stripe still has the PaymentIntent unpaid.
      const res = await deliver(
        stripe.event('payment_intent.succeeded', intentId),
      );

      expect(res.status).toBe(200);
      expect(
        await col('flight_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT', bookingReference: null });
    });

    it('a repeated delivery changes nothing, and parallel successes confirm once', async () => {
      const { booking, intentId } = await startAndPay('FLIGHT');
      stripe.succeed(intentId);
      const delivery = stripe.event(
        'payment_intent.succeeded',
        intentId,
        'evt_same',
      );

      const first = await deliver(delivery);
      const again = await deliver(delivery);
      const parallel = await Promise.all(
        Array.from({ length: 5 }, (_, i) =>
          deliver(
            stripe.event(
              'payment_intent.succeeded',
              intentId,
              `evt_other_${i}`,
            ),
          ),
        ),
      );

      expect(first.body).toEqual({ received: true });
      expect(again.body).toEqual({ received: true, duplicate: true });
      expect(parallel.every((res) => res.status === 200)).toBe(true);
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(1);
      const flight = await col('flights').findOne({
        _id: new Types.ObjectId(booking.flightId!),
      });
      expect(flight!.cabins[0]).toMatchObject({
        heldCount: 0,
        confirmedCount: 2,
      });
    });

    it('a declined card: FAILED with the reason, PAYMENT_FAILED once, still payable; a retry then confirms', async () => {
      const { booking, paymentId, intentId } = await startAndPay('HOTEL');
      stripe.decline(intentId, 'Your card has insufficient funds.');

      await deliver(
        stripe.event('payment_intent.payment_failed', intentId, 'evt_decline'),
      );
      await deliver(
        stripe.event(
          'payment_intent.payment_failed',
          intentId,
          'evt_decline_2',
        ),
      );

      expect(await paymentDoc(paymentId)).toMatchObject({
        status: 'FAILED',
        failureReason: 'Your card has insufficient funds.',
      });
      expect(await notificationsOf('PAYMENT_FAILED')).toHaveLength(1);
      expect(
        await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT', paymentStatus: 'FAILED' });

      const retried = await http()
        .post(`/api/payments/${paymentId}/retry`)
        .set('Cookie', traveler)
        .send();
      expect(retried.status).toBe(201);
      const newIntent = await intentOf(retried.body.id as string);
      stripe.succeed(newIntent);
      await deliver(stripe.event('payment_intent.succeeded', newIntent));

      expect(
        await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({
        status: 'CONFIRMED',
        latestPaymentId: new Types.ObjectId(retried.body.id as string),
      });
    });

    it('confirms a success Stripe recorded within the hold, even if the webhook arrives after it', async () => {
      const { booking, intentId } = await startAndPay('FLIGHT');
      // The hold ended a second ago (the sweep has not run yet); Stripe charged the card two
      // minutes ago, inside the hold; only now is the webhook delivered.
      await col('flight_bookings').updateOne(
        { _id: new Types.ObjectId(booking.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );
      stripe.succeed(intentId, new Date(Date.now() - 2 * MINUTE));

      await deliver(stripe.event('payment_intent.succeeded', intentId));

      expect(
        await col('flight_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'CONFIRMED' });
    });

    it('never confirms a success Stripe recorded after the hold ended; it is refunded in full and notified (PAY-01, PAY-03)', async () => {
      const { booking, paymentId, intentId } = await startAndPay('HOTEL');
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(booking.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 2 * MINUTE) } },
      );
      stripe.succeed(intentId, new Date());
      const refundCalls = stripe.refunds.create.mock.calls.length;

      const res = await deliver(
        stripe.event('payment_intent.succeeded', intentId),
      );

      expect(res.status).toBe(200);
      expect(await paymentDoc(paymentId)).toMatchObject({
        status: 'SUCCEEDED',
      });
      expect(
        await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT', bookingReference: null });
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(0);
      // PAY-03: the whole amount goes back to the card that paid, in the platform currency.
      const refunds = await col('refunds')
        .find({ paymentId: new Types.ObjectId(paymentId) })
        .toArray();
      expect(refunds).toHaveLength(1);
      expect(refunds[0]).toMatchObject({
        amountMinor: 30000,
        currency: 'USD',
        status: 'PENDING',
        reason: 'LATE_PAYMENT_NO_INVENTORY',
        appliedPolicy: null,
        stripeRefundId: expect.stringMatching(/^re_fake_/),
      });
      expect(stripe.refunds.create.mock.calls.slice(refundCalls)).toEqual([
        [
          expect.objectContaining({ payment_intent: intentId, amount: 30000 }),
          { idempotencyKey: `refund-${String(refunds[0]._id)}` },
        ],
      ]);
      const issued = await notificationsOf('REFUND_ISSUED');
      expect(issued).toHaveLength(1);
      expect(issued[0]).toMatchObject({
        title: 'Refund issued',
        payload: { bookingType: 'HOTEL', bookingId: booking.id },
      });

      // Stripe delivers the success again: nothing is refunded or notified twice.
      await deliver(stripe.event('payment_intent.succeeded', intentId));
      expect(
        await col('refunds').countDocuments({
          paymentId: new Types.ObjectId(paymentId),
        }),
      ).toBe(1);
      expect(stripe.refunds.create.mock.calls.length).toBe(refundCalls + 1);
      expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(1);
    });

    it('never takes back inventory: a success after the booking expired and its room was rebooked stays unconfirmed and is refunded', async () => {
      const { booking, paymentId, intentId } = await startAndPay('HOTEL');
      // The hold ends and the sweep releases the room.
      const holdEnd = (await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(booking.id),
      }))!.holdExpiresAt as Date;
      await testApp.app
        .get(HotelCheckoutService)
        .expireBooking(booking.id, new Date(holdEnd.getTime() + 1000));
      // Stripe charged just before the cancel landed (simulated: the intent succeeded).
      const intent = stripe.intents.get(intentId)!;
      intent.status = 'requires_payment_method';
      stripe.succeed(intentId, new Date(holdEnd.getTime() - MINUTE));
      // Someone else takes the room in the meantime.
      await col('room_availabilities').updateMany(
        { roomId: booking.roomId! },
        {
          $set: {
            status: 'HELD',
            bookingId: new Types.ObjectId(),
            heldUntil: new Date(Date.now() + 5 * MINUTE),
          },
        },
      );

      await deliver(stripe.event('payment_intent.succeeded', intentId));

      expect(
        await col('hotel_bookings').findOne({
          _id: new Types.ObjectId(booking.id),
        }),
      ).toMatchObject({ status: 'EXPIRED' });
      const nights = await col('room_availabilities')
        .find({ roomId: booking.roomId! })
        .toArray();
      expect(
        nights.every((night) => night.bookingId?.toString() !== booking.id),
      ).toBe(true);
      expect(
        await col('refunds').findOne({
          paymentId: new Types.ObjectId(paymentId),
        }),
      ).toMatchObject({
        amountMinor: 30000,
        reason: 'LATE_PAYMENT_NO_INVENTORY',
        stripeRefundId: expect.stringMatching(/^re_fake_/),
      });
      expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(1);
    });

    // ==========================================
    // PAY-03: refunds
    // ==========================================

    describe('refunds (PAY-03)', () => {
      const refundsOf = (bookingId: string) =>
        col('refunds')
          .find({ bookingId: new Types.ObjectId(bookingId) })
          .toArray();
      const paidHotel = async () => {
        const paid = await startAndPay('HOTEL');
        stripe.succeed(paid.intentId);
        await deliver(stripe.event('payment_intent.succeeded', paid.intentId));
        return paid;
      };

      it("records one refund per payment inside the cancellation's transaction, also when asked twice or in parallel", async () => {
        const { booking } = await paidHotel();
        const refunds = testApp.app.get(RefundsService);
        const request = {
          bookingType: BookingType.HOTEL,
          bookingId: booking.id,
          amountMinor: 22500,
          reason: RefundReason.USER_CANCELLATION,
          appliedPolicy: {
            policyVersion: 1,
            hoursBefore: 200,
            matchedTierMinHours: 72,
            refundPercent: 75,
            flatFeeMinor: 0,
          },
        };
        const inTransaction = async () => {
          const session = await connection.startSession();
          try {
            let id: Types.ObjectId | null = null;
            await session.withTransaction(async () => {
              id = await refunds.recordRefund(request, session);
            });
            return id;
          } finally {
            await session.endSession();
          }
        };

        const first = await inTransaction();
        const again = await inTransaction();
        const parallel = await Promise.all([inTransaction(), inTransaction()]);

        expect(first).not.toBeNull();
        for (const id of [again, ...parallel]) {
          expect(String(id)).toBe(String(first));
        }
        expect(await refundsOf(booking.id)).toHaveLength(1);
      });

      it.each([
        ['FLIGHT', 'flight_bookings'],
        ['HOTEL', 'hotel_bookings'],
      ] as const)(
        'a re-sent success for a %s booking that was confirmed and then cancelled refunds nothing (the cancellation decides the refund)',
        async (type, collection) => {
          const { booking, paymentId, intentId } = await startAndPay(type);
          stripe.succeed(intentId);
          await deliver(stripe.event('payment_intent.succeeded', intentId));
          // A cancellation inside the non-refundable tier (FLT-26 / HTL-21): 0 is owed, so no
          // refund is recorded.
          await col(collection).updateOne(
            { _id: new Types.ObjectId(booking.id) },
            {
              $set: {
                status: 'CANCELLED',
                cancelledAt: new Date(),
                refundDueMinor: 0,
              },
            },
          );
          const refundCalls = stripe.refunds.create.mock.calls.length;

          const res = await deliver(
            stripe.event(
              'payment_intent.succeeded',
              intentId,
              `evt_resent_${paymentId}`,
            ),
          );

          expect(res.status).toBe(200);
          expect(await refundsOf(booking.id)).toHaveLength(0);
          expect(stripe.refunds.create.mock.calls.length).toBe(refundCalls);
          expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(0);
          expect(
            await col(collection).findOne({
              _id: new Types.ObjectId(booking.id),
            }),
          ).toMatchObject({ status: 'CANCELLED' });
        },
      );

      // A hotel payment Stripe charged after the hold ended, delivered by the webhook.
      const latePayment = async () => {
        const paid = await startAndPay('HOTEL');
        await col('hotel_bookings').updateOne(
          { _id: new Types.ObjectId(paid.booking.id) },
          { $set: { holdExpiresAt: new Date(Date.now() - 2 * MINUTE) } },
        );
        stripe.succeed(paid.intentId);
        return paid;
      };

      it('a refund Stripe rejects is FAILED with the reason, and the user is told once', async () => {
        const { booking, intentId } = await latePayment();
        stripe.failNextRefund = 'rejected';

        const res = await deliver(
          stripe.event('payment_intent.succeeded', intentId),
        );

        expect(res.status).toBe(200);
        const [refund] = await refundsOf(booking.id);
        expect(refund).toMatchObject({
          status: 'FAILED',
          failureReason: 'Charge has already been refunded.',
          stripeRefundId: null,
        });
        const told = await notificationsOf('REFUND_ISSUED');
        expect(told).toHaveLength(1);
        expect(told[0]).toMatchObject({ title: 'Refund failed' });

        // A repeated delivery neither sends it again nor notifies again.
        await deliver(stripe.event('payment_intent.succeeded', intentId));
        expect(await refundsOf(booking.id)).toHaveLength(1);
        expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(1);
      });

      it('a refund that cannot reach Stripe stays Pending, and the sweep sends it later', async () => {
        const { booking, intentId } = await latePayment();
        stripe.failNextRefund = 'unreachable';

        const res = await deliver(
          stripe.event('payment_intent.succeeded', intentId),
        );

        expect(res.status).toBe(200);
        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'PENDING',
          stripeRefundId: null,
        });
        expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(0);

        await testApp.app.get(RefundsService).submitUnsubmitted();

        const [sent] = await refundsOf(booking.id);
        expect(sent).toMatchObject({
          status: 'PENDING',
          stripeRefundId: expect.stringMatching(/^re_fake_/),
        });
        expect(
          stripe.refundsById.get(sent.stripeRefundId as string),
        ).toMatchObject({
          payment_intent: intentId,
          amount: 30000,
        });
        expect(
          (await notificationsOf('REFUND_ISSUED')).filter(
            (n) => n.payload?.bookingId === booking.id,
          ),
        ).toHaveLength(1);
      });

      // A late payment whose refund reached Stripe (still pending there).
      const sentRefund = async () => {
        const { booking, intentId } = await latePayment();
        await deliver(stripe.event('payment_intent.succeeded', intentId));
        const [refund] = await refundsOf(booking.id);
        expect(refund).toMatchObject({ status: 'PENDING' });
        await col('notifications').deleteMany({});
        return { booking, stripeRefundId: refund.stripeRefundId as string };
      };
      const failedNotices = async (bookingId: string) =>
        (await notificationsOf('REFUND_ISSUED')).filter(
          (n) =>
            n.title === 'Refund failed' && n.payload?.bookingId === bookingId,
        );

      it('Stripe settles the refund: the refund webhook makes it Refunded; a later failure makes it Failed, told once', async () => {
        const { booking, stripeRefundId } = await sentRefund();

        stripe.settleRefund(stripeRefundId, 'succeeded');
        const settled = await deliver(
          stripe.refundEvent('refund.updated', stripeRefundId),
        );

        expect(settled.status).toBe(200);
        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'REFUNDED',
          failureReason: null,
        });
        expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(0);

        // The card issuer returns the money: Stripe fails the refund after it succeeded.
        stripe.settleRefund(
          stripeRefundId,
          'failed',
          'expired_or_canceled_card',
        );
        await Promise.all([
          deliver(stripe.refundEvent('refund.failed', stripeRefundId)),
          deliver(stripe.refundEvent('charge.refund.updated', stripeRefundId)),
        ]);

        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'FAILED',
          failureReason: 'expired_or_canceled_card',
        });
        expect(await failedNotices(booking.id)).toHaveLength(1);
      });

      it('never trusts the event body: the refund is read again from Stripe', async () => {
        const { booking, stripeRefundId } = await sentRefund();

        // Signed, but claiming a success Stripe does not have.
        await deliver(
          stripe.refundEvent('refund.updated', stripeRefundId, undefined, {
            ...stripe.refundsById.get(stripeRefundId),
            status: 'succeeded',
          }),
        );

        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'PENDING',
        });
      });

      it('without webhooks, the sweep settles refunds Pending for over a minute', async () => {
        const { booking, stripeRefundId } = await sentRefund();
        const refunds = testApp.app.get(RefundsService);
        stripe.settleRefund(stripeRefundId, 'failed');

        // Not yet a minute old: left alone.
        await refunds.reconcilePending();
        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'PENDING',
        });

        await refunds.reconcilePending(new Date(Date.now() + 2 * MINUTE));

        expect((await refundsOf(booking.id))[0]).toMatchObject({
          status: 'FAILED',
          failureReason: 'lost_or_stolen_card',
        });
        expect(await failedNotices(booking.id)).toHaveLength(1);
      });

      it.each([
        ['FLIGHT', 'flight-bookings', 'flight_bookings', 20000],
        ['HOTEL', 'hotel-bookings', 'hotel_bookings', 30000],
      ] as const)(
        'the %s booking details show its refund and status (Pending, then Refunded); none before',
        async (type, route, collection, amount) => {
          const { booking, intentId } = await startAndPay(type);
          const details = () =>
            http().get(`/api/${route}/${booking.id}`).set('Cookie', traveler);
          expect((await details()).body.refund).toBeNull();

          await col(collection).updateOne(
            { _id: new Types.ObjectId(booking.id) },
            { $set: { holdExpiresAt: new Date(Date.now() - 2 * MINUTE) } },
          );
          stripe.succeed(intentId);
          await deliver(stripe.event('payment_intent.succeeded', intentId));

          const pending = await details();
          expect(pending.status).toBe(200);
          expect(pending.body.refund).toEqual({
            id: expect.any(String),
            amountMinor: amount,
            currency: 'USD',
            status: 'PENDING',
            reason: 'LATE_PAYMENT_NO_INVENTORY',
            failureReason: null,
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
          });

          const [refund] = await refundsOf(booking.id);
          stripe.settleRefund(refund.stripeRefundId as string, 'succeeded');
          await deliver(
            stripe.refundEvent(
              'refund.updated',
              refund.stripeRefundId as string,
            ),
          );
          expect((await details()).body.refund).toMatchObject({
            status: 'REFUNDED',
          });
          // ACC-11: still nobody else's to see.
          expect(
            (
              await http()
                .get(`/api/${route}/${booking.id}`)
                .set('Cookie', other)
            ).status,
          ).toBe(404);
        },
      );

      it('PAY-04: the payment and its refund are in the single platform currency', async () => {
        const { booking } = await sentRefund();
        const [refund] = await refundsOf(booking.id);
        const payment = await col('payments').findOne({
          _id: refund.paymentId,
        });

        const platform = getBookingCurrency();
        expect(payment).toMatchObject({
          currency: platform,
          status: 'SUCCEEDED',
        });
        expect(refund.currency).toBe(platform);
        expect(
          stripe.intents.get(payment!.stripePaymentIntentId as string)!
            .currency,
        ).toBe(platform.toLowerCase());
      });
    });
  });

  // ==========================================
  // FLT-23: GET /api/flight-bookings/:id/e-ticket
  // ==========================================

  describe('GET /api/flight-bookings/:id/e-ticket (FLT-23)', () => {
    // supertest buffers application/pdf as a Buffer only with an explicit parser.
    const binary = (
      res: request.Response,
      done: (err: Error | null, body: Buffer) => void,
    ) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    };
    const eTicket = (id: string, cookie = traveler) =>
      http()
        .get(`/api/flight-bookings/${id}/e-ticket`)
        .set('Cookie', cookie)
        .buffer(true)
        .parse(binary);
    const confirmFlight = async () => {
      const booking = await bookFlight();
      const started = await pay({
        bookingType: 'FLIGHT',
        bookingId: booking.id,
      });
      const intentId = (await paymentDoc(started.body.id as string))!
        .stripePaymentIntentId as string;
      stripe.succeed(intentId);
      const delivery = stripe.event('payment_intent.succeeded', intentId);
      const res = await http()
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('Stripe-Signature', delivery.signature)
        .send(delivery.payload);
      expect(res.status).toBe(200);
      return booking;
    };

    it('downloads the e-ticket of a confirmed booking with its reference and ticket numbers', async () => {
      const booking = await confirmFlight();
      const reference = (await col('flight_bookings').findOne({
        _id: new Types.ObjectId(booking.id),
      }))!.bookingReference as string;

      const res = await eTicket(booking.id);

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="e-ticket-${reference}.pdf"`,
      );
      expect(res.headers['cache-control']).toBe('no-store');
      const pdf = res.body as Buffer;
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
      const parser = new PDFParse({ data: new Uint8Array(pdf) });
      try {
        const { text } = await parser.getText();
        expect(text).toContain(reference);
        expect(text).toContain(`${reference}-1`);
        expect(text).toContain(`${reference}-2`);
        expect(text).toContain('CAI');
        expect(text).toContain('DXB');
        expect(text).toContain('Flight times are local to each airport');
      } finally {
        await parser.destroy();
      }
    });

    it('is not available before the booking is confirmed (409)', async () => {
      const booking = await bookFlight();

      const res = await eTicket(booking.id);

      expect(res.status).toBe(409);
      expect(JSON.parse((res.body as Buffer).toString()).code).toBe(
        'INVALID_STATE_TRANSITION',
      );
    });

    it("hides someone else's, unknown or malformed bookings behind 404 (ACC-11)", async () => {
      const booking = await confirmFlight();

      const theirs = await eTicket(booking.id, other);
      const unknown = await eTicket(new Types.ObjectId().toString());
      const malformed = await eTicket('nope');

      expect([theirs.status, unknown.status, malformed.status]).toEqual([
        404, 404, 404,
      ]);
    });
  });

  // ==========================================
  // Hold expiry: "when the hold expires the PaymentIntent is cancelled"
  // ==========================================

  describe('hold expiry', () => {
    const afterHold = () => new Date(Date.now() + 11 * MINUTE);

    it.each(['FLIGHT', 'HOTEL'] as const)(
      'cancels the %s PaymentIntent and expires the payment when the hold ends',
      async (bookingType) => {
        const booking =
          bookingType === 'FLIGHT' ? await bookFlight() : await bookHotel();
        const started = await pay({ bookingType, bookingId: booking.id });
        const intentId = (await paymentDoc(started.body.id as string))!
          .stripePaymentIntentId as string;

        const service =
          bookingType === 'FLIGHT'
            ? testApp.app.get(FlightCheckoutService)
            : testApp.app.get(HotelCheckoutService);
        await service.expireBooking(booking.id, afterHold());

        expect(stripe.intents.get(intentId)!.status).toBe('canceled');
        expect(await paymentDoc(started.body.id as string)).toMatchObject({
          status: 'EXPIRED',
          statusHistory: expect.arrayContaining([
            expect.objectContaining({ status: 'EXPIRED', source: 'SWEEP' }),
          ]),
        });
      },
    );
  });
});
