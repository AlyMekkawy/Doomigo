import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

interface CityFixture {
  _id: string;
  name: string;
  countryCode: string;
  timeZone: string | null;
}

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';
const MAX_NIGHTS = 366;

const localDate = (timeZone: string) =>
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

const day = (offset: number) => shift(localDate(HOTEL_ZONE), offset);
const range = (from: number, to: number) => ({
  startDate: day(from),
  endDate: day(to),
});
const nights = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_unused, index) => day(from + index));

describe('GET /api/hotels/:id/availability (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const view = (
    query: Record<string, string> = range(0, 6),
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .get(`/api/hotels/${String(hotel)}/availability`)
      .query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };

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

  const insertRoom = async (
    hotel: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('rooms').insertOne({
      _id,
      hotelId: hotel,
      roomNumber: _id.toString(),
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      bedCount: 1,
      amenities: [],
      images: [],
      basePriceMinor: 9000,
      currency: 'USD',
      status: 'ACTIVE',
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  const insertNight = async (
    date: string,
    fields: Record<string, unknown> = {},
    room: Types.ObjectId = roomId,
  ) => {
    const now = new Date();
    await connection.collection('room_availabilities').insertOne({
      roomId: room,
      hotelId,
      localDate: date,
      status: 'AVAILABLE',
      priceMinor: 12345,
      currency: 'USD',
      bookingId: null,
      heldUntil: null,
      blockedReason: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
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

  const insertBooking = async (
    reference: string | null,
    status = 'CONFIRMED',
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId: new Types.ObjectId(),
      hotelId,
      rooms: [{ roomId }],
      checkInDate: day(1),
      checkOutDate: day(2),
      nightCount: 1,
      guestCount: 1,
      status,
      bookingReference: reference,
      createdAt: now,
      updatedAt: now,
    });
    return _id;
  };

  const roomRow = (
    body: { rooms: { roomId: string }[] },
    room: Types.ObjectId = roomId,
  ) => body.rooms.find((entry) => entry.roomId === room.toString());

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of [
      'users',
      'auth_sessions',
      'hotels',
      'rooms',
      'room_availabilities',
      'hotel_bookings',
    ]) {
      await connection.collection(name).deleteMany({});
    }
    await connection.collection<CityFixture>('cities').deleteMany({});
    await connection.collection<CityFixture>('cities').insertOne({
      _id: 'cairo',
      name: 'Cairo',
      countryCode: 'EG',
      timeZone: HOTEL_ZONE,
    });

    hotelId = await insertHotel();
    roomId = await insertRoom(hotelId, { roomNumber: '101' });
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('statuses (HTL-08)', () => {
    it('reports Available, Booked with the reservation reference, and Blocked', async () => {
      const bookingId = await insertBooking('ABC123');
      await insertNight(day(0));
      await insertNight(day(1), { status: 'BOOKED', bookingId });
      await insertNight(day(2), {
        status: 'BLOCKED',
        blockedReason: 'Renovation',
      });

      const res = await view(range(0, 2));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        startDate: day(0),
        endDate: day(2),
        rooms: [
          {
            roomId: roomId.toString(),
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [
              {
                localDate: day(0),
                status: 'AVAILABLE',
                reservationReference: null,
                blockedReason: null,
              },
              {
                localDate: day(1),
                status: 'BOOKED',
                reservationReference: 'ABC123',
                blockedReason: null,
              },
              {
                localDate: day(2),
                status: 'BLOCKED',
                reservationReference: null,
                blockedReason: 'Renovation',
              },
            ],
          },
        ],
      });
    });

    it('shows a held night as Booked with no reference yet', async () => {
      const bookingId = await insertBooking(null, 'PENDING_PAYMENT');
      await insertNight(day(1), {
        status: 'HELD',
        bookingId,
        heldUntil: new Date(Date.now() + 600_000),
      });

      const res = await view(range(1, 1));

      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toEqual([
        {
          localDate: day(1),
          status: 'BOOKED',
          reservationReference: null,
          blockedReason: null,
        },
      ]);
    });

    it('includes both end dates and leaves out nights outside the range', async () => {
      for (const offset of [-1, 0, 1, 2, 3]) await insertNight(day(offset));

      const res = await view(range(0, 2));

      expect(
        roomRow(res.body)?.nights.map(
          (n: { localDate: string }) => n.localDate,
        ),
      ).toEqual(nights(0, 2));
    });

    it('omits dates on which no availability is defined', async () => {
      await insertNight(day(0));
      await insertNight(day(2));

      const res = await view(range(0, 2));

      expect(
        roomRow(res.body)?.nights.map(
          (n: { localDate: string }) => n.localDate,
        ),
      ).toEqual([day(0), day(2)]);
    });

    it('lists a room with no nights in the range with an empty nights array', async () => {
      const res = await view(range(0, 2));

      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toEqual([]);
    });

    it('allows a range in the past', async () => {
      await insertNight(day(-3));

      const res = await view(range(-5, -1));

      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toHaveLength(1);
    });

    it('lists every active room of the hotel ordered by room number', async () => {
      const second = await insertRoom(hotelId, { roomNumber: '102' });
      const first = await insertRoom(hotelId, { roomNumber: '100' });
      await insertNight(day(0), {}, second);

      const res = await view(range(0, 1));

      expect(res.body.rooms.map((r: { roomId: string }) => r.roomId)).toEqual([
        first.toString(),
        roomId.toString(),
        second.toString(),
      ]);
      expect(roomRow(res.body, second)?.nights).toHaveLength(1);
    });

    it('excludes inactive and deleted rooms', async () => {
      await insertRoom(hotelId, { roomNumber: '200', status: 'INACTIVE' });
      await insertRoom(hotelId, { roomNumber: '201', deletedAt: new Date() });

      const res = await view(range(0, 1));

      expect(
        res.body.rooms.map((r: { roomNumber: string }) => r.roomNumber),
      ).toEqual(['101']);
    });

    it("does not leak another hotel's rooms or nights", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel, { roomNumber: '999' });
      await connection.collection('room_availabilities').insertOne({
        roomId: otherRoom,
        hotelId: otherHotel,
        localDate: day(0),
        status: 'BLOCKED',
        priceMinor: 1,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: 'x',
      });

      const res = await view(range(0, 1));

      expect(res.body.rooms.map((r: { roomId: string }) => r.roomId)).toEqual([
        roomId.toString(),
      ]);
    });

    it('accepts a single-day range', async () => {
      await insertNight(day(4));
      const res = await view(range(4, 4));
      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toHaveLength(1);
    });

    it('accepts the maximum range and rejects one night more', async () => {
      expect((await view(range(0, MAX_NIGHTS - 1))).status).toBe(200);
      const tooLong = await view(range(0, MAX_NIGHTS));
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('validation', () => {
    it.each([
      ['missing startDate', { endDate: '2026-12-02' }],
      ['missing endDate', { startDate: '2026-12-01' }],
      ['no dates', {}],
      ['malformed date', { startDate: '12/01/2026', endDate: '2026-12-02' }],
      ['impossible date', { startDate: '2026-02-30', endDate: '2026-03-02' }],
      [
        'endDate before startDate',
        { startDate: '2026-12-05', endDate: '2026-12-01' },
      ],
    ])('rejects %s', async (_name, query) => {
      const res = await view(query as Record<string, string>);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await view(range(0, 1), hotelId, null)).status).toBe(401);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const cookie = await loggedIn('traveler@example.com');
      const res = await view(range(0, 1), hotelId, cookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('rejects an airline moderator', async () => {
      await insertModerator(
        'airline.mod@example.com',
        new Types.ObjectId(),
        'AIRLINE',
      );
      const cookie = await loggedIn('airline.mod@example.com');
      expect((await view(range(0, 1), hotelId, cookie)).status).toBe(403);
    });

    it('rejects a moderator assigned to a different hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const res = await view(range(0, 1), otherHotel);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await view(range(0, 1));
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
