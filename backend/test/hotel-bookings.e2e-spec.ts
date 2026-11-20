// HTL-16 + HTL-18: POST /api/hotel-bookings and GET /api/hotel-bookings/:id.
// HTL-20: GET /api/hotel-bookings (your reservations by group).
// HTL-16: "book one or more available rooms in the same hotel for the same dates in one
// reservation, assigning adults and children (ages 0-17) to each room, with at least one adult per
// reservation. No room's guests may exceed its maximum occupancy. The total price is the sum over
// rooms of nights x that room's price at booking time."
// HTL-18: "hold all selected rooms together for 10 minutes as one Pending Payment reservation. If
// any room overlaps a Confirmed reservation, an unexpired hold or a blocked range, the whole
// request is rejected and nothing is held. If payment does not succeed within the hold, the
// reservation becomes Expired and the rooms are released. Dates must satisfy check-out after
// check-in and check-in not in the past."
// Fixtures are written to the database; requests go over HTTP. The expiry sweep is called directly
// with a later `now`, so no test waits for the clock.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { HotelCheckoutService } from '../src/modules/hotel-bookings/hotel-checkout.service';
import { PaymentsService } from '../src/modules/payments/payments.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const ZONE = 'Africa/Cairo';
const HOLD_MS = 10 * 60_000;

const localToday = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const shift = (date: string, days: number) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const day = (offset: number) => shift(localToday(ZONE), offset);

const CHECK_IN = day(10);
const SECOND_NIGHT = day(11);
const CHECK_OUT = day(12);
const STAY_NIGHTS = [CHECK_IN, SECOND_NIGHT];

describe('Hotel reservations (e2e, HTL-16, HTL-18)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerId: Types.ObjectId;
  let traveler: string;
  let other: string;
  let otherId: Types.ObjectId;
  let unverified: string;
  let moderator: string;
  let hotelId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const service = () => testApp.app.get(HotelCheckoutService);
  const col = (name: string) => connection.collection(name);

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const book = (body: Record<string, unknown>, cookie = traveler) =>
    http().post('/api/hotel-bookings').set('Cookie', cookie).send(body);
  const getReservation = (id: string, cookie = traveler) =>
    http().get(`/api/hotel-bookings/${id}`).set('Cookie', cookie);
  const stay = (
    rooms: { roomId: Types.ObjectId; adults: number; childAges?: number[] }[],
    fields: Record<string, unknown> = {},
  ) => ({
    hotelId: hotelId.toString(),
    checkInDate: CHECK_IN,
    checkOutDate: CHECK_OUT,
    rooms: rooms.map((room) => ({ ...room, roomId: room.roomId.toString() })),
    ...fields,
  });

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('hotels').insertOne({
      _id,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: ZONE,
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

  // A room with an AVAILABLE night for each date (overridden per date by `nights`).
  const insertRoom = async (
    fields: Record<string, unknown> = {},
    nights: Record<string, Record<string, unknown>> = {},
    dates: string[] = STAY_NIGHTS,
    hotel: Types.ObjectId = hotelId,
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    const price = (fields.basePriceMinor as number | undefined) ?? 10000;
    await col('rooms').insertOne({
      _id,
      hotelId: hotel,
      roomNumber: `R-${_id.toString().slice(-6)}`,
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      amenities: [],
      images: [],
      basePriceMinor: price,
      currency: 'USD',
      status: 'ACTIVE',
      deletedAt: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    for (const localDate of dates) {
      await col('room_availabilities').insertOne({
        roomId: _id,
        hotelId: hotel,
        localDate,
        status: 'AVAILABLE',
        priceMinor: price,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: null,
        createdAt: now,
        updatedAt: now,
        ...nights[localDate],
      });
    }
    return _id;
  };

  const nightsOf = (roomId: Types.ObjectId) =>
    col('room_availabilities')
      .find({ roomId })
      .sort({ localDate: 1 })
      .toArray();
  const heldNights = () =>
    col('room_availabilities').countDocuments({ status: 'HELD' });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    otherId = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'unverified@example.com',
      password: PASSWORD,
      emailVerifiedAt: null,
    });
    await insertUser(connection, {
      email: 'moderator@example.com',
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: {
        providerType: 'HOTEL',
        providerId: new Types.ObjectId(),
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    unverified = await login('unverified@example.com');
    moderator = await login('moderator@example.com');
  });

  beforeEach(async () => {
    for (const name of [
      'hotels',
      'rooms',
      'room_availabilities',
      'hotel_bookings',
    ]) {
      await col(name).deleteMany({});
    }
    hotelId = await insertHotel();
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('booking several rooms in one reservation (HTL-16)', () => {
    it('holds every night of every room as one Pending Payment reservation for 10 minutes', async () => {
      const double = await insertRoom({
        roomNumber: '101',
        basePriceMinor: 10000,
      });
      const family = await insertRoom({
        roomNumber: '102',
        roomType: 'FAMILY',
        maxOccupancy: 4,
        basePriceMinor: 15000,
      });
      const before = Date.now();

      const res = await book(
        stay([
          { roomId: double, adults: 2 },
          { roomId: family, adults: 1, childAges: [0, 17, 9] },
        ]),
      );

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        status: 'PENDING_PAYMENT',
        hotel: { id: hotelId.toString(), name: 'Nile Palace' },
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        nightCount: 2,
        guestCount: 6,
        rooms: [
          {
            roomId: double.toString(),
            roomNumber: '101',
            roomType: 'DOUBLE',
            maxOccupancy: 2,
            adults: 2,
            childAges: [],
            pricePerNightMinor: 10000,
            nights: [
              { localDate: CHECK_IN, priceMinor: 10000 },
              { localDate: SECOND_NIGHT, priceMinor: 10000 },
            ],
            subtotalMinor: 20000,
          },
          {
            roomId: family.toString(),
            roomNumber: '102',
            roomType: 'FAMILY',
            adults: 1,
            childAges: [0, 17, 9],
            pricePerNightMinor: 15000,
            subtotalMinor: 30000,
          },
        ],
        // "the sum over rooms of nights x that room's price"
        price: { currency: 'USD', totalMinor: 50000 },
      });
      const holdEnd = new Date(res.body.holdExpiresAt).getTime();
      expect(holdEnd).toBeGreaterThanOrEqual(before + HOLD_MS);
      expect(holdEnd).toBeLessThanOrEqual(Date.now() + HOLD_MS);

      for (const roomId of [double, family]) {
        const nights = await nightsOf(roomId);
        expect(nights).toHaveLength(2);
        for (const night of nights) {
          expect(night.status).toBe('HELD');
          expect(night.bookingId?.toString()).toBe(res.body.id);
          expect((night.heldUntil as Date).getTime()).toBe(holdEnd);
        }
      }
      const stored = await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(res.body.id as string),
      });
      expect(stored).toMatchObject({
        userId: travelerId,
        status: 'PENDING_PAYMENT',
        guestCount: 6,
        bookingReference: null,
      });
    });

    it('charges the price at booking time: a later price change does not alter the reservation', async () => {
      const roomId = await insertRoom({ basePriceMinor: 10000 });

      const res = await book(stay([{ roomId, adults: 1 }]));
      await col('rooms').updateOne(
        { _id: roomId },
        { $set: { basePriceMinor: 99000 } },
      );
      const read = await getReservation(res.body.id as string);

      expect(res.status).toBe(201);
      expect(read.status).toBe(200);
      expect(read.body.price.totalMinor).toBe(20000);
      expect(read.body.rooms[0].pricePerNightMinor).toBe(10000);
    });

    it("uses the room's current price per night, not an older price left on a night", async () => {
      const roomId = await insertRoom(
        { basePriceMinor: 12000 },
        {
          [CHECK_IN]: { priceMinor: 5000 },
        },
      );

      const res = await book(stay([{ roomId, adults: 1 }]));

      expect(res.status).toBe(201);
      expect(res.body.price.totalMinor).toBe(24000);
    });

    it('lets a room hold only children when another room has an adult', async () => {
      const parents = await insertRoom();
      const kids = await insertRoom();

      const res = await book(
        stay([
          { roomId: parents, adults: 2 },
          { roomId: kids, adults: 0, childAges: [8, 10] },
        ]),
      );

      expect(res.status).toBe(201);
      expect(res.body.guestCount).toBe(4);
    });

    it('accepts a stay starting today in the hotel time zone', async () => {
      const today = day(0);
      const roomId = await insertRoom({}, {}, [today]);

      const res = await book(
        stay([{ roomId, adults: 1 }], {
          checkInDate: today,
          checkOutDate: day(1),
        }),
      );

      expect(res.status).toBe(201);
    });
  });

  describe('guests (HTL-16)', () => {
    it('rejects a room whose guests exceed its maximum occupancy, and holds nothing', async () => {
      const ok = await insertRoom({ maxOccupancy: 4 });
      const small = await insertRoom({ maxOccupancy: 2 });

      const res = await book(
        stay([
          { roomId: ok, adults: 2 },
          { roomId: small, adults: 1, childAges: [5, 6] },
        ]),
      );

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details['rooms.1']).toBeDefined();
      expect(await heldNights()).toBe(0);
      expect(await col('hotel_bookings').countDocuments()).toBe(0);
    });

    it('checks occupancy per room, not over the whole reservation', async () => {
      const big = await insertRoom({ maxOccupancy: 4 });
      const small = await insertRoom({ maxOccupancy: 1 });

      const res = await book(
        stay([
          { roomId: big, adults: 1 },
          { roomId: small, adults: 2 },
        ]),
      );

      expect(res.status).toBe(400);
      expect(res.body.details['rooms.1']).toBeDefined();
    });

    it('rejects a reservation without an adult', async () => {
      const roomId = await insertRoom();

      const res = await book(stay([{ roomId, adults: 0, childAges: [10] }]));

      expect(res.status).toBe(400);
      expect(res.body.details.rooms).toBeDefined();
    });

    it('rejects a room with no guest', async () => {
      const first = await insertRoom();
      const empty = await insertRoom();

      const res = await book(
        stay([
          { roomId: first, adults: 2 },
          { roomId: empty, adults: 0 },
        ]),
      );

      expect(res.status).toBe(400);
      expect(res.body.details['rooms.1']).toBeDefined();
      expect(await heldNights()).toBe(0);
    });

    it.each([
      ['a child aged 18', [18]],
      ['a negative age', [-1]],
      ['a fractional age', [2.5]],
      ['a non-number age', ['ten']],
    ])('rejects %s', async (_label, childAges) => {
      const roomId = await insertRoom({ maxOccupancy: 4 });

      const res = await book(
        stay([{ roomId, adults: 1, childAges: childAges as number[] }]),
      );

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('request validation', () => {
    it.each([
      ['checkInDate', { checkInDate: 'soon' }],
      ['checkOutDate', { checkOutDate: CHECK_IN }],
      ['checkOutDate', { checkInDate: CHECK_OUT, checkOutDate: CHECK_IN }],
      ['checkInDate', { checkInDate: day(-2), checkOutDate: day(-1) }],
      ['hotelId', { hotelId: 'nope' }],
      ['rooms', { rooms: [] }],
    ])('rejects %s: %j', async (field, fields) => {
      const roomId = await insertRoom();

      const res = await book(stay([{ roomId, adults: 1 }], fields));

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field]).toBeDefined();
    });

    it('rejects the same room twice, more than 9 rooms, and a sent price', async () => {
      const roomId = await insertRoom();

      const twice = await book(
        stay([
          { roomId, adults: 1 },
          { roomId, adults: 1 },
        ]),
      );
      const tooMany = await book(
        stay(
          Array.from({ length: 10 }, () => ({
            roomId: new Types.ObjectId(),
            adults: 1,
          })),
        ),
      );
      const priced = await book({
        ...stay([{ roomId, adults: 1 }]),
        totalMinor: 1,
      });

      expect([twice.status, tooMany.status, priced.status]).toEqual([
        400, 400, 400,
      ]);
      expect(twice.body.details.rooms).toBeDefined();
      expect(tooMany.body.details.rooms).toBeDefined();
      expect(await heldNights()).toBe(0);
    });

    it('returns 404 for an unknown or deactivated hotel (ACC-15)', async () => {
      const roomId = await insertRoom();
      const unknown = await book(
        stay([{ roomId, adults: 1 }], {
          hotelId: new Types.ObjectId().toString(),
        }),
      );
      await col('hotels').updateOne(
        { _id: hotelId },
        { $set: { isActive: false } },
      );
      const inactive = await book(stay([{ roomId, adults: 1 }]));

      expect([unknown.status, inactive.status]).toEqual([404, 404]);
      expect(await heldNights()).toBe(0);
    });

    it("returns 404 for a room of another hotel, and holds none of this hotel's rooms", async () => {
      const mine = await insertRoom();
      const otherHotel = await insertHotel({ name: 'Other' });
      const theirs = await insertRoom({}, {}, STAY_NIGHTS, otherHotel);

      const res = await book(
        stay([
          { roomId: mine, adults: 1 },
          { roomId: theirs, adults: 1 },
        ]),
      );

      expect(res.status).toBe(404);
      expect(res.body.details['rooms.1.roomId']).toBeDefined();
      expect(await heldNights()).toBe(0);
    });
  });

  describe('all rooms or nothing (HTL-18)', () => {
    it.each([
      ['a blocked range', { status: 'BLOCKED', blockedReason: 'Repairs' }],
      [
        'a confirmed reservation',
        { status: 'BOOKED', bookingId: new Types.ObjectId() },
      ],
      [
        'an unexpired hold',
        {
          status: 'HELD',
          bookingId: new Types.ObjectId(),
          heldUntil: new Date(Date.now() + HOLD_MS),
        },
      ],
    ])(
      'rejects the whole request when one room overlaps %s, and holds nothing',
      async (_label, night) => {
        const free = await insertRoom();
        const taken = await insertRoom({}, { [SECOND_NIGHT]: night });

        const res = await book(
          stay([
            { roomId: free, adults: 1 },
            { roomId: taken, adults: 1 },
          ]),
        );

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('ROOMS_UNAVAILABLE');
        expect((await nightsOf(free)).map((n) => n.status)).toEqual([
          'AVAILABLE',
          'AVAILABLE',
        ]);
        expect(await col('hotel_bookings').countDocuments()).toBe(0);
      },
    );

    it('rejects a room that is not bookable on every night of the stay', async () => {
      const free = await insertRoom();
      const partial = await insertRoom({}, {}, [CHECK_IN]);

      const res = await book(
        stay([
          { roomId: free, adults: 1 },
          { roomId: partial, adults: 1 },
        ]),
      );

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOMS_UNAVAILABLE');
      expect(await heldNights()).toBe(0);
    });

    it.each([
      ['deactivated', { status: 'INACTIVE' }],
      ['deleted', { deletedAt: new Date() }],
    ])('rejects a %s room (HTL-06)', async (_label, fields) => {
      const free = await insertRoom();
      const gone = await insertRoom(fields);

      const res = await book(
        stay([
          { roomId: free, adults: 1 },
          { roomId: gone, adults: 1 },
        ]),
      );

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOMS_UNAVAILABLE');
      expect(await heldNights()).toBe(0);
    });

    it('books a room whose earlier hold has ended, expiring that reservation first', async () => {
      const roomId = await insertRoom();
      const first = await book(stay([{ roomId, adults: 1 }]), other);
      expect(first.status).toBe(201);
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(first.body.id as string) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );
      await col('room_availabilities').updateMany(
        { roomId },
        { $set: { heldUntil: new Date(Date.now() - 1000) } },
      );

      const second = await book(stay([{ roomId, adults: 1 }]));

      expect(second.status).toBe(201);
      const earlier = await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(first.body.id as string),
      });
      expect(earlier?.status).toBe('EXPIRED');
      for (const night of await nightsOf(roomId)) {
        expect(night.bookingId?.toString()).toBe(second.body.id);
      }
    });

    it('never holds a night twice when many requests race for the same room', async () => {
      const roomId = await insertRoom();

      const results = await Promise.all(
        Array.from({ length: 20 }, () => book(stay([{ roomId, adults: 1 }]))),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(19);
      expect(await col('hotel_bookings').countDocuments()).toBe(1);
      const winner = results.find((res) => res.status === 201)!;
      for (const night of await nightsOf(roomId)) {
        expect(night.bookingId?.toString()).toBe(winner.body.id);
      }
    });

    it('never splits overlapping multi-room requests: each wins all its rooms or none', async () => {
      const a = await insertRoom();
      const b = await insertRoom();
      const c = await insertRoom();

      const results = await Promise.all([
        book(
          stay([
            { roomId: a, adults: 1 },
            { roomId: b, adults: 1 },
          ]),
        ),
        book(
          stay([
            { roomId: b, adults: 1 },
            { roomId: c, adults: 1 },
          ]),
          other,
        ),
        book(
          stay([
            { roomId: a, adults: 1 },
            { roomId: c, adults: 1 },
          ]),
        ),
      ]);

      const created = results.filter((res) => res.status === 201);
      expect(created).toHaveLength(1);
      expect(
        results.filter((res) => res.status !== 201).map((res) => res.status),
      ).toEqual([409, 409]);
      const winnerRooms = (created[0].body.rooms as { roomId: string }[]).map(
        (room) => room.roomId,
      );
      for (const roomId of [a, b, c]) {
        const statuses = (await nightsOf(roomId)).map((night) => night.status);
        const expected = winnerRooms.includes(roomId.toString())
          ? 'HELD'
          : 'AVAILABLE';
        expect(statuses).toEqual([expected, expected]);
      }
    });
  });

  describe('expiry (HTL-18)', () => {
    const afterHold = () => new Date(Date.now() + HOLD_MS + 60_000);

    it('expires an unpaid reservation and releases its rooms when the hold ends', async () => {
      const a = await insertRoom();
      const b = await insertRoom();
      const onExpired = jest.spyOn(
        testApp.app.get(PaymentsService),
        'onBookingExpired',
      );
      const res = await book(
        stay([
          { roomId: a, adults: 1 },
          { roomId: b, adults: 1 },
        ]),
      );

      const expired = await service().sweepExpiredBookings(afterHold());

      expect(expired).toBe(1);
      const stored = await col('hotel_bookings').findOne({
        _id: new Types.ObjectId(res.body.id as string),
      });
      expect(stored?.status).toBe('EXPIRED');
      for (const roomId of [a, b]) {
        for (const night of await nightsOf(roomId)) {
          expect(night).toMatchObject({
            status: 'AVAILABLE',
            bookingId: null,
            heldUntil: null,
          });
        }
      }
      // PAY-01: "when the hold expires the PaymentIntent is cancelled".
      expect(onExpired).toHaveBeenCalledWith('HOTEL', res.body.id);
    });

    it('does nothing before the hold ends', async () => {
      const roomId = await insertRoom();
      await book(stay([{ roomId, adults: 1 }]));

      expect(await service().sweepExpiredBookings()).toBe(0);
      expect(await heldNights()).toBe(2);
    });

    it('releases a reservation once however many sweeps race, and never touches other holds', async () => {
      const roomId = await insertRoom();
      const res = await book(stay([{ roomId, adults: 1 }]));
      const now = afterHold();

      const counts = await Promise.all(
        Array.from({ length: 5 }, () => service().sweepExpiredBookings(now)),
      );
      const rebooked = await book(stay([{ roomId, adults: 1 }]), other);
      // Expiring the first reservation again must not release the new hold on the same nights.
      const again = await service().expireBooking(res.body.id as string, now);

      expect(counts.reduce((sum, n) => sum + n, 0)).toBe(1);
      expect(rebooked.status).toBe(201);
      expect(again).toBe(false);
      for (const night of await nightsOf(roomId)) {
        expect(night.status).toBe('HELD');
        expect(night.bookingId?.toString()).toBe(rebooked.body.id);
      }
    });

    it('never expires a confirmed reservation', async () => {
      const roomId = await insertRoom();
      const res = await book(stay([{ roomId, adults: 1 }]));
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(res.body.id as string) },
        { $set: { status: 'CONFIRMED' } },
      );

      expect(await service().sweepExpiredBookings(afterHold())).toBe(0);
      expect(await heldNights()).toBe(2);
    });

    it('shows an ended hold as Expired when its owner opens it, releasing the rooms', async () => {
      const roomId = await insertRoom();
      const res = await book(stay([{ roomId, adults: 1 }]));
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(res.body.id as string) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );

      const read = await getReservation(res.body.id as string);

      expect(read.status).toBe(200);
      expect(read.body.status).toBe('EXPIRED');
      expect(await heldNights()).toBe(0);
    });
  });

  describe('access', () => {
    it('shows the owner their Pending Payment reservation', async () => {
      const roomId = await insertRoom();
      const res = await book(stay([{ roomId, adults: 1 }]));

      const read = await getReservation(res.body.id as string);

      expect(read.status).toBe(200);
      expect(read.body).toEqual(res.body);
    });

    it("hides another user's reservation and unknown ids behind 404 (ACC-11)", async () => {
      const roomId = await insertRoom();
      const res = await book(stay([{ roomId, adults: 1 }]));

      const others = await getReservation(res.body.id as string, other);
      const unknown = await getReservation(new Types.ObjectId().toString());
      const malformed = await getReservation('nope');

      expect([others.status, unknown.status, malformed.status]).toEqual([
        404, 404, 404,
      ]);
    });

    it('requires a session, a traveler and a verified email to book', async () => {
      const roomId = await insertRoom();
      const body = stay([{ roomId, adults: 1 }]);

      const guest = await http().post('/api/hotel-bookings').send(body);
      const notVerified = await book(body, unverified);
      const mod = await book(body, moderator);

      expect(guest.status).toBe(401);
      expect(notVerified.status).toBe(403);
      expect(notVerified.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(mod.status).toBe(403);
      expect(await heldNights()).toBe(0);
    });
  });

  // HTL-20: "view their hotel reservations grouped as Upcoming, Past and Cancelled, showing
  // reference, hotel, rooms, dates, guests, total and status, and to open full details."
  // Reservations are written directly with the status under test: Completed and Cancelled cannot
  // be reached over HTTP yet (the completion job and HTL-21 are not built).
  describe('listing your reservations by group (HTL-20)', () => {
    let referenceSeq = 0;

    const insertBooking = async (
      fields: Record<string, unknown> = {},
      timeZone = ZONE,
    ) => {
      const _id = new Types.ObjectId();
      const createdAt = new Date();
      referenceSeq += 1;
      await col('hotel_bookings').insertOne({
        _id,
        userId: travelerId,
        hotelId,
        rooms: [
          {
            roomId: new Types.ObjectId(),
            roomNumber: '101',
            roomType: 'DOUBLE',
            maxOccupancy: 3,
            adults: 2,
            childAges: [7],
            pricePerNightMinor: 10000,
            nights: [
              { localDate: CHECK_IN, priceMinor: 10000 },
              { localDate: SECOND_NIGHT, priceMinor: 10000 },
            ],
            subtotalMinor: 20000,
          },
        ],
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        nightCount: 2,
        guestCount: 3,
        status: 'CONFIRMED',
        holdExpiresAt: new Date(createdAt.getTime() + HOLD_MS),
        priceSnapshot: { currency: 'USD', totalMinor: 20000 },
        policySnapshot: {
          cancellationPolicy: null,
          checkInTime: '14:00',
          checkOutTime: '12:00',
          timeZone,
        },
        policyAcceptedAt: createdAt,
        bookingReference: `HTL-REF-${referenceSeq}`,
        confirmedAt: createdAt,
        completedAt: null,
        paymentStatus: 'SUCCEEDED',
        latestPaymentId: null,
        cancelledAt: null,
        cancelledBy: null,
        cancellationReason: null,
        refundDueMinor: null,
        createdAt,
        updatedAt: createdAt,
        ...fields,
      });
      return _id.toString();
    };

    const list = (
      query: Record<string, string | number> = {},
      cookie = traveler,
    ) => http().get('/api/hotel-bookings').query(query).set('Cookie', cookie);
    const ids = (res: request.Response) =>
      (res.body.items as { id: string }[]).map((item) => item.id);

    it('shows each row with its reference, hotel, rooms, dates, guests, total and status', async () => {
      const id = await insertBooking();

      const res = await list({ group: 'UPCOMING' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        items: [
          {
            id,
            status: 'CONFIRMED',
            bookingReference: expect.stringMatching(/^HTL-REF-/),
            hotel: { id: hotelId.toString(), name: 'Nile Palace' },
            rooms: [
              {
                roomId: expect.any(String),
                roomNumber: '101',
                roomType: 'DOUBLE',
                adults: 2,
                childAges: [7],
              },
            ],
            checkInDate: CHECK_IN,
            checkOutDate: CHECK_OUT,
            nightCount: 2,
            guestCount: 3,
            price: { currency: 'USD', totalMinor: 20000 },
            createdAt: expect.any(String),
            cancelledAt: null,
          },
        ],
        page: 1,
        limit: 10,
        total: 1,
      });
    });

    it('lists Confirmed stays not checked out yet as Upcoming (the default), soonest first', async () => {
      const later = await insertBooking({
        checkInDate: day(20),
        checkOutDate: day(22),
      });
      const soon = await insertBooking({
        checkInDate: day(1),
        checkOutDate: day(3),
      });
      const inProgress = await insertBooking({
        checkInDate: day(-1),
        checkOutDate: day(0),
      });
      await insertBooking({ checkInDate: day(-5), checkOutDate: day(-1) }); // past
      await insertBooking({ status: 'CANCELLED', cancelledAt: new Date() });
      await insertBooking({
        status: 'PENDING_PAYMENT',
        bookingReference: null,
      });
      await insertBooking({ status: 'EXPIRED', bookingReference: null });

      const byDefault = await list();
      const explicit = await list({ group: 'UPCOMING' });

      expect(byDefault.status).toBe(200);
      expect(ids(byDefault)).toEqual([inProgress, soon, later]);
      expect(byDefault.body.total).toBe(3);
      expect(explicit.body).toEqual(byDefault.body);
    });

    it('lists Completed stays and Confirmed stays already checked out as Past, latest first', async () => {
      const lastWeek = await insertBooking({
        checkInDate: day(-9),
        checkOutDate: day(-7),
      });
      const completed = await insertBooking({
        status: 'COMPLETED',
        checkInDate: day(-4),
        checkOutDate: day(-2),
        completedAt: new Date(),
      });
      await insertBooking(); // upcoming
      await insertBooking({ status: 'CANCELLED', checkOutDate: day(-1) });
      await insertBooking({
        status: 'EXPIRED',
        bookingReference: null,
        checkOutDate: day(-1),
      });

      const res = await list({ group: 'PAST' });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([completed, lastWeek]);
      expect(res.body.total).toBe(2);
    });

    it('lists only Cancelled reservations as Cancelled, most recently cancelled first', async () => {
      const earlier = await insertBooking({
        status: 'CANCELLED',
        cancelledAt: new Date(Date.now() - 60_000),
        cancelledBy: 'USER',
      });
      const recent = await insertBooking({
        status: 'CANCELLED',
        cancelledAt: new Date(),
        cancelledBy: 'HOTEL',
      });
      await insertBooking();
      await insertBooking({ status: 'EXPIRED', bookingReference: null });

      const res = await list({ group: 'CANCELLED' });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([recent, earlier]);
      expect(res.body.items[0].status).toBe('CANCELLED');
      expect(res.body.items[0].cancelledAt).toEqual(expect.any(String));
    });

    it("compares the check-out with today in each reservation's hotel time zone", async () => {
      // Kiritimati (UTC+14) is always at least one calendar day ahead of Pago Pago (UTC-11).
      const ahead = 'Pacific/Kiritimati';
      const behind = 'Pacific/Pago_Pago';
      // Checked out yesterday in Kiritimati, which is today or later in Pago Pago.
      const endedAhead = await insertBooking(
        {
          checkOutDate: shift(localToday(ahead), -1),
          checkInDate: shift(localToday(ahead), -3),
        },
        ahead,
      );
      // Checks out today in Pago Pago, which is already yesterday or earlier in Kiritimati.
      const endsTodayBehind = await insertBooking(
        {
          checkOutDate: localToday(behind),
          checkInDate: shift(localToday(behind), -2),
        },
        behind,
      );

      const upcoming = await list({ group: 'UPCOMING' });
      const past = await list({ group: 'PAST' });

      expect(ids(upcoming)).toEqual([endsTodayBehind]);
      expect(ids(past)).toEqual([endedAhead]);
    });

    it('pages through a group (GEN-05)', async () => {
      const all: string[] = [];
      for (let offset = 1; offset <= 5; offset += 1) {
        all.push(
          await insertBooking({
            checkInDate: day(offset),
            checkOutDate: day(offset + 1),
          }),
        );
      }

      const second = await list({ page: 2, limit: 2 });
      const last = await list({ page: 3, limit: 2 });

      expect(second.body).toMatchObject({ page: 2, limit: 2, total: 5 });
      expect(ids(second)).toEqual(all.slice(2, 4));
      expect(ids(last)).toEqual(all.slice(4));
    });

    it("never lists another user's reservations (ACC-11)", async () => {
      const mine = await insertBooking();
      await insertBooking({ userId: otherId });

      const res = await list();
      const theirs = await list({}, other);

      expect(ids(res)).toEqual([mine]);
      expect(theirs.body.total).toBe(1);
      expect(ids(theirs)).not.toContain(mine);
    });

    it('opens a listed reservation in full (GET /:id)', async () => {
      const id = await insertBooking();

      const [row] = (await list()).body.items as { id: string }[];
      const read = await getReservation(row.id);

      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({
        id,
        status: 'CONFIRMED',
        paymentStatus: 'SUCCEEDED',
        refund: null,
      });
      expect(read.body.rooms[0].nights).toHaveLength(2);
    });

    it('rejects an unknown group, a bad page or an unknown field', async () => {
      const group = await list({ group: 'SOON' });
      const page = await list({ page: 0 });
      const limit = await list({ limit: 101 });
      const field = await list({ status: 'CONFIRMED' });

      for (const res of [group, page, limit, field]) {
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('requires a session and the traveler role', async () => {
      const guest = await http().get('/api/hotel-bookings');
      const mod = await list({}, moderator);
      const notVerified = await list({}, unverified);

      expect(guest.status).toBe(401);
      expect(mod.status).toBe(403);
      expect(notVerified.status).toBe(200);
    });
  });
});
