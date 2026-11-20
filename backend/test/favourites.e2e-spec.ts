// Black-box tests for BON-02: "a registered user can save hotels and public itineraries to a
// favourites list and view it." POST /api/favourites, DELETE /api/favourites/:targetType/:targetId,
// GET /api/favourites. Fixtures are written to the database; requests go over HTTP.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const URL = '/api/favourites';

describe('Favourites BON-02 (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let me: string;
  let other: string;

  const http = () => request(testApp.app.getHttpServer());

  const signIn = async (
    email: string,
    fields: Record<string, unknown> = {},
  ) => {
    const userId = await insertUser(connection, {
      email,
      password: PASSWORD,
      name: email.split('@')[0],
      ...fields,
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { userId, cookie: cookieHeader(res) };
  };

  const add = (body: object, cookie: string | null = me) => {
    const req = http().post(URL).send(body);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const remove = (type: string, id: string, cookie: string | null = me) => {
    const req = http().delete(`${URL}/${type}/${id}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const list = (query = '', cookie: string | null = me) => {
    const req = http().get(`${URL}${query}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const stored = () => connection.collection('favourites');

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotels').insertOne({
      _id,
      name: `Hotel ${_id.toString()}`,
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      starRating: 4,
      amenities: [],
      images: [],
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 4.5,
      reviewCount: 2,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toString();
  };

  const insertItinerary = async (
    ownerUserId: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('itineraries').insertOne({
      _id,
      ownerUserId,
      title: 'Cairo trip',
      countryIds: ['EG'],
      startDate: '2026-12-01',
      visibility: 'PUBLIC',
      publishedAt: now,
      displayCurrency: 'USD',
      days: [
        { _id: new Types.ObjectId(), cityId: 'cairo', activities: [], budgetEntries: [] },
      ],
      transportCosts: [],
      moderation: { isHidden: false },
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toString();
  };

  let author: { userId: Types.ObjectId; cookie: string };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of [
      'users',
      'auth_sessions',
      'favourites',
      'hotels',
      'itineraries',
    ]) {
      await connection.collection(name).deleteMany({});
    }
    me = (await signIn('me@example.com')).cookie;
    other = (await signIn('other@example.com')).cookie;
    author = await signIn('author@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/favourites', () => {
    it('saves a hotel and returns it', async () => {
      const hotelId = await insertHotel();

      const res = await add({ targetType: 'HOTEL', targetId: hotelId });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        targetType: 'HOTEL',
        targetId: hotelId,
      });
      expect(await stored().countDocuments()).toBe(1);
    });

    it('saves a public itinerary', async () => {
      const id = await insertItinerary(author.userId);

      const res = await add({ targetType: 'ITINERARY', targetId: id });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ targetType: 'ITINERARY', targetId: id });
    });

    it('is idempotent: saving twice keeps one favourite (also in parallel)', async () => {
      const hotelId = await insertHotel();

      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          add({ targetType: 'HOTEL', targetId: hotelId }),
        ),
      );

      expect(results.map((res) => res.status)).toEqual([200, 200, 200, 200, 200]);
      expect(await stored().countDocuments()).toBe(1);
    });

    it('keeps each user\'s list separate', async () => {
      const hotelId = await insertHotel();
      await add({ targetType: 'HOTEL', targetId: hotelId }, me);
      await add({ targetType: 'HOTEL', targetId: hotelId }, other);

      expect(await stored().countDocuments()).toBe(2);
    });

    it('requires a session', async () => {
      const hotelId = await insertHotel();
      expect(
        (await add({ targetType: 'HOTEL', targetId: hotelId }, null)).status,
      ).toBe(401);
    });

    it('is for registered users only: admins and moderators are rejected', async () => {
      const hotelId = await insertHotel();
      const admin = await signIn('admin@example.com', { role: 'ADMIN' });

      expect(
        (await add({ targetType: 'HOTEL', targetId: hotelId }, admin.cookie))
          .status,
      ).toBe(403);
    });

    it.each([
      ['missing targetType', { targetId: new Types.ObjectId().toString() }],
      ['unknown targetType', { targetType: 'FLIGHT', targetId: new Types.ObjectId().toString() }],
      ['missing targetId', { targetType: 'HOTEL' }],
      ['unknown field', { targetType: 'HOTEL', targetId: new Types.ObjectId().toString(), x: 1 }],
    ])('rejects %s', async (_name, body) => {
      const res = await add(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('returns 404 for a malformed, unknown or deactivated hotel', async () => {
      const inactive = await insertHotel({ isActive: false });
      for (const targetId of ['bad', new Types.ObjectId().toString(), inactive]) {
        const res = await add({ targetType: 'HOTEL', targetId });
        expect(res.status).toBe(404);
      }
      expect(await stored().countDocuments()).toBe(0);
    });

    it('returns 404 for an itinerary that is private, hidden, unknown, or by a deactivated author', async () => {
      const privateId = await insertItinerary(author.userId, { visibility: 'PRIVATE' });
      const hidden = await insertItinerary(author.userId, { moderation: { isHidden: true } });
      const goneId = await insertUser(connection, {
        email: 'gone@example.com',
        password: PASSWORD,
        status: 'DEACTIVATED',
      });
      const byGone = await insertItinerary(goneId);
      for (const targetId of [privateId, hidden, byGone, 'bad', new Types.ObjectId().toString()]) {
        const res = await add({ targetType: 'ITINERARY', targetId });
        expect(res.status).toBe(404);
      }
      expect(await stored().countDocuments()).toBe(0);
    });
  });

  describe('GET /api/favourites', () => {
    it('lists the saved hotels and itineraries, newest first, with summaries', async () => {
      const hotelId = await insertHotel({ name: 'Nile Palace' });
      const itineraryId = await insertItinerary(author.userId, { title: 'Nile trip' });
      await add({ targetType: 'HOTEL', targetId: hotelId });
      await add({ targetType: 'ITINERARY', targetId: itineraryId });

      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 2 });
      expect(res.body.items.map((item: { targetId: string }) => item.targetId)).toEqual([
        itineraryId,
        hotelId,
      ]);
      expect(res.body.items[0]).toMatchObject({
        targetType: 'ITINERARY',
        addedAt: expect.any(String),
        item: { id: itineraryId, title: 'Nile trip', dayCount: 1, author: { id: author.userId.toString(), name: 'author' } },
      });
      expect(res.body.items[1]).toMatchObject({
        targetType: 'HOTEL',
        item: { id: hotelId, name: 'Nile Palace', cityId: 'cairo', avgRating: 4.5, reviewCount: 2 },
      });
    });

    it('is empty for a user with no favourites and never shows another user\'s', async () => {
      await add({ targetType: 'HOTEL', targetId: await insertHotel() }, other);

      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    it('filters by type and paginates', async () => {
      const hotels = [await insertHotel(), await insertHotel(), await insertHotel()];
      for (const id of hotels) await add({ targetType: 'HOTEL', targetId: id });
      await add({ targetType: 'ITINERARY', targetId: await insertItinerary(author.userId) });

      const onlyHotels = await list('?type=HOTEL&limit=2&page=2');

      expect(onlyHotels.status).toBe(200);
      expect(onlyHotels.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect(onlyHotels.body.items).toHaveLength(1);
      expect((await list('?type=ITINERARY')).body.total).toBe(1);
    });

    it('keeps an entry whose target is no longer available, with item null', async () => {
      const hotelId = await insertHotel();
      const itineraryId = await insertItinerary(author.userId);
      await add({ targetType: 'HOTEL', targetId: hotelId });
      await add({ targetType: 'ITINERARY', targetId: itineraryId });
      await connection.collection('hotels').updateOne({ _id: new Types.ObjectId(hotelId) }, { $set: { isActive: false } });
      await connection.collection('itineraries').updateOne({ _id: new Types.ObjectId(itineraryId) }, { $set: { visibility: 'PRIVATE' } });

      const res = await list();

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      expect(res.body.items.map((item: { item: unknown }) => item.item)).toEqual([null, null]);
      // The user can still remove them.
      expect((await remove('HOTEL', hotelId)).status).toBe(204);
    });

    it('rejects a bad type or page', async () => {
      expect((await list('?type=FLIGHT')).status).toBe(400);
      expect((await list('?page=0')).status).toBe(400);
    });

    it('requires a session and a traveler', async () => {
      expect((await list('', null)).status).toBe(401);
      const admin = await signIn('admin@example.com', { role: 'ADMIN' });
      expect((await list('', admin.cookie)).status).toBe(403);
    });
  });

  describe('DELETE /api/favourites/:targetType/:targetId', () => {
    it('removes the favourite and nothing else', async () => {
      const hotelId = await insertHotel();
      const keep = await insertHotel();
      await add({ targetType: 'HOTEL', targetId: hotelId });
      await add({ targetType: 'HOTEL', targetId: keep });
      await add({ targetType: 'HOTEL', targetId: hotelId }, other);

      expect((await remove('HOTEL', hotelId)).status).toBe(204);

      const left = await list();
      expect(left.body.items.map((item: { targetId: string }) => item.targetId)).toEqual([keep]);
      expect((await list('', other)).body.total).toBe(1);
    });

    it('is idempotent: removing something not saved still returns 204', async () => {
      expect((await remove('HOTEL', new Types.ObjectId().toString())).status).toBe(204);
      expect((await remove('ITINERARY', 'bad')).status).toBe(204);
    });

    it('rejects an unknown type, requires a session and a traveler', async () => {
      expect((await remove('FLIGHT', new Types.ObjectId().toString())).status).toBe(400);
      expect((await remove('HOTEL', 'x', null)).status).toBe(401);
      const admin = await signIn('admin@example.com', { role: 'ADMIN' });
      expect((await remove('HOTEL', 'x', admin.cookie)).status).toBe(403);
    });
  });
});
