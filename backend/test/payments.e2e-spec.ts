// PAY-01 (with FLT-23 and HTL-17): paying for Pending Payment flight bookings and hotel
// reservations with Stripe (test mode). Stripe is replaced by an in-memory fake (FakeStripe); its
// webhook signatures use Stripe's real offline code. Bookings are made through the real booking
// routes; the expiry sweeps are called directly, so no test waits for the clock.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FlightCheckoutService } from '../src/modules/flight-bookings/flight-checkout.service';
import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { HotelCheckoutService } from '../src/modules/hotel-bookings/hotel-checkout.service';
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
  const bookFlight = async (cookie = traveler, passengers = 2) => {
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
    return { id: res.body.id as string, ...flight };
  };

  // ---------- Hotel fixture: one room for two nights, reserved by the traveler ----------

  const bookHotel = async (cookie = traveler) => {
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
    return { id: res.body.id as string, roomId };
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
