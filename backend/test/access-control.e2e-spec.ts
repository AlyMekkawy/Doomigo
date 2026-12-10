// ACC-11: "The system shall restrict access to bookings and private itineraries to their owner,
// except that admins may view all bookings (ACC-17) and moderators may view bookings for their own
// hotel or airline (FLT-29, HTL-22). Unauthorised requests shall be rejected (403/404)."
// One matrix over the routes that expose a booking or a private itinerary: the owner gets it,
// another traveler gets the same 404 as an unknown id, a wrong role gets 403, a guest 401, and
// an admin may open any booking (read only) but never a private itinerary, not even to moderate
// it. Fixtures are written to the database; the routes are black boxes.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ZONE = 'Africa/Cairo';

const localToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
const shift = (date: string, days: number) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

describe('Access to bookings and private itineraries (e2e, ACC-11)', () => {
  let testApp: TestApp;
  let connection: Connection;

  let ownerId: Types.ObjectId;
  let otherId: Types.ObjectId;
  const hotelId = new Types.ObjectId();
  const airlineId = new Types.ObjectId();

  const cookies: Record<
    'owner' | 'other' | 'admin' | 'hotelMod' | 'airlineMod',
    string
  > = {
    owner: '',
    other: '',
    admin: '',
    hotelMod: '',
    airlineMod: '',
  };

  let flightBookingId: string;
  let hotelBookingId: string;
  let paymentId: string;
  let privateItineraryId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const unknownId = () => new Types.ObjectId().toString();

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const get = (path: string, cookie: string | null) => {
    const req = http().get(path);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const send = (
    method: 'post' | 'patch' | 'delete',
    path: string,
    cookie: string | null,
    body: object = {},
  ) => {
    const req = http()[method](path);
    if (cookie) req.set('Cookie', cookie);
    return req.send(body);
  };

  const insertFlightBooking = async (userId: Types.ObjectId) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    const departureUtc = new Date(now.getTime() + 10 * DAY);
    await col('flight_bookings').insertOne({
      _id,
      userId,
      tripType: 'ONE_WAY',
      segments: [
        {
          direction: 'OUTBOUND',
          flightId: new Types.ObjectId(),
          cabinId: new Types.ObjectId(),
          cabinClass: 'ECONOMY',
          flightSnapshot: {
            airlineId,
            airlineName: 'Nile Air',
            airlineCode: 'NL',
            flightNumber: 'NL1234',
            originAirportId: 'CAI',
            originTimeZone: 'Africa/Cairo',
            destinationAirportId: 'DXB',
            destinationTimeZone: 'Asia/Dubai',
            departureUtc,
            arrivalUtc: new Date(departureUtc.getTime() + 4 * HOUR),
          },
        },
      ],
      passengers: [
        {
          _id: new Types.ObjectId(),
          fullName: 'Layla Hassan',
          passengerType: 'ADULT',
          dateOfBirth: '1990-05-17',
          documentNumber: 'A1234567',
          extraBags: [],
          ticketNumber: 'ACC11F-1',
        },
      ],
      passengerCounts: { adults: 1, children: 0, infants: 0 },
      priceSnapshot: { currency: 'USD', lines: [], totalMinor: 20000 },
      status: 'CONFIRMED',
      holdExpiresAt: null,
      bookingReference: 'ACC11F',
      confirmedAt: now,
      paymentStatus: 'SUCCEEDED',
      policySnapshots: [],
      createdAt: now,
      updatedAt: now,
    });
    return _id;
  };

  const insertHotelBooking = async (userId: Types.ObjectId) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    const checkIn = shift(localToday(), 10);
    await col('hotel_bookings').insertOne({
      _id,
      userId,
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
          nights: [
            { localDate: checkIn, priceMinor: 10000 },
            { localDate: shift(checkIn, 1), priceMinor: 10000 },
          ],
          subtotalMinor: 20000,
        },
      ],
      checkInDate: checkIn,
      checkOutDate: shift(checkIn, 2),
      nightCount: 2,
      guestCount: 2,
      status: 'CONFIRMED',
      holdExpiresAt: now,
      priceSnapshot: { currency: 'USD', totalMinor: 20000 },
      policySnapshot: {
        cancellationPolicy: null,
        checkInTime: '14:00',
        checkOutTime: '12:00',
        timeZone: ZONE,
      },
      policyAcceptedAt: now,
      bookingReference: 'ACC11H',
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
    });
    return _id;
  };

  const insertPayment = async (
    userId: Types.ObjectId,
    bookingId: Types.ObjectId,
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('payments').insertOne({
      _id,
      userId,
      bookingType: 'FLIGHT',
      bookingId,
      attemptNumber: 1,
      amountMinor: 20000,
      currency: 'USD',
      status: 'SUCCEEDED',
      stripePaymentIntentId: null,
      idempotencyKey: `acc11-${_id.toString()}`,
      failureReason: null,
      verifiedAt: now,
      statusHistory: [],
      createdAt: now,
      updatedAt: now,
    });
    return _id;
  };

  const insertItinerary = async (
    ownerUserId: Types.ObjectId,
    visibility: 'PRIVATE' | 'PUBLIC',
    title: string,
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('itineraries').insertOne({
      _id,
      ownerUserId,
      title,
      countryIds: ['EG'],
      startDate: '2026-12-01',
      visibility,
      publishedAt: visibility === 'PUBLIC' ? now : null,
      displayCurrency: 'USD',
      days: [],
      transportCosts: [],
      clonedFrom: null,
      moderation: {
        isHidden: false,
        hiddenAt: null,
        hiddenBy: null,
        reason: null,
      },
      createdAt: now,
      updatedAt: now,
    });
    return _id;
  };

  const moderatorFields = (
    providerType: 'HOTEL' | 'AIRLINE',
    providerId: Types.ObjectId,
  ) => ({
    role: providerType === 'HOTEL' ? 'HOTEL_MODERATOR' : 'AIRLINE_MODERATOR',
    moderatorAssignment: {
      providerType,
      providerId,
      assignedAt: new Date(),
      assignedBy: new Types.ObjectId(),
    },
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    ownerId = await insertUser(connection, {
      email: 'owner@example.com',
      password: PASSWORD,
      name: 'Owner',
    });
    otherId = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    await insertUser(connection, {
      email: 'hotel.mod@example.com',
      password: PASSWORD,
      ...moderatorFields('HOTEL', hotelId),
    });
    await insertUser(connection, {
      email: 'airline.mod@example.com',
      password: PASSWORD,
      ...moderatorFields('AIRLINE', airlineId),
    });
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
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    cookies.owner = await login('owner@example.com');
    cookies.other = await login('other@example.com');
    cookies.admin = await login('admin@example.com');
    cookies.hotelMod = await login('hotel.mod@example.com');
    cookies.airlineMod = await login('airline.mod@example.com');

    const flightBooking = await insertFlightBooking(ownerId);
    flightBookingId = flightBooking.toString();
    hotelBookingId = (await insertHotelBooking(ownerId)).toString();
    paymentId = (await insertPayment(ownerId, flightBooking)).toString();
    privateItineraryId = await insertItinerary(
      ownerId,
      'PRIVATE',
      'My secret honeymoon',
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // Each owner-only read: path builder for an id.
  const bookingReads: [string, (id: string) => string][] = [
    ['flight booking', (id) => `/api/flight-bookings/${id}`],
    ['flight e-ticket', (id) => `/api/flight-bookings/${id}/e-ticket`],
    [
      'flight cancellation quote',
      (id) => `/api/flight-bookings/${id}/cancellation`,
    ],
    ['flight booking policies', (id) => `/api/bookings/FLIGHT/${id}/policies`],
    ['hotel reservation', (id) => `/api/hotel-bookings/${id}`],
    ['hotel booking policies', (id) => `/api/bookings/HOTEL/${id}/policies`],
    ['payment', (id) => `/api/payments/${id}`],
  ];
  const idFor = (label: string) =>
    label.startsWith('flight')
      ? flightBookingId
      : label.startsWith('hotel')
        ? hotelBookingId
        : paymentId;

  const itineraryReads: [string, (id: string) => string][] = [
    ['itinerary', (id) => `/api/itineraries/${id}`],
    ['itinerary PDF', (id) => `/api/itineraries/${id}/pdf`],
    [
      'itinerary hotels',
      (id) => `/api/itineraries/${id}/hotels?fromDay=1&guests=2`,
    ],
    ['public itinerary page', (id) => `/api/itineraries/public/${id}`],
  ];

  describe('the owner', () => {
    it.each([
      ['flight booking', () => `/api/flight-bookings/${flightBookingId}`],
      ['hotel reservation', () => `/api/hotel-bookings/${hotelBookingId}`],
      ['payment', () => `/api/payments/${paymentId}`],
      [
        'private itinerary',
        () => `/api/itineraries/${privateItineraryId.toString()}`,
      ],
    ])('opens their own %s', async (_label, path) => {
      const res = await get(path(), cookies.owner);

      expect(res.status).toBe(200);
    });
  });

  describe('another traveler', () => {
    it.each(bookingReads)(
      "gets the same 404 for someone else's %s as for an unknown id",
      async (label, path) => {
        const theirs = await get(path(idFor(label)), cookies.other);
        const unknown = await get(path(unknownId()), cookies.other);

        expect(theirs.status).toBe(404);
        expect(theirs.body).toEqual(unknown.body);
      },
    );

    it.each(itineraryReads)(
      "gets the same 404 for someone else's private %s as for an unknown id",
      async (_label, path) => {
        const theirs = await get(
          path(privateItineraryId.toString()),
          cookies.other,
        );
        const unknown = await get(path(unknownId()), cookies.other);

        expect(theirs.status).toBe(404);
        expect(theirs.body).toEqual(unknown.body);
      },
    );

    it("cannot cancel someone else's flight booking or accept its policies (nothing changes)", async () => {
      const cancel = await send(
        'post',
        `/api/flight-bookings/${flightBookingId}/cancel`,
        cookies.other,
        { confirm: true, expectedRefundMinor: 0 },
      );
      const accept = await send(
        'post',
        `/api/bookings/FLIGHT/${flightBookingId}/accept-policies`,
        cookies.other,
        { accepted: true },
      );
      const acceptHotel = await send(
        'post',
        `/api/bookings/HOTEL/${hotelBookingId}/accept-policies`,
        cookies.other,
        { accepted: true },
      );

      expect([cancel.status, accept.status, acceptHotel.status]).toEqual([
        404, 404, 404,
      ]);
      const booking = await col('flight_bookings').findOne({
        _id: new Types.ObjectId(flightBookingId),
      });
      expect(booking?.status).toBe('CONFIRMED');
      expect(booking?.policyAcceptedAt ?? null).toBeNull();
    });
  });

  describe('an admin', () => {
    it("opens any traveler's flight booking and hotel reservation, read only: the owner's view", async () => {
      for (const path of [
        `/api/flight-bookings/${flightBookingId}`,
        `/api/hotel-bookings/${hotelBookingId}`,
      ]) {
        const asAdmin = await get(path, cookies.admin);
        const asOwner = await get(path, cookies.owner);

        expect(asAdmin.status).toBe(200);
        expect(asAdmin.body).toEqual(asOwner.body);
      }
    });

    it('gets 404 for an unknown or malformed booking id', async () => {
      for (const path of [
        `/api/flight-bookings/${unknownId()}`,
        '/api/flight-bookings/nope',
        `/api/hotel-bookings/${unknownId()}`,
        '/api/hotel-bookings/nope',
      ]) {
        expect((await get(path, cookies.admin)).status).toBe(404);
      }
    });

    it('lists every booking (ACC-17)', async () => {
      const res = await get('/api/admin/bookings', cookies.admin);

      expect(res.status).toBe(200);
      expect(
        (res.body.items as { reference: string | null }[]).map(
          (item) => item.reference,
        ),
      ).toEqual(expect.arrayContaining(['ACC11F', 'ACC11H']));
    });

    it("gets 403 on the traveler's own actions: e-ticket, cancellation, policies, payments", async () => {
      for (const res of [
        await get(
          `/api/flight-bookings/${flightBookingId}/e-ticket`,
          cookies.admin,
        ),
        await get(
          `/api/flight-bookings/${flightBookingId}/cancellation`,
          cookies.admin,
        ),
        await get(
          `/api/bookings/HOTEL/${hotelBookingId}/policies`,
          cookies.admin,
        ),
        await get(`/api/payments/${paymentId}`, cookies.admin),
        await send('post', '/api/payments', cookies.admin, {
          bookingType: 'FLIGHT',
          bookingId: flightBookingId,
        }),
      ]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
      }
    });

    // The owner routes are traveler-only (ACC-04), so an admin is refused before any lookup: the
    // same 403 for a private itinerary as for an unknown one, which still reveals nothing.
    it.each(itineraryReads)(
      'gets the same answer for a private %s as for an unknown id',
      async (label, path) => {
        const res = await get(
          path(privateItineraryId.toString()),
          cookies.admin,
        );
        const unknown = await get(path(unknownId()), cookies.admin);

        expect(res.status).toBe(label === 'public itinerary page' ? 404 : 403);
        expect(res.body).toEqual(unknown.body);
      },
    );
  });

  describe('moderators', () => {
    it.each(['hotelMod', 'airlineMod'] as const)(
      '%s gets 403 on booking details and traveler routes (they use HTL-22 / FLT-29)',
      async (who) => {
        for (const path of [
          `/api/flight-bookings/${flightBookingId}`,
          `/api/hotel-bookings/${hotelBookingId}`,
          `/api/payments/${paymentId}`,
          `/api/bookings/FLIGHT/${flightBookingId}/policies`,
        ]) {
          const res = await get(path, cookies[who]);
          expect(res.status).toBe(403);
        }
      },
    );

    it("a hotel moderator sees their own hotel's reservations (HTL-22), not another hotel's", async () => {
      const own = await get(
        `/api/hotels/${hotelId.toString()}/reservations`,
        cookies.hotelMod,
      );
      const others = await get(
        `/api/hotels/${unknownId()}/reservations`,
        cookies.hotelMod,
      );

      expect(own.status).toBe(200);
      expect(own.body.items.map((row: { id: string }) => row.id)).toEqual([
        hotelBookingId,
      ]);
      expect(others.status).toBe(403);
    });
  });

  describe('a guest', () => {
    it.each([...bookingReads, ...itineraryReads.slice(0, 3)])(
      'gets 401 on the %s',
      async (label, path) => {
        const id = label.includes('itinerary')
          ? privateItineraryId.toString()
          : idFor(label);
        expect((await get(path(id), null)).status).toBe(401);
      },
    );
  });

  // GEN-10 moderation is limited to what other users can see: ACC-11 grants admins bookings,
  // never private itineraries.
  describe('admin moderation of itineraries', () => {
    const hide = (id: Types.ObjectId) =>
      send(
        'patch',
        `/api/admin/content/ITINERARY/${id.toString()}/hide`,
        cookies.admin,
        { reason: 'rule 3' },
      );
    const remove = (id: Types.ObjectId) =>
      send(
        'delete',
        `/api/admin/content/ITINERARY/${id.toString()}`,
        cookies.admin,
      );
    const auditCount = (id: Types.ObjectId) =>
      col('audit_logs').countDocuments({ targetId: id.toString() });

    it('cannot hide or delete a private itinerary: the same 404 as an unknown one, nothing changes', async () => {
      const hidden = await hide(privateItineraryId);
      const deleted = await remove(privateItineraryId);
      const unknown = await hide(new Types.ObjectId());

      expect([hidden.status, deleted.status]).toEqual([404, 404]);
      expect(hidden.body).toEqual(unknown.body);
      const itinerary = await col('itineraries').findOne({
        _id: privateItineraryId,
      });
      expect(itinerary?.moderation.isHidden).toBe(false);
      expect(await auditCount(privateItineraryId)).toBe(0);
    });

    it('still hides a public itinerary', async () => {
      const publicId = await insertItinerary(ownerId, 'PUBLIC', 'Open trip');

      const res = await hide(publicId);

      expect(res.status).toBe(204);
      const itinerary = await col('itineraries').findOne({ _id: publicId });
      expect(itinerary?.moderation.isHidden).toBe(true);
    });

    it('can only dismiss a report on an itinerary its owner has since made private', async () => {
      const itineraryId = await insertItinerary(ownerId, 'PUBLIC', 'Was open');
      const reported = await send('post', '/api/reports', cookies.other, {
        targetType: 'ITINERARY',
        targetId: itineraryId.toString(),
        reason: 'SPAM',
      });
      expect(reported.status).toBe(201);
      const madePrivate = await send(
        'patch',
        `/api/itineraries/${itineraryId.toString()}`,
        cookies.owner,
        { visibility: 'PRIVATE' },
      );
      expect(madePrivate.status).toBe(200);
      const resolve = (action: string) =>
        send(
          'patch',
          `/api/admin/reports/${reported.body.id as string}`,
          cookies.admin,
          { action },
        );

      const hidden = await resolve('HIDDEN');
      const deleted = await resolve('DELETED');
      const dismissed = await resolve('DISMISSED');

      expect([hidden.status, deleted.status]).toEqual([409, 409]);
      expect(hidden.body.code).toBe('INVALID_STATE_TRANSITION');
      expect(dismissed.status).toBe(200);
      expect(dismissed.body.resolutionAction).toBe('DISMISSED');
      const itinerary = await col('itineraries').findOne({ _id: itineraryId });
      expect(itinerary?.moderation.isHidden).toBe(false);
    });
  });

  describe('/api/users/me', () => {
    it('only ever changes the signed-in user; another user cannot be named', async () => {
      const named = await send('patch', '/api/users/me', cookies.other, {
        id: ownerId.toString(),
        name: 'Hijacked',
      });
      const own = await send('patch', '/api/users/me', cookies.other, {
        name: 'Other Renamed',
      });

      expect(named.status).toBe(400);
      expect(named.body.code).toBe('VALIDATION_FAILED');
      expect(own.status).toBe(200);
      expect(own.body.id).toBe(otherId.toString());
      expect((await col('users').findOne({ _id: ownerId }))?.name).toBe(
        'Owner',
      );
    });
  });
});
