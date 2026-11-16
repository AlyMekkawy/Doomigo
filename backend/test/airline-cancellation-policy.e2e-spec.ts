// Black-box tests for FLT-09: "The system shall allow an airline moderator to define
// cancellation tiers, each with a unique days-before-departure threshold (integer >=0) and a
// refund percentage (0-100%). The refund for a cancellation uses the tier with the highest
// threshold not exceeding the days remaining; if no tier applies, the refund is 0%."
//   PUT /api/airlines/:id/cancellation-policy
//   GET /api/airlines/:id/cancellation-policy
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 60 * 60 * 1000;

describe('Airline cancellation tiers (e2e, FLT-09)', () => {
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
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http().put(
      `/api/airlines/${id.toString()}/cancellation-policy`,
    );
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const get = (id: Types.ObjectId | string) =>
    http().get(`/api/airlines/${id.toString()}/cancellation-policy`);
  const stored = async (id: Types.ObjectId) =>
    (await connection.collection('airlines').findOne({ _id: id }))
      ?.cancellationPolicy;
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

  it('shows no policy (an empty body) before the airline sets one', async () => {
    const res = await get(otherAirlineId);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
  });

  it('replaces the tiers, stores them in hours like hotels (HTL-10), and bumps the version', async () => {
    const first = await put(airlineId, {
      cancellationTiers: [
        { daysBeforeDeparture: 1, refundPercent: 25 },
        { daysBeforeDeparture: 14, refundPercent: 100 },
        { daysBeforeDeparture: 7, refundPercent: 50 },
      ],
    });

    expect(first.status).toBe(200);
    expect(first.body).toEqual({
      version: 1,
      updatedAt: expect.any(String),
      cancellationTiers: [
        { daysBeforeDeparture: 14, refundPercent: 100 },
        { daysBeforeDeparture: 7, refundPercent: 50 },
        { daysBeforeDeparture: 1, refundPercent: 25 },
      ],
    });
    expect(await stored(airlineId)).toMatchObject({
      version: 1,
      refundable: true,
      tiers: [
        { minHoursBefore: 336, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 168, refundPercent: 50, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 25, flatFeeMinor: 0 },
      ],
    });

    const second = await put(airlineId, {
      cancellationTiers: [{ daysBeforeDeparture: 0, refundPercent: 10 }],
    });

    expect(second.body).toMatchObject({
      version: 2,
      cancellationTiers: [{ daysBeforeDeparture: 0, refundPercent: 10 }],
    });
    expect((await stored(airlineId)).tiers).toHaveLength(1);
    expect((await get(airlineId)).body).toEqual(second.body);
  });

  it('an empty list means no refunds (non-refundable)', async () => {
    const res = await put(airlineId, { cancellationTiers: [] });

    expect(res.status).toBe(200);
    expect(res.body.cancellationTiers).toEqual([]);
    expect(await stored(airlineId)).toMatchObject({
      refundable: false,
      tiers: [],
    });
  });

  it('gives every parallel update its own version', async () => {
    const before = (await stored(airlineId)).version as number;

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        put(airlineId, {
          cancellationTiers: [{ daysBeforeDeparture: i, refundPercent: 10 }],
        }),
      ),
    );

    expect(results.every((res) => res.status === 200)).toBe(true);
    expect(
      results.map((res) => res.body.version as number).sort((a, b) => a - b),
    ).toEqual([1, 2, 3, 4, 5].map((n) => before + n));
  });

  it.each([
    ['missing', {}],
    ['not a list', { cancellationTiers: 'all' }],
    [
      'repeated thresholds',
      {
        cancellationTiers: [
          { daysBeforeDeparture: 3, refundPercent: 50 },
          { daysBeforeDeparture: 3, refundPercent: 20 },
        ],
      },
    ],
    [
      'a negative threshold',
      { cancellationTiers: [{ daysBeforeDeparture: -1, refundPercent: 50 }] },
    ],
    [
      'a fractional threshold',
      { cancellationTiers: [{ daysBeforeDeparture: 1.5, refundPercent: 50 }] },
    ],
    [
      'a refund over 100',
      { cancellationTiers: [{ daysBeforeDeparture: 1, refundPercent: 101 }] },
    ],
    [
      'a negative refund',
      { cancellationTiers: [{ daysBeforeDeparture: 1, refundPercent: -5 }] },
    ],
    [
      'a fractional refund',
      { cancellationTiers: [{ daysBeforeDeparture: 1, refundPercent: 12.5 }] },
    ],
    ['an unknown field', { cancellationTiers: [], flatFeeMinor: 100 }],
  ])('rejects %s (400) and changes nothing', async (_label, body) => {
    const before = await stored(airlineId);

    const res = await put(airlineId, body);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(await stored(airlineId)).toEqual(before);
  });

  it("only the airline's own moderator can change it", async () => {
    const otherAirline = await put(
      airlineId,
      { cancellationTiers: [] },
      otherModeratorCookie,
    );
    const traveler = await put(
      airlineId,
      { cancellationTiers: [] },
      travelerCookie,
    );
    const admin = await put(airlineId, { cancellationTiers: [] }, adminCookie);
    const guest = await put(airlineId, { cancellationTiers: [] }, null);

    expect([
      otherAirline.status,
      traveler.status,
      admin.status,
      guest.status,
    ]).toEqual([403, 403, 403, 401]);
  });

  it('404s an unknown, malformed or deactivated airline (ACC-15)', async () => {
    const goneCookie = await login('gone.mod@example.com');

    const inactive = await put(
      inactiveAirlineId,
      { cancellationTiers: [] },
      goneCookie,
    );
    const unknownGet = await get(new Types.ObjectId());
    const malformedGet = await get('nope');
    const inactiveGet = await get(inactiveAirlineId);

    expect([
      inactive.status,
      unknownGet.status,
      malformedGet.status,
      inactiveGet.status,
    ]).toEqual([404, 404, 404, 404]);
  });

  it('a booking made afterwards keeps the tiers it was made under (FLT-22 snapshot)', async () => {
    await put(airlineId, {
      cancellationTiers: [{ daysBeforeDeparture: 2, refundPercent: 80 }],
    });
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(Date.now() + 72 * HOUR);
    const arrival = new Date(departure.getTime() + 4 * HOUR);
    const departureLocal = utcToLocalDateTime(departure, 'Africa/Cairo');
    await connection.collection('flights').insertOne({
      _id: flightId,
      airlineId,
      flightNumber: 'NL9001',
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

    const booked = await http()
      .post('/api/flight-bookings')
      .set('Cookie', travelerCookie)
      .send({
        tripType: 'ONE_WAY',
        segments: [
          {
            direction: 'OUTBOUND',
            flightId: flightId.toString(),
            cabinId: cabinId.toString(),
          },
        ],
        passengers: [
          {
            fullName: 'Jane Traveler',
            dateOfBirth: '1990-05-17',
            documentNumber: 'A1234567',
            passengerType: 'ADULT',
          },
        ],
      });
    expect(booked.status).toBe(201);
    // The moderator changes the tiers after the booking.
    await put(airlineId, { cancellationTiers: [] });

    const booking = await connection
      .collection('flight_bookings')
      .findOne({ _id: new Types.ObjectId(booked.body.id as string) });
    expect(booking!.policySnapshots[0].cancellationPolicy).toMatchObject({
      refundable: true,
      tiers: [{ minHoursBefore: 48, refundPercent: 80 }],
    });
  });
});
