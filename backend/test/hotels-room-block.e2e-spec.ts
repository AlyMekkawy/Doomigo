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

describe('PATCH /api/hotels/:id/rooms/:roomId/availability block and unblock (e2e)', () => {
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
      .patch(`/api/hotels/${String(hotel)}/rooms/${String(room)}/availability`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const block = (
    from: number,
    to: number,
    blockedReason?: string,
    room: unknown = roomId,
  ) =>
    patch(
      {
        ...range(from, to),
        status: 'BLOCKED',
        ...(blockedReason ? { blockedReason } : {}),
      },
      room,
    );
  const unblock = (from: number, to: number) =>
    patch({ ...range(from, to), status: 'AVAILABLE' });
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
  const statusOf = async (date: string, room: Types.ObjectId = roomId) =>
    (
      await connection
        .collection('room_availabilities')
        .findOne({ roomId: room, localDate: date })
    )?.status as string | undefined;
  const nightDates = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_unused, index) =>
      day(from + index),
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

  describe('blocking a range (HTL-06)', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 10; offset++)
        await insertNight(day(offset));
    });

    it('blocks the nights in the range, both ends included, with the reason', async () => {
      const res = await block(3, 6, 'Renovation');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(3),
        endDate: day(6),
        status: 'BLOCKED',
        updatedNights: 4,
      });
      for (const date of nightDates(3, 6)) {
        expect(
          await connection
            .collection('room_availabilities')
            .findOne({ roomId, localDate: date }),
        ).toEqual(
          expect.objectContaining({
            status: 'BLOCKED',
            blockedReason: 'Renovation',
            bookingId: null,
          }),
        );
      }
      expect(await statusOf(day(2))).toBe('AVAILABLE');
      expect(await statusOf(day(7))).toBe('AVAILABLE');
    });

    it('blocks without a reason', async () => {
      const res = await block(3, 3);
      expect(res.status).toBe(200);
      expect(
        (
          await connection
            .collection('room_availabilities')
            .findOne({ roomId, localDate: day(3) })
        )?.blockedReason,
      ).toBeNull();
    });

    it('trims the reason', async () => {
      await block(3, 3, '  Painting  ');
      expect(
        (
          await connection
            .collection('room_availabilities')
            .findOne({ roomId, localDate: day(3) })
        )?.blockedReason,
      ).toBe('Painting');
    });

    it('accepts a single day starting today', async () => {
      await insertNight(day(0));
      const res = await block(0, 0);
      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(1);
    });

    it('ignores dates that have no availability and counts only the nights changed', async () => {
      const res = await block(8, 20);
      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(3);
    });

    it('re-blocking replaces the reason of nights already blocked', async () => {
      await block(3, 4, 'first');
      const res = await block(3, 5, 'second');
      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(3);
      for (const date of nightDates(3, 5)) {
        expect(
          (
            await connection
              .collection('room_availabilities')
              .findOne({ roomId, localDate: date })
          )?.blockedReason,
        ).toBe('second');
      }
    });

    it('does not count nights that are already blocked with the same reason', async () => {
      await block(3, 4, 'first');
      const res = await block(3, 5, 'first');
      expect(res.body.updatedNights).toBe(1);
    });

    it("leaves other rooms' nights alone", async () => {
      const other = await insertRoom(hotelId);
      await insertNight(day(3), {}, other);
      await block(1, 10);
      expect(await statusOf(day(3), other)).toBe('AVAILABLE');
    });

    it('keeps blocked nights out of the hotel search', async () => {
      await block(2, 3, 'x');

      const blocked = await http().get(
        `/api/hotels/${hotelId.toString()}?checkInDate=${day(2)}&checkOutDate=${day(4)}`,
      );
      const open = await http().get(
        `/api/hotels/${hotelId.toString()}?checkInDate=${day(5)}&checkOutDate=${day(7)}`,
      );

      expect(blocked.body.availableRooms.items).toEqual([]);
      expect(open.body.availableRooms.items).toHaveLength(1);
    });
  });

  describe('blocking is rejected when it overlaps a reservation', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 10; offset++)
        await insertNight(day(offset));
    });

    it.each([['BOOKED' as const], ['HELD' as const]])(
      'rejects a range containing a %s night and changes nothing',
      async (status) => {
        await reserve(day(5), status);

        const res = await block(3, 8, 'x');

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
        expect(res.body.message).toContain(day(5));
        for (const date of [3, 4, 6, 7, 8])
          expect(await statusOf(day(date))).toBe('AVAILABLE');
        expect(await statusOf(day(5))).toBe(status);
      },
    );

    it('lists every reserved date in the range', async () => {
      await reserve(day(4), 'BOOKED');
      await reserve(day(7), 'HELD');
      const res = await block(1, 10);
      expect(res.status).toBe(409);
      expect(res.body.message).toContain(day(4));
      expect(res.body.message).toContain(day(7));
    });

    it('rejects a range touching a reserved night on either end', async () => {
      await reserve(day(3), 'BOOKED');
      expect((await block(3, 5)).status).toBe(409);
      expect((await block(1, 3)).status).toBe(409);
    });

    it('does not mind reservations just outside the range', async () => {
      await reserve(day(2), 'BOOKED');
      await reserve(day(9), 'HELD');

      const res = await block(3, 8);

      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(6);
      expect(await statusOf(day(2))).toBe('BOOKED');
      expect(await statusOf(day(9))).toBe('HELD');
    });

    it('never blocks a reserved night when a hold races the block', async () => {
      const results = await Promise.all([
        block(3, 8),
        reserve(day(5), 'HELD'),
        reserve(day(6), 'BOOKED'),
      ]);

      expect([200, 409]).toContain(results[0].status);
      expect(await statusOf(day(5))).toBe('HELD');
      expect(await statusOf(day(6))).toBe('BOOKED');
    });
  });

  describe('unblocking a range', () => {
    beforeEach(async () => {
      for (let offset = 1; offset <= 6; offset++)
        await insertNight(day(offset));
      await block(2, 5, 'Renovation');
    });

    it('makes blocked nights available again and clears the reason', async () => {
      const res = await unblock(3, 4);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        roomId: roomId.toString(),
        startDate: day(3),
        endDate: day(4),
        status: 'AVAILABLE',
        updatedNights: 2,
      });
      expect(
        await connection
          .collection('room_availabilities')
          .findOne({ roomId, localDate: day(3) }),
      ).toEqual(
        expect.objectContaining({ status: 'AVAILABLE', blockedReason: null }),
      );
      expect(await statusOf(day(2))).toBe('BLOCKED');
      expect(await statusOf(day(5))).toBe('BLOCKED');
    });

    it('never touches held or booked nights', async () => {
      await connection
        .collection('room_availabilities')
        .updateOne(
          { roomId, localDate: day(6) },
          { $set: { status: 'BOOKED', bookingId: new Types.ObjectId() } },
        );

      const res = await unblock(1, 6);

      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(4);
      expect(await statusOf(day(6))).toBe('BOOKED');
    });

    it('succeeds with zero nights when nothing in the range is blocked', async () => {
      const res = await unblock(1, 1);
      expect(res.status).toBe(200);
      expect(res.body.updatedNights).toBe(0);
    });
  });

  describe('validation', () => {
    beforeEach(async () => {
      await insertNight(day(2));
    });

    it.each([
      ['an unknown status', { ...range(1, 3), status: 'HELD' }],
      ['a booked status', { ...range(1, 3), status: 'BOOKED' }],
      ['a lowercase status', { ...range(1, 3), status: 'blocked' }],
      ['a numeric status', { ...range(1, 3), status: 1 }],
      [
        'a reason when unblocking',
        { ...range(1, 3), status: 'AVAILABLE', blockedReason: 'x' },
      ],
      [
        'a blank reason',
        { ...range(1, 3), status: 'BLOCKED', blockedReason: '   ' },
      ],
      [
        'a non-string reason',
        { ...range(1, 3), status: 'BLOCKED', blockedReason: 5 },
      ],
      [
        'an over-long reason',
        { ...range(1, 3), status: 'BLOCKED', blockedReason: 'x'.repeat(501) },
      ],
      ['a reason without status', { ...range(1, 3), blockedReason: 'x' }],
      [
        'status with remove',
        { ...range(1, 3), status: 'BLOCKED', remove: true },
      ],
      [
        'status with a price',
        { ...range(1, 3), status: 'BLOCKED', priceMinor: 100 },
      ],
      ['missing dates', { status: 'BLOCKED' }],
      [
        'a start date in the past',
        { startDate: day(-1), endDate: day(3), status: 'BLOCKED' },
      ],
      [
        'end before start',
        { startDate: day(5), endDate: day(4), status: 'BLOCKED' },
      ],
      ['more than 366 nights', { ...range(1, 367), status: 'BLOCKED' }],
    ])('rejects %s and changes nothing', async (_name, body) => {
      const res = await patch(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await statusOf(day(2))).toBe('AVAILABLE');
    });
  });

  describe('access', () => {
    const body = () => ({
      ...range(1, 3),
      status: 'BLOCKED',
      blockedReason: 'x',
    });

    beforeEach(async () => {
      await insertNight(day(2));
    });

    it('rejects an unauthenticated caller', async () => {
      expect((await patch(body(), roomId, hotelId, null)).status).toBe(401);
      expect(await statusOf(day(2))).toBe('AVAILABLE');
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
          (await patch(body(), roomId, hotelId, await loggedIn(email))).status,
        ).toBe(403);
      }
      expect(await statusOf(day(2))).toBe('AVAILABLE');
    });

    it("rejects a moderator for another hotel's room and changes nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await patch(body(), otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      expect((await patch(body())).status).toBe(404);
    });

    it('returns 404 for an unknown, malformed or foreign room', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreign = await insertRoom(otherHotel);
      expect((await patch(body(), new Types.ObjectId())).status).toBe(404);
      expect((await patch(body(), 'not-an-id')).status).toBe(404);
      expect((await patch(body(), foreign)).status).toBe(404);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['deleted', { deletedAt: new Date() }],
    ])('returns 404 for an %s room', async (_name, fields) => {
      const gone = await insertRoom(hotelId, fields);
      expect((await patch(body(), gone)).status).toBe(404);
    });
  });
});
