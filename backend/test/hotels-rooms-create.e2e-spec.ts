import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);
const NOT_AN_IMAGE = Buffer.from('<html><script>alert(1)</script></html>');

const validRoom = {
  roomNumber: '101',
  roomType: 'DOUBLE',
  bedCount: 2,
  maxOccupancy: 3,
  basePriceMinor: 12000,
};

describe('POST /api/hotels/:id/rooms (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const addRoom = (
    body: unknown,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .post(`/api/hotels/${String(hotel)}/rooms`)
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

  const storedRooms = (hotel: Types.ObjectId = hotelId) =>
    connection.collection('rooms').find({ hotelId: hotel }).toArray();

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
    await connection
      .collection('rooms')
      .createIndex({ hotelId: 1, roomNumber: 1 }, { unique: true });
  });

  beforeEach(async () => {
    for (const name of ['users', 'auth_sessions', 'hotels', 'rooms']) {
      await connection.collection(name).deleteMany({});
    }
    hotelId = await insertHotel();
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('adding a room (HTL-03)', () => {
    it('creates an active room in the booking currency and returns it', async () => {
      const res = await addRoom(validRoom);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        hotelId: hotelId.toString(),
        roomNumber: '101',
        roomType: 'DOUBLE',
        bedCount: 2,
        maxOccupancy: 3,
        basePriceMinor: 12000,
        currency: 'USD',
        images: [],
        status: 'ACTIVE',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });

      const rooms = await storedRooms();
      expect(rooms).toHaveLength(1);
      expect(rooms[0]).toEqual(
        expect.objectContaining({
          _id: new Types.ObjectId(res.body.id as string),
          roomNumber: '101',
          roomType: 'DOUBLE',
          bedCount: 2,
          maxOccupancy: 3,
          basePriceMinor: 12000,
          currency: 'USD',
          status: 'ACTIVE',
          deletedAt: null,
        }),
      );
    });

    it('accepts a room name as the room number', async () => {
      const res = await addRoom({ ...validRoom, roomNumber: 'Penthouse A' });
      expect(res.status).toBe(201);
      expect(res.body.roomNumber).toBe('Penthouse A');
    });

    it('trims the room number and type', async () => {
      const res = await addRoom({
        ...validRoom,
        roomNumber: '  102  ',
        roomType: '  SUITE ',
      });

      expect(res.status).toBe(201);
      expect(res.body.roomNumber).toBe('102');
      expect(res.body.roomType).toBe('SUITE');
    });

    it('accepts the minimum values: 1 bed, occupancy 1, price 1', async () => {
      const res = await addRoom({
        ...validRoom,
        bedCount: 1,
        maxOccupancy: 1,
        basePriceMinor: 1,
      });
      expect(res.status).toBe(201);
    });

    it('lets one hotel hold many rooms with different numbers', async () => {
      expect((await addRoom(validRoom)).status).toBe(201);
      expect((await addRoom({ ...validRoom, roomNumber: '102' })).status).toBe(
        201,
      );
      expect(await storedRooms()).toHaveLength(2);
    });

    // GEN-08: the page sends the room as multipart so it can carry photos; every field is a string.
    const addRoomMultipart = (photo: Buffer) => {
      let req = http()
        .post(`/api/hotels/${String(hotelId)}/rooms`)
        .set('Cookie', moderatorCookie);
      for (const [key, value] of Object.entries(validRoom)) {
        req = req.field(key, String(value));
      }
      return req.attach('photos', photo, {
        filename: 'room.png',
        contentType: 'image/png',
      });
    };

    it('accepts multipart fields with a photo and returns it (GEN-08)', async () => {
      const res = await addRoomMultipart(PNG);

      expect(res.status).toBe(201);
      expect(res.body).toEqual(
        expect.objectContaining({
          bedCount: 2,
          maxOccupancy: 3,
          basePriceMinor: 12000,
        }),
      );
      expect(res.body.images).toEqual([
        expect.objectContaining({
          mimeType: 'image/png',
          sizeBytes: PNG.length,
        }),
      ]);
      expect(res.body.images[0]).not.toHaveProperty('storageKey');
      const rooms = await storedRooms();
      expect(rooms[0].images).toHaveLength(1);
    });

    it('rejects a photo whose bytes are not an image and stores nothing', async () => {
      const res = await addRoomMultipart(NOT_AN_IMAGE);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.photos).toHaveLength(1);
      expect(await storedRooms()).toHaveLength(0);
    });

    it('rejects a client-sent currency', async () => {
      const res = await addRoom({ ...validRoom, currency: 'EUR' });
      // unknown fields are rejected rather than silently trusted
      expect(res.status).toBe(400);
      expect(await storedRooms()).toHaveLength(0);
    });
  });

  describe('room number uniqueness', () => {
    it('rejects a duplicate number in the same hotel and keeps the first room', async () => {
      await addRoom(validRoom);

      const res = await addRoom({
        ...validRoom,
        roomType: 'SUITE',
        basePriceMinor: 99999,
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_NUMBER_TAKEN');
      const rooms = await storedRooms();
      expect(rooms).toHaveLength(1);
      expect(rooms[0].roomType).toBe('DOUBLE');
    });

    it('treats the number with surrounding spaces as the same room', async () => {
      await addRoom(validRoom);
      const res = await addRoom({ ...validRoom, roomNumber: ' 101 ' });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_NUMBER_TAKEN');
    });

    it('allows the same number in a different hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      await insertModerator('other.mod@example.com', otherHotel);
      const otherCookie = await loggedIn('other.mod@example.com');

      expect((await addRoom(validRoom)).status).toBe(201);
      expect((await addRoom(validRoom, otherHotel, otherCookie)).status).toBe(
        201,
      );
    });

    it('creates only one room when the same number is added in parallel', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () => addRoom(validRoom)),
      );

      expect(results.filter((res) => res.status === 201)).toHaveLength(1);
      expect(results.filter((res) => res.status === 409)).toHaveLength(4);
      expect(await storedRooms()).toHaveLength(1);
    });
  });

  describe('validation', () => {
    const without = (field: string) => {
      const { [field]: _omitted, ...rest } = validRoom as Record<
        string,
        unknown
      >;
      return rest;
    };

    it.each([
      ['missing roomNumber', without('roomNumber')],
      ['missing roomType', without('roomType')],
      ['missing bedCount', without('bedCount')],
      ['missing maxOccupancy', without('maxOccupancy')],
      ['missing basePriceMinor', without('basePriceMinor')],
      ['empty body', {}],
      ['blank roomNumber', { ...validRoom, roomNumber: '   ' }],
      ['blank roomType', { ...validRoom, roomType: '' }],
      ['numeric roomNumber', { ...validRoom, roomNumber: 101 }],
      ['zero beds', { ...validRoom, bedCount: 0 }],
      ['negative beds', { ...validRoom, bedCount: -1 }],
      ['fractional beds', { ...validRoom, bedCount: 1.5 }],
      ['string beds', { ...validRoom, bedCount: 'two' }],
      ['zero occupancy', { ...validRoom, maxOccupancy: 0 }],
      ['negative occupancy', { ...validRoom, maxOccupancy: -2 }],
      ['fractional occupancy', { ...validRoom, maxOccupancy: 2.5 }],
      ['null occupancy', { ...validRoom, maxOccupancy: null }],
      ['zero price', { ...validRoom, basePriceMinor: 0 }],
      ['negative price', { ...validRoom, basePriceMinor: -100 }],
      ['fractional price', { ...validRoom, basePriceMinor: 99.5 }],
      ['string price', { ...validRoom, basePriceMinor: 'free' }],
      ['unknown field', { ...validRoom, status: 'INACTIVE' }],
    ])('rejects %s and stores nothing', async (_name, body) => {
      const res = await addRoom(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedRooms()).toHaveLength(0);
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await addRoom(validRoom, hotelId, null)).status).toBe(401);
      expect(await storedRooms()).toHaveLength(0);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await addRoom(
        validRoom,
        hotelId,
        await loggedIn('traveler@example.com'),
      );
      expect(res.status).toBe(403);
      expect(await storedRooms()).toHaveLength(0);
    });

    it('rejects an admin', async () => {
      await insertUser(connection, {
        email: 'admin@example.com',
        password: PASSWORD,
        role: 'ADMIN',
      });
      const res = await addRoom(
        validRoom,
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
      const res = await addRoom(
        validRoom,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it('rejects a moderator assigned to a different hotel and stores nothing', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });

      const res = await addRoom(validRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedRooms(otherHotel)).toHaveLength(0);
      expect(await storedRooms()).toHaveLength(0);
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await addRoom(validRoom);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await storedRooms()).toHaveLength(0);
    });
  });
});
