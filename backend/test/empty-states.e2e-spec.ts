// Black-box tests for GEN-04: a list or search with no results is a normal success
// the frontend can show an empty state for: 200 with items [] and total 0 (or [] for a
// plain result array) — never an error, null or a different shape.
// The database is a throwaway in-memory MongoDB, touched only to arrange fixtures.
import { Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOTEL_ZONE = 'Africa/Cairo';

// A day `days` after today in the hotel's time zone (YYYY-MM-DD).
const dayOffset = (days: number) => {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: HOTEL_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
  const shifted = new Date(`${today}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const STAY = { checkInDate: dayOffset(10), checkOutDate: dayOffset(12) };

describe('Empty states for lists and searches (GEN-04, e2e)', () => {
  let testApp: TestApp;
  let adminCookie: string;
  let travelerCookie: string;
  let hotelId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  // The exact success shape of a paginated list with nothing on this page.
  const expectEmptyPage = (
    res: request.Response,
    { page = 1, limit = 10, total = 0 } = {},
  ) => {
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ items: [], page, limit, total });
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    const { connection } = testApp;

    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      name: 'Root Admin',
      role: 'ADMIN',
    });
    await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Traveler',
    });
    adminCookie = await loggedIn('admin@example.com');
    travelerCookie = await loggedIn('jane@example.com');

    await connection.collection<{ _id: string }>('cities').insertOne({
      _id: 'cairo',
      name: 'Cairo',
      countryCode: 'EG',
      timeZone: HOTEL_ZONE,
    });
    // A hotel with no rooms and no reviews.
    hotelId = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotels').insertOne({
      _id: hotelId,
      name: 'Quiet Hotel',
      cityId: 'cairo',
      address: '1 Empty Street',
      description: null,
      starRating: null,
      amenities: [],
      images: [],
      timeZone: HOTEL_ZONE,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      houseRules: null,
      avgRating: null,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('notifications (GEN-01)', () => {
    const notifications = (query: object = {}) =>
      http().get('/api/notifications').query(query).set('Cookie', travelerCookie);

    it('shows a user with no notifications an empty list', async () => {
      expectEmptyPage(await notifications());
    });

    it('shows an empty list for the unread filter', async () => {
      expectEmptyPage(await notifications({ unread: 'true' }));
    });

    it('keeps the requested page and limit on an empty list', async () => {
      expectEmptyPage(await notifications({ page: 3, limit: 5 }), { page: 3, limit: 5 });
    });

    it('reports an unread count of 0', async () => {
      const res = await http()
        .get('/api/notifications/unread-count')
        .set('Cookie', travelerCookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ count: 0 });
    });
  });

  describe('admin account list (ACC-14)', () => {
    const accounts = (query: object) =>
      http().get('/api/admin/accounts').query(query).set('Cookie', adminCookie);

    it('shows an empty list for a search that matches nobody', async () => {
      expectEmptyPage(await accounts({ search: 'no-such-person' }));
    });

    it('shows an empty list for filters that match nobody', async () => {
      expectEmptyPage(await accounts({ role: 'HOTEL_MODERATOR', status: 'SUSPENDED' }));
    });

    it('shows an empty page past the end with the real total', async () => {
      expectEmptyPage(await accounts({ page: 5 }), { page: 5, total: 2 });
    });
  });

  describe('admin booking list (ACC-17)', () => {
    const bookings = (query: object = {}) =>
      http().get('/api/admin/bookings').query(query).set('Cookie', adminCookie);

    it('shows an empty list when there are no bookings at all', async () => {
      expectEmptyPage(await bookings());
    });

    it('shows an empty list for filters that match nothing', async () => {
      expectEmptyPage(
        await bookings({ type: 'HOTEL', status: 'CANCELLED', from: '2026-01-01', to: '2026-01-31' }),
      );
    });
  });

  describe('hotel details (HTL-02)', () => {
    const details = (query: object = {}) =>
      http().get(`/api/hotels/${hotelId.toString()}`).query(query);

    it('shows a hotel with no reviews an empty review list', async () => {
      const res = await details();

      expect(res.status).toBe(200);
      expect(res.body.reviews).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('shows an empty review page past the end', async () => {
      const res = await details({ page: 4 });

      expect(res.status).toBe(200);
      expect(res.body.reviews).toEqual({ items: [], page: 4, limit: 10, total: 0 });
    });

    it('answers a room search with no free rooms with an empty list, not null', async () => {
      const res = await details(STAY);

      expect(res.status).toBe(200);
      expect(res.body.availableRooms).toEqual([]);
    });

    it('uses null only when no room search was made', async () => {
      const res = await details();

      expect(res.body.availableRooms).toBeNull();
    });
  });
});
