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
const OLD_PRICE = 9000;
const NEW_PRICE = 15000;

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

describe('PATCH /api/hotels/:id/rooms/:roomId (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const edit = (
    body: object,
    room: unknown = roomId,
    hotel: unknown = hotelId,
    cookie = moderatorCookie,
  ) =>
    http()
      .patch(`/api/hotels/${String(hotel)}/rooms/${String(room)}`)
      .set('Cookie', cookie)
      .send(body);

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
  const storedDates = async (room: Types.ObjectId = roomId) =>
    (await nights(room)).map((night) => night.localDate as string);
  const priceOn = async (date: string, room: Types.ObjectId = roomId) =>
    (await nights(room)).find((night) => night.localDate === date)?.priceMinor as number;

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
    const past = new Date('2026-01-01T00:00:00.000Z');
    await connection.collection('rooms').insertOne({
      _id,
      hotelId: hotel,
      roomNumber: '101',
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      bedCount: 1,
      amenities: [],
      images: [],
      basePriceMinor: OLD_PRICE,
      currency: 'USD',
      status: 'ACTIVE',
      deletedAt: null,
      createdAt: past,
      updatedAt: past,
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
      priceMinor: OLD_PRICE,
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

  describe('editing room fields', () => {
    it('updates every room field together and returns the room', async () => {
      const res = await edit({ bedCount: 3, maxOccupancy: 4, basePriceMinor: NEW_PRICE });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: roomId.toString(),
        hotelId: hotelId.toString(),
        roomNumber: '101',
        roomType: 'DOUBLE',
        bedCount: 3,
        maxOccupancy: 4,
        basePriceMinor: NEW_PRICE,
        currency: 'USD',
        status: 'ACTIVE',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: expect.any(String),
        repricedNights: 0,
        removedNights: 0,
      });
      expect(res.body.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');

      expect(await storedRoom()).toEqual(
        expect.objectContaining({
          bedCount: 3,
          maxOccupancy: 4,
          basePriceMinor: NEW_PRICE,
          roomNumber: '101',
          roomType: 'DOUBLE',
        }),
      );
    });

    it.each([
      ['bedCount', 5, { maxOccupancy: 2, basePriceMinor: OLD_PRICE }],
      ['maxOccupancy', 6, { bedCount: 1, basePriceMinor: OLD_PRICE }],
      ['basePriceMinor', NEW_PRICE, { bedCount: 1, maxOccupancy: 2 }],
    ])('updates only %s when it is the only field sent', async (field, value, others) => {
      const res = await edit({ [field]: value });

      expect(res.status).toBe(200);
      expect(await storedRoom()).toEqual(
        expect.objectContaining({ [field]: value, ...others }),
      );
    });

    it('leaves night prices alone when only beds or occupancy change', async () => {
      await insertNight(day(10));

      const res = await edit({ bedCount: 2, maxOccupancy: 3 });

      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(0);
      expect(await priceOn(day(10))).toBe(OLD_PRICE);
    });

    it('accepts the smallest allowed values', async () => {
      const res = await edit({ bedCount: 1, maxOccupancy: 1, basePriceMinor: 1 });

      expect(res.status).toBe(200);
      expect(res.body.basePriceMinor).toBe(1);
    });
  });

  describe('price changes', () => {
    it('reprices future available and blocked nights', async () => {
      await insertNight(day(0));
      await insertNight(day(10));
      await insertNight(day(11), { status: 'BLOCKED', blockedReason: 'Maintenance' });

      const res = await edit({ basePriceMinor: NEW_PRICE });

      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(3);
      expect(await priceOn(day(0))).toBe(NEW_PRICE);
      expect(await priceOn(day(10))).toBe(NEW_PRICE);
      expect(await priceOn(day(11))).toBe(NEW_PRICE);
    });

    it.each(['BOOKED', 'HELD'])(
      'does not change the price of a %s night',
      async (status) => {
        const bookingId = new Types.ObjectId();
        await insertNight(day(10), { status, bookingId });

        const res = await edit({ basePriceMinor: NEW_PRICE });

        expect(res.status).toBe(200);
        expect(res.body.repricedNights).toBe(0);
        expect(await priceOn(day(10))).toBe(OLD_PRICE);
      },
    );

    it('does not change the price of past nights', async () => {
      await insertNight(day(-1));

      const res = await edit({ basePriceMinor: NEW_PRICE });

      expect(res.status).toBe(200);
      expect(res.body.repricedNights).toBe(0);
      expect(await priceOn(day(-1))).toBe(OLD_PRICE);
    });

    it('does not change an existing reservation', async () => {
      const bookingId = new Types.ObjectId();
      await insertNight(day(10), { status: 'BOOKED', bookingId });
      await connection.collection('hotel_bookings').insertOne({
        _id: bookingId,
        hotelId,
        status: 'CONFIRMED',
        rooms: [
          {
            roomId,
            maxOccupancy: 2,
            nights: [{ localDate: day(10), priceMinor: OLD_PRICE }],
            subtotalMinor: OLD_PRICE,
          },
        ],
        priceSnapshot: { currency: 'USD', totalMinor: OLD_PRICE },
      });
      const before = await connection.collection('hotel_bookings').findOne({ _id: bookingId });

      const res = await edit({ basePriceMinor: NEW_PRICE, maxOccupancy: 1 });

      expect(res.status).toBe(200);
      expect(await connection.collection('hotel_bookings').findOne({ _id: bookingId })).toEqual(
        before,
      );
    });

    it("does not change other rooms' nights", async () => {
      const other = await insertRoom(hotelId, { roomNumber: '102' });
      await insertNight(day(10), {}, other);

      const res = await edit({ basePriceMinor: NEW_PRICE });

      expect(res.status).toBe(200);
      expect(await priceOn(day(10), other)).toBe(OLD_PRICE);
    });

    it('shows the new price on the hotel details', async () => {
      await insertNight(day(10));
      await insertNight(day(11));

      expect((await edit({ basePriceMinor: NEW_PRICE })).status).toBe(200);

      const res = await http()
        .get(`/api/hotels/${hotelId.toString()}`)
        .query({ checkInDate: day(10), checkOutDate: day(12) });
      expect(res.status).toBe(200);
      expect(res.body.availableRooms[0].totalMinor).toBe(NEW_PRICE * 2);
    });

    it('uses the new price for availability defined afterwards', async () => {
      expect((await edit({ basePriceMinor: NEW_PRICE })).status).toBe(200);

      const res = await http()
        .post(`/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`)
        .set('Cookie', moderatorCookie)
        .send(range(10, 10));

      expect(res.status).toBe(201);
      expect(await priceOn(day(10))).toBe(NEW_PRICE);
    });
  });

  describe('removing availability', () => {
    it('removes every night in the range, both ends included', async () => {
      for (const offset of [9, 10, 11, 12, 13]) await insertNight(day(offset));

      const res = await edit({ removeAvailability: range(10, 12) });

      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(3);
      expect(await storedDates()).toEqual([day(9), day(13)]);
    });

    it('removes a single night', async () => {
      await insertNight(day(10));

      const res = await edit({ removeAvailability: range(10, 10) });

      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(1);
      expect(await storedDates()).toEqual([]);
    });

    it('also removes blocked nights', async () => {
      await insertNight(day(10), { status: 'BLOCKED', blockedReason: 'Maintenance' });

      const res = await edit({ removeAvailability: range(10, 10) });

      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(1);
      expect(await storedDates()).toEqual([]);
    });

    it('succeeds with nothing removed when the range has no nights', async () => {
      const res = await edit({ removeAvailability: range(10, 12) });

      expect(res.status).toBe(200);
      expect(res.body.removedNights).toBe(0);
    });

    it("does not touch other rooms' nights", async () => {
      const other = await insertRoom(hotelId, { roomNumber: '102' });
      await insertNight(day(10));
      await insertNight(day(10), {}, other);

      const res = await edit({ removeAvailability: range(10, 10) });

      expect(res.status).toBe(200);
      expect(await storedDates(other)).toEqual([day(10)]);
    });

    it('takes the room out of the hotel details for those dates', async () => {
      await insertNight(day(10));
      await insertNight(day(11));
      const details = () =>
        http()
          .get(`/api/hotels/${hotelId.toString()}`)
          .query({ checkInDate: day(10), checkOutDate: day(12) });
      expect((await details()).body.availableRooms).toHaveLength(1);

      expect((await edit({ removeAvailability: range(11, 11) })).status).toBe(200);

      expect((await details()).body.availableRooms).toEqual([]);
    });

    it('lets removed dates be defined again', async () => {
      await insertNight(day(10));
      expect((await edit({ removeAvailability: range(10, 10) })).status).toBe(200);

      const res = await http()
        .post(`/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`)
        .set('Cookie', moderatorCookie)
        .send(range(10, 10));

      expect(res.status).toBe(201);
      expect(await storedDates()).toEqual([day(10)]);
    });

    it('applies field changes and removal in one request', async () => {
      await insertNight(day(10));
      await insertNight(day(20));

      const res = await edit({
        bedCount: 2,
        basePriceMinor: NEW_PRICE,
        removeAvailability: range(10, 10),
      });

      expect(res.status).toBe(200);
      expect(res.body.bedCount).toBe(2);
      expect(res.body.removedNights).toBe(1);
      expect(await storedDates()).toEqual([day(20)]);
      expect(await priceOn(day(20))).toBe(NEW_PRICE);
    });
  });

  describe('protecting reservations', () => {
    it.each(['BOOKED', 'HELD'])(
      'refuses to remove a range containing a %s night and changes nothing',
      async (status) => {
        const bookingId = new Types.ObjectId();
        await insertNight(day(10));
        await insertNight(day(11), { status, bookingId });
        await insertNight(day(12));
        const before = await nights();

        const res = await edit({ removeAvailability: range(10, 12) });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
        expect(res.body.message).toContain(day(11));
        expect(await nights()).toEqual(before);
      },
    );

    it('applies none of the other changes when removal is refused', async () => {
      await insertNight(day(10), { status: 'BOOKED', bookingId: new Types.ObjectId() });
      await insertNight(day(20));
      const roomBefore = await storedRoom();
      const nightsBefore = await nights();

      const res = await edit({
        bedCount: 5,
        maxOccupancy: 9,
        basePriceMinor: NEW_PRICE,
        removeAvailability: range(10, 10),
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOM_HAS_FUTURE_BOOKINGS');
      expect(await storedRoom()).toEqual(roomBefore);
      expect(await nights()).toEqual(nightsBefore);
    });

    it('allows removal next to a booked night outside the range', async () => {
      await insertNight(day(10));
      await insertNight(day(11), { status: 'BOOKED', bookingId: new Types.ObjectId() });

      const res = await edit({ removeAvailability: range(10, 10) });

      expect(res.status).toBe(200);
      expect(await storedDates()).toEqual([day(11)]);
    });

    it('allows removal of a future range when an earlier night is booked', async () => {
      await insertNight(day(-1), { status: 'BOOKED', bookingId: new Types.ObjectId() });
      await insertNight(day(10));

      const res = await edit({ removeAvailability: range(10, 10) });

      expect(res.status).toBe(200);
      expect(await storedDates()).toEqual([day(-1)]);
    });
  });

  describe('authorization and ownership', () => {
    it('requires an authenticated session', async () => {
      const res = await http()
        .patch(`/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}`)
        .send({ bedCount: 5 });

      expect(res.status).toBe(401);
      expect((await storedRoom())?.bedCount).toBe(1);
    });

    it.each([
      ['a traveler', 'TRAVELER'],
      ['an admin', 'ADMIN'],
    ])('forbids %s', async (_label, role) => {
      await insertUser(connection, { email: 'other@example.com', password: PASSWORD, role });

      const res = await edit(
        { bedCount: 5 },
        roomId,
        hotelId,
        await loggedIn('other@example.com'),
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom())?.bedCount).toBe(1);
    });

    it('forbids an airline moderator even with the same provider id', async () => {
      await insertModerator('airline.mod@example.com', hotelId, 'AIRLINE');

      const res = await edit(
        { bedCount: 5 },
        roomId,
        hotelId,
        await loggedIn('airline.mod@example.com'),
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom())?.bedCount).toBe(1);
    });

    it("forbids a moderator from editing another hotel's room", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await edit({ bedCount: 5 }, otherRoom, otherHotel);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom(otherRoom))?.bedCount).toBe(1);
    });

    it.each([
      ['an unknown hotel id', () => new Types.ObjectId().toString()],
      ['a malformed hotel id', () => 'not-an-id'],
    ])('gives a moderator 403 for %s', async (_label, hotel) => {
      const res = await edit({ bedCount: 5 }, roomId, hotel());

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await storedRoom())?.bedCount).toBe(1);
    });
  });

  describe('not found', () => {
    it("returns 404 when the moderator's own hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });

      const res = await edit({ bedCount: 5 });

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await storedRoom())?.bedCount).toBe(1);
    });

    it.each([
      ['an unknown room', () => new Types.ObjectId().toString()],
      ['a malformed room id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, room) => {
      const res = await edit({ bedCount: 5 }, room());

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it("returns 404 for a room in another hotel, using the moderator's hotel in the URL", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel);

      const res = await edit({ bedCount: 5 }, otherRoom);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await storedRoom(otherRoom))?.bedCount).toBe(1);
    });

    it.each([
      ['inactive', { status: 'INACTIVE' }],
      ['soft-deleted', { status: 'INACTIVE', deletedAt: new Date() }],
    ])('returns 404 for a room that is %s', async (_label, fields) => {
      const room = await insertRoom(hotelId, { roomNumber: '102', ...fields });

      const res = await edit({ bedCount: 5 }, room);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect((await storedRoom(room))?.bedCount).toBe(1);
    });
  });

  describe('validation', () => {
    it('rejects an empty body', async () => {
      const res = await edit({});

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.details).length).toBeGreaterThan(0);
    });

    it.each([
      ['bedCount', { bedCount: null }],
      ['bedCount', { bedCount: 0 }],
      ['bedCount', { bedCount: -1 }],
      ['bedCount', { bedCount: 1.5 }],
      ['bedCount', { bedCount: '2' }],
      ['maxOccupancy', { maxOccupancy: null }],
      ['maxOccupancy', { maxOccupancy: 0 }],
      ['maxOccupancy', { maxOccupancy: 2.5 }],
      ['maxOccupancy', { maxOccupancy: 'two' }],
      ['basePriceMinor', { basePriceMinor: null }],
      ['basePriceMinor', { basePriceMinor: 0 }],
      ['basePriceMinor', { basePriceMinor: -100 }],
      ['basePriceMinor', { basePriceMinor: 99.5 }],
      ['basePriceMinor', { basePriceMinor: '9000' }],
      ['removeAvailability', { removeAvailability: null }],
      ['removeAvailability', { removeAvailability: 'all' }],
      ['removeAvailability', { removeAvailability: [range(10, 11)] }],
      ['removeAvailability.startDate', { removeAvailability: { endDate: day(10) } }],
      ['removeAvailability.endDate', { removeAvailability: { startDate: day(10) } }],
      [
        'removeAvailability.startDate',
        { removeAvailability: { startDate: 'soon', endDate: day(10) } },
      ],
      [
        'removeAvailability.startDate',
        { removeAvailability: { startDate: '2030-02-30', endDate: '2030-03-02' } },
      ],
      [
        'removeAvailability.endDate',
        { removeAvailability: { startDate: day(12), endDate: day(10) } },
      ],
      ['removeAvailability.startDate', { removeAvailability: range(-1, 5) }],
    ])('rejects an invalid %s: %j', async (field, body) => {
      await insertNight(day(1));
      const nightsBefore = await nights();

      const res = await edit(body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
      expect(await nights()).toEqual(nightsBefore);
    });

    it.each([
      ['roomNumber', '999'],
      ['roomType', 'SUITE'],
      ['currency', 'EUR'],
      ['status', 'INACTIVE'],
      ['hotelId', new Types.ObjectId().toString()],
      ['deletedAt', null],
    ])('rejects the field %s and changes nothing', async (field, value) => {
      const before = await storedRoom();

      const res = await edit({ bedCount: 5, [field]: value });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await storedRoom()).toEqual(before);
    });
  });
});
