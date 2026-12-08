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

describe('GET /api/hotels/:id/availability (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let hotelId: Types.ObjectId;
  let roomId: Types.ObjectId;
  let moderatorCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const view = (
    query: Record<string, string> = range(0, 6),
    hotel: unknown = hotelId,
    cookie: string | null = moderatorCookie,
  ) => {
    const req = http()
      .get(`/api/hotels/${String(hotel)}/availability`)
      .query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  interface NightView {
    localDate: string;
    status: string;
    reservationReference: string | null;
    blockedReason: string | null;
  }
  interface RoomView {
    roomId: string;
    roomNumber: string;
    roomType: string;
    nights: NightView[];
  }
  const roomRow = (
    body: { items: RoomView[] },
    room: Types.ObjectId = roomId,
  ) => body.items.find((entry) => entry.roomId === room.toString());
  const nightDates = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_unused, index) =>
      day(from + index),
    );
  const dateList = (row?: RoomView) =>
    row?.nights.map((night) => night.localDate);
  const insertBooking = async (
    reference: string | null,
    status = 'CONFIRMED',
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId: new Types.ObjectId(),
      hotelId,
      rooms: [{ roomId }],
      checkInDate: day(1),
      checkOutDate: day(2),
      nightCount: 1,
      guestCount: 1,
      status,
      bookingReference: reference,
    });
    return _id;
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
    roomId = await insertRoom(hotelId, { roomNumber: '101' });
    await insertModerator(MODERATOR_EMAIL, hotelId);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('statuses (HTL-08)', () => {
    it('reports Available, Booked with the reservation reference, and Blocked', async () => {
      const bookingId = await insertBooking('ABC123');
      await insertNight(day(0));
      await insertNight(day(1), { status: 'BOOKED', bookingId });
      await insertNight(day(2), {
        status: 'BLOCKED',
        blockedReason: 'Renovation',
      });

      const res = await view(range(0, 2));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: hotelId.toString(),
        startDate: day(0),
        endDate: day(2),
        page: 1,
        limit: 10,
        total: 1,
        roomTypes: ['DOUBLE'],
        items: [
          {
            roomId: roomId.toString(),
            roomNumber: '101',
            roomType: 'DOUBLE',
            nights: [
              {
                localDate: day(0),
                status: 'AVAILABLE',
                reservationReference: null,
                blockedReason: null,
              },
              {
                localDate: day(1),
                status: 'BOOKED',
                reservationReference: 'ABC123',
                blockedReason: null,
              },
              {
                localDate: day(2),
                status: 'BLOCKED',
                reservationReference: null,
                blockedReason: 'Renovation',
              },
            ],
          },
        ],
      });
    });

    it('shows a held night (pending payment) as Booked with no reference yet', async () => {
      const bookingId = await insertBooking(null, 'PENDING_PAYMENT');
      await insertNight(day(1), {
        status: 'HELD',
        bookingId,
        heldUntil: new Date(Date.now() + 600_000),
      });

      const res = await view(range(1, 1));

      expect(roomRow(res.body)?.nights).toEqual([
        {
          localDate: day(1),
          status: 'BOOKED',
          reservationReference: null,
          blockedReason: null,
        },
      ]);
    });

    it('shows the same reference on every night of a booking', async () => {
      const bookingId = await insertBooking('XYZ789');
      for (const offset of [1, 2, 3])
        await insertNight(day(offset), { status: 'BOOKED', bookingId });

      const res = await view(range(1, 3));

      expect(
        roomRow(res.body)?.nights.map((night) => night.reservationReference),
      ).toEqual(['XYZ789', 'XYZ789', 'XYZ789']);
    });

    it('tells different bookings of the same room apart', async () => {
      const first = await insertBooking('AAA111');
      const second = await insertBooking('BBB222');
      await insertNight(day(1), { status: 'BOOKED', bookingId: first });
      await insertNight(day(2), { status: 'BOOKED', bookingId: second });

      const res = await view(range(1, 2));

      expect(
        roomRow(res.body)?.nights.map((night) => night.reservationReference),
      ).toEqual(['AAA111', 'BBB222']);
    });

    it('shows nights blocked through the block endpoint', async () => {
      await insertNight(day(2));
      const blocked = await http()
        .patch(
          `/api/hotels/${hotelId.toString()}/rooms/${roomId.toString()}/availability`,
        )
        .set('Cookie', moderatorCookie)
        .send({
          ...range(2, 2),
          status: 'BLOCKED',
          blockedReason: 'Maintenance',
        });
      expect(blocked.status).toBe(200);

      const res = await view(range(2, 2));

      expect(roomRow(res.body)?.nights).toEqual([
        {
          localDate: day(2),
          status: 'BLOCKED',
          reservationReference: null,
          blockedReason: 'Maintenance',
        },
      ]);
    });

    it('shows a blocked night without a reason', async () => {
      await insertNight(day(2), { status: 'BLOCKED' });
      const res = await view(range(2, 2));
      expect(roomRow(res.body)?.nights[0]).toEqual(
        expect.objectContaining({ status: 'BLOCKED', blockedReason: null }),
      );
    });
  });

  describe('the chosen range', () => {
    it('includes both end dates and leaves out nights outside the range', async () => {
      for (const offset of [-1, 0, 1, 2, 3]) await insertNight(day(offset));

      const res = await view(range(0, 2));

      expect(dateList(roomRow(res.body))).toEqual(nightDates(0, 2));
    });

    it('lists the nights in date order', async () => {
      for (const offset of [3, 1, 2]) await insertNight(day(offset));
      const res = await view(range(1, 3));
      expect(dateList(roomRow(res.body))).toEqual(nightDates(1, 3));
    });

    it('omits dates on which no availability is defined', async () => {
      await insertNight(day(0));
      await insertNight(day(2));
      const res = await view(range(0, 2));
      expect(dateList(roomRow(res.body))).toEqual([day(0), day(2)]);
    });

    it('lists a room with no nights in the range with an empty nights array', async () => {
      const res = await view(range(0, 2));
      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toEqual([]);
    });

    it('accepts a single day', async () => {
      await insertNight(day(4));
      const res = await view(range(4, 4));
      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toHaveLength(1);
    });

    it('allows a range in the past', async () => {
      await insertNight(day(-3));
      const res = await view(range(-5, -1));
      expect(res.status).toBe(200);
      expect(roomRow(res.body)?.nights).toHaveLength(1);
    });

    it('accepts the longest range and rejects one night more', async () => {
      expect((await view(range(0, MAX_NIGHTS - 1))).status).toBe(200);
      const tooLong = await view(range(0, MAX_NIGHTS));
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('the rooms listed', () => {
    // GEN-05: the rows (rooms) are paged, 10 by default, each with every night of the range.
    it('pages the rooms, 10 by default, in room-number order', async () => {
      // With the fixture's room 101, the hotel has 13 rooms (numeric order: 1..12, 101).
      const ids: Types.ObjectId[] = [];
      for (let n = 1; n <= 12; n++) {
        ids.push(await insertRoom(hotelId, { roomNumber: String(n) }));
      }
      await insertNight(day(0), {}, ids[11]);

      const first = await view(range(0, 2));
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ page: 1, limit: 10, total: 13 });
      expect(first.body.items.map((room: RoomView) => room.roomNumber)).toEqual(
        ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'],
      );

      const second = await view({ ...range(0, 2), page: '2' });
      expect(second.body).toMatchObject({ page: 2, limit: 10, total: 13 });
      expect(
        second.body.items.map((room: RoomView) => room.roomNumber),
      ).toEqual(['11', '12', '101']);
      // Room 12's night is on page 2, with its row.
      expect(dateList(roomRow(second.body, ids[11]))).toEqual([day(0)]);

      const small = await view({ ...range(0, 2), limit: '5', page: '3' });
      expect(small.body.items.map((room: RoomView) => room.roomNumber)).toEqual(
        ['11', '12', '101'],
      );
    });

    it('lists every active room of the hotel ordered by room number', async () => {
      const second = await insertRoom(hotelId, { roomNumber: '102' });
      const tenth = await insertRoom(hotelId, { roomNumber: '1010' });
      const first = await insertRoom(hotelId, { roomNumber: '100' });
      await insertNight(day(0), {}, second);

      const res = await view(range(0, 1));

      expect(res.body.items.map((room: RoomView) => room.roomId)).toEqual([
        first.toString(),
        roomId.toString(),
        second.toString(),
        tenth.toString(),
      ]);
      expect(roomRow(res.body, second)?.nights).toHaveLength(1);
    });

    it('keeps each room’s nights apart', async () => {
      const other = await insertRoom(hotelId, { roomNumber: '102' });
      await insertNight(day(0));
      await insertNight(
        day(1),
        { status: 'BLOCKED', blockedReason: 'x' },
        other,
      );

      const res = await view(range(0, 1));

      expect(dateList(roomRow(res.body))).toEqual([day(0)]);
      expect(roomRow(res.body, other)?.nights[0].status).toBe('BLOCKED');
    });

    it('excludes inactive and deleted rooms', async () => {
      await insertRoom(hotelId, { roomNumber: '200', status: 'INACTIVE' });
      await insertRoom(hotelId, { roomNumber: '201', deletedAt: new Date() });

      const res = await view(range(0, 1));

      expect(res.body.items.map((room: RoomView) => room.roomNumber)).toEqual([
        '101',
      ]);
    });

    it('drops a room once it has been deactivated through the API', async () => {
      const gone = await insertRoom(hotelId, { roomNumber: '300' });
      await http()
        .patch(`/api/hotels/${hotelId.toString()}/rooms/${gone.toString()}`)
        .set('Cookie', moderatorCookie)
        .send({ status: 'INACTIVE' });

      const res = await view(range(0, 1));

      expect(roomRow(res.body, gone)).toBeUndefined();
    });

    it("does not leak another hotel's rooms or nights", async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const otherRoom = await insertRoom(otherHotel, { roomNumber: '999' });
      await connection.collection('room_availabilities').insertOne({
        roomId: otherRoom,
        hotelId: otherHotel,
        localDate: day(0),
        status: 'BLOCKED',
        priceMinor: 1,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: 'secret',
      });

      const res = await view(range(0, 1));

      expect(res.body.items.map((room: RoomView) => room.roomId)).toEqual([
        roomId.toString(),
      ]);
      expect(JSON.stringify(res.body)).not.toContain('secret');
    });

    // M-15: the type filter narrows the rows and total; roomTypes lists every active type.
    it('filters the rooms by type and lists the room types of the hotel', async () => {
      await insertRoom(hotelId, { roomNumber: '102', roomType: 'SUITE' });
      await insertRoom(hotelId, {
        roomNumber: '103',
        roomType: 'SINGLE',
        status: 'INACTIVE',
      });

      const all = await view(range(0, 1));
      expect(all.body).toMatchObject({
        total: 2,
        roomTypes: ['DOUBLE', 'SUITE'],
      });

      const suites = await view({ ...range(0, 1), roomType: ' SUITE ' });
      expect(suites.status).toBe(200);
      expect(suites.body).toMatchObject({
        total: 1,
        roomTypes: ['DOUBLE', 'SUITE'],
      });
      expect(
        suites.body.items.map((room: RoomView) => room.roomNumber),
      ).toEqual(['102']);

      const none = await view({ ...range(0, 1), roomType: 'PENTHOUSE' });
      expect(none.body).toMatchObject({ total: 0, items: [] });
    });

    it('returns an empty room list for a hotel without rooms', async () => {
      await connection.collection('rooms').deleteMany({});
      const res = await view(range(0, 1));
      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
    });
  });

  describe('validation', () => {
    it.each([
      ['missing startDate', { endDate: '2030-12-02' }],
      ['missing endDate', { startDate: '2030-12-01' }],
      ['no dates', {}],
      ['malformed date', { startDate: '12/01/2030', endDate: '2030-12-02' }],
      ['impossible date', { startDate: '2030-02-30', endDate: '2030-03-02' }],
      [
        'date with a time',
        { startDate: '2030-12-01T10:00:00Z', endDate: '2030-12-02' },
      ],
      [
        'endDate before startDate',
        { startDate: '2030-12-05', endDate: '2030-12-01' },
      ],
      [
        'unknown parameter',
        { startDate: '2030-12-01', endDate: '2030-12-02', roomId: 'x' },
      ],
    ])('rejects %s', async (_name, query) => {
      const res = await view(query as Record<string, string>);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('access', () => {
    it('rejects an unauthenticated caller', async () => {
      expect((await view(range(0, 1), hotelId, null)).status).toBe(401);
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
        const res = await view(range(0, 1), hotelId, await loggedIn(email));
        expect(res.status).toBe(403);
      }
    });

    it('rejects a moderator assigned to a different hotel', async () => {
      const otherHotel = await insertHotel({ name: 'Other' });
      const res = await view(range(0, 1), otherHotel);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("returns 404 when the moderator's hotel is inactive", async () => {
      await connection
        .collection('hotels')
        .updateOne({ _id: hotelId }, { $set: { isActive: false } });
      const res = await view(range(0, 1));
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });
});
