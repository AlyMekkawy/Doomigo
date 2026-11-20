// Black-box tests for BON-01: GET /api/admin/analytics
// (admin analytics dashboard showing bookings and revenue per provider over a selected period).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

const SKY_AIR = {
  id: new Types.ObjectId(),
  name: 'Sky Air',
  code: 'SK',
};
const BLUE_WINGS = {
  id: new Types.ObjectId(),
  name: 'Blue Wings',
  code: 'BW',
};
const ZERO_AIR = {
  id: new Types.ObjectId(),
  name: 'Zero Air',
  code: 'ZA',
};

const HOTEL_NILE = {
  id: new Types.ObjectId(),
  name: 'Nile Palace',
};
const HOTEL_MARINA = {
  id: new Types.ObjectId(),
  name: 'Marina Suites',
};
const HOTEL_ZERO = {
  id: new Types.ObjectId(),
  name: 'Zero Hotel',
};
const HOTEL_DEACTIVATED = {
  id: new Types.ObjectId(),
  name: 'Old Closed Hotel',
};

const USER_ID = new Types.ObjectId();

const segment = (
  direction: 'OUTBOUND' | 'RETURN',
  airline: typeof SKY_AIR,
  departureUtc: string,
  arrivalUtc: string,
) => ({
  direction,
  flightId: new Types.ObjectId(),
  cabinId: new Types.ObjectId(),
  cabinClass: 'ECONOMY',
  flightSnapshot: {
    airlineId: airline.id,
    airlineName: airline.name,
    airlineCode: airline.code,
    flightNumber: `${airline.code}100`,
    originAirportId: 'CAI',
    originCode: 'CAI',
    originTimeZone: 'Africa/Cairo',
    destinationAirportId: 'LHR',
    destinationCode: 'LHR',
    destinationTimeZone: 'Europe/London',
    departureUtc: new Date(departureUtc),
    arrivalUtc: new Date(arrivalUtc),
  },
  fareSnapshot: {
    adultMinor: 10_000,
    childMinor: 0,
    infantMinor: 0,
    currency: 'USD',
  },
});

const flightBooking = (fields: {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  segments: ReturnType<typeof segment>[];
  status: string;
  totalMinor: number;
  lines?: { direction: 'OUTBOUND' | 'RETURN'; totalMinor: number }[];
  createdAt: string;
  confirmedAt?: string;
  refundDueMinor?: number;
}) => ({
  _id: fields._id,
  userId: fields.userId,
  bookingReference: `FLT-${fields._id.toString().slice(-6).toUpperCase()}`,
  holdId: new Types.ObjectId(),
  tripType: fields.segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
  segments: fields.segments,
  passengers: [],
  passengerCounts: { adults: 1, children: 0, infants: 0 },
  priceSnapshot: {
    currency: 'USD',
    lines: fields.lines ?? [],
    totalMinor: fields.totalMinor,
  },
  policySnapshots: [],
  status: fields.status,
  confirmedAt: fields.confirmedAt ? new Date(fields.confirmedAt) : null,
  refundDueMinor: fields.refundDueMinor ?? null,
  createdAt: new Date(fields.createdAt),
  updatedAt: new Date(fields.createdAt),
});

const hotelBooking = (fields: {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  hotelId: Types.ObjectId;
  status: string;
  totalMinor: number;
  createdAt: string;
  confirmedAt?: string;
  refundDueMinor?: number;
}) => ({
  _id: fields._id,
  userId: fields.userId,
  hotelId: fields.hotelId,
  bookingReference: `HTL-${fields._id.toString().slice(-6).toUpperCase()}`,
  checkInDate: '2026-12-01',
  checkOutDate: '2026-12-04',
  rooms: [],
  nightCount: 3,
  guestCount: 2,
  holdExpiresAt: new Date(fields.createdAt),
  priceSnapshot: { currency: 'USD', totalMinor: fields.totalMinor },
  status: fields.status,
  confirmedAt: fields.confirmedAt ? new Date(fields.confirmedAt) : null,
  refundDueMinor: fields.refundDueMinor ?? null,
  createdAt: new Date(fields.createdAt),
  updatedAt: new Date(fields.createdAt),
});

const FLIGHT_BOOKINGS = [
  // F1: Sky Air, CONFIRMED, 25_000, 2026-10-01
  flightBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    segments: [
      segment(
        'OUTBOUND',
        SKY_AIR,
        '2026-11-01T06:00:00Z',
        '2026-11-01T11:00:00Z',
      ),
    ],
    status: 'CONFIRMED',
    totalMinor: 25_000,
    createdAt: '2026-10-01T10:00:00Z',
  }),
  // F2: Multi-airline round trip: Sky Air (30k) + Blue Wings (20k), CONFIRMED, 50_000, 2026-10-05
  flightBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    segments: [
      segment(
        'OUTBOUND',
        SKY_AIR,
        '2026-11-10T08:00:00Z',
        '2026-11-10T13:00:00Z',
      ),
      segment(
        'RETURN',
        BLUE_WINGS,
        '2026-11-17T09:30:00Z',
        '2026-11-17T14:30:00Z',
      ),
    ],
    status: 'CONFIRMED',
    totalMinor: 50_000,
    lines: [
      { direction: 'OUTBOUND', totalMinor: 30_000 },
      { direction: 'RETURN', totalMinor: 20_000 },
    ],
    createdAt: '2026-10-05T12:00:00Z',
  }),
  // F3: Blue Wings, CANCELLED, 15_000 (7_500 refunded, 7_500 kept), 2026-10-10
  flightBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    segments: [
      segment(
        'OUTBOUND',
        BLUE_WINGS,
        '2026-11-20T07:00:00Z',
        '2026-11-20T12:00:00Z',
      ),
    ],
    status: 'CANCELLED',
    totalMinor: 15_000,
    createdAt: '2026-10-10T14:00:00Z',
    confirmedAt: '2026-10-10T14:05:00Z',
    // FLT-26: cancelled under a 50% tier, so half was refunded and half kept.
    refundDueMinor: 7_500,
  }),
  // F4: Sky Air, PENDING_PAYMENT, 10_000, 2026-10-15
  flightBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    segments: [
      segment(
        'OUTBOUND',
        SKY_AIR,
        '2026-11-25T07:00:00Z',
        '2026-11-25T12:00:00Z',
      ),
    ],
    status: 'PENDING_PAYMENT',
    totalMinor: 10_000,
    createdAt: '2026-10-15T09:00:00Z',
  }),
  // F5: Sky Air, COMPLETED, 20_000, 2026-11-05 (outside October period!)
  flightBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    segments: [
      segment(
        'OUTBOUND',
        SKY_AIR,
        '2026-12-01T07:00:00Z',
        '2026-12-01T12:00:00Z',
      ),
    ],
    status: 'COMPLETED',
    totalMinor: 20_000,
    createdAt: '2026-11-05T10:00:00Z',
  }),
];

const HOTEL_BOOKINGS = [
  // H1: Nile Palace, CONFIRMED, 40_000, 2026-10-02
  hotelBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    hotelId: HOTEL_NILE.id,
    status: 'CONFIRMED',
    totalMinor: 40_000,
    createdAt: '2026-10-02T08:00:00Z',
  }),
  // H2: Nile Palace, CANCELLED, 15_000 (all refunded), 2026-10-04
  hotelBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    hotelId: HOTEL_NILE.id,
    status: 'CANCELLED',
    totalMinor: 15_000,
    createdAt: '2026-10-04T11:00:00Z',
    confirmedAt: '2026-10-04T11:05:00Z',
    // Refunded in full (e.g. a free cancellation, HTL-21): nothing kept.
    refundDueMinor: 15_000,
  }),
  // H3: Marina Suites, CONFIRMED, 60_000, 2026-10-08
  hotelBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    hotelId: HOTEL_MARINA.id,
    status: 'CONFIRMED',
    totalMinor: 60_000,
    createdAt: '2026-10-08T15:00:00Z',
  }),
  // H4: Old Closed Hotel (deactivated), CONFIRMED, 30_000, 2026-10-12
  hotelBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    hotelId: HOTEL_DEACTIVATED.id,
    status: 'CONFIRMED',
    totalMinor: 30_000,
    createdAt: '2026-10-12T16:00:00Z',
  }),
  // H5: Marina Suites, CONFIRMED, 35_000, 2026-11-02 (outside October period!)
  hotelBooking({
    _id: new Types.ObjectId(),
    userId: USER_ID,
    hotelId: HOTEL_MARINA.id,
    status: 'CONFIRMED',
    totalMinor: 35_000,
    createdAt: '2026-11-02T10:00:00Z',
  }),
];

describe('GET /api/admin/analytics (BON-01, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminCookie: string;
  let travelerCookie: string;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const analytics = (
    query: Record<string, string | number> = {},
    cookie = adminCookie,
  ) => http().get('/api/admin/analytics').query(query).set('Cookie', cookie);

  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      name: 'Root Admin',
      role: 'ADMIN',
    });
    await insertUser(connection, {
      _id: USER_ID,
      email: 'traveler@example.com',
      password: PASSWORD,
      name: 'Jane Traveler',
      role: 'TRAVELER',
    });
    await insertUser(connection, {
      email: 'mod@airline.test',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: SKY_AIR.id,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });

    // Seed Airlines
    await connection.collection('airlines').insertMany([
      {
        _id: SKY_AIR.id,
        name: SKY_AIR.name,
        code: SKY_AIR.code,
        isActive: true,
      },
      {
        _id: BLUE_WINGS.id,
        name: BLUE_WINGS.name,
        code: BLUE_WINGS.code,
        isActive: true,
      },
      {
        _id: ZERO_AIR.id,
        name: ZERO_AIR.name,
        code: ZERO_AIR.code,
        isActive: true,
      },
    ]);

    // Seed Hotels
    await connection.collection('hotels').insertMany([
      {
        _id: HOTEL_NILE.id,
        name: HOTEL_NILE.name,
        cityId: 'CAI',
        address: '1 Corniche St',
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        isActive: true,
      },
      {
        _id: HOTEL_MARINA.id,
        name: HOTEL_MARINA.name,
        cityId: 'CAI',
        address: '2 Marina Way',
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        isActive: true,
      },
      {
        _id: HOTEL_ZERO.id,
        name: HOTEL_ZERO.name,
        cityId: 'CAI',
        address: '3 Zero Blvd',
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        isActive: true,
      },
      {
        _id: HOTEL_DEACTIVATED.id,
        name: HOTEL_DEACTIVATED.name,
        cityId: 'CAI',
        address: '4 Closed Rd',
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        isActive: false,
      },
    ]);

    await connection.collection('flight_bookings').insertMany(FLIGHT_BOOKINGS);
    await connection.collection('hotel_bookings').insertMany(HOTEL_BOOKINGS);

    adminCookie = await loggedIn('admin@example.com');
    travelerCookie = await loggedIn('traveler@example.com');
    moderatorCookie = await loggedIn('mod@airline.test');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('returns the analytics dashboard with all providers, sorted by revenue descending (BON-01)', async () => {
    const res = await analytics();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      period: { from: null, to: null },
      summary: {
        totalBookings: expect.any(Number),
        paidBookings: expect.any(Number),
        cancelledBookings: expect.any(Number),
        pendingBookings: expect.any(Number),
        totalRevenue: { totalMinor: expect.any(Number), currency: 'USD' },
      },
      page: 1,
      limit: 10,
    });

    // Check items order: revenues must be in descending order
    const revenues = (
      res.body.items as { revenue: { totalMinor: number } }[]
    ).map((i) => i.revenue.totalMinor);
    for (let i = 0; i < revenues.length - 1; i++) {
      expect(revenues[i]).toBeGreaterThanOrEqual(revenues[i + 1]);
    }

    // Providers with 0 bookings must be present with revenue 0 and totalBookings 0
    const zeroAir = (
      res.body.items as { providerId: string; totalBookings: number }[]
    ).find((i) => i.providerId === ZERO_AIR.id.toString());
    expect(zeroAir).toBeDefined();
    expect(zeroAir?.totalBookings).toBe(0);

    const zeroHotel = (
      res.body.items as { providerId: string; totalBookings: number }[]
    ).find((i) => i.providerId === HOTEL_ZERO.id.toString());
    expect(zeroHotel).toBeDefined();
    expect(zeroHotel?.totalBookings).toBe(0);

    // Deactivated provider with bookings must be present with its historical name
    const deactHotel = (
      res.body.items as { providerId: string; providerName: string }[]
    ).find((i) => i.providerId === HOTEL_DEACTIVATED.id.toString());
    expect(deactHotel).toBeDefined();
    expect(deactHotel?.providerName).toBe('Old Closed Hotel');
  });

  it('filters analytics over a selected period (from / to)', async () => {
    // Only October bookings: F1, F2, F3, F4, H1, H2, H3, H4 (F5 and H5 in November are excluded!)
    const res = await analytics({ from: '2026-10-01', to: '2026-10-31' });

    expect(res.status).toBe(200);
    expect(res.body.period).toEqual({ from: '2026-10-01', to: '2026-10-31' });

    // In October:
    // Sky Air:
    // F1: 25k (confirmed)
    // F2: 30k (confirmed)
    // F4: pending (0 rev)
    // -> 3 bookings, 2 confirmed, 0 cancelled, 1 pending, 55k revenue
    const sky = (res.body.items as { providerId: string }[]).find(
      (i) => i.providerId === SKY_AIR.id.toString(),
    );
    expect(sky).toMatchObject({
      providerId: SKY_AIR.id.toString(),
      providerName: 'Sky Air',
      providerType: 'AIRLINE',
      totalBookings: 3,
      paidBookings: 2,
      cancelledBookings: 0,
      pendingBookings: 1,
      revenue: { totalMinor: 55_000, currency: 'USD' },
    });

    // Marina Suites in October:
    // H3: 60k (confirmed)
    // H5 is in November!
    // -> 1 booking, 1 confirmed, 60k revenue
    const marina = (res.body.items as { providerId: string }[]).find(
      (i) => i.providerId === HOTEL_MARINA.id.toString(),
    );
    expect(marina).toMatchObject({
      providerId: HOTEL_MARINA.id.toString(),
      totalBookings: 1,
      paidBookings: 1,
      revenue: { totalMinor: 60_000, currency: 'USD' },
    });

    // Summary in October, money paid and kept:
    // Sky: 55k, Blue: 20k + 7.5k kept of the cancelled F3, Nile: 40k (H2 fully refunded),
    // Marina: 60k, DeactHotel: 30k = 212_500
    expect(res.body.summary.totalRevenue.totalMinor).toBe(212_500);
    // F1-F4 and H1-H4, each counted once: the two-airline round trip F2 has a row under
    // Sky Air and one under Blue Wings, but is one booking.
    expect(res.body.summary.totalBookings).toBe(8);
    const rowBookings = (res.body.items as { totalBookings: number }[]).reduce(
      (sum, item) => sum + item.totalBookings,
      0,
    );
    expect(rowBookings).toBe(9);
  });

  it('filters by provider type = AIRLINE and excludes hotels', async () => {
    const res = await analytics({ type: 'AIRLINE' });

    expect(res.status).toBe(200);
    expect(
      (res.body.items as { providerType: string }[]).every(
        (i) => i.providerType === 'AIRLINE',
      ),
    ).toBe(true);
  });

  it('filters by provider type = HOTEL and excludes airlines', async () => {
    const res = await analytics({ type: 'HOTEL' });

    expect(res.status).toBe(200);
    expect(
      (res.body.items as { providerType: string }[]).every(
        (i) => i.providerType === 'HOTEL',
      ),
    ).toBe(true);
  });

  it('filters by specific providerId', async () => {
    const res = await analytics({ providerId: HOTEL_NILE.id.toString() });

    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      providerId: HOTEL_NILE.id.toString(),
      providerName: 'Nile Palace',
      providerType: 'HOTEL',
    });
    expect(res.body.total).toBe(1);
  });

  it('filters by booking status = CANCELLED', async () => {
    const res = await analytics({
      status: 'CANCELLED',
      from: '2026-10-01',
      to: '2026-10-31',
    });

    expect(res.status).toBe(200);
    // Only Blue Wings (F3) and Nile Palace (H2) had cancelled bookings in October. Revenue is
    // what they kept: half of F3 (7.5k), nothing of the fully refunded H2. The status filter only
    // picks the bookings; it never turns refunded money into revenue.
    expect(res.body.summary.cancelledBookings).toBe(2);
    expect(res.body.summary.totalRevenue.totalMinor).toBe(7_500);
  });

  it('paginates results per GEN-05', async () => {
    const page1 = await analytics({ limit: 2, page: 1 });
    expect(page1.status).toBe(200);
    expect(page1.body.items).toHaveLength(2);
    expect(page1.body.page).toBe(1);
    expect(page1.body.limit).toBe(2);
    expect(page1.body.total).toBeGreaterThan(2);

    const page2 = await analytics({ limit: 2, page: 2 });
    expect(page2.status).toBe(200);
    expect(page2.body.items).toHaveLength(2);
    expect(page2.body.page).toBe(2);

    // Page 1 and Page 2 must not have overlapping items
    const page1Ids = (page1.body.items as { providerId: string }[]).map(
      (i) => i.providerId,
    );
    const page2Ids = (page2.body.items as { providerId: string }[]).map(
      (i) => i.providerId,
    );
    expect(page1Ids.some((id) => page2Ids.includes(id))).toBe(false);
  });

  it('rejects invalid query parameters with 400 VALIDATION_FAILED', async () => {
    expect((await analytics({ from: 'bad-date' })).status).toBe(400);
    expect(
      (await analytics({ from: '2026-10-31', to: '2026-10-01' })).status,
    ).toBe(400);
    expect((await analytics({ type: 'TRAIN' })).status).toBe(400);
    expect((await analytics({ providerId: 'not-an-id' })).status).toBe(400);
    expect((await analytics({ page: 0 })).status).toBe(400);
    expect((await analytics({ limit: 101 })).status).toBe(400);
  });

  it('dates a paid booking by its payment, so revenue lands in the month the money came in', async () => {
    // Held on Dec 31, paid on Jan 1 (UTC).
    const late = hotelBooking({
      _id: new Types.ObjectId(),
      userId: USER_ID,
      hotelId: HOTEL_ZERO.id,
      status: 'CONFIRMED',
      totalMinor: 9_000,
      createdAt: '2026-12-31T22:00:00Z',
      confirmedAt: '2027-01-01T01:00:00Z',
    });
    await connection.collection('hotel_bookings').insertOne(late);
    try {
      const zeroIn = async (from: string, to: string) => {
        const res = await analytics({
          from,
          to,
          providerId: HOTEL_ZERO.id.toString(),
        });
        expect(res.status).toBe(200);
        return res.body.items[0];
      };

      expect(await zeroIn('2026-12-01', '2026-12-31')).toMatchObject({
        totalBookings: 0,
        revenue: { totalMinor: 0 },
      });
      expect(await zeroIn('2027-01-01', '2027-01-31')).toMatchObject({
        totalBookings: 1,
        paidBookings: 1,
        revenue: { totalMinor: 9_000 },
      });
    } finally {
      await connection
        .collection('hotel_bookings')
        .deleteOne({ _id: late._id });
    }
  });

  it('labels every amount with the configured booking currency (PAY-04)', async () => {
    const before = process.env.BOOKING_CURRENCY;
    process.env.BOOKING_CURRENCY = 'EGP';
    try {
      const res = await analytics({ from: '2026-10-01', to: '2026-10-31' });

      expect(res.status).toBe(200);
      expect(res.body.summary.totalRevenue.currency).toBe('EGP');
      for (const item of res.body.items as {
        revenue: { currency: string };
      }[]) {
        expect(item.revenue.currency).toBe('EGP');
      }
    } finally {
      if (before === undefined) delete process.env.BOOKING_CURRENCY;
      else process.env.BOOKING_CURRENCY = before;
    }
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await analytics({}, '');
    expect(res.status).toBe(401);
  });

  it('rejects non-admin users with 403 FORBIDDEN', async () => {
    const travelerRes = await analytics({}, travelerCookie);
    expect(travelerRes.status).toBe(403);

    const modRes = await analytics({}, moderatorCookie);
    expect(modRes.status).toBe(403);
  });
});
