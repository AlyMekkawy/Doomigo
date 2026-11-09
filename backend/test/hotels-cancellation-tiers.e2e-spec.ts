import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';

describe('PUT /api/hotels/:id/policies cancellation tiers (e2e)', () => {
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

  const tiers = (...pairs: [number, number][]) => ({
    cancellationTiers: pairs.map(([daysBeforeCheckIn, refundPercent]) => ({
      daysBeforeCheckIn,
      refundPercent,
    })),
  });
  const policy = async () =>
    (await stored())?.cancellationPolicy as {
      version: number;
      updatedAt: Date;
      refundable: boolean;
      tiers: {
        minHoursBefore: number;
        refundPercent: number;
        flatFeeMinor: number;
      }[];
    } | null;

  describe('defining tiers (HTL-10)', () => {
    it('stores the tiers by days before check-in, largest threshold first', async () => {
      const res = await put(tiers([1, 50], [7, 100], [0, 0]));

      expect(res.status).toBe(200);
      expect(res.body.cancellationTiers).toEqual([
        { daysBeforeCheckIn: 7, refundPercent: 100 },
        { daysBeforeCheckIn: 1, refundPercent: 50 },
        { daysBeforeCheckIn: 0, refundPercent: 0 },
      ]);
      expect(res.body.cancellationPolicyVersion).toBe(1);

      const stored = await policy();
      expect(stored?.refundable).toBe(true);
      expect(stored?.version).toBe(1);
      expect(stored?.tiers).toEqual([
        { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
        { minHoursBefore: 0, refundPercent: 0, flatFeeMinor: 0 },
      ]);
    });

    it('replaces the previous tiers and increments the version', async () => {
      await put(tiers([7, 100], [2, 50]));
      const res = await put(tiers([3, 80]));

      expect(res.status).toBe(200);
      expect(res.body.cancellationPolicyVersion).toBe(2);
      expect((await policy())?.tiers).toEqual([
        { minHoursBefore: 72, refundPercent: 80, flatFeeMinor: 0 },
      ]);
    });

    it('replaces the stored policy as a whole, so an old description does not survive', async () => {
      await connection.collection('hotels').updateOne(
        { _id: hotelId },
        {
          $set: {
            cancellationPolicy: {
              version: 4,
              updatedAt: new Date(),
              refundable: true,
              tiers: [{ minHoursBefore: 48, refundPercent: 100, flatFeeMinor: 0 }],
              description: '100% refund up to 48 hours before check-in',
            },
          },
        },
      );

      const res = await put(tiers());

      expect(res.status).toBe(200);
      expect(res.body.cancellationPolicyVersion).toBe(5);
      const stored = await policy();
      expect(stored).toEqual({
        version: 5,
        updatedAt: expect.any(Date),
        refundable: false,
        tiers: [],
      });
      const page = await http().get(`/api/hotels/${hotelId.toString()}`);
      expect(page.body.cancellationPolicy.description).toBeUndefined();
    });

    it('accepts boundary values 0 and 100', async () => {
      expect((await put(tiers([0, 0], [30, 100]))).status).toBe(200);
    });

    it('accepts an empty list: a policy with no refunds', async () => {
      const res = await put(tiers());

      expect(res.status).toBe(200);
      expect(res.body.cancellationTiers).toEqual([]);
      const stored = await policy();
      expect(stored?.tiers).toEqual([]);
      expect(stored?.refundable).toBe(false);
    });

    it('can be sent together with the check-in and check-out times', async () => {
      const res = await put({
        checkInTime: '15:00',
        checkOutTime: '11:00',
        ...tiers([2, 50]),
      });

      expect(res.status).toBe(200);
      expect(await stored()).toEqual(
        expect.objectContaining({
          checkInTime: '15:00',
          checkOutTime: '11:00',
        }),
      );
      expect((await policy())?.tiers).toHaveLength(1);
    });

    it('leaves the tiers alone when only the times are sent', async () => {
      await put(tiers([2, 50]));
      const res = await put({ checkInTime: '15:00', checkOutTime: '11:00' });

      expect(res.status).toBe(200);
      expect(res.body.cancellationTiers).toEqual([
        { daysBeforeCheckIn: 2, refundPercent: 50 },
      ]);
      expect((await policy())?.version).toBe(1);
    });

    it('leaves the times alone when only tiers are sent', async () => {
      await put(tiers([2, 50]));
      expect(await stored()).toEqual(
        expect.objectContaining({
          checkInTime: '14:00',
          checkOutTime: '12:00',
        }),
      );
    });

    it('reports no tiers before any are defined', async () => {
      const res = await put({ checkInTime: '15:00', checkOutTime: '11:00' });
      expect(res.body.cancellationTiers).toBeNull();
      expect(await policy()).toBeNull();
    });

    it('shows the policy on the public hotel page', async () => {
      await put(tiers([7, 100], [1, 50]));

      const page = await http().get(`/api/hotels/${hotelId.toString()}`);

      expect(page.status).toBe(200);
      expect(page.body.cancellationPolicy.tiers).toEqual([
        { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
      ]);
    });

    it('gives parallel tier updates consecutive versions', async () => {
      const results = await Promise.all([
        put(tiers([7, 100])),
        put(tiers([5, 80])),
        put(tiers([3, 60])),
      ]);

      expect(results.map((res) => res.status)).toEqual([200, 200, 200]);
      const versions = results
        .map((res) => res.body.cancellationPolicyVersion as number)
        .sort((a, b) => a - b);
      expect(versions).toEqual([1, 2, 3]);
      expect((await policy())?.version).toBe(3);
    });

    it('does not change another hotel', async () => {
      const other = await insertHotel({ name: 'Other' });
      await put(tiers([2, 50]));
      const untouched = await connection
        .collection('hotels')
        .findOne({ _id: other });
      expect(untouched?.cancellationPolicy).toBeNull();
    });
  });

  describe('tier validation', () => {
    it.each([
      ['duplicate thresholds', tiers([2, 50], [2, 80])],
      ['negative days', tiers([-1, 50])],
      ['fractional days', tiers([1.5, 50])],
      [
        'days as a string',
        { cancellationTiers: [{ daysBeforeCheckIn: '2', refundPercent: 50 }] },
      ],
      ['percentage above 100', tiers([2, 101])],
      ['negative percentage', tiers([2, -1])],
      ['missing percentage', { cancellationTiers: [{ daysBeforeCheckIn: 2 }] }],
      ['missing days', { cancellationTiers: [{ refundPercent: 50 }] }],
      ['tiers not a list', { cancellationTiers: 'none' }],
      ['tier not an object', { cancellationTiers: [5] }],
      ['null tiers', { cancellationTiers: null }],
    ])('rejects %s and changes nothing', async (_name, body) => {
      await put(tiers([7, 100]));

      const res = await put(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      const after = await policy();
      expect(after?.version).toBe(1);
      expect(after?.tiers).toHaveLength(1);
    });

    it('does not apply the times when the tiers are invalid', async () => {
      const res = await put({
        checkInTime: '18:00',
        checkOutTime: '09:00',
        ...tiers([2, 50], [2, 60]),
      });

      expect(res.status).toBe(400);
      expect(await stored()).toEqual(
        expect.objectContaining({
          checkInTime: '14:00',
          checkOutTime: '12:00',
        }),
      );
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await put(tiers([2, 50]), hotelId, null)).status).toBe(401);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await put(
        tiers([2, 50]),
        hotelId,
        await loggedIn('traveler@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it('rejects a moderator assigned to a different hotel and changes nothing', async () => {
      const other = await insertHotel({ name: 'Other' });
      const res = await put(tiers([2, 50]), other);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      const untouched = await connection
        .collection('hotels')
        .findOne({ _id: other });
      expect(untouched?.cancellationPolicy).toBeNull();
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await put(tiers([2, 50]));
      expect(res.status).toBe(404);
    });
  });
});
