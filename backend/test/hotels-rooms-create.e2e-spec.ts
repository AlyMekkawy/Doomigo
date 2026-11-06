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

const VALID_ROOM = {
  roomNumber: '101',
  roomType: 'DOUBLE',
  bedCount: 2,
  maxOccupancy: 2,
  basePriceMinor: 9000,
};

const futureDate = (days: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

describe('POST /api/hotels/:id/rooms (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const addRoom = (id: unknown, body: object, cookie = moderatorCookie) =>
    http().post(`/api/hotels/${String(id)}/rooms`).set('Cookie', cookie).send(body);

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const roomCount = () => connection.collection('rooms').countDocuments();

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
      timeZone: 'Africa/Cairo',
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
      timeZone: 'Africa/Cairo',
    });

    hotelId = await insertHotel();
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('successful creation', () => {
    it('lets the moderator add a room to their hotel', async () => {
      const res = await addRoom(hotelId, VALID_ROOM);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        hotelId: hotelId.toString(),
        roomNumber: '101',
        roomType: 'DOUBLE',
        bedCount: 2,
        maxOccupancy: 2,
        basePriceMinor: 9000,
        currency: 'USD',
        status: 'ACTIVE',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });

      const stored = await connection
        .collection('rooms')
        .findOne({ _id: new Types.ObjectId(res.body.id as string) });
      expect(stored).toEqual(
        expect.objectContaining({
          hotelId,
          roomNumber: '101',
          roomType: 'DOUBLE',
          bedCount: 2,
          maxOccupancy: 2,
          basePriceMinor: 9000,
          currency: 'USD',
          status: 'ACTIVE',
          deletedAt: null,
        }),
      );
    });

    it('accepts a room name instead of a number and trims text', async () => {
      const res = await addRoom(hotelId, {
        ...VALID_ROOM,
        roomNumber: '  Garden Suite  ',
        roomType: '  SUITE ',
      });

      expect(res.status).toBe(201);
      expect(res.body.roomNumber).toBe('Garden Suite');
      expect(res.body.roomType).toBe('SUITE');
    });

    it('accepts the smallest allowed values', async () => {
      const res = await addRoom(hotelId, {
        ...VALID_ROOM,
        bedCount: 1,
        maxOccupancy: 1,
        basePriceMinor: 1,
      });

      expect(res.status).toBe(201);
    });

    it('shows the new room, with its bed count, on the hotel details', async () => {
      const created = await addRoom(hotelId, VALID_ROOM);
      expect(created.status).toBe(201);
      const checkInDate = futureDate(10);
      await connection.collection('room_availabilities').insertOne({
        roomId: new Types.ObjectId(created.body.id as string),
        hotelId,
        localDate: checkInDate,
        status: 'AVAILABLE',
        priceMinor: 9000,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: null,
      });

      const res = await http()
        .get(`/api/hotels/${hotelId.toString()}`)
        .query({ checkInDate, checkOutDate: futureDate(11) });

      expect(res.status).toBe(200);
      expect(res.body.availableRooms).toHaveLength(1);
      expect(res.body.availableRooms[0]).toEqual(
        expect.objectContaining({ id: created.body.id, roomNumber: '101', bedCount: 2 }),
      );
    });
  });

  describe('room number uniqueness', () => {
    it('rejects a room number already used in the hotel', async () => {
      expect((await addRoom(hotelId, VALID_ROOM)).status).toBe(201);

      const res = await addRoom(hotelId, { ...VALID_ROOM, roomType: 'SUITE' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_NUMBER_TAKEN');
      expect(res.body.details.roomNumber.length).toBeGreaterThan(0);
      expect(await roomCount()).toBe(1);
    });

    it('treats a number differing only by surrounding spaces as a duplicate', async () => {
      expect((await addRoom(hotelId, VALID_ROOM)).status).toBe(201);

      const res = await addRoom(hotelId, { ...VALID_ROOM, roomNumber: ' 101 ' });

      expect(res.status).toBe(409);
      expect(await roomCount()).toBe(1);
    });

    it('allows the same room number in a different hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other Hotel' });
      await insertModerator('other.mod@example.com', otherHotel);
      const otherCookie = await loggedIn('other.mod@example.com');
      expect((await addRoom(hotelId, VALID_ROOM)).status).toBe(201);

      const res = await addRoom(otherHotel, VALID_ROOM, otherCookie);

      expect(res.status).toBe(201);
      expect(await roomCount()).toBe(2);
    });

    it('creates exactly one room when the same number is sent in parallel', async () => {
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => addRoom(hotelId, VALID_ROOM)),
      );

      const statuses = responses.map((res) => res.status).sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
      expect(await roomCount()).toBe(1);
    });
  });

  describe('authorization and ownership', () => {
    it('requires an authenticated session', async () => {
      const res = await http().post(`/api/hotels/${hotelId.toString()}/rooms`).send(VALID_ROOM);

      expect(res.status).toBe(401);
      expect(await roomCount()).toBe(0);
    });

    it.each([
      ['a traveler', 'TRAVELER'],
      ['an admin', 'ADMIN'],
    ])('forbids %s from adding a room', async (_label, role) => {
      await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });

      const res = await addRoom(hotelId, VALID_ROOM, await loggedIn('other@example.com'));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await roomCount()).toBe(0);
    });

    it('forbids an airline moderator even with the same provider id', async () => {
      await insertModerator('airline.mod@example.com', hotelId, 'AIRLINE');

      const res = await addRoom(hotelId, VALID_ROOM, await loggedIn('airline.mod@example.com'));

      expect(res.status).toBe(403);
      expect(await roomCount()).toBe(0);
    });

    it("forbids a hotel moderator from adding a room to another moderator's hotel", async () => {
      const otherHotel = await insertHotel({ name: 'Other Hotel' });

      const res = await addRoom(otherHotel, VALID_ROOM);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await roomCount()).toBe(0);
    });

    it.each([
      ['an unknown hotel id', () => new Types.ObjectId().toString()],
      ['a malformed hotel id', () => 'not-an-id'],
    ])('gives a moderator 403 for %s, revealing nothing', async (_label, id) => {
      const res = await addRoom(id(), VALID_ROOM);

      expect(res.status).toBe(403);
      expect(await roomCount()).toBe(0);
    });

    it("returns 404 when the moderator's own hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await addRoom(hotelId, VALID_ROOM);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await roomCount()).toBe(0);
    });
  });

  describe('validation', () => {
    it.each([
      ['roomNumber', { roomNumber: undefined }],
      ['roomNumber', { roomNumber: '   ' }],
      ['roomNumber', { roomNumber: 101 }],
      ['roomNumber', { roomNumber: { $ne: null } }],
      ['roomType', { roomType: undefined }],
      ['roomType', { roomType: '' }],
      ['roomType', { roomType: 5 }],
      ['bedCount', { bedCount: undefined }],
      ['bedCount', { bedCount: 0 }],
      ['bedCount', { bedCount: -1 }],
      ['bedCount', { bedCount: 1.5 }],
      ['bedCount', { bedCount: 'two' }],
      ['maxOccupancy', { maxOccupancy: undefined }],
      ['maxOccupancy', { maxOccupancy: 0 }],
      ['maxOccupancy', { maxOccupancy: -2 }],
      ['maxOccupancy', { maxOccupancy: 2.5 }],
      ['maxOccupancy', { maxOccupancy: '2' }],
      ['basePriceMinor', { basePriceMinor: undefined }],
      ['basePriceMinor', { basePriceMinor: 0 }],
      ['basePriceMinor', { basePriceMinor: -100 }],
      ['basePriceMinor', { basePriceMinor: 99.5 }],
      ['basePriceMinor', { basePriceMinor: '9000' }],
    ])('rejects an invalid %s: %j', async (field, override) => {
      const res = await addRoom(hotelId, { ...VALID_ROOM, ...override });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
      expect(await roomCount()).toBe(0);
    });

    it.each([
      ['currency', 'EUR'],
      ['status', 'INACTIVE'],
      ['hotelId', new Types.ObjectId().toString()],
      ['deletedAt', null],
    ])('rejects the server-controlled field %s', async (field, value) => {
      const res = await addRoom(hotelId, { ...VALID_ROOM, [field]: value });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await roomCount()).toBe(0);
    });
  });
});
