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
const HOTEL_ZONE = 'Africa/Cairo';

const localDate = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

const dayOffset = (days: number) => {
  const shifted = new Date(`${localDate(new Date(), HOTEL_ZONE)}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const CHECK_IN = dayOffset(10);
const SECOND_NIGHT = dayOffset(11);
const CHECK_OUT = dayOffset(12);
const STAY = { checkInDate: CHECK_IN, checkOutDate: CHECK_OUT };

const POLICY = {
  version: 1,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  refundable: true,
  tiers: [{ minHoursBefore: 48, refundPercent: 100, flatFeeMinor: 0 }],
  description: 'Free cancellation up to 48 hours before check-in',
};

const IMAGE = {
  _id: new Types.ObjectId(),
  url: '/uploads/hotel.png',
  storageKey: 'hotel.png',
  mimeType: 'image/png',
  sizeBytes: 123,
  uploadedAt: new Date('2026-01-01T00:00:00.000Z'),
};

describe('GET /api/hotels/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const details = (id: unknown, query: object = {}) =>
    http().get(`/api/hotels/${String(id)}`).query(query);

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotels').insertOne({
      _id,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      description: 'On the river',
      starRating: 4,
      amenities: ['wifi', 'pool'],
      images: [IMAGE],
      timeZone: HOTEL_ZONE,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: POLICY,
      houseRules: 'No smoking',
      avgRating: 4.5,
      reviewCount: 2,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  const insertRoom = async (
    hotelId: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('rooms').insertOne({
      _id,
      hotelId,
      roomNumber: _id.toString(),
      roomType: 'DOUBLE',
      maxOccupancy: 2,
      bedConfiguration: '1 queen',
      amenities: ['minibar'],
      images: [IMAGE],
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
    hotelId: Types.ObjectId,
    roomId: Types.ObjectId,
    date: string,
    fields: Record<string, unknown> = {},
  ) => {
    const now = new Date();
    await connection.collection('room_availabilities').insertOne({
      roomId,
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

  const insertBookableRoom = async (
    hotelId: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const roomId = await insertRoom(hotelId, fields);
    await insertNight(hotelId, roomId, CHECK_IN);
    await insertNight(hotelId, roomId, SECOND_NIGHT);
    return roomId;
  };

  const insertReview = async (
    hotelId: Types.ObjectId,
    authorUserId: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('reviews').insertOne({
      _id,
      hotelBookingId: new Types.ObjectId(),
      hotelId,
      authorUserId,
      rating: 5,
      text: 'Lovely stay',
      moderation: { isHidden: false, hiddenAt: null, hiddenBy: null, reason: null },
      editedAt: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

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
      'reviews',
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
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('profile', () => {
    it('shows a guest the full hotel profile', async () => {
      const id = await insertHotel();

      const res = await details(id);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: id.toString(),
        name: 'Nile Palace',
        address: '1 Corniche El Nil',
        cityId: 'cairo',
        countryCode: 'EG',
        description: 'On the river',
        starRating: 4,
        amenities: ['wifi', 'pool'],
        images: [
          {
            id: IMAGE._id.toString(),
            url: IMAGE.url,
            mimeType: IMAGE.mimeType,
            sizeBytes: IMAGE.sizeBytes,
            uploadedAt: IMAGE.uploadedAt.toISOString(),
          },
        ],
        timeZone: HOTEL_ZONE,
        checkInTime: '14:00',
        checkOutTime: '12:00',
        houseRules: 'No smoking',
        cancellationPolicy: {
          version: 1,
          updatedAt: POLICY.updatedAt.toISOString(),
          refundable: true,
          tiers: POLICY.tiers,
          description: POLICY.description,
        },
        avgRating: 4.5,
        reviewCount: 2,
        isActive: true,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        reviews: { items: [], page: 1, limit: 10, total: 0 },
        availableRooms: null,
      });
    });

    it('shows a logged-in user the same details', async () => {
      const id = await insertHotel();
      await insertUser(connection, { email: 'traveler@example.com', password: PASSWORD });
      const login = await http()
        .post('/api/auth/login')
        .send({ email: 'traveler@example.com', password: PASSWORD });

      const guest = await details(id);
      const user = await details(id).set('Cookie', cookieHeader(login));

      expect(user.status).toBe(200);
      expect(user.body).toEqual(guest.body);
    });

    it('reports a hotel with no cancellation policy as null', async () => {
      const id = await insertHotel({ cancellationPolicy: null });

      const res = await details(id);

      expect(res.status).toBe(200);
      expect(res.body.cancellationPolicy).toBeNull();
    });

    it('never exposes storage keys', async () => {
      const id = await insertHotel();
      await insertBookableRoom(id);

      const res = await details(id, STAY);

      expect(res.status).toBe(200);
      expect(res.body.images).toHaveLength(1);
      expect(res.body.availableRooms.items[0].images).toHaveLength(1);
      expect(JSON.stringify(res.body)).not.toContain('storageKey');
    });

    it.each([
      ['a malformed id', () => 'not-an-id'],
      ['an unknown id', () => new Types.ObjectId().toString()],
    ])('returns 404 for %s', async (_label, id) => {
      const res = await details(id());

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an inactive hotel', async () => {
      const id = await insertHotel({ isActive: false });

      const res = await details(id);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });

  describe('reviews', () => {
    it('lists visible reviews newest first with the author name only', async () => {
      const id = await insertHotel();
      const author = await insertUser(connection, {
        email: 'author@example.com',
        password: PASSWORD,
        name: 'Jane Reviewer',
      });
      const older = await insertReview(id, author, {
        text: 'Older',
        rating: 4,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
      });
      const newer = await insertReview(id, author, {
        text: 'Newer',
        createdAt: new Date('2026-02-01T00:00:00.000Z'),
      });

      const res = await details(id);

      expect(res.body.reviews.total).toBe(2);
      expect(res.body.reviews.items).toEqual([
        {
          id: newer.toString(),
          rating: 5,
          text: 'Newer',
          authorName: 'Jane Reviewer',
          createdAt: '2026-02-01T00:00:00.000Z',
          editedAt: null,
          replies: [],
          isHidden: false,
        },
        {
          id: older.toString(),
          rating: 4,
          text: 'Older',
          authorName: 'Jane Reviewer',
          createdAt: '2026-01-01T00:00:00.000Z',
          editedAt: null,
          replies: [],
          isHidden: false,
        },
      ]);
      expect(JSON.stringify(res.body)).not.toContain('author@example.com');
      expect(JSON.stringify(res.body)).not.toContain(author.toString());
    });

    it('excludes hidden reviews and reviews of other hotels', async () => {
      const id = await insertHotel();
      const other = await insertHotel({ name: 'Other' });
      const author = await insertUser(connection, {
        email: 'author@example.com',
        password: PASSWORD,
      });
      await insertReview(id, author, { text: 'Visible' });
      await insertReview(id, author, {
        text: 'Hidden',
        moderation: { isHidden: true, hiddenAt: new Date(), hiddenBy: null, reason: 'spam' },
      });
      await insertReview(other, author, { text: 'Other hotel' });

      const res = await details(id);

      expect(res.body.reviews.total).toBe(1);
      expect(res.body.reviews.items.map((item: { text: string }) => item.text)).toEqual([
        'Visible',
      ]);
    });

    it('keeps a deactivated reviewer\'s review, shown as "Deleted user" (ACC-12)', async () => {
      const id = await insertHotel();
      const gone = await insertUser(connection, {
        email: 'gone@example.com',
        password: PASSWORD,
        name: 'Gone Reviewer',
        status: 'DEACTIVATED',
      });
      await insertReview(id, gone, { text: 'Still useful' });

      const res = await details(id);

      expect(res.body.reviews.items).toEqual([
        expect.objectContaining({ text: 'Still useful', authorName: 'Deleted user' }),
      ]);
      expect(JSON.stringify(res.body)).not.toContain('Gone Reviewer');
    });

    it('paginates reviews', async () => {
      const id = await insertHotel();
      const author = await insertUser(connection, {
        email: 'author@example.com',
        password: PASSWORD,
      });
      for (let day = 1; day <= 3; day++) {
        await insertReview(id, author, {
          text: `Review ${day}`,
          createdAt: new Date(`2026-01-0${day}T00:00:00.000Z`),
        });
      }

      const res = await details(id, { page: 2, limit: 1 });

      expect(res.body.reviews.page).toBe(2);
      expect(res.body.reviews.limit).toBe(1);
      expect(res.body.reviews.total).toBe(3);
      expect(res.body.reviews.items.map((item: { text: string }) => item.text)).toEqual([
        'Review 2',
      ]);
    });

    it.each([
      ['page', { page: 0 }],
      ['limit', { limit: 101 }],
      ['limit', { limit: 'many' }],
    ])('rejects an invalid %s: %j', async (field, query) => {
      const id = await insertHotel();

      const res = await details(id, query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
    });
  });

  describe('available rooms', () => {
    it('returns null when no dates are provided', async () => {
      const id = await insertHotel();
      await insertBookableRoom(id);

      const res = await details(id);

      expect(res.status).toBe(200);
      expect(res.body.availableRooms).toBeNull();
    });

    // HTL-15: "type, beds, maximum occupancy, price per night and total stay price". HTL-16:
    // each night costs the room's price per night, even if a stored night has an older price.
    it('returns a free room with its type, beds, occupancy, price per night and total (HTL-15)', async () => {
      const id = await insertHotel();
      const roomId = await insertRoom(id, {
        roomNumber: '101',
        bedCount: 1,
        basePriceMinor: 10000,
      });
      await insertNight(id, roomId, CHECK_IN, { priceMinor: 10000 });
      await insertNight(id, roomId, SECOND_NIGHT, { priceMinor: 7000 });

      const res = await details(id, STAY);

      expect(res.status).toBe(200);
      expect(res.body.availableRooms.items).toEqual([
        {
          id: roomId.toString(),
          roomNumber: '101',
          roomType: 'DOUBLE',
          bedCount: 1,
          maxOccupancy: 2,
          bedConfiguration: '1 queen',
          amenities: ['minibar'],
          images: [
            {
              id: IMAGE._id.toString(),
              url: IMAGE.url,
              mimeType: IMAGE.mimeType,
              sizeBytes: IMAGE.sizeBytes,
              uploadedAt: IMAGE.uploadedAt.toISOString(),
            },
          ],
          currency: 'USD',
          pricePerNightMinor: 10000,
          nightCount: 2,
          totalMinor: 20000,
          nights: [
            { localDate: CHECK_IN, priceMinor: 10000 },
            { localDate: SECOND_NIGHT, priceMinor: 10000 },
          ],
        },
      ]);
    });

    // HTL-18: only an unexpired hold blocks a room.
    it('lists a room whose hold has ended but leaves out one with an unexpired hold', async () => {
      const id = await insertHotel();
      const ended = await insertRoom(id, { roomNumber: '101' });
      await insertNight(id, ended, CHECK_IN);
      await insertNight(id, ended, SECOND_NIGHT, {
        status: 'HELD',
        bookingId: new Types.ObjectId(),
        heldUntil: new Date(Date.now() - 60_000),
      });
      const live = await insertRoom(id, { roomNumber: '102' });
      await insertNight(id, live, CHECK_IN);
      await insertNight(id, live, SECOND_NIGHT, {
        status: 'HELD',
        bookingId: new Types.ObjectId(),
        heldUntil: new Date(Date.now() + 5 * 60_000),
      });

      const res = await details(id, STAY);

      expect(res.status).toBe(200);
      expect(
        res.body.availableRooms.items.map((room: { id: string }) => room.id),
      ).toEqual([ended.toString()]);
    });

    it('treats the check-out date as exclusive', async () => {
      const id = await insertHotel();
      const free = await insertBookableRoom(id);
      await insertNight(id, free, CHECK_OUT, { status: 'BOOKED', priceMinor: 99999 });

      const res = await details(id, STAY);

      expect(res.body.availableRooms.items).toHaveLength(1);
      expect(res.body.availableRooms.items[0].nightCount).toBe(2);
      expect(res.body.availableRooms.items[0].totalMinor).toBe(18000);
    });

    it.each(['HELD', 'BOOKED', 'BLOCKED'])(
      'excludes a room with a %s night in the stay',
      async (status) => {
        const id = await insertHotel();
        const roomId = await insertRoom(id);
        await insertNight(id, roomId, CHECK_IN);
        await insertNight(id, roomId, SECOND_NIGHT, { status });

        const res = await details(id, STAY);

        expect(res.body.availableRooms.items).toEqual([]);
      },
    );

    it('excludes a room missing a night in the stay', async () => {
      const id = await insertHotel();
      const roomId = await insertRoom(id);
      await insertNight(id, roomId, CHECK_IN);

      const res = await details(id, STAY);

      expect(res.body.availableRooms.items).toEqual([]);
    });

    it('excludes inactive and soft-deleted rooms', async () => {
      const id = await insertHotel();
      await insertBookableRoom(id, { status: 'INACTIVE' });
      await insertBookableRoom(id, { deletedAt: new Date() });

      const res = await details(id, STAY);

      expect(res.body.availableRooms.items).toEqual([]);
    });

    it("excludes another hotel's rooms", async () => {
      const id = await insertHotel();
      const other = await insertHotel({ name: 'Other' });
      await insertBookableRoom(other);

      const res = await details(id, STAY);

      expect(res.body.availableRooms.items).toEqual([]);
    });

    it('returns only the free rooms, ordered by room number', async () => {
      const id = await insertHotel();
      const second = await insertBookableRoom(id, { roomNumber: '102' });
      const first = await insertBookableRoom(id, { roomNumber: '101' });
      const taken = await insertRoom(id, { roomNumber: '103' });
      await insertNight(id, taken, CHECK_IN);
      await insertNight(id, taken, SECOND_NIGHT, { status: 'BOOKED' });

      const res = await details(id, STAY);

      expect(res.body.availableRooms.items.map((room: { id: string }) => room.id)).toEqual([
        first.toString(),
        second.toString(),
      ]);
    });

    // GEN-05: availableRooms is one page (roomsPage / roomsLimit); page / limit page the reviews.
    it('pages availableRooms with roomsPage and roomsLimit, apart from the reviews', async () => {
      const id = await insertHotel();
      for (const roomNumber of ['101', '102', '103']) {
        await insertBookableRoom(id, { roomNumber });
      }

      const first = await details(id, STAY);
      expect(first.body.availableRooms).toMatchObject({
        page: 1,
        limit: 10,
        total: 3,
      });
      expect(first.body.availableRooms.items).toHaveLength(3);

      const second = await details(id, {
        ...STAY,
        roomsPage: 2,
        roomsLimit: 2,
        page: 1,
      });
      expect(second.status).toBe(200);
      expect(second.body.availableRooms).toMatchObject({
        page: 2,
        limit: 2,
        total: 3,
      });
      expect(
        second.body.availableRooms.items.map(
          (room: { roomNumber: string }) => room.roomNumber,
        ),
      ).toEqual(['103']);
      // The reviews keep their own paging.
      expect(second.body.reviews).toMatchObject({ page: 1, limit: 10 });

      expect((await details(id, { ...STAY, roomsLimit: 0 })).status).toBe(400);
    });

    it('does not expose booking or hold details', async () => {
      const id = await insertHotel();
      await insertBookableRoom(id);

      const res = await details(id, STAY);
      const body = JSON.stringify(res.body);

      expect(res.status).toBe(200);
      expect(res.body.availableRooms.items).toHaveLength(1);
      expect(body).not.toContain('bookingId');
      expect(body).not.toContain('heldUntil');
      expect(body).not.toContain('blockedReason');
    });

    it("accepts a stay starting today in the hotel's time zone", async () => {
      const zone = 'Pacific/Kiritimati';
      const id = await insertHotel({ timeZone: zone });
      const today = localDate(new Date(), zone);
      const tomorrow = new Date(`${today}T00:00:00.000Z`);
      tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);

      const res = await details(id, {
        checkInDate: today,
        checkOutDate: tomorrow.toISOString().slice(0, 10),
      });

      expect(res.status).toBe(200);
      expect(res.body.availableRooms.items).toEqual([]);
    });

    it.each([
      ['checkOutDate', { checkInDate: CHECK_IN }],
      ['checkInDate', { checkOutDate: CHECK_OUT }],
      ['checkInDate', { checkInDate: 'soon', checkOutDate: CHECK_OUT }],
      ['checkInDate', { checkInDate: '2030-02-30', checkOutDate: '2030-03-02' }],
      ['checkOutDate', { checkInDate: CHECK_IN, checkOutDate: '20301231' }],
      ['checkOutDate', { checkInDate: CHECK_IN, checkOutDate: CHECK_IN }],
      ['checkOutDate', { checkInDate: CHECK_OUT, checkOutDate: CHECK_IN }],
      ['checkInDate', { checkInDate: dayOffset(-2), checkOutDate: dayOffset(-1) }],
    ])('rejects invalid dates on %s: %j', async (field, query) => {
      const id = await insertHotel();

      const res = await details(id, query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
    });

    it('rejects unknown query parameters', async () => {
      const id = await insertHotel();

      const res = await details(id, { guests: 2 });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  // Project Description §8.5: GET /api/hotels/:id/rooms/available (HTL-15), public.
  describe('GET /api/hotels/:id/rooms/available (HTL-15)', () => {
    const available = (id: unknown, query: object = {}) =>
      http()
        .get(`/api/hotels/${String(id)}/rooms/available`)
        .query(query as Record<string, string>);

    it("lists the same free rooms as the details' availableRooms, to a guest, paged", async () => {
      const id = await insertHotel();
      const second = await insertBookableRoom(id, { roomNumber: '102' });
      const first = await insertBookableRoom(id, { roomNumber: '101' });
      const taken = await insertRoom(id, { roomNumber: '103' });
      await insertNight(id, taken, CHECK_IN);
      await insertNight(id, taken, SECOND_NIGHT, { status: 'BOOKED' });

      const res = await available(id, STAY);
      const fromDetails = await details(id, STAY);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        hotelId: id.toString(),
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        nightCount: 2,
        items: fromDetails.body.availableRooms.items,
        page: 1,
        limit: 10,
        total: 2,
      });
      expect(res.body.items.map((room: { id: string }) => room.id)).toEqual([
        first.toString(),
        second.toString(),
      ]);

      const page2 = await available(id, { ...STAY, page: 2, limit: 1 });
      expect(page2.body).toMatchObject({ page: 2, limit: 1, total: 2 });
      expect(page2.body.items.map((room: { id: string }) => room.id)).toEqual([
        second.toString(),
      ]);
    });

    it('answers an empty page when nothing is free', async () => {
      const id = await insertHotel();

      const res = await available(id, STAY);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    it.each([
      ['checkInDate', {}],
      ['checkOutDate', { checkInDate: CHECK_IN }],
      ['checkInDate', { checkOutDate: CHECK_OUT }],
      [
        'checkInDate',
        { checkInDate: '2030-02-30', checkOutDate: '2030-03-02' },
      ],
      ['checkOutDate', { checkInDate: CHECK_IN, checkOutDate: CHECK_IN }],
      [
        'checkInDate',
        { checkInDate: dayOffset(-2), checkOutDate: dayOffset(-1) },
      ],
      ['limit', { ...STAY, limit: 0 }],
    ])('rejects invalid dates or paging on %s: %j', async (field, query) => {
      const id = await insertHotel();

      const res = await available(id, query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
    });

    it('is a 404 for an unknown, malformed or deactivated hotel (ACC-15)', async () => {
      const inactive = await insertHotel({ isActive: false });

      expect((await available(new Types.ObjectId(), STAY)).status).toBe(404);
      expect((await available('nope', STAY)).status).toBe(404);
      expect((await available(inactive, STAY)).status).toBe(404);
    });
  });
});
