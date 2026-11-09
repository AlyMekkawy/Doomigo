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

describe('DELETE /api/hotels/:id/rooms/:roomId (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const del = (
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http().delete(
      `/api/hotels/${String(hotel)}/rooms/${String(room)}`,
    );
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const insertBooking = async (
    status: string,
    room: Types.ObjectId = roomId,
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId: new Types.ObjectId(),
      hotelId,
      rooms: [
        {
          roomId: room,
          roomNumber: '101',
          nights: [{ localDate: day(-30), priceMinor: BASE_PRICE }],
          subtotalMinor: BASE_PRICE,
        },
      ],
      status,
      bookingReference: status === 'CONFIRMED' ? 'ABC123' : null,
    });
    return _id;
  };
  const storedRoom = (id: Types.ObjectId = roomId) =>
    connection.collection('rooms').findOne({ _id: id });
  const storedNights = (room: Types.ObjectId = roomId) =>
    connection
      .collection('room_availabilities')
      .find({ roomId: room })
      .sort({ localDate: 1 })
      .toArray();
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

  describe('deleting a room that was never reserved (HTL-06)', () => {
    it('soft-deletes the room and returns 204', async () => {
      const res = await del();

      expect(res.status).toBe(204);
      expect(res.body).toEqual({});
      expect(await storedRoom()).toEqual(
        expect.objectContaining({
          status: 'INACTIVE',
          deletedAt: expect.any(Date),
        }),
      );
    });

    it('removes every availability row of the room and no other', async () => {
      const other = await insertRoom(hotelId);
      await insertNight(day(-2));
      await insertNight(day(1));
      await insertNight(day(2), { status: 'BLOCKED', blockedReason: 'x' });
      await insertNight(day(1), {}, other);

      await del();

      expect(await storedNights()).toEqual([]);
      expect(await storedNights(other)).toHaveLength(1);
      expect((await storedRoom(other))?.deletedAt).toBeNull();
    });

    it('also deletes a deactivated room that was never reserved', async () => {
      await connection
        .collection('rooms')
        .updateOne({ _id: roomId }, { $set: { status: 'INACTIVE' } });
      expect((await del()).status).toBe(204);
      expect((await storedRoom())?.deletedAt).toEqual(expect.any(Date));
    });

    it('is gone for every later call', async () => {
      await del();

      expect((await del()).status).toBe(404);
      const edit = await http()
        .patch(`/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}`)
        .set('Cookie', moderatorCookie)
        .send({ bedCount: 2 });
      expect(edit.status).toBe(404);
    });

    it('keeps the room number taken', async () => {
      const number = (await storedRoom())?.roomNumber as string;
      await del();

      const res = await http()
        .post(`/api/hotels/${hotelId.toString()}/rooms`)
        .set('Cookie', moderatorCookie)
        .send({
          roomNumber: number,
          roomType: 'DOUBLE',
          bedCount: 1,
          maxOccupancy: 2,
          basePriceMinor: 100,
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_NUMBER_TAKEN');
    });

    it('ignores bookings of other rooms', async () => {
      const other = await insertRoom(hotelId);
      await insertBooking('CONFIRMED', other);
      expect((await del()).status).toBe(204);
    });
  });

  describe('deletion is rejected once the room has been reserved', () => {
    it.each([
      ['PENDING_PAYMENT'],
      ['CONFIRMED'],
      ['CANCELLED'],
      ['EXPIRED'],
      ['COMPLETED'],
    ])(
      'rejects a room with a %s booking and deletes nothing',
      async (status) => {
        await insertNight(day(1));
        await insertBooking(status);

        const res = await del();

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_BEEN_RESERVED');
        expect(await storedRoom()).toEqual(
          expect.objectContaining({ status: 'ACTIVE', deletedAt: null }),
        );
        expect(await storedNights()).toHaveLength(1);
      },
    );

    it.each([['BOOKED'], ['HELD']])(
      'rejects a room with a %s night',
      async (status) => {
        await insertNight(day(1), {
          status,
          bookingId: new Types.ObjectId(),
          heldUntil: status === 'HELD' ? new Date(Date.now() + 600_000) : null,
        });

        const res = await del();

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_BEEN_RESERVED');
        expect((await storedRoom())?.deletedAt).toBeNull();
      },
    );

    it('rejects an available night that still points at a booking', async () => {
      await insertNight(day(1), { bookingId: new Types.ObjectId() });
      expect((await del()).status).toBe(409);
      expect(await storedNights()).toHaveLength(1);
    });

    it('rejects a deactivated room that was reserved', async () => {
      await connection
        .collection('rooms')
        .updateOne({ _id: roomId }, { $set: { status: 'INACTIVE' } });
      await insertBooking('COMPLETED');
      expect((await del()).status).toBe(409);
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await del(roomId, hotelId, null)).status).toBe(401);
      expect((await storedRoom())?.deletedAt).toBeNull();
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
        expect((await del(roomId, hotelId, await loggedIn(email))).status).toBe(
          403,
        );
      }
      expect((await storedRoom())?.deletedAt).toBeNull();
    });

    it("rejects a moderator for another hotel's room and deletes nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await del(otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom(otherRoom))?.deletedAt).toBeNull();
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await del();
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an unknown, malformed or foreign room', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreign = await insertRoom(otherHotel);
      expect((await del(new Types.ObjectId())).status).toBe(404);
      expect((await del('not-an-id')).status).toBe(404);
      expect((await del(foreign)).status).toBe(404);
      expect((await storedRoom(foreign))?.deletedAt).toBeNull();
    });
  });
});
