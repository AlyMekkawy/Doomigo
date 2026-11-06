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
const REASON = 'Maintenance';

const today = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: HOTEL_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const day = (offset: number) => {
  const shifted = new Date(`${today()}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + offset);
  return shifted.toISOString().slice(0, 10);
};

const range = (from: number, to: number) => ({ startDate: day(from), endDate: day(to) });
const block = (from: number, to: number) => ({ ...range(from, to), status: 'BLOCKED' });
const unblock = (from: number, to: number) => ({ ...range(from, to), status: 'AVAILABLE' });

describe('HTL-06: block, deactivate and delete a room (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const roomUrl = (room: unknown = roomId, hotel: unknown = hotelId) =>
    `/api/hotels/${String(hotel)}/rooms/${String(room)}`;

  const setAvailability = (
    body: object,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie = moderatorCookie,
  ) =>
    http().patch(`${roomUrl(room, hotel)}/availability`).set('Cookie', cookie).send(body);
  const deactivate = (room: unknown = roomId, hotel: unknown = hotelId, cookie = moderatorCookie) =>
    http().patch(roomUrl(room, hotel)).set('Cookie', cookie).send({ status: 'INACTIVE' });
  const remove = (room: unknown = roomId, hotel: unknown = hotelId, cookie = moderatorCookie) =>
    http().delete(roomUrl(room, hotel)).set('Cookie', cookie);
  const details = (from: number, to: number) =>
    http()
      .get(`/api/hotels/${hotelId.toString()}`)
      .query({ checkInDate: day(from), checkOutDate: day(to) });

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const storedRoom = (room: Types.ObjectId = roomId) =>
    connection.collection('rooms').findOne({ _id: room });
  const nights = (room: Types.ObjectId = roomId) =>
    connection
      .collection('room_availabilities')
      .find({ roomId: room })
      .sort({ localDate: 1 })
      .toArray();
  const nightOn = async (date: string, room: Types.ObjectId = roomId) =>
    (await nights(room)).find((night) => night.localDate === date);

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
      priceMinor: 9000,
      currency: 'USD',
      bookingId: null,
      heldUntil: null,
      blockedReason: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
  };

  const insertBooking = (status: string, room: Types.ObjectId = roomId) =>
    connection.collection('hotel_bookings').insertOne({
      _id: new Types.ObjectId(),
      hotelId,
      status,
      rooms: [{ roomId: room, nights: [], subtotalMinor: 0 }],
      priceSnapshot: { currency: 'USD', totalMinor: 0 },
    });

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

  describe('PATCH /api/hotels/:id/rooms/:roomId/availability', () => {
    describe('blocking', () => {
      it('blocks every available night in the range, both ends included', async () => {
        for (const offset of [9, 10, 11, 12, 13]) await insertNight(day(offset));

        const res = await setAvailability({ ...block(10, 12), blockedReason: ` ${REASON} ` });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({
          hotelId: hotelId.toString(),
          roomId: roomId.toString(),
          startDate: day(10),
          endDate: day(12),
          status: 'BLOCKED',
          updatedNights: 3,
        });
        const stored = await nights();
        expect(stored.map((night) => night.status)).toEqual([
          'AVAILABLE',
          'BLOCKED',
          'BLOCKED',
          'BLOCKED',
          'AVAILABLE',
        ]);
        expect((await nightOn(day(10)))?.blockedReason).toBe(REASON);
        expect((await nightOn(day(9)))?.blockedReason).toBeNull();
      });

      it('does not require a reason', async () => {
        await insertNight(day(10));

        const res = await setAvailability(block(10, 10));

        expect(res.status).toBe(200);
        expect((await nightOn(day(10)))?.status).toBe('BLOCKED');
        expect((await nightOn(day(10)))?.blockedReason).toBeNull();
      });

      it('takes the room out of the hotel details for those dates', async () => {
        await insertNight(day(10));
        await insertNight(day(11));
        expect((await details(10, 12)).body.availableRooms).toHaveLength(1);

        expect((await setAvailability(block(11, 11))).status).toBe(200);

        expect((await details(10, 12)).body.availableRooms).toEqual([]);
      });

      it('leaves already blocked nights and their reason alone', async () => {
        await insertNight(day(10), { status: 'BLOCKED', blockedReason: 'Old reason' });

        const res = await setAvailability({ ...block(10, 10), blockedReason: 'New reason' });

        expect(res.status).toBe(200);
        expect(res.body.updatedNights).toBe(0);
        expect((await nightOn(day(10)))?.blockedReason).toBe('Old reason');
      });

      it('creates nothing for dates that were never bookable', async () => {
        const res = await setAvailability(block(10, 12));

        expect(res.status).toBe(200);
        expect(res.body.updatedNights).toBe(0);
        expect(await nights()).toEqual([]);
      });

      it("does not touch other rooms' nights", async () => {
        const other = await insertRoom(hotelId);
        await insertNight(day(10), {}, other);

        const res = await setAvailability(block(10, 10));

        expect(res.status).toBe(200);
        expect((await nightOn(day(10), other))?.status).toBe('AVAILABLE');
      });

      it.each(['BOOKED', 'HELD'])(
        'rejects a range overlapping a %s night and changes nothing',
        async (status) => {
          await insertNight(day(10));
          await insertNight(day(11), { status, bookingId: new Types.ObjectId() });
          const before = await nights();

          const res = await setAvailability(block(10, 12));

          expect(res.status).toBe(409);
          expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
          expect(res.body.message).toContain(day(11));
          expect(await nights()).toEqual(before);
        },
      );

      it('allows a range next to a reservation', async () => {
        await insertNight(day(10));
        await insertNight(day(11), { status: 'BOOKED', bookingId: new Types.ObjectId() });

        const res = await setAvailability(block(10, 10));

        expect(res.status).toBe(200);
        expect(res.body.updatedNights).toBe(1);
      });
    });

    describe('unblocking', () => {
      it('makes blocked nights available again and clears the reason', async () => {
        await insertNight(day(10), { status: 'BLOCKED', blockedReason: REASON });
        await insertNight(day(11), { status: 'BLOCKED', blockedReason: REASON });

        const res = await setAvailability(unblock(10, 10));

        expect(res.status).toBe(200);
        expect(res.body.status).toBe('AVAILABLE');
        expect(res.body.updatedNights).toBe(1);
        expect(await nightOn(day(10))).toEqual(
          expect.objectContaining({ status: 'AVAILABLE', blockedReason: null }),
        );
        expect((await nightOn(day(11)))?.status).toBe('BLOCKED');
      });

      it('never changes reserved nights in the range', async () => {
        const bookingId = new Types.ObjectId();
        await insertNight(day(10), { status: 'BOOKED', bookingId });
        await insertNight(day(11), { status: 'HELD', bookingId });
        await insertNight(day(12), { status: 'BLOCKED' });

        const res = await setAvailability(unblock(10, 12));

        expect(res.status).toBe(200);
        expect(res.body.updatedNights).toBe(1);
        expect((await nights()).map((night) => night.status)).toEqual([
          'BOOKED',
          'HELD',
          'AVAILABLE',
        ]);
      });

      it('rejects a reason when unblocking', async () => {
        await insertNight(day(10), { status: 'BLOCKED' });

        const res = await setAvailability({ ...unblock(10, 10), blockedReason: REASON });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.blockedReason.length).toBeGreaterThan(0);
        expect((await nightOn(day(10)))?.status).toBe('BLOCKED');
      });
    });

    describe('authorization', () => {
      it('requires an authenticated session', async () => {
        await insertNight(day(10));

        const res = await http().patch(`${roomUrl()}/availability`).send(block(10, 10));

        expect(res.status).toBe(401);
        expect((await nightOn(day(10)))?.status).toBe('AVAILABLE');
      });

      it.each([
        ['a traveler', 'TRAVELER'],
        ['an admin', 'ADMIN'],
      ])('forbids %s', async (_label, role) => {
        await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });
        await insertNight(day(10));

        const res = await setAvailability(
          block(10, 10),
          roomId,
          hotelId,
          await loggedIn('other@example.com'),
        );

        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
        expect((await nightOn(day(10)))?.status).toBe('AVAILABLE');
      });

      it("forbids changing another hotel's room", async () => {
        const otherHotel = await insertHotel({ name: 'Other' });
        const otherRoom = await insertRoom(otherHotel);

        const res = await setAvailability(block(10, 10), otherRoom, otherHotel);

        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
      });

      it.each([
        ['an unknown room', () => new Types.ObjectId().toString()],
        ['a malformed room id', () => 'not-an-id'],
      ])('returns 404 for %s', async (_label, room) => {
        const res = await setAvailability(block(10, 10), room());

        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      });

      it.each([
        ['inactive', { status: 'INACTIVE' }],
        ['soft-deleted', { status: 'INACTIVE', deletedAt: new Date() }],
      ])('returns 404 for a room that is %s', async (_label, fields) => {
        const room = await insertRoom(hotelId, fields);

        const res = await setAvailability(block(10, 10), room);

        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      });
    });

    describe('validation', () => {
      it.each([
        ['status', range(10, 11)],
        ['status', { ...range(10, 11), status: 'HELD' }],
        ['status', { ...range(10, 11), status: 'BOOKED' }],
        ['status', { ...range(10, 11), status: null }],
        ['startDate', { endDate: day(11), status: 'BLOCKED' }],
        ['endDate', { startDate: day(10), status: 'BLOCKED' }],
        ['startDate', { startDate: '2030-02-30', endDate: '2030-03-02', status: 'BLOCKED' }],
        ['endDate', block(12, 10)],
        ['startDate', block(-1, 5)],
        ['blockedReason', { ...block(10, 11), blockedReason: 5 }],
        ['blockedReason', { ...block(10, 11), blockedReason: null }],
        ['blockedReason', { ...block(10, 11), blockedReason: '   ' }],
      ])('rejects an invalid %s: %j', async (field, body) => {
        await insertNight(day(10));
        const before = await nights();

        const res = await setAvailability(body);

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details[field].length).toBeGreaterThan(0);
        expect(await nights()).toEqual(before);
      });

      it.each([
        ['priceMinor', 100],
        ['bookingId', new Types.ObjectId().toString()],
      ])('rejects the extra field %s', async (field, value) => {
        const res = await setAvailability({ ...block(10, 11), [field]: value });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      });
    });
  });

  describe('deactivating with PATCH /api/hotels/:id/rooms/:roomId', () => {
    it('deactivates the room and keeps its nights', async () => {
      await insertNight(day(10));

      const res = await deactivate();

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('INACTIVE');
      expect(await storedRoom()).toEqual(
        expect.objectContaining({ status: 'INACTIVE', deletedAt: null }),
      );
      expect(await nights()).toHaveLength(1);
    });

    it('excludes a deactivated room from the hotel details', async () => {
      await insertNight(day(10));
      expect((await details(10, 11)).body.availableRooms).toHaveLength(1);

      expect((await deactivate()).status).toBe(200);

      expect((await details(10, 11)).body.availableRooms).toEqual([]);
    });

    it.each([
      ['BOOKED', 0],
      ['BOOKED', 30],
      ['HELD', 0],
      ['HELD', 30],
    ])('rejects it with a %s night %i days ahead', async (status, offset) => {
      await insertNight(day(offset), { status, bookingId: new Types.ObjectId() });
      const before = await storedRoom();

      const res = await deactivate();

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
      expect(res.body.message).toContain(day(offset));
      expect(await storedRoom()).toEqual(before);
    });

    it('allows it when the only reservation is in the past', async () => {
      await insertNight(day(-1), { status: 'BOOKED', bookingId: new Types.ObjectId() });

      const res = await deactivate();

      expect(res.status).toBe(200);
      expect((await storedRoom())?.status).toBe('INACTIVE');
    });

    it('applies nothing else in the request when rejected', async () => {
      await insertNight(day(10), { status: 'BOOKED', bookingId: new Types.ObjectId() });
      const before = await storedRoom();

      const res = await http()
        .patch(roomUrl())
        .set('Cookie', moderatorCookie)
        .send({ status: 'INACTIVE', bedCount: 9, basePriceMinor: 15000 });

      expect(res.status).toBe(409);
      expect(await storedRoom()).toEqual(before);
    });

    it('rejects any status other than INACTIVE', async () => {
      const res = await http()
        .patch(roomUrl())
        .set('Cookie', moderatorCookie)
        .send({ status: 'ACTIVE' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.status.length).toBeGreaterThan(0);
    });

    it("forbids deactivating another hotel's room", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await deactivate(otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect((await storedRoom(otherRoom))?.status).toBe('ACTIVE');
    });
  });

  describe('DELETE /api/hotels/:id/rooms/:roomId', () => {
    it('soft-deletes a room that was never reserved', async () => {
      await insertNight(day(10));
      await insertNight(day(11), { status: 'BLOCKED' });
      await insertNight(day(-1));

      const res = await remove();

      expect(res.status).toBe(204);
      expect(res.body).toEqual({});
      const stored = await storedRoom();
      expect(stored?.status).toBe('INACTIVE');
      expect(stored?.deletedAt).toBeInstanceOf(Date);
      expect((await nights()).map((night) => night.localDate)).toEqual([day(-1)]);
    });

    it('removes the room from the hotel details', async () => {
      await insertNight(day(10));
      expect((await details(10, 11)).body.availableRooms).toHaveLength(1);

      expect((await remove()).status).toBe(204);

      expect((await details(10, 11)).body.availableRooms).toEqual([]);
    });

    it('can delete a deactivated room', async () => {
      expect((await deactivate()).status).toBe(200);

      const res = await remove();

      expect(res.status).toBe(204);
      expect((await storedRoom())?.deletedAt).toBeInstanceOf(Date);
    });

    it('makes the room unavailable to every later request', async () => {
      expect((await remove()).status).toBe(204);

      const again = await remove();
      expect(again.status).toBe(404);
      expect(again.body.code).toBe('NOT_FOUND');
      expect((await deactivate()).status).toBe(404);
      expect((await setAvailability(block(10, 10))).status).toBe(404);
    });

    it('succeeds once when sent twice in parallel', async () => {
      const responses = await Promise.all([remove(), remove()]);

      expect(responses.map((res) => res.status).sort((a, b) => a - b)).toEqual([204, 404]);
    });

    it.each(['PENDING_PAYMENT', 'CONFIRMED', 'EXPIRED', 'CANCELLED', 'COMPLETED'])(
      'rejects a room with a %s booking, however old',
      async (status) => {
        await insertBooking(status);
        await insertNight(day(10));
        const roomBefore = await storedRoom();
        const nightsBefore = await nights();

        const res = await remove();

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_BEEN_RESERVED');
        expect(await storedRoom()).toEqual(roomBefore);
        expect(await nights()).toEqual(nightsBefore);
      },
    );

    it.each([
      ['BOOKED', 10],
      ['HELD', 10],
      ['BOOKED', -5],
    ])('rejects a room with a %s night %i days away', async (status, offset) => {
      await insertNight(day(offset), { status, bookingId: new Types.ObjectId() });
      const before = await storedRoom();

      const res = await remove();

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_HAS_BEEN_RESERVED');
      expect(await storedRoom()).toEqual(before);
    });

    it("is not blocked by another room's booking", async () => {
      const other = await insertRoom(hotelId);
      await insertBooking('CONFIRMED', other);

      const res = await remove();

      expect(res.status).toBe(204);
    });

    it('requires an authenticated session', async () => {
      const res = await http().delete(roomUrl());

      expect(res.status).toBe(401);
      expect((await storedRoom())?.deletedAt).toBeNull();
    });

    it.each([
      ['a traveler', 'TRAVELER'],
      ['an admin', 'ADMIN'],
    ])('forbids %s', async (_label, role) => {
      await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });

      const res = await remove(roomId, hotelId, await loggedIn('other@example.com'));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom())?.deletedAt).toBeNull();
    });

    it('forbids an airline moderator even with the same provider id', async () => {
      await insertModerator('airline.mod@example.com', hotelId, 'AIRLINE');

      const res = await remove(roomId, hotelId, await loggedIn('airline.mod@example.com'));

      expect(res.status).toBe(403);
      expect((await storedRoom())?.deletedAt).toBeNull();
    });

    it("forbids deleting another hotel's room without revealing bookings", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);
      await insertBooking('CONFIRMED', otherRoom);

      const res = await remove(otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom(otherRoom))?.deletedAt).toBeNull();
    });

    it.each([
      ['an unknown hotel id', () => new Types.ObjectId().toString()],
      ['a malformed hotel id', () => 'not-an-id'],
    ])('gives a moderator 403 for %s', async (_label, hotel) => {
      const res = await remove(roomId, hotel());

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's own hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await remove();

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it.each([
      ['an unknown room', () => new Types.ObjectId().toString()],
      ['a malformed room id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, room) => {
      const res = await remove(room());

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for a room in another hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await remove(otherRoom);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await storedRoom(otherRoom))?.deletedAt).toBeNull();
    });
  });
});
