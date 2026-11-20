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

describe('PATCH /api/hotels/:id/rooms/:roomId (e2e)', () => {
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
      .patch(`/api/hotels/${String(hotel)}/rooms/${String(room)}`)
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

  describe('editing a room (HTL-05)', () => {
    it('changes the beds and returns the room', async () => {
      const res = await edit({ bedCount: 3 });

      expect(res.status).toBe(200);
      expect(res.body).toEqual(
        expect.objectContaining({
          id: roomId.toString(),
          hotelId: hotelId.toString(),
          bedCount: 3,
          maxOccupancy: 2,
          basePriceMinor: BASE_PRICE,
          currency: 'USD',
          status: 'ACTIVE',
          repricedNights: 0,
        }),
      );
      expect((await storedRoom())?.bedCount).toBe(3);
    });

    it('changes the occupancy', async () => {
      const res = await edit({ maxOccupancy: 5 });
      expect(res.status).toBe(200);
      expect(res.body.maxOccupancy).toBe(5);
      expect((await storedRoom())?.maxOccupancy).toBe(5);
    });

    it('changes the price', async () => {
      const res = await edit({ basePriceMinor: 15000 });
      expect(res.status).toBe(200);
      expect(res.body.basePriceMinor).toBe(15000);
      expect((await storedRoom())?.basePriceMinor).toBe(15000);
    });

    it('changes several fields at once and leaves the rest alone', async () => {
      const before = await storedRoom();

      const res = await edit({
        bedCount: 2,
        maxOccupancy: 4,
        basePriceMinor: 20000,
      });

      expect(res.status).toBe(200);
      const after = await storedRoom();
      expect(after).toEqual(
        expect.objectContaining({
          bedCount: 2,
          maxOccupancy: 4,
          basePriceMinor: 20000,
          roomNumber: before?.roomNumber,
          roomType: before?.roomType,
          currency: 'USD',
          status: 'ACTIVE',
          deletedAt: null,
        }),
      );
    });

    it('accepts the minimum values', async () => {
      expect(
        (await edit({ bedCount: 1, maxOccupancy: 1, basePriceMinor: 1 }))
          .status,
      ).toBe(200);
    });

    it('does not touch the other rooms of the hotel', async () => {
      const other = await insertRoom(hotelId);
      await edit({ bedCount: 9, maxOccupancy: 9, basePriceMinor: 99 });
      expect(await storedRoom(other)).toEqual(
        expect.objectContaining({
          bedCount: 1,
          maxOccupancy: 2,
          basePriceMinor: BASE_PRICE,
        }),
      );
    });
  });

  describe('a price change does not affect reservations', () => {
    it('reprices unreserved nights from today and leaves everything else alone', async () => {
      const bookingId = new Types.ObjectId();
      await insertNight(day(-3));
      await insertNight(day(0));
      await insertNight(day(1), { status: 'BLOCKED', blockedReason: 'x' });
      await insertNight(day(2), {
        status: 'BOOKED',
        bookingId,
        priceMinor: 7000,
      });
      await insertNight(day(3), {
        status: 'HELD',
        bookingId,
        heldUntil: new Date(Date.now() + 600_000),
        priceMinor: 7000,
      });
      await insertNight(day(4));
      const otherRoom = await insertRoom(hotelId);
      await insertNight(day(1), {}, otherRoom);

      const res = await edit({ basePriceMinor: 15000 });

      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(3);
      expect(await priceOf(day(-3))).toBe(BASE_PRICE);
      expect(await priceOf(day(0))).toBe(15000);
      expect(await priceOf(day(1))).toBe(15000);
      expect(await priceOf(day(2))).toBe(7000);
      expect(await priceOf(day(3))).toBe(7000);
      expect(await priceOf(day(4))).toBe(15000);
      expect(await priceOf(day(1), otherRoom)).toBe(BASE_PRICE);
    });

    it('keeps the status, booking link and block reason of repriced nights', async () => {
      await insertNight(day(1), {
        status: 'BLOCKED',
        blockedReason: 'Renovation',
      });

      await edit({ basePriceMinor: 15000 });

      const night = await connection
        .collection('room_availabilities')
        .findOne({ roomId, localDate: day(1) });
      expect(night).toEqual(
        expect.objectContaining({
          status: 'BLOCKED',
          blockedReason: 'Renovation',
          priceMinor: 15000,
        }),
      );
    });

    it('does not modify existing hotel bookings', async () => {
      const bookingId = new Types.ObjectId();
      const booking = {
        _id: bookingId,
        hotelId,
        rooms: [
          {
            roomId,
            nights: [{ localDate: day(2), priceMinor: 7000 }],
            subtotalMinor: 7000,
          },
        ],
        priceSnapshot: { currency: 'USD', totalMinor: 7000 },
        status: 'CONFIRMED',
      };
      await connection.collection('hotel_bookings').insertOne(booking);
      await insertNight(day(2), {
        status: 'BOOKED',
        bookingId,
        priceMinor: 7000,
      });

      await edit({ basePriceMinor: 15000 });

      expect(
        await connection
          .collection('hotel_bookings')
          .findOne({ _id: bookingId }),
      ).toEqual(booking);
    });

    it('does not reprice nights when only beds or occupancy change', async () => {
      await insertNight(day(1));
      const res = await edit({ bedCount: 2, maxOccupancy: 3 });
      expect(res.body.repricedNights).toBe(0);
      expect(await priceOf(day(1))).toBe(BASE_PRICE);
    });

    it('applies the new price only to the base price when no nights are defined', async () => {
      const res = await edit({ basePriceMinor: 15000 });
      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(0);
    });
  });

  describe('validation', () => {
    it.each([
      ['empty body', {}],
      ['zero beds', { bedCount: 0 }],
      ['negative beds', { bedCount: -1 }],
      ['fractional beds', { bedCount: 1.5 }],
      ['string beds', { bedCount: 'two' }],
      ['null beds', { bedCount: null }],
      ['zero occupancy', { maxOccupancy: 0 }],
      ['negative occupancy', { maxOccupancy: -3 }],
      ['fractional occupancy', { maxOccupancy: 2.5 }],
      ['zero price', { basePriceMinor: 0 }],
      ['negative price', { basePriceMinor: -100 }],
      ['fractional price', { basePriceMinor: 99.5 }],
      ['string price', { basePriceMinor: 'free' }],
      [
        'a valid field next to an invalid one',
        { bedCount: 2, basePriceMinor: 0 },
      ],
      ['room number', { roomNumber: '999' }],
      ['room type', { roomType: 'SUITE' }],
      ['currency', { currency: 'EUR' }],
      ['an unsupported status', { status: 'ACTIVE' }],
    ])('rejects %s and changes nothing', async (_name, body) => {
      await insertNight(day(1));
      const before = await storedRoom();

      const res = await edit(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedRoom()).toEqual(before);
      expect(await priceOf(day(1))).toBe(BASE_PRICE);
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await edit({ bedCount: 2 }, roomId, hotelId, null)).status).toBe(
        401,
      );
    });

    it('rejects a traveler', async () => {
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: PASSWORD,
      });
      const res = await edit(
        { bedCount: 2 },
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
        { bedCount: 2 },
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
        { bedCount: 2 },
        roomId,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );
      expect(res.status).toBe(403);
    });

    it("rejects a moderator for another hotel's room and changes nothing", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await edit({ bedCount: 7 }, otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom(otherRoom))?.bedCount).toBe(1);
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await edit({ bedCount: 2 });
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an unknown or malformed room id', async () => {
      expect((await edit({ bedCount: 2 }, new Types.ObjectId())).status).toBe(
        404,
      );
      expect((await edit({ bedCount: 2 }, 'not-an-id')).status).toBe(404);
    });

    it("returns 404 for a room of another hotel under the moderator's hotel id", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const foreign = await insertRoom(otherHotel);

      const res = await edit({ bedCount: 7 }, foreign);

      expect(res.status).toBe(404);
      expect((await storedRoom(foreign))?.bedCount).toBe(1);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['deleted', { deletedAt: new Date() }],
    ])('returns 404 for an %s room', async (_name, fields) => {
      const gone = await insertRoom(hotelId, fields);
      expect((await edit({ bedCount: 7 }, gone)).status).toBe(404);
      expect((await storedRoom(gone))?.bedCount).toBe(1);
    });
  });
});
