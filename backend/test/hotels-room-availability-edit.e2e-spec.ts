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
const MAX_NIGHTS = 366;

describe('PATCH /api/hotels/:id/rooms/:roomId/availability (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const edit = (
    body: unknown,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .patch(`/api/hotels/${String(hotel)}/rooms/${String(room)}/availability`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const remove = (from: number, to: number, room: unknown = roomId) =>
    edit({ ...range(from, to), remove: true }, room);
  const reprice = (from: number, to: number, priceMinor: number) =>
    edit({ ...range(from, to), priceMinor });
  const storedDates = async (room: Types.ObjectId = roomId) =>
    (
      await connection
        .collection('room_availabilities')
        .find({ roomId: room })
        .sort({ localDate: 1 })
        .toArray()
    ).map((row) => row.localDate as string);
  const nightDates = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_unused, index) =>
      day(from + index),
    );
  const reserve = (date: string, status: 'BOOKED' | 'HELD') =>
    connection.collection('room_availabilities').updateOne(
      { roomId, localDate: date },
      {
        $set: {
          status,
          bookingId: new Types.ObjectId(),
          heldUntil: status === 'HELD' ? new Date(Date.now() + 600_000) : null,
        },
      },
    );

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

  const priceOf = async (date: string, room: Types.ObjectId = roomId) =>
    (
      await connection
        .collection('room_availabilities')
        .findOne({ roomId: room, localDate: date })
    )?.priceMinor as number | undefined;
  const storedRoom = (id: Types.ObjectId = roomId) =>
    connection.collection('rooms').findOne({ _id: id });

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

  describe('removing availability (HTL-05)', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 10; offset++)
        await insertNight(day(offset));
    });

    it('removes the nights in the range, both ends included', async () => {
      const res = await remove(3, 6);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(3),
        endDate: day(6),
        removedNights: 4,
        repricedNights: 0,
      });
      expect(await storedDates()).toEqual([
        ...nightDates(1, 2),
        ...nightDates(7, 10),
      ]);
    });

    it('removes blocked nights too', async () => {
      await connection
        .collection('room_availabilities')
        .updateOne(
          { roomId, localDate: day(4) },
          { $set: { status: 'BLOCKED', blockedReason: 'x' } },
        );

      const res = await remove(3, 5);

      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(3);
      expect(await storedDates()).not.toContain(day(4));
    });

    it('accepts a single day, starting today', async () => {
      await insertNight(day(0));
      const res = await remove(0, 0);
      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(1);
    });

    it('ignores dates that have no availability', async () => {
      const res = await remove(8, 20);
      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(3);
    });

    it('succeeds with zero nights when the range has no availability', async () => {
      const res = await remove(30, 32);
      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(0);
      expect(await storedDates()).toEqual(nightDates(1, 10));
    });

    it("leaves other rooms' nights alone", async () => {
      const other = await insertRoom(hotelId);
      await insertNight(day(3), {}, other);

      await remove(1, 10);

      expect(await storedDates(other)).toEqual([day(3)]);
    });

    it('lets the removed dates be defined again', async () => {
      await remove(3, 4);
      const res = await http()
        .post(
          `/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`,
        )
        .set('Cookie', moderatorCookie)
        .send(range(3, 4));
      expect(res.status).toBe(201);
    });
  });

  describe('availability with reservations cannot be removed', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 10; offset++)
        await insertNight(day(offset));
    });

    it.each([['BOOKED' as const], ['HELD' as const]])(
      'rejects a range containing a %s night and removes nothing',
      async (status) => {
        await reserve(day(5), status);

        const res = await remove(3, 8);

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
        expect(res.body.message).toContain(day(5));
        expect(await storedDates()).toEqual(nightDates(1, 10));
      },
    );

    it('lists every reserved date in the range', async () => {
      await reserve(day(4), 'BOOKED');
      await reserve(day(7), 'HELD');

      const res = await remove(1, 10);

      expect(res.status).toBe(409);
      expect(res.body.message).toContain(day(4));
      expect(res.body.message).toContain(day(7));
    });

    it('rejects a range touching a reserved night on either end', async () => {
      await reserve(day(3), 'BOOKED');
      expect((await remove(3, 5)).status).toBe(409);
      expect((await remove(1, 3)).status).toBe(409);
    });

    it('does not mind reservations just outside the range', async () => {
      await reserve(day(2), 'BOOKED');
      await reserve(day(9), 'HELD');

      const res = await remove(3, 8);

      expect(res.status).toBe(200);
      expect(await storedDates()).toEqual([day(1), day(2), day(9), day(10)]);
    });

    it('never removes a reserved night when a hold races the removal', async () => {
      const results = await Promise.all([
        remove(3, 8),
        reserve(day(5), 'HELD'),
        reserve(day(6), 'BOOKED'),
      ]);

      expect([200, 409]).toContain(results[0].status);
      const left = await storedDates();
      expect(left).toContain(day(5));
      expect(left).toContain(day(6));
    });
  });

  describe('repricing availability (HTL-05)', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 6; offset++)
        await insertNight(day(offset));
    });

    it('sets the price on the nights in the range, both ends included', async () => {
      const res = await reprice(2, 4, 15000);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(2),
        endDate: day(4),
        removedNights: 0,
        repricedNights: 3,
      });
      expect(await priceOf(day(1))).toBe(BASE_PRICE);
      expect(await priceOf(day(2))).toBe(15000);
      expect(await priceOf(day(4))).toBe(15000);
      expect(await priceOf(day(5))).toBe(BASE_PRICE);
    });

    it('reprices blocked nights and keeps them blocked', async () => {
      await connection
        .collection('room_availabilities')
        .updateOne(
          { roomId, localDate: day(3) },
          { $set: { status: 'BLOCKED', blockedReason: 'x' } },
        );

      await reprice(2, 4, 15000);

      expect(
        await connection
          .collection('room_availabilities')
          .findOne({ roomId, localDate: day(3) }),
      ).toEqual(
        expect.objectContaining({
          status: 'BLOCKED',
          blockedReason: 'x',
          priceMinor: 15000,
        }),
      );
    });

    it('leaves reserved nights at their price without failing', async () => {
      await reserve(day(3), 'BOOKED');
      await reserve(day(4), 'HELD');
      await connection
        .collection('room_availabilities')
        .updateMany(
          { roomId, localDate: { $in: [day(3), day(4)] } },
          { $set: { priceMinor: 7000 } },
        );

      const res = await reprice(2, 5, 15000);

      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(2);
      expect(await priceOf(day(3))).toBe(7000);
      expect(await priceOf(day(4))).toBe(7000);
      expect(await priceOf(day(2))).toBe(15000);
      expect(await priceOf(day(5))).toBe(15000);
    });

    it('does not change the room base price or remove any night', async () => {
      await reprice(1, 6, 15000);
      expect((await storedRoom())?.basePriceMinor).toBe(BASE_PRICE);
      expect(await storedDates()).toEqual(nightDates(1, 6));
    });

    it('ignores dates that have no availability', async () => {
      const res = await reprice(5, 20, 15000);
      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(2);
    });

    it("leaves other rooms' prices alone", async () => {
      const other = await insertRoom(hotelId);
      await insertNight(day(2), {}, other);

      await reprice(1, 6, 15000);

      expect(await priceOf(day(2), other)).toBe(BASE_PRICE);
    });

    it('accepts a price of 1', async () => {
      expect((await reprice(1, 1, 1)).status).toBe(200);
    });
  });

  describe('validation', () => {
    beforeEach(async () => {
      await insertNight(day(2));
    });

    it.each([
      ['missing startDate', { endDate: day(3), remove: true }],
      ['missing endDate', { startDate: day(2), remove: true }],
      ['empty body', {}],
      [
        'malformed date',
        { startDate: '01/12/2030', endDate: '2030-12-02', remove: true },
      ],
      [
        'impossible date',
        { startDate: '2030-02-30', endDate: '2030-03-02', remove: true },
      ],
      [
        'numeric date',
        { startDate: 20301201, endDate: 20301202, remove: true },
      ],
      [
        'endDate before startDate',
        { startDate: day(5), endDate: day(4), remove: true },
      ],
      [
        'startDate yesterday',
        { startDate: day(-1), endDate: day(3), remove: true },
      ],
      [
        'range in the past',
        { startDate: day(-9), endDate: day(-5), priceMinor: 100 },
      ],
      ['range over the limit', { ...range(1, MAX_NIGHTS + 1), remove: true }],
      ['neither remove nor price', range(1, 3)],
      [
        'both remove and price',
        { ...range(1, 3), remove: true, priceMinor: 100 },
      ],
      ['remove false', { ...range(1, 3), remove: false }],
      ['remove as a string', { ...range(1, 3), remove: 'true' }],
      ['remove as a number', { ...range(1, 3), remove: 1 }],
      ['zero price', { ...range(1, 3), priceMinor: 0 }],
      ['negative price', { ...range(1, 3), priceMinor: -5 }],
      ['fractional price', { ...range(1, 3), priceMinor: 9.5 }],
      ['string price', { ...range(1, 3), priceMinor: 'cheap' }],
      ['null price', { ...range(1, 3), priceMinor: null }],
      ['unknown field', { ...range(1, 3), remove: true, status: 'BLOCKED' }],
    ])('rejects %s and changes nothing', async (_name, body) => {
      const res = await edit(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedDates()).toEqual([day(2)]);
      expect(await priceOf(day(2))).toBe(BASE_PRICE);
    });

    it('accepts the longest range', async () => {
      expect(
        (await edit({ ...range(1, MAX_NIGHTS), remove: true })).status,
      ).toBe(200);
    });
  });

  describe('access', () => {
    const body = () => ({ ...range(1, 3), remove: true });

    beforeEach(async () => {
      await insertNight(day(2));
    });

    it('rejects an unauthenticated caller', async () => {
      expect((await edit(body(), roomId, hotelId, null)).status).toBe(401);
      expect(await storedDates()).toEqual([day(2)]);
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await edit(
        body(),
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
      const res = await edit(
        body(),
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
      const res = await edit(
        body(),
        roomId,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it("rejects a moderator for another hotel's room and changes nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);
      await connection.collection('room_availabilities').insertOne({
        roomId: otherRoom,
        hotelId: otherHotel,
        localDate: day(2),
        status: 'AVAILABLE',
        priceMinor: BASE_PRICE,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: null,
      });

      const res = await edit(body(), otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedDates(otherRoom)).toEqual([day(2)]);
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await edit(body());
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an unknown or malformed room id', async () => {
      expect((await edit(body(), new Types.ObjectId())).status).toBe(404);
      expect((await edit(body(), 'not-an-id')).status).toBe(404);
    });

    it('returns 404 for a room of another hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreign = await insertRoom(otherHotel);
      expect((await edit(body(), foreign)).status).toBe(404);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['deleted', { deletedAt: new Date() }],
    ])('returns 404 for an %s room', async (_name, fields) => {
      const gone = await insertRoom(hotelId, fields);
      expect((await edit(body(), gone)).status).toBe(404);
    });
  });
});
