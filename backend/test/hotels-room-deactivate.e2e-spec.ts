import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MODERATOR_EMAIL = 'hotel.mod@example.com';
const HOTEL_ZONE = 'Africa/Cairo';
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

describe('PATCH /api/hotels/:id/rooms/:roomId deactivate (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const patch = (
    body: unknown,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .patch(`/api/hotels/${String(hotel)}/rooms/${String(room)}`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const deactivate = (room: unknown = roomId) =>
    patch({ status: 'INACTIVE' }, room);
  const reserve = (
    date: string,
    status: 'BOOKED' | 'HELD',
    room: Types.ObjectId = roomId,
  ) =>
    connection.collection('room_availabilities').updateOne(
      { roomId: room, localDate: date },
      {
        $set: {
          status,
          bookingId: new Types.ObjectId(),
          heldUntil: status === 'HELD' ? new Date(Date.now() + 600_000) : null,
        },
      },
    );
  const storedNights = async (room: Types.ObjectId = roomId) =>
    connection
      .collection('room_availabilities')
      .find({ roomId: room })
      .sort({ localDate: 1 })
      .toArray();
  const storedRoom = (id: Types.ObjectId = roomId) =>
    connection.collection('rooms').findOne({ _id: id });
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
      priceMinor: BASE_PRICE,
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
    hotelId = await insertHotel();
    roomId = await insertRoom(hotelId);
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('deactivating a room (HTL-06)', () => {
    it('deactivates a room that has no reservations', async () => {
      const res = await deactivate();

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({ id: roomId.toString(), status: 'INACTIVE' }),
      );
      expect(await storedRoom()).toEqual(
        expect.objectContaining({ status: 'INACTIVE', deletedAt: null }),
      );
    });

    it('keeps the availability rows of a deactivated room', async () => {
      await insertNight(day(1));
      await insertNight(day(2));
      await deactivate();
      expect(await storedNights()).toHaveLength(2);
    });

    it('leaves the other rooms of the hotel active', async () => {
      const other = await insertRoom(hotelId);
      await deactivate();
      expect((await storedRoom(other))?.status).toBe('ACTIVE');
    });

    it('excludes the room from the hotel search', async () => {
      await insertNight(day(1));
      await insertNight(day(2));
      const search = () =>
        http().get(
          `/api/hotels/${hotelId.toString()}?checkInDate=${day(1)}&checkOutDate=${day(3)}`,
        );
      expect((await search()).body.availableRooms.items).toHaveLength(1);

      await deactivate();

      expect((await search()).body.availableRooms.items).toEqual([]);
    });

    it('can no longer be edited, given availability or blocked', async () => {
      await deactivate();

      expect((await patch({ bedCount: 2 })).status).toBe(404);
      const define = await http()
        .post(
          `/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`,
        )
        .set('Cookie', moderatorCookie)
        .send(range(1, 2));
      expect(define.status).toBe(404);
      const block = await http()
        .patch(
          `/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`,
        )
        .set('Cookie', moderatorCookie)
        .send({ ...range(1, 2), status: 'BLOCKED' });
      expect(block.status).toBe(404);
    });

    it('cannot be deactivated twice', async () => {
      await deactivate();
      expect((await deactivate()).status).toBe(404);
    });

    it('is allowed when only past nights were reserved', async () => {
      await insertNight(day(-3));
      await reserve(day(-3), 'BOOKED');
      expect((await deactivate()).status).toBe(200);
    });

    it('is allowed when only blocked or available nights remain', async () => {
      await insertNight(day(1));
      await insertNight(day(2), { status: 'BLOCKED', blockedReason: 'x' });
      expect((await deactivate()).status).toBe(200);
    });
  });

  describe('deactivation is rejected when it overlaps a reservation', () => {
    it.each([['BOOKED' as const], ['HELD' as const]])(
      'rejects a room with a %s night from today onward and changes nothing',
      async (status) => {
        await insertNight(day(0));
        await insertNight(day(5));
        await reserve(day(5), status);

        const res = await deactivate();

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
        expect(res.body.message).toContain(day(5));
        expect((await storedRoom())?.status).toBe('ACTIVE');
        expect(await storedNights()).toHaveLength(2);
      },
    );

    it('counts a reservation tonight', async () => {
      await insertNight(day(0));
      await reserve(day(0), 'BOOKED');
      expect((await deactivate()).status).toBe(409);
    });

    it("ignores another room's reservations", async () => {
      const other = await insertRoom(hotelId);
      await insertNight(day(3), {}, other);
      await reserve(day(3), 'BOOKED', other);
      expect((await deactivate()).status).toBe(200);
    });
  });

  describe('validation', () => {
    it.each([
      ['ACTIVE', { status: 'ACTIVE' }],
      ['an unknown status', { status: 'DELETED' }],
      ['a lowercase status', { status: 'inactive' }],
      ['a numeric status', { status: 0 }],
      ['null status', { status: null }],
      ['status with another field', { status: 'INACTIVE', bedCount: 3 }],
    ])('rejects %s and changes nothing', async (_name, body) => {
      const res = await patch(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedRoom()).toEqual(
        expect.objectContaining({ status: 'ACTIVE', bedCount: 1 }),
      );
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect(
        (await patch({ status: 'INACTIVE' }, roomId, hotelId, null)).status,
      ).toBe(401);
      expect((await storedRoom())?.status).toBe('ACTIVE');
    });

    it('rejects a traveler, an admin and an airline moderator', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      await insertUser(connection, {
        email: 'admin@example.com',
        password: PASSWORD,
        role: 'ADMIN',
      });
      await insertModerator(
        'airline.mod@example.com',
        new Types.ObjectId(),
        'AIRLINE',
      );
      for (const email of [
        'traveler@example.com',
        'admin@example.com',
        'airline.mod@example.com',
      ]) {
        expect(
          (
            await patch(
              { status: 'INACTIVE' },
              roomId,
              hotelId,
              await loggedIn(email),
            )
          ).status,
        ).toBe(403);
      }
      expect((await storedRoom())?.status).toBe('ACTIVE');
    });

    it("rejects a moderator for another hotel's room and changes nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await patch({ status: 'INACTIVE' }, otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom(otherRoom))?.status).toBe('ACTIVE');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      expect((await deactivate()).status).toBe(404);
    });

    it('returns 404 for an unknown, malformed or foreign room', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreign = await insertRoom(otherHotel);
      expect((await deactivate(new Types.ObjectId())).status).toBe(404);
      expect((await deactivate('not-an-id')).status).toBe(404);
      expect((await deactivate(foreign)).status).toBe(404);
      expect((await storedRoom(foreign))?.status).toBe('ACTIVE');
    });

    it('returns 404 for a deleted room', async () => {
      const gone = await insertRoom(hotelId, {
        status: 'INACTIVE',
        deletedAt: new Date(),
      });
      expect((await deactivate(gone)).status).toBe(404);
    });
  });
});
