// Black-box tests for FLT-08: "The system shall allow an airline moderator to define a price per
// extra bag (>0) and a maximum number of extra bags per passenger (>=0). Each extra bag has the
// same maximum weight as the cabin's free baggage allowance."
//   PUT /api/airlines/:id/baggage-policy
//   GET /api/airlines/:id/baggage-policy
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('Airline extra-bag policy (e2e, FLT-08)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let moderatorCookie: string;
  let otherModeratorCookie: string;
  let travelerCookie: string;
  let adminCookie: string;
  const airlineId = new Types.ObjectId();
  const otherAirlineId = new Types.ObjectId();
  const inactiveAirlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const put = (
    id: Types.ObjectId | string,
    body: object,
    cookie = moderatorCookie,
  ) => {
    const req = http().put(`/api/airlines/${id.toString()}/baggage-policy`);
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const get = (id: Types.ObjectId | string) =>
    http().get(`/api/airlines/${id.toString()}/baggage-policy`);
  const stored = async (id: Types.ObjectId) =>
    (await connection.collection('airlines').findOne({ _id: id }))
      ?.baggagePolicy;
  const moderator = (email: string, providerId: Types.ObjectId) =>
    insertUser(connection, {
      email,
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection.collection('airlines').insertMany([
      {
        _id: airlineId,
        name: 'Nile Air',
        code: 'NL',
        isActive: true,
        baggagePolicy: null,
      },
      {
        _id: otherAirlineId,
        name: 'Other Air',
        code: 'OA',
        isActive: true,
        baggagePolicy: null,
      },
      {
        _id: inactiveAirlineId,
        name: 'Gone Air',
        code: 'GA',
        isActive: false,
        baggagePolicy: null,
      },
    ]);
    await moderator('mod@example.com', airlineId);
    await moderator('other.mod@example.com', otherAirlineId);
    await moderator('gone.mod@example.com', inactiveAirlineId);
    await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    moderatorCookie = await login('mod@example.com');
    otherModeratorCookie = await login('other.mod@example.com');
    travelerCookie = await login('traveler@example.com');
    adminCookie = await login('admin@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('shows no policy (null) before the airline defines one', async () => {
    const res = await get(otherAirlineId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(res.text).toBe('');
  });

  it("lets the airline's moderator define the price per extra bag and the maximum per passenger", async () => {
    const res = await put(airlineId, {
      extraBagPriceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
    });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      version: 1,
      updatedAt: expect.any(String),
      extraBagPriceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
    });
    expect(await stored(airlineId)).toMatchObject({
      version: 1,
      extraBag: { priceMinor: 5000, maxExtraBagsPerPassenger: 3 },
    });
    // No weight is stored: each extra bag's limit is the cabin's free-bag maximum (FLT-08).
    expect((await stored(airlineId)).extraBag).not.toHaveProperty('kgPerBag');

    const read = await get(airlineId);
    expect(read.status).toBe(200);
    expect(read.body).toEqual(res.body);
  });

  it('replaces the policy and increments its version on every change', async () => {
    await put(airlineId, {
      extraBagPriceMinor: 5000,
      maxExtraBagsPerPassenger: 3,
    });
    const before = (await stored(airlineId)).version as number;

    const res = await put(airlineId, {
      extraBagPriceMinor: 7000,
      maxExtraBagsPerPassenger: 0,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      version: before + 1,
      extraBagPriceMinor: 7000,
      maxExtraBagsPerPassenger: 0,
    });
  });

  it('keeps every change when two arrive at once (versions never repeat)', async () => {
    const before = (await stored(airlineId)).version as number;

    const results = await Promise.all([
      put(airlineId, { extraBagPriceMinor: 100, maxExtraBagsPerPassenger: 1 }),
      put(airlineId, { extraBagPriceMinor: 200, maxExtraBagsPerPassenger: 2 }),
    ]);

    expect(results.map((res) => res.status)).toEqual([200, 200]);
    expect(
      results.map((res) => res.body.version as number).sort((a, b) => a - b),
    ).toEqual([before + 1, before + 2]);
    expect((await stored(airlineId)).version).toBe(before + 2);
  });

  it('accepts a maximum of 0 extra bags (FLT-08 ">=0")', async () => {
    const res = await put(airlineId, {
      extraBagPriceMinor: 1,
      maxExtraBagsPerPassenger: 0,
    });
    expect(res.status).toBe(200);
  });

  it.each([
    ['a price of 0', { extraBagPriceMinor: 0, maxExtraBagsPerPassenger: 1 }],
    [
      'a negative price',
      { extraBagPriceMinor: -5, maxExtraBagsPerPassenger: 1 },
    ],
    [
      'a fractional price',
      { extraBagPriceMinor: 10.5, maxExtraBagsPerPassenger: 1 },
    ],
    [
      'a negative maximum',
      { extraBagPriceMinor: 100, maxExtraBagsPerPassenger: -1 },
    ],
    [
      'a fractional maximum',
      { extraBagPriceMinor: 100, maxExtraBagsPerPassenger: 1.5 },
    ],
    ['a missing price', { maxExtraBagsPerPassenger: 1 }],
    ['a missing maximum', { extraBagPriceMinor: 100 }],
    [
      'an unknown field',
      { extraBagPriceMinor: 100, maxExtraBagsPerPassenger: 1, kgPerBag: 23 },
    ],
  ])('rejects %s with 400 and keeps the policy', async (_label, body) => {
    const before = await stored(airlineId);

    const res = await put(airlineId, body);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(await stored(airlineId)).toEqual(before);
  });

  it("rejects another airline's moderator, a traveler and an admin with 403, and a guest with 401", async () => {
    const before = await stored(airlineId);
    const body = { extraBagPriceMinor: 9, maxExtraBagsPerPassenger: 9 };

    for (const cookie of [otherModeratorCookie, travelerCookie, adminCookie]) {
      const res = await put(airlineId, body, cookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
    expect((await put(airlineId, body, '')).status).toBe(401);
    expect(await stored(airlineId)).toEqual(before);
  });

  it('returns 404 for an inactive, unknown or malformed airline', async () => {
    const goneCookie = await login('gone.mod@example.com');
    const body = { extraBagPriceMinor: 100, maxExtraBagsPerPassenger: 1 };

    expect((await put(inactiveAirlineId, body, goneCookie)).status).toBe(404);
    expect((await get(inactiveAirlineId)).status).toBe(404);
    expect((await get(new Types.ObjectId())).status).toBe(404);
    expect((await get('not-an-id')).status).toBe(404);
  });
});
