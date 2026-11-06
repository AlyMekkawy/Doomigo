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
const range = (from: number, to: number) => ({ startDate: day(from), endDate: day(to) });
const nights = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_unused, index) => day(from + index));

describe('POST /api/hotels/:id/rooms/:roomId/availability (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const define = (
    body: object,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie = moderatorCookie,
  ) =>
    http()
      .post(`/api/hotels/${String(hotel)}/rooms/${String(room)}/availability`)
      .set('Cookie', cookie)
      .send(body);

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const rows = (room: Types.ObjectId = roomId) =>
    connection
      .collection('room_availabilities')
      .find({ roomId: room })
      .sort({ localDate: 1 })
      .toArray();
  const storedDates = async (room: Types.ObjectId = roomId) =>
    (await rows(room)).map((row) => row.localDate as string);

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

  const insertRoom = async (hotel: Types.ObjectId, fields: Record<string, unknown> = {}) => {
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

  const insertNight = async (date: string, fields: Record<string, unknown> = {}) => {
    const now = new Date();
    await connection.collection('room_availabilities').insertOne({
      roomId,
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

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels', 'rooms', 'room_availabilities']) {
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
    roomId = await insertRoom(hotelId);
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('defining a range', () => {
    it('stores one available night per date, last date included', async () => {
      const res = await define(range(10, 12));

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(10),
        endDate: day(12),
        nightCount: 3,
        priceMinor: 9000,
        currency: 'USD',
      });

      const stored = await rows();
      expect(stored.map((row) => row.localDate)).toEqual(nights(10, 12));
      for (const row of stored) {
        expect(row).toEqual(
          expect.objectContaining({
            roomId,
            hotelId,
            status: 'AVAILABLE',
            priceMinor: 9000,
            currency: 'USD',
            bookingId: null,
            heldUntil: null,
            blockedReason: null,
          }),
        );
      }
    });

    it('uses the price and currency of the room', async () => {
      const room = await insertRoom(hotelId, { basePriceMinor: 25000, currency: 'EUR' });

      const res = await define(range(10, 10), room);

      expect(res.status).toBe(201);
      expect(res.body.priceMinor).toBe(25000);
      expect(res.body.currency).toBe('EUR');
    });

    it('accepts a single night', async () => {
      const res = await define(range(10, 10));

      expect(res.status).toBe(201);
      expect(res.body.nightCount).toBe(1);
      expect(await storedDates()).toEqual([day(10)]);
    });

    it('accepts adjacent ranges', async () => {
      expect((await define(range(10, 12))).status).toBe(201);

      const res = await define(range(13, 15));

      expect(res.status).toBe(201);
      expect(await storedDates()).toEqual(nights(10, 15));
    });

    it('accepts separate ranges on one room, in any order', async () => {
      expect((await define(range(20, 21))).status).toBe(201);

      const res = await define(range(10, 11));

      expect(res.status).toBe(201);
      expect(await storedDates()).toEqual([...nights(10, 11), ...nights(20, 21)]);
    });

    it('allows the same dates on two different rooms', async () => {
      const other = await insertRoom(hotelId);
      expect((await define(range(10, 12))).status).toBe(201);

      const res = await define(range(10, 12), other);

      expect(res.status).toBe(201);
      expect(await storedDates(other)).toEqual(nights(10, 12));
    });

    it('makes the room appear in the hotel details for those dates', async () => {
      const before = await http()
        .get(`/api/hotels/${hotelId.toString()}`)
        .query({ checkInDate: day(10), checkOutDate: day(13) });
      expect(before.body.availableRooms).toEqual([]);

      expect((await define(range(10, 12))).status).toBe(201);

      const after = await http()
        .get(`/api/hotels/${hotelId.toString()}`)
        .query({ checkInDate: day(10), checkOutDate: day(13) });
      expect(after.status).toBe(200);
      expect(after.body.availableRooms).toHaveLength(1);
      expect(after.body.availableRooms[0]).toEqual(
        expect.objectContaining({
          id: roomId.toString(),
          nightCount: 3,
          totalMinor: 27000,
        }),
      );
    });
  });

  describe('date limits', () => {
    it("uses today in the hotel's time zone as the earliest start", async () => {
      const zone = 'Pacific/Kiritimati';
      const hotel = await insertHotel({ timeZone: zone });
      const room = await insertRoom(hotel);
      await insertModerator('far.mod@example.com', hotel);
      const cookie = await loggedIn('far.mod@example.com');
      const today = localDate(zone);

      const accepted = await define({ startDate: today, endDate: today }, room, hotel, cookie);
      expect(accepted.status).toBe(201);

      const yesterday = shift(today, -1);
      const rejected = await define(
        { startDate: yesterday, endDate: yesterday },
        room,
        hotel,
        cookie,
      );
      expect(rejected.status).toBe(400);
      expect(rejected.body.code).toBe('VALIDATION_FAILED');
      expect(rejected.body.details.startDate.length).toBeGreaterThan(0);
    });

    it('rejects a range that starts in the past even if it ends in the future', async () => {
      const res = await define(range(-1, 5));

      expect(res.status).toBe(400);
      expect(res.body.details.startDate.length).toBeGreaterThan(0);
      expect(await rows()).toEqual([]);
    });

    it('accepts the longest allowed range', async () => {
      const res = await define(range(1, MAX_NIGHTS));

      expect(res.status).toBe(201);
      expect(res.body.nightCount).toBe(MAX_NIGHTS);
      expect(await rows()).toHaveLength(MAX_NIGHTS);
    });

    it('rejects a range one night too long', async () => {
      const res = await define(range(1, MAX_NIGHTS + 1));

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.endDate.length).toBeGreaterThan(0);
      expect(await rows()).toEqual([]);
    });
  });

  describe('non-overlapping ranges', () => {
    beforeEach(async () => {
      expect((await define(range(10, 14))).status).toBe(201);
    });

    it.each([
      ['identical', 10, 14],
      ['overlapping the start', 8, 10],
      ['overlapping the end', 14, 16],
      ['enclosing', 8, 16],
      ['enclosed', 11, 12],
      ['sharing a single night', 12, 12],
    ])('rejects a range %s, adding nothing', async (_label, from, to) => {
      const before = await rows();

      const res = await define(range(from, to));

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AVAILABILITY_OVERLAP');
      expect(res.body.details.startDate.length).toBeGreaterThan(0);
      expect(await rows()).toEqual(before);
    });

    it.each(['AVAILABLE', 'BLOCKED', 'HELD', 'BOOKED'])(
      'treats an existing %s night as an overlap and leaves it unchanged',
      async (status) => {
        await insertNight(day(30), { status });
        const before = await rows();

        const res = await define(range(29, 31));

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('AVAILABILITY_OVERLAP');
        expect(await rows()).toEqual(before);
      },
    );
  });

  describe('parallel requests', () => {
    it('creates exactly one range from identical requests', async () => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => define(range(10, 14))),
      );

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        201, 409, 409, 409, 409,
      ]);
      expect(await storedDates()).toEqual(nights(10, 14));
    });

    it('leaves no partial range behind from overlapping requests', async () => {
      const spans: [number, number][] = [
        [10, 14],
        [12, 16],
        [14, 18],
        [11, 13],
        [16, 20],
      ];

      const responses = await Promise.all(spans.map(([from, to]) => define(range(from, to))));

      const accepted = spans.filter((_span, index) => responses[index].status === 201);
      for (const res of responses) {
        expect([201, 409]).toContain(res.status);
      }
      const expected = accepted.flatMap(([from, to]) => nights(from, to)).sort();
      expect(await storedDates()).toEqual(expected);
    });
  });

  describe('authorization and ownership', () => {
    it('requires an authenticated session', async () => {
      const res = await http()
        .post(`/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`)
        .send(range(10, 12));

      expect(res.status).toBe(401);
      expect(await rows()).toEqual([]);
    });

    it.each([
      ['a traveler', 'TRAVELER'],
      ['an admin', 'ADMIN'],
    ])('forbids %s', async (_label, role) => {
      await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });

      const res = await define(
        range(10, 12),
        roomId,
        hotelId,
        await loggedIn('other@example.com'),
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await rows()).toEqual([]);
    });

    it('forbids an airline moderator even with the same provider id', async () => {
      await insertModerator('airline.mod@example.com', hotelId, 'AIRLINE');

      const res = await define(
        range(10, 12),
        roomId,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );

      expect(res.status).toBe(403);
      expect(await rows()).toEqual([]);
    });

    it("forbids a moderator from changing another hotel's room", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await define(range(10, 12), otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await rows(otherRoom)).toEqual([]);
    });

    it.each([
      ['an unknown hotel id', () => new Types.ObjectId().toString()],
      ['a malformed hotel id', () => 'not-an-id'],
    ])('gives a moderator 403 for %s', async (_label, hotel) => {
      const res = await define(range(10, 12), roomId, hotel());

      expect(res.status).toBe(403);
      expect(await rows()).toEqual([]);
    });
  });

  describe('not found', () => {
    it("returns 404 when the moderator's own hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await define(range(10, 12));

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await rows()).toEqual([]);
    });

    it.each([
      ['an unknown room', () => new Types.ObjectId().toString()],
      ['a malformed room id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, room) => {
      const res = await define(range(10, 12), room());

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it("returns 404 for a room that belongs to another hotel, using the moderator's hotel in the URL", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await define(range(10, 12), otherRoom);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await rows(otherRoom)).toEqual([]);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['soft-deleted', { status: 'INACTIVE', deletedAt: new Date() }],
    ])('returns 404 for a room that is %s', async (_label, fields) => {
      const room = await insertRoom(hotelId, fields);

      const res = await define(range(10, 12), room);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await rows(room)).toEqual([]);
    });
  });

  describe('validation', () => {
    it.each([
      ['startDate', { endDate: day(12) }],
      ['endDate', { startDate: day(10) }],
      ['startDate', { startDate: 'soon', endDate: day(12) }],
      ['startDate', { startDate: 20301201, endDate: day(12) }],
      ['startDate', { startDate: '2030-02-30', endDate: '2030-03-02' }],
      ['endDate', { startDate: day(10), endDate: '2030/12/01' }],
      ['endDate', { startDate: day(12), endDate: day(10) }],
    ])('rejects an invalid %s: %j', async (field, body) => {
      const res = await define(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
      expect(await rows()).toEqual([]);
    });

    it.each([
      ['priceMinor', 100],
      ['currency', 'EUR'],
      ['status', 'BLOCKED'],
      ['roomId', new Types.ObjectId().toString()],
    ])('rejects the extra field %s', async (field, value) => {
      const res = await define({ ...range(10, 12), [field]: value });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await rows()).toEqual([]);
    });
  });
});
