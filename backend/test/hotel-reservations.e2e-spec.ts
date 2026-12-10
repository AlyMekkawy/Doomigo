// HTL-22: GET /api/hotels/:id/reservations.
// "The system shall allow a hotel moderator to view reservations for their hotel (guest, dates,
// status)." ACC-11: "moderators may view bookings for their own hotel or airline. Unauthorised
// requests shall be rejected (403/404)."
// Reservations are written directly with the status under test: Completed and Cancelled cannot be
// reached over HTTP yet.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';
const GUEST_EMAIL = 'guest@example.com';

const localToday = (timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const shift = (date: string, days: number) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const day = (offset: number) => shift(localToday(HOTEL_ZONE), offset);

describe('GET /api/hotels/:id/reservations (e2e, HTL-22)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let guestId: Types.ObjectId;
  let moderatorCookie: string;
  let referenceSeq = 0;

  const http = () => request(testApp.app.getHttpServer());
  const list = (
    query: Record<string, string | number> = {},
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .get(`/api/hotels/${String(hotel)}/reservations`)
      .query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const ids = (res: request.Response) =>
    (res.body.items as { id: string }[]).map((item) => item.id);

  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotels').insertOne({
      _id,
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
      ...fields,
    });
    return _id;
  };

  // A two-night stay starting `checkIn` days from today (in the hotel's zone).
  const insertBooking = async (
    fields: Record<string, unknown> = {},
    checkIn = 10,
    nights = 2,
  ) => {
    const _id = new Types.ObjectId();
    const createdAt = new Date();
    referenceSeq += 1;
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId: guestId,
      hotelId,
      rooms: [
        {
          roomId: new Types.ObjectId(),
          roomNumber: '101',
          roomType: 'DOUBLE',
          maxOccupancy: 3,
          adults: 2,
          childAges: [7],
          pricePerNightMinor: 10000,
          nights: [],
          subtotalMinor: 10000 * nights,
        },
      ],
      checkInDate: day(checkIn),
      checkOutDate: day(checkIn + nights),
      nightCount: nights,
      guestCount: 3,
      status: 'CONFIRMED',
      holdExpiresAt: createdAt,
      priceSnapshot: { currency: 'USD', totalMinor: 10000 * nights },
      policySnapshot: null,
      policyAcceptedAt: createdAt,
      bookingReference: `HTL22-${referenceSeq}`,
      confirmedAt: createdAt,
      completedAt: null,
      paymentStatus: 'SUCCEEDED',
      latestPaymentId: null,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      refundDueMinor: null,
      createdAt,
      updatedAt: createdAt,
      ...fields,
    });
    return _id.toString();
  };

  const insertModerator = (
    email: string,
    providerId: Types.ObjectId,
    providerType: 'HOTEL' | 'AIRLINE' = 'HOTEL',
  ) =>
    insertUser(connection, {
      email,
      password: PASSWORD,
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
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels', 'hotel_bookings']) {
      await connection.collection(name).deleteMany({});
    }
    hotelId = await insertHotel();
    guestId = await insertUser(connection, {
      email: GUEST_EMAIL,
      password: PASSWORD,
      name: 'Laila Hassan',
    });
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('listing', () => {
    it('shows each reservation with its guest, dates and status', async () => {
      const id = await insertBooking();

      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        items: [
          {
            id,
            bookingReference: expect.stringMatching(/^HTL22-/),
            status: 'CONFIRMED',
            guest: { id: guestId.toString(), name: 'Laila Hassan' },
            guestCount: 3,
            rooms: [
              {
                roomId: expect.any(String),
                roomNumber: '101',
                roomType: 'DOUBLE',
                adults: 2,
                childAges: [7],
              },
            ],
            checkInDate: day(10),
            checkOutDate: day(12),
            nightCount: 2,
            createdAt: expect.any(String),
            confirmedAt: expect.any(String),
            cancelledAt: null,
          },
        ],
        page: 1,
        limit: 10,
        total: 1,
      });
    });

    it("never exposes the guest's email", async () => {
      await insertBooking();

      const res = await list();

      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(GUEST_EMAIL);
    });

    it('lists Confirmed, Completed and Cancelled reservations of this hotel only, soonest check-in first', async () => {
      const later = await insertBooking({}, 20);
      const completed = await insertBooking(
        { status: 'COMPLETED', completedAt: new Date() },
        -5,
      );
      const cancelled = await insertBooking(
        { status: 'CANCELLED', cancelledAt: new Date(), cancelledBy: 'USER' },
        3,
      );
      await insertBooking(
        { status: 'PENDING_PAYMENT', bookingReference: null },
        4,
      );
      await insertBooking({ status: 'EXPIRED', bookingReference: null }, 5);
      await insertBooking({ hotelId: await insertHotel({ name: 'Other' }) }, 6);

      const res = await list();

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([completed, cancelled, later]);
      expect(res.body.total).toBe(3);
    });

    it('still names a guest whose account was deactivated, as the stay is real', async () => {
      await connection
        .collection('users')
        .updateOne(
          { _id: guestId },
          { $set: { status: 'DEACTIVATED', deactivatedAt: new Date() } },
        );
      await insertBooking();

      const res = await list();

      expect(res.body.items[0].guest).toEqual({
        id: guestId.toString(),
        name: 'Laila Hassan',
      });
    });

    it('filters by one status', async () => {
      await insertBooking();
      const cancelled = await insertBooking({
        status: 'CANCELLED',
        cancelledAt: new Date(),
      });

      const res = await list({ status: 'CANCELLED' });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([cancelled]);
    });

    it('keeps stays with a night between from and to', async () => {
      // Nights 5-6; checks out on day 7 = from: no night in range.
      await insertBooking({}, 5);
      // Nights 6-7: last night is day 7.
      const endsInside = await insertBooking({}, 6);
      // Nights 8-9: inside.
      const inside = await insertBooking({}, 8);
      // Check-in on day 10 = to: its first night is in range.
      const startsOnTo = await insertBooking({}, 10);
      // Nights 11-12: after the range.
      await insertBooking({}, 11);
      // Nights 2-14: spans the whole range.
      const spans = await insertBooking({}, 2, 12);

      const res = await list({ from: day(7), to: day(10) });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([spans, endsInside, inside, startsOnTo]);
    });

    it('accepts only one bound of the range', async () => {
      const early = await insertBooking({}, 1);
      const late = await insertBooking({}, 30);

      expect(ids(await list({ from: day(20) }))).toEqual([late]);
      expect(ids(await list({ to: day(5) }))).toEqual([early]);
    });

    it('keeps only the arrivals of one day with checkInDate, alongside the other filters', async () => {
      // Arrived two days earlier and still staying on day 5: not an arrival that day.
      await insertBooking({}, 3, 4);
      const arrives = await insertBooking({}, 5);
      const arrivesCancelled = await insertBooking(
        { status: 'CANCELLED', cancelledAt: new Date() },
        5,
      );
      await insertBooking({}, 6);

      expect(ids(await list({ checkInDate: day(5) }))).toEqual([
        arrives,
        arrivesCancelled,
      ]);
      expect(
        ids(await list({ checkInDate: day(5), status: 'CANCELLED' })),
      ).toEqual([arrivesCancelled]);
      // Combined with a range that ends before it: nothing can match both.
      expect(ids(await list({ checkInDate: day(5), to: day(4) }))).toEqual([]);
    });

    // M-15 links a booked night to its reservation by reference.
    it('finds one reservation by its reference, in any case, alongside the other filters', async () => {
      await insertBooking();
      const wanted = await insertBooking({ bookingReference: 'DGH4F2' });

      expect(ids(await list({ reference: 'dgh4f2' }))).toEqual([wanted]);
      expect(
        ids(await list({ reference: 'DGH4F2', status: 'CANCELLED' })),
      ).toEqual([]);
      expect(ids(await list({ reference: 'ZZZ999' }))).toEqual([]);
    });

    it('pages through the reservations (GEN-05)', async () => {
      const all: string[] = [];
      for (let offset = 1; offset <= 5; offset += 1) {
        all.push(await insertBooking({}, offset));
      }

      const second = await list({ page: 2, limit: 2 });
      const last = await list({ page: 3, limit: 2 });

      expect(second.body).toMatchObject({ page: 2, limit: 2, total: 5 });
      expect(ids(second)).toEqual(all.slice(2, 4));
      expect(ids(last)).toEqual(all.slice(4));
    });

    it('rejects a hidden or unknown status, a bad date, to before from and an unknown field', async () => {
      const queries: Record<string, string | number>[] = [
        { status: 'PENDING_PAYMENT' },
        { status: 'EXPIRED' },
        { status: 'SOON' },
        { from: '2026-02-30' },
        { from: day(10), to: day(9) },
        { checkInDate: '2026-13-01' },
        { limit: 101 },
        { guest: 'x' },
        { reference: 'DGH-4F' },
      ];
      for (const query of queries) {
        const res = await list(query);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('access (ACC-11)', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await list({}, hotelId, null)).status).toBe(401);
    });

    it('rejects a traveler, an admin and an airline moderator', async () => {
      await insertUser(connection, {
        email: 'admin@example.com',
        password: PASSWORD,
        role: 'ADMIN',
      });
      await insertModerator(
        'airline.mod@example.com',
        new Types.ObjectId(),
        'AIRLINE',
      );
      for (const email of [
        GUEST_EMAIL,
        'admin@example.com',
        'airline.mod@example.com',
      ]) {
        const res = await list({}, hotelId, await loggedIn(email));
        expect(res.status).toBe(403);
      }
    });

    it('rejects a moderator assigned to a different hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      await insertBooking({ hotelId: otherHotel });

      const res = await list({}, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('rejects a malformed hotel id like any other hotel', async () => {
      const res = await list({}, 'nope');

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await insertBooking();
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await list();

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
