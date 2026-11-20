import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';

describe('PUT /api/hotels/:id/policies (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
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

  const put = (
    body: unknown,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .put(`/api/hotels/${String(hotel)}/policies`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const stored = () =>
    connection.collection('hotels').findOne({ _id: hotelId });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels']) {
      await connection.collection(name).deleteMany({});
    }
    hotelId = await insertHotel();
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('setting the times (HTL-09)', () => {
    it('stores the check-in and check-out times and returns them', async () => {
      const res = await put({ checkInTime: '15:30', checkOutTime: '11:00' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          hotelId: hotelId.toString(),
          checkInTime: '15:30',
          checkOutTime: '11:00',
        }),
      );
      expect(await stored()).toEqual(
        expect.objectContaining({
          checkInTime: '15:30',
          checkOutTime: '11:00',
        }),
      );
    });

    it('shows the new times on the public hotel page', async () => {
      await put({ checkInTime: '16:00', checkOutTime: '10:00' });

      const page = await http().get(`/api/hotels/${hotelId.toString()}`);

      expect(page.status).toBe(200);
      expect(page.body.checkInTime).toBe('16:00');
      expect(page.body.checkOutTime).toBe('10:00');
    });

    it('is idempotent', async () => {
      const body = { checkInTime: '15:00', checkOutTime: '11:00' };
      expect((await put(body)).status).toBe(200);
      expect((await put(body)).status).toBe(200);
      expect(await stored()).toEqual(expect.objectContaining(body));
    });

    it('accepts midnight and the last minute of the day', async () => {
      expect(
        (await put({ checkInTime: '00:00', checkOutTime: '23:59' })).status,
      ).toBe(200);
    });

    it('does not change other hotel fields', async () => {
      const before = await stored();
      await put({ checkInTime: '15:00', checkOutTime: '11:00' });
      const after = await stored();
      expect(after).toEqual(
        expect.objectContaining({
          name: before?.name,
          address: before?.address,
          timeZone: before?.timeZone,
          cancellationPolicy: null,
        }),
      );
    });

    it("does not touch another hotel's times", async () => {
      const other = await insertHotel({ name: 'Other' });
      await put({ checkInTime: '15:00', checkOutTime: '11:00' });
      const untouched = await connection
        .collection('hotels')
        .findOne({ _id: other });
      expect(untouched).toEqual(
        expect.objectContaining({
          checkInTime: '14:00',
          checkOutTime: '12:00',
        }),
      );
    });
  });

  describe('validation', () => {
    it.each([
      ['missing checkOutTime', { checkInTime: '14:00' }],
      ['missing checkInTime', { checkOutTime: '12:00' }],
      ['empty body', {}],
      ['hour 24', { checkInTime: '24:00', checkOutTime: '12:00' }],
      ['minute 60', { checkInTime: '14:60', checkOutTime: '12:00' }],
      ['no leading zero', { checkInTime: '9:00', checkOutTime: '12:00' }],
      ['seconds', { checkInTime: '14:00:00', checkOutTime: '12:00' }],
      ['12-hour clock', { checkInTime: '2:00 PM', checkOutTime: '12:00' }],
      ['non-string', { checkInTime: 1400, checkOutTime: '12:00' }],
      ['blank', { checkInTime: '', checkOutTime: '12:00' }],
      [
        'an unknown field',
        { checkInTime: '14:00', checkOutTime: '12:00', timeZone: 'UTC' },
      ],
    ])('rejects %s and changes nothing', async (_name, body) => {
      const res = await put(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await stored()).toEqual(
        expect.objectContaining({
          checkInTime: '14:00',
          checkOutTime: '12:00',
        }),
      );
    });
  });

  describe('access', () => {
    const body = { checkInTime: '15:00', checkOutTime: '11:00' };

    it('rejects an unauthenticated caller', async () => {
      expect((await put(body, hotelId, null)).status).toBe(401);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await put(
        body,
        hotelId,
        await loggedIn('traveler@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it('rejects an admin', async () => {
      await insertUser(connection, {
        email: 'admin@example.com',
        password: PASSWORD,
        role: 'ADMIN',
      });
      const res = await put(body, hotelId, await loggedIn('admin@example.com'));
      expect(res.status).toBe(403);
    });

    it('rejects an airline moderator', async () => {
      await insertModerator(
        'airline.mod@example.com',
        new Types.ObjectId(),
        'AIRLINE',
      );
      const res = await put(
        body,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it('rejects a moderator assigned to a different hotel and changes nothing', async () => {
      const other = await insertHotel({ name: 'Other' });
      const res = await put(body, other);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      const untouched = await connection
        .collection('hotels')
        .findOne({ _id: other });
      expect(untouched?.checkInTime).toBe('14:00');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await put(body);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
