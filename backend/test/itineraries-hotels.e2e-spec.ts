// Black-box tests for ITN-25: GET /api/itineraries/:id/hotels. "pick a city group in their
// itinerary and view hotels available for that group's dates (check-in = date of the group's
// first day, check-out = the day after its last day) and a guest count and number of rooms
// they enter, reusing hotel search (HTL-11)."
// Fixtures are written to the database; requests go over HTTP.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const ZONE = 'Africa/Cairo';
const PASSWORD = 'secret123';

const localToday = () =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const day = (offset: number) => {
  const shifted = new Date(`${localToday()}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + offset);
  return shifted.toISOString().slice(0, 10);
};

// Itinerary days: 1-2 Cairo, 3 Luxor, 4 Cairo. Day 1 is 10 days from today.
const START = day(10);
const CITIES = ['cairo', 'cairo', 'luxor', 'cairo'];

describe('GET /api/itineraries/:id/hotels (e2e, ITN-25)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let cookie: string;
  let itineraryId: string;

  const http = () => request(testApp.app.getHttpServer());

  const signIn = async (email: string) => {
    await insertUser(connection, { email, password: PASSWORD, name: 'Traveler' });
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const createItinerary = async (
    owner: string,
    startDate: string,
    cities: string[],
  ) => {
    const created = await http()
      .post('/api/itineraries')
      .set('Cookie', owner)
      .send({ title: 'Egypt', countryIds: ['EG'], startDate });
    expect(created.status).toBe(201);
    for (const cityId of cities) {
      const added = await http()
        .post(`/api/itineraries/${created.body.id}/days`)
        .set('Cookie', owner)
        .send({ cityId });
      expect(added.status).toBe(201);
    }
    return created.body.id as string;
  };

  const hotels = (
    query: Record<string, unknown> = {},
    id = itineraryId,
    session: string | null = cookie,
  ) => {
    const req = http().get(`/api/itineraries/${id}/hotels`).query({
      fromDay: 1,
      guests: 2,
      ...query,
    });
    return session ? req.set('Cookie', session) : req;
  };

  const ids = (res: request.Response) =>
    (res.body.items as { id: string }[]).map((item) => item.id);

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('hotels').insertOne({
      _id,
      name: `Hotel ${_id.toString()}`,
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      starRating: 4,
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

  // A room with an AVAILABLE night for each of `dates`.
  const insertRoom = async (
    hotelId: Types.ObjectId,
    dates: string[],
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
    for (const localDate of dates) {
      await connection.collection('room_availabilities').insertOne({
        roomId: _id,
        hotelId,
        localDate,
        status: 'AVAILABLE',
        priceMinor: 9000,
        currency: 'USD',
        bookingId: null,
        heldUntil: null,
        blockedReason: null,
        createdAt: now,
        updatedAt: now,
      });
    }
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
      'itineraries',
      'hotels',
      'rooms',
      'room_availabilities',
      'cities',
      'countries',
    ]) {
      await connection.collection(name).deleteMany({});
    }
    await connection
      .collection<{ _id: string; name: string; currency: string }>('countries')
      .insertOne({ _id: 'EG', name: 'Egypt', currency: 'EGP' });
    await connection
      .collection<{
        _id: string;
        name: string;
        countryCode: string;
        timeZone: string;
      }>('cities')
      .insertMany([
        { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: ZONE },
        { _id: 'luxor', name: 'Luxor', countryCode: 'EG', timeZone: ZONE },
      ]);
    cookie = await signIn('owner@example.com');
    itineraryId = await createItinerary(cookie, START, CITIES);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lists hotels in the group city free from its first day through its last night, and echoes the dates', async () => {
    // Group 1 (days 1-2): check-in day(10), check-out day(12) => nights day(10), day(11).
    const hotel = await insertHotel({ name: 'Nile Palace' });
    await insertRoom(hotel, [day(10), day(11)]);

    const res = await hotels({ fromDay: 1 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      cityId: 'cairo',
      fromDay: 1,
      toDay: 2,
      checkInDate: day(10),
      checkOutDate: day(12),
      page: 1,
      total: 1,
    });
    expect(res.body.items).toHaveLength(1);
    expect(res.body.items[0]).toMatchObject({
      id: hotel.toString(),
      name: 'Nile Palace',
      cityId: 'cairo',
      freeRoomCount: 1,
    });
  });

  it('uses the picked group, not the whole trip (single-day group checks out the next day)', async () => {
    const cairo = await insertHotel();
    await insertRoom(cairo, [day(10), day(11)]);
    const luxor = await insertHotel({ cityId: 'luxor' });
    await insertRoom(luxor, [day(12)]);

    const res = await hotels({ fromDay: 3 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      cityId: 'luxor',
      fromDay: 3,
      toDay: 3,
      checkInDate: day(12),
      checkOutDate: day(13),
    });
    expect(ids(res)).toEqual([luxor.toString()]);
  });

  it('treats a later run in an already visited city as its own group', async () => {
    const cairo = await insertHotel();
    await insertRoom(cairo, [day(13)]);

    const res = await hotels({ fromDay: 4 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      cityId: 'cairo',
      checkInDate: day(13),
      checkOutDate: day(14),
    });
    expect(ids(res)).toEqual([cairo.toString()]);
  });

  it('leaves out hotels that are not free for every night of the group', async () => {
    const free = await insertHotel();
    await insertRoom(free, [day(10), day(11)]);
    const partial = await insertHotel();
    await insertRoom(partial, [day(10)]);
    const inactive = await insertHotel({ isActive: false });
    await insertRoom(inactive, [day(10), day(11)]);

    const res = await hotels({ fromDay: 1 });

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([free.toString()]);
  });

  it('applies the entered guests and rooms (rooms defaults to 1)', async () => {
    const one = await insertHotel();
    await insertRoom(one, [day(10), day(11)]);
    const two = await insertHotel();
    await insertRoom(two, [day(10), day(11)]);
    await insertRoom(two, [day(10), day(11)]);

    expect(ids(await hotels({ guests: 2 })).sort()).toEqual(
      [one.toString(), two.toString()].sort(),
    );
    expect(ids(await hotels({ guests: 4, rooms: 2 }))).toEqual([two.toString()]);
    // Two double rooms cannot hold 5 guests.
    expect((await hotels({ guests: 5, rooms: 2 })).body.items).toEqual([]);
  });

  it('returns an empty list when nothing is free', async () => {
    const res = await hotels({ fromDay: 1 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ items: [], total: 0 });
  });

  it('paginates', async () => {
    for (const name of ['A', 'B', 'C']) {
      const hotel = await insertHotel({ name });
      await insertRoom(hotel, [day(10), day(11)]);
    }

    const res = await hotels({ limit: 2, page: 2 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 2, limit: 2, total: 3 });
    expect(res.body.items).toHaveLength(1);
  });

  describe('validation', () => {
    const expectValidation = (res: request.Response) => {
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    };

    it.each([
      ['missing fromDay', { fromDay: undefined }],
      ['fromDay 0', { fromDay: 0 }],
      ['fromDay not a number', { fromDay: 'x' }],
      ['fromDay not the first day of a group (2)', { fromDay: 2 }],
      ['fromDay beyond the last day', { fromDay: 9 }],
      ['missing guests', { guests: undefined }],
      ['guests 0', { guests: 0 }],
      ['guests not a number', { guests: 'x' }],
      ['rooms 0', { rooms: 0 }],
      ['rooms above guests', { guests: 1, rooms: 2 }],
      ['page 0', { page: 0 }],
    ])('rejects %s', async (_name, query) => {
      expectValidation(await hotels(query as Record<string, unknown>));
    });

    it('rejects a group whose check-in is in the past', async () => {
      const past = await createItinerary(cookie, day(-5), ['cairo']);

      expectValidation(await hotels({ fromDay: 1 }, past));
    });

    it('does not take dates or a city from the client', async () => {
      const luxor = await insertHotel({ cityId: 'luxor' });
      await insertRoom(luxor, [day(10), day(11)]);

      const res = await hotels({
        cityId: 'luxor',
        checkInDate: day(10),
        checkOutDate: day(11),
      });

      expect(res.status).toBe(400);
    });
  });

  describe('access', () => {
    it('requires a session', async () => {
      expect((await hotels({}, itineraryId, null)).status).toBe(401);
    });

    it("returns 404 for another user's itinerary", async () => {
      const other = await signIn('other@example.com');

      const res = await hotels({}, itineraryId, other);

      expect(res.status).toBe(404);
    });

    it('returns 404 for an unknown or malformed id', async () => {
      expect((await hotels({}, new Types.ObjectId().toString())).status).toBe(
        404,
      );
      expect((await hotels({}, 'not-an-id')).status).toBe(404);
    });
  });
});
