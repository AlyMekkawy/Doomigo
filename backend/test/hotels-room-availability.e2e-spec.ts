import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';
const MAX_NIGHTS = 366;
const BASE_PRICE = 9000;

const localToday = (timeZone: string) =>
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

const day = (offset: number) => shift(localToday(HOTEL_ZONE), offset);
const range = (from: number, to: number) => ({
  startDate: day(from),
  endDate: day(to),
});
const dates = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_unused, index) => day(from + index));

describe('POST /api/hotels/:id/rooms/:roomId/availability (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const define = (
    body: unknown,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .post(`/api/hotels/${String(hotel)}/rooms/${String(room)}/availability`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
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
      basePriceMinor: BASE_PRICE,
      currency: 'USD',
      status: 'ACTIVE',
      deletedAt: null,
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
    ]) {
      await connection.collection(name).deleteMany({});
    }
    hotelId = await insertHotel();
    roomId = await insertRoom(hotelId);
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('defining a range (HTL-04)', () => {
    it('makes every night bookable, end date included, at the room price', async () => {
      const res = await define(range(10, 12));

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(10),
        endDate: day(12),
        nightCount: 3,
        priceMinor: BASE_PRICE,
        currency: 'USD',
      });

      const stored = await rows();
      expect(stored.map((row) => row.localDate)).toEqual(dates(10, 12));
      for (const row of stored) {
        expect(row).toEqual(
          expect.objectContaining({
            roomId,
            hotelId,
            status: 'AVAILABLE',
            priceMinor: BASE_PRICE,
            currency: 'USD',
            bookingId: null,
            heldUntil: null,
            blockedReason: null,
          }),
        );
      }
    });

    it('accepts a single night', async () => {
      const res = await define(range(5, 5));
      expect(res.status).toBe(201);
      expect(res.body.nightCount).toBe(1);
      expect(await storedDates()).toEqual([day(5)]);
    });

    it("accepts a range starting today in the hotel's time zone", async () => {
      expect((await define(range(0, 1))).status).toBe(201);
    });

    it('accepts the longest range', async () => {
      const res = await define(range(1, MAX_NIGHTS));
      expect(res.status).toBe(201);
      expect(res.body.nightCount).toBe(MAX_NIGHTS);
      expect(await storedDates()).toHaveLength(MAX_NIGHTS);
    });

    it('rejects a range one night too long and stores nothing', async () => {
      const res = await define(range(1, MAX_NIGHTS + 1));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedDates()).toEqual([]);
    });

    it('prices the nights with the room price at the time of the request', async () => {
      await connection
        .collection('rooms')
        .updateOne({ _id: roomId }, { $set: { basePriceMinor: 15000 } });
      const res = await define(range(1, 2));
      expect(res.body.priceMinor).toBe(15000);
      expect((await rows()).every((row) => row.priceMinor === 15000)).toBe(
        true,
      );
    });

    it('allows several separate ranges on one room', async () => {
      expect((await define(range(1, 3))).status).toBe(201);
      expect((await define(range(10, 12))).status).toBe(201);
      expect(await storedDates()).toEqual([...dates(1, 3), ...dates(10, 12)]);
    });

    it('allows a range that starts the day after another ends', async () => {
      expect((await define(range(1, 3))).status).toBe(201);
      expect((await define(range(4, 6))).status).toBe(201);
      expect(await storedDates()).toEqual(dates(1, 6));
    });

    it('allows the same dates on another room of the hotel', async () => {
      const other = await insertRoom(hotelId);
      expect((await define(range(1, 3))).status).toBe(201);
      expect((await define(range(1, 3), other)).status).toBe(201);
      expect(await storedDates(other)).toEqual(dates(1, 3));
    });
  });

  describe('non-overlapping ranges', () => {
    beforeEach(async () => {
      expect((await define(range(10, 14))).status).toBe(201);
    });

    it.each([
      ['identical', 10, 14],
      ['partly before', 8, 10],
      ['partly after', 14, 16],
      ['inside', 11, 12],
      ['around', 5, 20],
      ['sharing the first night', 7, 10],
      ['sharing the last night', 14, 18],
    ])(
      'rejects a range %s the existing one and adds nothing',
      async (_name, from, to) => {
        const res = await define(range(from, to));

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('AVAILABILITY_OVERLAP');
        expect(await storedDates()).toEqual(dates(10, 14));
      },
    );

    it('rejects a range overlapping a blocked or booked night', async () => {
      await connection
        .collection('room_availabilities')
        .updateOne(
          { roomId, localDate: day(12) },
          { $set: { status: 'BOOKED', bookingId: new Types.ObjectId() } },
        );
      await connection
        .collection('room_availabilities')
        .updateOne(
          { roomId, localDate: day(13) },
          { $set: { status: 'BLOCKED', blockedReason: 'x' } },
        );

      expect((await define(range(12, 13))).status).toBe(409);
      expect((await define(range(13, 13))).status).toBe(409);
      expect(await storedDates()).toEqual(dates(10, 14));
    });

    it('creates exactly one range when the same one is defined in parallel', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () => define(range(30, 40))),
      );

      expect(results.filter((res) => res.status === 201)).toHaveLength(1);
      expect(results.filter((res) => res.status === 409)).toHaveLength(4);
      expect(await storedDates()).toEqual([...dates(10, 14), ...dates(30, 40)]);
    });

    it('leaves no partial range when overlapping ranges race', async () => {
      const results = await Promise.all([
        define(range(50, 60)),
        define(range(55, 65)),
        define(range(58, 62)),
      ]);

      const created = results.filter((res) => res.status === 201);
      // Overlapping requests may all lose the race, but never leave a partial range.
      expect(created.length).toBeLessThanOrEqual(1);
      expect(results.every((res) => [201, 409].includes(res.status))).toBe(
        true,
      );
      const nights = created.reduce(
        (total, res) => total + (res.body as { nightCount: number }).nightCount,
        0,
      );
      expect(
        (await storedDates()).filter((date) => date >= day(50)),
      ).toHaveLength(nights);
    });
  });

  describe('validation', () => {
    it.each([
      ['missing startDate', { endDate: day(3) }],
      ['missing endDate', { startDate: day(3) }],
      ['empty body', {}],
      [
        'malformed startDate',
        { startDate: '01/12/2030', endDate: '2030-12-02' },
      ],
      ['impossible date', { startDate: '2030-02-30', endDate: '2030-03-02' }],
      [
        'date with a time',
        { startDate: `${day(3)}T10:00:00Z`, endDate: day(4) },
      ],
      ['numeric date', { startDate: 20301201, endDate: 20301202 }],
      ['null date', { startDate: null, endDate: day(4) }],
      ['endDate before startDate', { startDate: day(5), endDate: day(4) }],
      ['startDate yesterday', { startDate: day(-1), endDate: day(2) }],
      ['range entirely in the past', { startDate: day(-10), endDate: day(-5) }],
      ['unknown field', { ...range(1, 2), price: 1 }],
    ])('rejects %s and stores nothing', async (_name, body) => {
      const res = await define(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedDates()).toEqual([]);
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await define(range(1, 2), roomId, hotelId, null)).status).toBe(
        401,
      );
      expect(await storedDates()).toEqual([]);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await define(
        range(1, 2),
        roomId,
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
      const res = await define(
        range(1, 2),
        roomId,
        hotelId,
        await loggedIn('admin@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it('rejects an airline moderator', async () => {
      await insertModerator(
        'airline.mod@example.com',
        new Types.ObjectId(),
        'AIRLINE',
      );
      const res = await define(
        range(1, 2),
        roomId,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it("rejects a moderator for another hotel's room and stores nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await define(range(1, 2), otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedDates(otherRoom)).toEqual([]);
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await define(range(1, 2));
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for a room that does not exist', async () => {
      const res = await define(range(1, 2), new Types.ObjectId());
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for a malformed room id', async () => {
      expect((await define(range(1, 2), 'not-an-id')).status).toBe(404);
    });

    it('returns 404 for a room that belongs to another hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreignRoom = await insertRoom(otherHotel);

      const res = await define(range(1, 2), foreignRoom);

      expect(res.status).toBe(404);
      expect(await storedDates(foreignRoom)).toEqual([]);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['deleted', { deletedAt: new Date() }],
    ])('returns 404 for an %s room', async (_name, fields) => {
      const gone = await insertRoom(hotelId, fields);

      const res = await define(range(1, 2), gone);

      expect(res.status).toBe(404);
      expect(await storedDates(gone)).toEqual([]);
    });
  });
});
