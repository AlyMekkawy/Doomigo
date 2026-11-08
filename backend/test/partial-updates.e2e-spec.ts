// GEN-14: users can cancel or go back without losing unrelated data. Leaving a form sends
// nothing; a sent edit changes only the fields it contains; a rejected edit changes nothing
// (and does not end the session).
// The database is a throwaway in-memory MongoDB, touched only to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

const IMAGE = {
  _id: new Types.ObjectId(),
  url: '/uploads/00000000-0000-4000-8000-000000000000.png',
  storageKey: '00000000-0000-4000-8000-000000000000.png',
  mimeType: 'image/png',
  sizeBytes: 123,
  uploadedAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('Edits keep unrelated data (GEN-14, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection.collection<{ _id: string }>('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
    ]);
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels']) {
      await connection.collection(name).deleteMany({});
    }
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('profile (PATCH /api/users/me)', () => {
    let cookie: string;
    const profile = async () => {
      const res = await http().get('/api/auth/me').set('Cookie', cookie);
      expect(res.status).toBe(200);
      return res.body as Record<string, unknown>;
    };
    const edit = (body: object) =>
      http().patch('/api/users/me').set('Cookie', cookie).send(body);

    beforeEach(async () => {
      await insertUser(connection, {
        email: 'jane@example.com',
        password: PASSWORD,
        name: 'Jane Traveler',
        profile: { phone: '+201001234567' },
        preferences: { displayCurrency: 'EGP' },
      });
      cookie = await loggedIn('jane@example.com');
    });

    it('changes only the field that was sent', async () => {
      const res = await edit({ phone: '+201112223334' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          name: 'Jane Traveler',
          email: 'jane@example.com',
          phone: '+201112223334',
          displayCurrency: 'EGP',
        }),
      );
    });

    it('keeps the whole profile when an edit is rejected, and the user stays logged in', async () => {
      const before = await profile();

      const res = await edit({ name: 'New Name', phone: 'not-a-phone' });

      expect(res.status).toBe(400);
      expect(await profile()).toEqual(before);
      const stored = await connection.collection('users').findOne({ email: 'jane@example.com' });
      expect(stored).toEqual(
        expect.objectContaining({
          name: 'Jane Traveler',
          profile: { phone: '+201001234567' },
          preferences: { displayCurrency: 'EGP' },
        }),
      );
    });
  });

  describe('hotel profile (PATCH /api/hotels/:id)', () => {
    let hotelId: Types.ObjectId;
    let cookie: string;
    const stored = () => connection.collection('hotels').findOne({ _id: hotelId });
    const edit = (body: object) =>
      http().patch(`/api/hotels/${hotelId.toString()}`).set('Cookie', cookie).send(body);

    beforeEach(async () => {
      hotelId = new Types.ObjectId();
      const now = new Date();
      await connection.collection('hotels').insertOne({
        _id: hotelId,
        name: 'Nile Palace',
        cityId: 'cairo',
        countryCode: 'EG',
        address: '1 Corniche El Nil',
        description: 'On the river',
        starRating: 4,
        amenities: ['pool', 'wifi'],
        images: [IMAGE],
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        cancellationPolicy: null,
        houseRules: 'No smoking',
        avgRating: null,
        reviewCount: 0,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
      await insertUser(connection, {
        email: 'front.desk@hotel.test',
        password: PASSWORD,
        role: 'HOTEL_MODERATOR',
        moderatorAssignment: {
          providerType: 'HOTEL',
          providerId: hotelId,
          assignedAt: now,
          assignedBy: new Types.ObjectId(),
        },
      });
      cookie = await loggedIn('front.desk@hotel.test');
    });

    it('changes only the field that was sent', async () => {
      const before = await stored();

      const res = await edit({ name: 'Nile Grand' });

      expect(res.status).toBe(200);
      const after = await stored();
      const { name: _beforeName, updatedAt: _b, ...unchangedBefore } = before ?? {};
      const { name: afterName, updatedAt: _a, ...unchangedAfter } = after ?? {};
      expect(afterName).toBe('Nile Grand');
      expect(unchangedAfter).toEqual(unchangedBefore);
    });

    it('keeps the whole hotel when an edit is rejected', async () => {
      const before = await stored();

      const res = await edit({ name: 'Nile Grand', cityId: 'atlantis' });

      expect(res.status).toBe(400);
      expect(await stored()).toEqual(before);
    });
  });
});
