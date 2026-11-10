// Black-box tests for ACC-17: GET /api/admin/bookings
// (read-only list of every flight and hotel booking, filterable by type, status and
// booking-date range). The database is touched only to arrange fixtures.
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

const assignment = (providerType: 'AIRLINE' | 'HOTEL') => ({
  providerType,
  providerId: new Types.ObjectId(),
  assignedAt: new Date(),
  assignedBy: new Types.ObjectId(),
});

const SKY_AIR = { id: new Types.ObjectId(), name: 'Sky Air', code: 'SK' };
const BLUE_WINGS = { id: new Types.ObjectId(), name: 'Blue Wings', code: 'BW' };
const HOTEL_ID = new Types.ObjectId();

const USER_IDS = {
  jane: new Types.ObjectId(),
  mark: new Types.ObjectId(),
  gone: new Types.ObjectId(),
};

// Booking ids, named after the expected newest-first position (B1 = newest).
const ID = {
  F3: new Types.ObjectId(),
  H3: new Types.ObjectId(),
  H2: new Types.ObjectId(),
  F2: new Types.ObjectId(),
  H1: new Types.ObjectId(),
  F1: new Types.ObjectId(),
};
const NEWEST_FIRST = ['F3', 'H3', 'H2', 'F2', 'H1', 'F1'] as const;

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
  fareSnapshot: { adultMinor: 10_000, childMinor: 0, infantMinor: 0, currency: 'USD' },
});

const flightBooking = (fields: {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  segments: ReturnType<typeof segment>[];
  status: string;
  bookingReference: string | null;
  totalMinor: number;
  createdAt: string;
}) => ({
  ...fields,
  holdId: new Types.ObjectId(),
  tripType: fields.segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
  passengers: [
    {
      _id: new Types.ObjectId(),
      firstName: 'Pat',
      lastName: 'Passenger',
      passengerType: 'ADULT',
      dateOfBirth: '1990-01-01',
      documentNumber: 'P1234567',
      extraBags: [],
      ticketNumber: null,
    },
  ],
  passengerCounts: { adults: 1, children: 0, infants: 0 },
  priceSnapshot: { currency: 'USD', lines: [], totalMinor: fields.totalMinor },
  policySnapshots: [],
  createdAt: new Date(fields.createdAt),
  updatedAt: new Date(fields.createdAt),
});

const hotelBooking = (fields: {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: string;
  bookingReference: string | null;
  checkInDate: string;
  checkOutDate: string;
  totalMinor: number;
  createdAt: string;
}) => ({
  ...fields,
  hotelId: HOTEL_ID,
  rooms: [
    {
      roomId: new Types.ObjectId(),
      roomNumber: '101',
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      nights: [],
      subtotalMinor: fields.totalMinor,
    },
  ],
  nightCount: 3,
  guestCount: 2,
  holdExpiresAt: new Date(fields.createdAt),
  priceSnapshot: { currency: 'USD', totalMinor: fields.totalMinor },
  createdAt: new Date(fields.createdAt),
  updatedAt: new Date(fields.createdAt),
});

const FLIGHT_BOOKINGS = [
  flightBooking({
    _id: ID.F1,
    userId: USER_IDS.jane,
    segments: [segment('OUTBOUND', SKY_AIR, '2026-11-01T06:00:00Z', '2026-11-01T11:00:00Z')],
    status: 'CONFIRMED',
    bookingReference: 'ABC123',
    totalMinor: 25_000,
    createdAt: '2026-10-01T10:00:00Z',
  }),
  flightBooking({
    _id: ID.F2,
    userId: USER_IDS.mark,
    segments: [
      segment('OUTBOUND', SKY_AIR, '2026-11-10T08:00:00Z', '2026-11-10T13:00:00Z'),
      segment('RETURN', BLUE_WINGS, '2026-11-17T09:30:00Z', '2026-11-17T14:30:00Z'),
    ],
    status: 'PENDING_PAYMENT',
    bookingReference: null,
    totalMinor: 60_000,
    createdAt: '2026-10-03T23:59:59Z',
  }),
  flightBooking({
    _id: ID.F3,
    userId: USER_IDS.gone,
    segments: [segment('OUTBOUND', BLUE_WINGS, '2026-12-20T07:00:00Z', '2026-12-20T12:00:00Z')],
    status: 'CANCELLED',
    bookingReference: 'XYZ789',
    totalMinor: 30_000,
    createdAt: '2026-10-06T08:00:00Z',
  }),
];

const HOTEL_BOOKINGS = [
  hotelBooking({
    _id: ID.H1,
    userId: USER_IDS.jane,
    status: 'CONFIRMED',
    bookingReference: 'HTL001',
    checkInDate: '2026-12-01',
    checkOutDate: '2026-12-04',
    totalMinor: 45_000,
    createdAt: '2026-10-02T09:00:00Z',
  }),
  hotelBooking({
    _id: ID.H2,
    userId: USER_IDS.mark,
    status: 'CANCELLED',
    bookingReference: 'HTL002',
    checkInDate: '2026-12-10',
    checkOutDate: '2026-12-13',
    totalMinor: 30_000,
    createdAt: '2026-10-04T00:00:00Z',
  }),
  hotelBooking({
    _id: ID.H3,
    userId: USER_IDS.gone,
    status: 'COMPLETED',
    bookingReference: 'HTL003',
    checkInDate: '2026-10-20',
    checkOutDate: '2026-10-23',
    totalMinor: 36_000,
    createdAt: '2026-10-05T12:00:00Z',
  }),
];

describe('GET /api/admin/bookings (ACC-17, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const list = (query: Record<string, string | number> = {}, cookie = adminCookie) =>
    http().get('/api/admin/bookings').query(query).set('Cookie', cookie);
  const keys = (res: request.Response) => {
    const byId = new Map(Object.entries(ID).map(([key, id]) => [id.toString(), key]));
    return (res.body.items as { id: string }[]).map((i) => byId.get(i.id));
  };
  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await insertUser(connection, { email: 'admin@example.com', password: PASSWORD, name: 'Root Admin', role: 'ADMIN' });
    await insertUser(connection, { _id: USER_IDS.jane, email: 'jane@example.com', password: PASSWORD, name: 'Jane Doe' });
    await insertUser(connection, { _id: USER_IDS.mark, email: 'mark@example.com', password: PASSWORD, name: 'Mark Twain' });
    await insertUser(connection, {
      _id: USER_IDS.gone,
      email: 'gone@example.com',
      password: PASSWORD,
      name: 'Gone User',
      status: 'DEACTIVATED',
      deactivatedAt: new Date('2026-10-30T00:00:00Z'),
    });
    await insertUser(connection, { email: 'sky@airline.test', password: PASSWORD, role: 'AIRLINE_MODERATOR', moderatorAssignment: assignment('AIRLINE') });
    await insertUser(connection, { email: 'desk@hotel.test', password: PASSWORD, role: 'HOTEL_MODERATOR', moderatorAssignment: assignment('HOTEL') });

    await connection.collection('hotels').insertOne({
      _id: HOTEL_ID,
      name: 'Nile Palace',
      cityId: 'CAI',
      address: '1 Corniche St',
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      isActive: true,
    });
    await connection.collection('flight_bookings').insertMany(FLIGHT_BOOKINGS);
    await connection.collection('hotel_bookings').insertMany(HOTEL_BOOKINGS);

    adminCookie = await loggedIn('admin@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lists flight and hotel bookings together, newest booking first, with the required columns', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 6 });
    expect(keys(res)).toEqual([...NEWEST_FIRST]);

    const hotel = res.body.items[4];
    expect(hotel).toEqual({
      id: ID.H1.toString(),
      type: 'HOTEL',
      reference: 'HTL001',
      user: { id: USER_IDS.jane.toString(), name: 'Jane Doe', email: 'jane@example.com' },
      providers: [{ id: HOTEL_ID.toString(), name: 'Nile Palace' }],
      travelStart: '2026-12-01',
      travelEnd: '2026-12-04',
      amount: { totalMinor: 45_000, currency: 'USD' },
      status: 'CONFIRMED',
      bookedAt: '2026-10-02T09:00:00.000Z',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passengers|P1234567|passwordHash|rooms/);
  });

  it('shows a pending round trip with both airlines, the full travel window and no reference yet', async () => {
    const res = await list({ type: 'FLIGHT', status: 'PENDING_PAYMENT' });

    expect(res.body.items).toEqual([
      {
        id: ID.F2.toString(),
        type: 'FLIGHT',
        reference: null,
        user: { id: USER_IDS.mark.toString(), name: 'Mark Twain', email: 'mark@example.com' },
        providers: [
          { id: SKY_AIR.id.toString(), name: 'Sky Air' },
          { id: BLUE_WINGS.id.toString(), name: 'Blue Wings' },
        ],
        travelStart: '2026-11-10T08:00:00.000Z',
        travelEnd: '2026-11-17T14:30:00.000Z',
        // GEN-06: the same times in the first origin's and the last destination's local time.
        travelStartLocal: '2026-11-10T10:00',
        travelStartTimeZone: 'Africa/Cairo',
        travelStartUtcOffset: '+02:00',
        travelEndLocal: '2026-11-17T14:30',
        travelEndTimeZone: 'Europe/London',
        travelEndUtcOffset: '+00:00',
        amount: { totalMinor: 60_000, currency: 'USD' },
        status: 'PENDING_PAYMENT',
        bookedAt: '2026-10-03T23:59:59.000Z',
      },
    ]);
  });

  it('still lists bookings of a deactivated user, with their name and email', async () => {
    const res = await list({ status: 'COMPLETED' });

    expect(keys(res)).toEqual(['H3']);
    expect(res.body.items[0].user).toEqual({
      id: USER_IDS.gone.toString(),
      name: 'Gone User',
      email: 'gone@example.com',
    });
  });

  it('paginates across both booking types and reports the full total', async () => {
    const first = await list({ page: 1, limit: 4 });
    const second = await list({ page: 2, limit: 4 });
    const middle = await list({ page: 2, limit: 2 });
    const beyond = await list({ page: 9, limit: 4 });

    expect(first.body).toMatchObject({ page: 1, limit: 4, total: 6 });
    expect(keys(first)).toEqual(['F3', 'H3', 'H2', 'F2']);
    expect(keys(second)).toEqual(['H1', 'F1']);
    expect(keys(middle)).toEqual(['H2', 'F2']);
    expect(beyond.status).toBe(200);
    expect(beyond.body).toMatchObject({ items: [], total: 6 });
  });

  it('filters by type', async () => {
    const flights = await list({ type: 'FLIGHT' });
    const hotels = await list({ type: 'HOTEL' });

    expect(keys(flights)).toEqual(['F3', 'F2', 'F1']);
    expect(flights.body.total).toBe(3);
    expect(keys(hotels)).toEqual(['H3', 'H2', 'H1']);
    expect(hotels.body.total).toBe(3);
  });

  it('filters by status', async () => {
    expect(keys(await list({ status: 'CANCELLED' }))).toEqual(['F3', 'H2']);
    expect(keys(await list({ status: 'CONFIRMED' }))).toEqual(['H1', 'F1']);
    expect((await list({ type: 'FLIGHT', status: 'COMPLETED' })).body).toMatchObject({
      items: [],
      total: 0,
    });
  });

  it('filters by booking date, with both bounds inclusive whole UTC days', async () => {
    const range = await list({ from: '2026-10-02', to: '2026-10-03' });

    expect(keys(range)).toEqual(['F2', 'H1']);
    expect(range.body.total).toBe(2);
    expect(keys(await list({ from: '2026-10-05' }))).toEqual(['F3', 'H3']);
    expect(keys(await list({ to: '2026-10-01' }))).toEqual(['F1']);
    expect(keys(await list({ from: '2026-10-04', to: '2026-10-04' }))).toEqual(['H2']);
  });

  it('combines type, status and date filters', async () => {
    const res = await list({ type: 'HOTEL', status: 'CANCELLED', from: '2026-10-01', to: '2026-10-31' });

    expect(keys(res)).toEqual(['H2']);
    expect(res.body.total).toBe(1);
  });

  it.each([
    [{ type: 'TRAIN' }, 'type'],
    [{ status: 'REFUNDED' }, 'status'],
    [{ from: '2026-02-30' }, 'from'],
    [{ to: 'not-a-date' }, 'to'],
    [{ from: '2026-10-05', to: '2026-10-04' }, 'to'],
    [{ page: 0 }, 'page'],
    [{ limit: 101 }, 'limit'],
    [{ sort: 'amount' }, 'sort'],
    // Deeper than the 10 000-row window: refused instead of loading whole collections.
    [{ page: 100_000, limit: 100 }, 'page'],
  ])('rejects invalid query %j with 400 VALIDATION_FAILED', async (query, field) => {
    const res = await list(query);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details).toHaveProperty(field);
  });

  it('requires a session', async () => {
    const res = await http().get('/api/admin/bookings');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it.each(['jane@example.com', 'sky@airline.test', 'desk@hotel.test'])(
    'forbids non-admin %s',
    async (email) => {
      const res = await list({}, await loggedIn(email));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    },
  );

  it.each(['post', 'patch', 'put', 'delete'] as const)('is read-only: %s is not routed', async (method) => {
    const res = await http()[method]('/api/admin/bookings').set('Cookie', adminCookie);

    expect(res.status).toBe(404);
  });

  it('documents only GET /api/admin/bookings in Swagger', () => {
    const document = SwaggerModule.createDocument(testApp.app, new DocumentBuilder().build());
    const operations = Object.keys(document.paths['/api/admin/bookings'] ?? {});

    expect(operations).toEqual(['get']);
  });
});
