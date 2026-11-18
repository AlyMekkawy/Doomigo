// ACC-12: DELETE /api/users/me. "The system shall allow a registered user to deactivate their own
// account after confirmation. Deactivation is blocked while the user has upcoming Confirmed
// bookings. A deactivated user cannot log in; their posts and public itineraries are hidden, and
// their comments and reviews are shown as 'Deleted user'."
// The confirmation is the current password. A payment still in progress is cancelled: the user's
// Pending Payment bookings expire with the account. Holds and payments go through the real
// routes with FakeStripe; Confirmed bookings that only need counting are written directly.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { STRIPE_CLIENT } from '../src/modules/payments/stripe.provider';
import { cookieHeader } from './utils/cookies';
import { FakeStripe, TEST_WEBHOOK_SECRET } from './utils/fake-stripe';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;
const ZONE = 'Africa/Cairo';

const localToday = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const day = (offset: number) => {
  const date = new Date(`${localToday(ZONE)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};

describe('DELETE /api/users/me (e2e, ACC-12)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let counter = 0;
  const airlineId = new Types.ObjectId();
  const hotelId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = (email: string, password = PASSWORD) =>
    http().post('/api/auth/login').send({ email, password });
  const deactivate = (
    cookie: string | null,
    body: object = { password: PASSWORD },
  ) => {
    const req = http().delete('/api/users/me').send(body);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);
  const userDoc = (id: Types.ObjectId) => col('users').findOne({ _id: id });

  // A fresh account per test (deactivation is one-way), signed in.
  const account = async (fields: Record<string, unknown> = {}) => {
    counter += 1;
    const email = `user${counter}@example.com`;
    const id = await insertUser(connection, {
      email,
      password: PASSWORD,
      name: `User ${counter}`,
      ...fields,
    });
    const res = await login(email);
    expect(res.status).toBe(200);
    return { id, email, cookie: cookieHeader(res) };
  };

  // ---------- Bookings ----------

  // A Confirmed flight booking, written directly: only its status and departures matter here.
  const insertFlightBooking = (
    userId: Types.ObjectId,
    status: string,
    departureUtc: Date,
  ) =>
    col('flight_bookings').insertOne({
      userId,
      status,
      segments: [
        {
          direction: 'OUTBOUND',
          flightId: new Types.ObjectId(),
          cabinId: new Types.ObjectId(),
          flightSnapshot: { airlineId, departureUtc },
        },
      ],
      createdAt: new Date(),
    });

  // A hotel reservation, written directly: only its status, dates and zone matter here.
  const insertReservation = (
    userId: Types.ObjectId,
    status: string,
    checkInDate: string,
    checkOutDate: string,
  ) =>
    col('hotel_bookings').insertOne({
      userId,
      hotelId,
      status,
      checkInDate,
      checkOutDate,
      policySnapshot: {
        timeZone: ZONE,
        checkInTime: '14:00',
        checkOutTime: '12:00',
      },
      createdAt: new Date(),
    });

  const deliver = (delivery: { payload: string; signature: string }) =>
    http()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', delivery.signature)
      .send(delivery.payload);
  const acceptPolicies = (type: string, id: string, cookie: string) =>
    http()
      .post(`/api/bookings/${type}/${id}/accept-policies`)
      .set('Cookie', cookie)
      .send({ accepted: true });
  // Starts the Stripe payment (POST /api/payments) and returns the PaymentIntent id.
  const startPayment = async (type: string, id: string, cookie: string) => {
    const res = await http()
      .post('/api/payments')
      .set('Cookie', cookie)
      .send({ bookingType: type, bookingId: id });
    expect(res.status).toBe(201);
    return (await col('payments').findOne({
      _id: new Types.ObjectId(res.body.id as string),
    }))!.stripePaymentIntentId as string;
  };

  // A hotel room for two nights, held (Pending Payment) with its payment started.
  const pendingHotel = async (cookie: string) => {
    const roomId = new Types.ObjectId();
    const now = new Date();
    await col('rooms').insertOne({
      _id: roomId,
      hotelId,
      roomNumber: roomId.toString().slice(-6),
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
    const id = res.body.id as string;
    expect((await acceptPolicies('HOTEL', id, cookie)).status).toBe(200);
    return { id, roomId, intentId: await startPayment('HOTEL', id, cookie) };
  };

  // A flight with 5 seats, 2 of them held (Pending Payment) with the payment started.
  const pendingFlight = async (cookie: string) => {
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
          capacity: 5,
          seatsAvailable: 5,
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
    const res = await http()
      .post('/api/flight-bookings')
      .set('Cookie', cookie)
      .send({
        tripType: 'ONE_WAY',
        segments: [
          {
            direction: 'OUTBOUND',
            flightId: flightId.toString(),
            cabinId: cabinId.toString(),
          },
        ],
        passengers: [1, 2].map((i) => ({
          fullName: `Traveler ${i}`,
          dateOfBirth: '1990-05-17',
          documentNumber: `A123456${i}`,
          passengerType: 'ADULT',
        })),
      });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    expect((await acceptPolicies('FLIGHT', id, cookie)).status).toBe(200);
    return { id, flightId, intentId: await startPayment('FLIGHT', id, cookie) };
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
    const now = new Date();
    await col('hotels').insertOne({
      _id: hotelId,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: ZONE,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
    await col('countries').insertOne({
      _id: 'EG',
      name: 'Egypt',
      currency: 'EGP',
    } as never);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('deactivates with the current password: 204, cookies cleared, every session ended, login refused', async () => {
    const user = await account();
    const before = (await userDoc(user.id))!;

    const res = await deactivate(user.cookie);

    expect(res.status).toBe(204);
    // The auth cookies are cleared.
    const cleared = (res.headers['set-cookie'] as unknown as string[]).join(
      ';',
    );
    expect(cleared).toMatch(/access_token=;/);
    expect(cleared).toMatch(/refresh_token=;/);
    expect(await userDoc(user.id)).toMatchObject({
      status: 'DEACTIVATED',
      deactivatedAt: expect.any(Date),
      tokenVersion: (before.tokenVersion as number) + 1,
      // VERIFY-13: the email stays reserved.
      email: user.email,
    });
    // The old session no longer works: the cookie header carries both the access and the
    // refresh token, and the guard would refresh from the latter if the session were alive.
    expect((await me(user.cookie)).status).toBe(401);
    expect(
      await col('auth_sessions').countDocuments({
        userId: user.id,
        revokedAt: null,
      }),
    ).toBe(0);
    // "A deactivated user cannot log in": the same answer as an unknown account.
    const again = await login(user.email);
    const unknown = await login('nobody@example.com');
    expect(again.status).toBe(401);
    expect(again.body).toEqual(unknown.body);
  });

  it('needs the current password (400 on password), and changes nothing otherwise', async () => {
    const user = await account();

    for (const body of [{}, { password: '' }, { password: 'wrong-pass1' }]) {
      const res = await deactivate(user.cookie, body);
      expect(res.status).toBe(400);
      expect(res.body.details.password).toBeDefined();
    }
    expect(await userDoc(user.id)).toMatchObject({ status: 'ACTIVE' });
    expect((await me(user.cookie)).status).toBe(200);
  });

  it('is blocked by an upcoming Confirmed flight or a hotel stay not over yet (409 with counts)', async () => {
    const flyer = await account();
    await insertFlightBooking(
      flyer.id,
      'CONFIRMED',
      new Date(Date.now() + 24 * HOUR),
    );
    const guest = await account();
    // A stay in progress: checked in yesterday, checks out tomorrow.
    await insertReservation(guest.id, 'CONFIRMED', day(-1), day(1));
    await insertReservation(guest.id, 'CONFIRMED', day(30), day(32));

    const flyerRes = await deactivate(flyer.cookie);
    const guestRes = await deactivate(guest.cookie);

    expect(flyerRes.status).toBe(409);
    expect(flyerRes.body).toMatchObject({
      code: 'ACCOUNT_HAS_UPCOMING_BOOKINGS',
      details: { flightBookings: 1, hotelReservations: 0 },
    });
    expect(guestRes.status).toBe(409);
    expect(guestRes.body.details).toEqual({
      flightBookings: 0,
      hotelReservations: 2,
    });
    // Nothing changed: still active and signed in.
    expect(await userDoc(flyer.id)).toMatchObject({ status: 'ACTIVE' });
    expect((await me(guest.cookie)).status).toBe(200);
  });

  it('is not blocked by bookings that are over, Completed, Cancelled or Expired', async () => {
    const user = await account();
    // A flight that has departed, still Confirmed until the completion sweep.
    await insertFlightBooking(
      user.id,
      'CONFIRMED',
      new Date(Date.now() - HOUR),
    );
    await insertFlightBooking(
      user.id,
      'CANCELLED',
      new Date(Date.now() + 24 * HOUR),
    );
    // A stay that checked out yesterday, still Confirmed until the sweep.
    await insertReservation(user.id, 'CONFIRMED', day(-3), day(-1));
    await insertReservation(user.id, 'COMPLETED', day(-10), day(-8));
    await insertReservation(user.id, 'EXPIRED', day(5), day(6));

    expect((await deactivate(user.cookie)).status).toBe(204);
  });

  it('cancels payments still in progress: Pending Payment bookings expire, their seats and rooms are released and their PaymentIntents cancelled', async () => {
    const user = await account();
    const hotel = await pendingHotel(user.cookie);
    const flight = await pendingFlight(user.cookie);
    expect(
      (await col('flights').findOne({ _id: flight.flightId }))!.cabins[0],
    ).toMatchObject({ heldCount: 2, seatsAvailable: 3 });

    expect((await deactivate(user.cookie)).status).toBe(204);

    for (const [name, id] of [
      ['hotel_bookings', hotel.id],
      ['flight_bookings', flight.id],
    ]) {
      expect(
        await col(name).findOne({ _id: new Types.ObjectId(id) }),
      ).toMatchObject({ status: 'EXPIRED' });
    }
    const nights = await col('room_availabilities')
      .find({ roomId: hotel.roomId })
      .toArray();
    expect(
      nights.every((n) => n.status === 'AVAILABLE' && n.bookingId === null),
    ).toBe(true);
    expect(
      (await col('flights').findOne({ _id: flight.flightId }))!.cabins[0],
    ).toMatchObject({ heldCount: 0, seatsAvailable: 5 });
    expect(stripe.intents.get(hotel.intentId)!.status).toBe('canceled');
    expect(stripe.intents.get(flight.intentId)!.status).toBe('canceled');
  });

  it('refunds in full a payment that went through just before the deactivation, instead of confirming it', async () => {
    const user = await account();
    const hotel = await pendingHotel(user.cookie);
    // The card is charged; Stripe's webhook has not arrived yet.
    stripe.succeed(hotel.intentId);

    expect((await deactivate(user.cookie)).status).toBe(204);
    await deliver(stripe.event('payment_intent.succeeded', hotel.intentId));

    expect(
      await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(hotel.id),
      }),
    ).toMatchObject({ status: 'EXPIRED' });
    const refunds = await col('refunds')
      .find({ bookingId: new Types.ObjectId(hotel.id) })
      .toArray();
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 30000,
      reason: 'LATE_PAYMENT_NO_INVENTORY',
    });
  });

  it('hides their posts and public itineraries, and shows their reviews as "Deleted user"', async () => {
    const user = await account({ name: 'Jane Writer' });
    const post = await col('blog_posts').insertOne({
      authorUserId: user.id,
      title: 'My Cairo week',
      slug: `slug-${new Types.ObjectId().toHexString()}`,
      body: 'A week by the Nile',
      status: 'PUBLISHED',
      publishedAt: new Date(),
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: {
        isHidden: false,
        hiddenAt: null,
        hiddenBy: null,
        reason: null,
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const created = await http()
      .post('/api/itineraries')
      .set('Cookie', user.cookie)
      .send({ title: 'Cairo trip', countryIds: ['EG'], startDate: day(20) });
    expect(created.status).toBe(201);
    const itineraryId = created.body.id as string;
    expect(
      (
        await http()
          .patch(`/api/itineraries/${itineraryId}`)
          .set('Cookie', user.cookie)
          .send({ visibility: 'PUBLIC' })
      ).status,
    ).toBe(200);
    await col('reviews').insertOne({
      hotelBookingId: new Types.ObjectId(),
      hotelId,
      authorUserId: user.id,
      rating: 5,
      text: 'Wonderful',
      moderation: { isHidden: false, hiddenAt: null },
      editedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const titles = async () =>
      ((await http().get('/api/posts')).body.items as { title: string }[]).map(
        (p) => p.title,
      );
    // Visible before.
    expect(await titles()).toContain('My Cairo week');
    expect(
      (await http().get(`/api/itineraries/public/${itineraryId}`)).status,
    ).toBe(200);

    expect((await deactivate(user.cookie)).status).toBe(204);

    expect(await titles()).not.toContain('My Cairo week');
    expect(
      (await http().get(`/api/posts/${post.insertedId.toString()}`)).status,
    ).toBe(404);
    expect(
      (await http().get(`/api/itineraries/public/${itineraryId}`)).status,
    ).toBe(404);
    const page = await http().get(`/api/hotels/${hotelId.toString()}`);
    expect(page.body.reviews.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          text: 'Wonderful',
          authorName: 'Deleted user',
        }),
      ]),
    );
    expect(JSON.stringify(page.body)).not.toContain('Jane Writer');
  });

  it('lets a moderator deactivate their account, but not an admin (403); a guest gets 401', async () => {
    const moderator = await account({
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: {
        providerType: 'HOTEL',
        providerId: hotelId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    const admin = await account({ role: 'ADMIN' });

    expect((await deactivate(moderator.cookie)).status).toBe(204);
    const refused = await deactivate(admin.cookie);
    expect(refused.status).toBe(403);
    expect(await userDoc(admin.id)).toMatchObject({ status: 'ACTIVE' });
    expect((await deactivate(null)).status).toBe(401);
  });

  it('of two deactivations at once, one succeeds and the other finds the session gone (401)', async () => {
    const user = await account();

    const results = await Promise.all([
      deactivate(user.cookie),
      deactivate(user.cookie),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      204, 401,
    ]);
    expect(await userDoc(user.id)).toMatchObject({ status: 'DEACTIVATED' });
  });
});
