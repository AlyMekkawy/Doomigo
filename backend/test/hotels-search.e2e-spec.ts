// HTL-11: GET /api/hotels/search. "search hotels by city or country, check-in date, check-out
// date, number of guests and number of rooms (default 1). It shall list active hotels that have
// at least that many rooms free for the whole stay whose combined maximum occupancy covers the
// guests. Check-out must be after check-in, and check-in cannot be in the past."
// Fixtures are written to the database; requests go over HTTP.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const ZONE = 'Africa/Cairo';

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

describe('GET /api/hotels/search (e2e, HTL-11)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const search = (query: Record<string, unknown>) =>
    http()
      .get('/api/hotels/search')
      .query({
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        guests: 2,
        ...query,
      });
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
      amenities: ['wifi'],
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

  // A room with a stored night for each date (AVAILABLE unless `nights` says otherwise).
  const insertRoom = async (
    hotelId: Types.ObjectId,
    fields: Record<string, unknown> = {},
    nights: Record<string, Record<string, unknown>> = {},
    dates: string[] = STAY_NIGHTS,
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
        ...nights[localDate],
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
      .insertMany([
        { _id: 'EG', name: 'Egypt', currency: 'EGP' },
        { _id: 'FR', name: 'France', currency: 'EUR' },
      ]);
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
        {
          _id: 'paris',
          name: 'Paris',
          countryCode: 'FR',
          timeZone: 'Europe/Paris',
        },
      ]);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('location', () => {
    it('lists the hotels of a city with a free room, and the result fields', async () => {
      const id = await insertHotel({
        name: 'Nile Palace',
        starRating: 5,
        avgRating: 4.5,
        reviewCount: 3,
      });
      await insertRoom(id);
      await insertRoom(id);
      const luxor = await insertHotel({ cityId: 'luxor' });
      await insertRoom(luxor);

      const res = await search({ cityId: 'cairo' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        items: [
          {
            id: id.toString(),
            name: 'Nile Palace',
            address: '1 Corniche El Nil',
            cityId: 'cairo',
            countryCode: 'EG',
            starRating: 5,
            amenities: ['wifi'],
            image: null,
            checkInTime: '14:00',
            checkOutTime: '12:00',
            avgRating: 4.5,
            reviewCount: 3,
            freeRoomCount: 2,
            // HTL-12: the cheapest free room's price per night.
            pricePerNightMinor: 9000,
            currency: 'USD',
          },
        ],
        page: 1,
        limit: 10,
        total: 1,
      });
    });

    it('lists the hotels of every city of a country', async () => {
      const cairo = await insertHotel({ name: 'A' });
      await insertRoom(cairo);
      const luxor = await insertHotel({ name: 'B', cityId: 'luxor' });
      await insertRoom(luxor);
      const paris = await insertHotel({
        name: 'C',
        cityId: 'paris',
        timeZone: 'Europe/Paris',
      });
      await insertRoom(paris);

      const res = await search({ countryCode: 'eg' });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([cairo.toString(), luxor.toString()]);
    });

    it('returns an empty page when the place has no matching hotel', async () => {
      const res = await search({ cityId: 'paris' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it.each([
      ['cityId', { cityId: 'atlantis' }],
      ['countryCode', { countryCode: 'ZZ' }],
    ])('rejects an unknown %s', async (field, query) => {
      const res = await search(query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field]).toBeDefined();
    });

    it.each([
      ['neither', {}],
      ['both', { cityId: 'cairo', countryCode: 'EG' }],
    ])('rejects %s cityId and countryCode', async (_label, query) => {
      const res = await search(query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.cityId).toBeDefined();
    });
  });

  describe('rooms and guests', () => {
    it('needs at least `rooms` free rooms (default 1)', async () => {
      const one = await insertHotel({ name: 'One room' });
      await insertRoom(one, { maxOccupancy: 4 });
      const two = await insertHotel({ name: 'Two rooms' });
      await insertRoom(two);
      await insertRoom(two);

      const byDefault = await search({ cityId: 'cairo', guests: 2 });
      const twoRooms = await search({ cityId: 'cairo', guests: 2, rooms: 2 });

      expect(ids(byDefault)).toEqual([one.toString(), two.toString()]);
      expect(ids(twoRooms)).toEqual([two.toString()]);
    });

    it("needs the free rooms' combined maximum occupancy to cover the guests", async () => {
      const small = await insertHotel({ name: 'Small' });
      await insertRoom(small, { maxOccupancy: 2 });
      await insertRoom(small, { maxOccupancy: 1 });
      const big = await insertHotel({ name: 'Big' });
      await insertRoom(big, { maxOccupancy: 3 });
      await insertRoom(big, { maxOccupancy: 2 });

      const res = await search({ cityId: 'cairo', guests: 4, rooms: 2 });

      expect(ids(res)).toEqual([big.toString()]);
    });

    it('counts the largest rooms when more rooms are free than requested', async () => {
      const id = await insertHotel();
      await insertRoom(id, { maxOccupancy: 1 });
      await insertRoom(id, { maxOccupancy: 1 });
      await insertRoom(id, { maxOccupancy: 4 });

      const fits = await search({ cityId: 'cairo', guests: 5, rooms: 2 });
      const tooMany = await search({ cityId: 'cairo', guests: 6, rooms: 2 });

      expect(ids(fits)).toEqual([id.toString()]);
      expect(fits.body.items[0].freeRoomCount).toBe(3);
      expect(ids(tooMany)).toEqual([]);
    });

    it('a single room must hold every guest when one room is searched', async () => {
      const id = await insertHotel();
      await insertRoom(id, { maxOccupancy: 2 });
      await insertRoom(id, { maxOccupancy: 2 });

      const res = await search({ cityId: 'cairo', guests: 3 });

      expect(ids(res)).toEqual([]);
    });
  });

  describe('free for the whole stay', () => {
    it.each(['BLOCKED', 'BOOKED'])(
      'leaves out a room with a %s night in the stay',
      async (status) => {
        const id = await insertHotel();
        await insertRoom(id, {}, { [SECOND_NIGHT]: { status } });

        const res = await search({ cityId: 'cairo' });

        expect(ids(res)).toEqual([]);
      },
    );

    it('leaves out a room held by an unexpired hold, but not one whose hold has ended (HTL-18)', async () => {
      const live = await insertHotel({ name: 'Live hold' });
      await insertRoom(
        live,
        {},
        {
          [CHECK_IN]: {
            status: 'HELD',
            bookingId: new Types.ObjectId(),
            heldUntil: new Date(Date.now() + 5 * 60_000),
          },
        },
      );
      const ended = await insertHotel({ name: 'Ended hold' });
      await insertRoom(
        ended,
        {},
        {
          [CHECK_IN]: {
            status: 'HELD',
            bookingId: new Types.ObjectId(),
            heldUntil: new Date(Date.now() - 60_000),
          },
        },
      );

      const res = await search({ cityId: 'cairo' });

      expect(ids(res)).toEqual([ended.toString()]);
    });

    it('leaves out a room that is not bookable on every night', async () => {
      const id = await insertHotel();
      await insertRoom(id, {}, {}, [CHECK_IN]);

      const res = await search({ cityId: 'cairo' });

      expect(ids(res)).toEqual([]);
    });

    it('does not count the check-out night', async () => {
      const id = await insertHotel();
      await insertRoom(id, {}, { [CHECK_OUT]: { status: 'BOOKED' } }, [
        ...STAY_NIGHTS,
        CHECK_OUT,
      ]);

      const res = await search({ cityId: 'cairo' });

      expect(ids(res)).toEqual([id.toString()]);
    });

    it('leaves out deactivated and deleted rooms (HTL-06), and inactive hotels (ACC-15)', async () => {
      const rooms = await insertHotel({ name: 'Rooms' });
      await insertRoom(rooms, { status: 'INACTIVE' });
      await insertRoom(rooms, { deletedAt: new Date() });
      const inactive = await insertHotel({ name: 'Inactive', isActive: false });
      await insertRoom(inactive);

      const res = await search({ cityId: 'cairo' });

      expect(ids(res)).toEqual([]);
    });
  });

  describe('dates', () => {
    it.each([
      ['checkInDate', { checkInDate: 'soon' }],
      ['checkInDate', { checkInDate: '2030-02-30' }],
      ['checkOutDate', { checkOutDate: CHECK_IN }],
      ['checkOutDate', { checkInDate: CHECK_OUT, checkOutDate: CHECK_IN }],
      ['checkInDate', { checkInDate: day(-3), checkOutDate: day(-1) }],
    ])('rejects %s: %j', async (field, query) => {
      const res = await search({ cityId: 'cairo', ...query });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field]).toBeDefined();
    });

    it("accepts a stay starting today in the hotel's time zone", async () => {
      const id = await insertHotel();
      const today = day(0);
      await insertRoom(id, {}, {}, [today]);

      const res = await search({
        cityId: 'cairo',
        checkInDate: today,
        checkOutDate: day(1),
      });

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([id.toString()]);
    });
  });

  describe('input and paging', () => {
    it.each([
      ['guests', { guests: 0 }],
      ['guests', { guests: 'two' }],
      ['guests', { guests: 37 }],
      ['rooms', { rooms: 0 }],
      ['rooms', { rooms: 10 }],
      ['rooms', { guests: 2, rooms: 3 }],
      ['limit', { limit: 0 }],
    ])('rejects %s: %j', async (field, query) => {
      const res = await search({ cityId: 'cairo', ...query });

      expect(res.status).toBe(400);
      expect(res.body.details[field]).toBeDefined();
    });

    it('rejects a missing guests count and unknown parameters', async () => {
      const missing = await http().get('/api/hotels/search').query({
        cityId: 'cairo',
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
      });
      const unknown = await search({ cityId: 'cairo', minPrice: 1 });

      expect(missing.status).toBe(400);
      expect(missing.body.details.guests).toBeDefined();
      expect(unknown.status).toBe(400);
    });

    it('pages the results sorted by name, with the total', async () => {
      const names = ['Delta', 'Alpha', 'Charlie', 'Bravo'];
      const byName = new Map<string, string>();
      for (const name of names) {
        const id = await insertHotel({ name });
        await insertRoom(id);
        byName.set(name, id.toString());
      }

      const first = await search({ cityId: 'cairo', limit: 3 });
      const second = await search({ cityId: 'cairo', limit: 3, page: 2 });

      expect(ids(first)).toEqual(
        ['Alpha', 'Bravo', 'Charlie'].map((n) => byName.get(n)),
      );
      expect(first.body.total).toBe(4);
      expect(ids(second)).toEqual([byName.get('Delta')]);
    });

    it('is public and is not read as GET /api/hotels/:id', async () => {
      const res = await search({ cityId: 'cairo' });

      expect(res.status).toBe(200);
      expect(res.body).toHaveProperty('items');
      expect(res.body.code).not.toBe('NOT_FOUND');
    });
  });

  // HTL-12: "filter hotel results by an inclusive minimum and maximum price per night (price of
  // the cheapest qualifying room) and by minimum average rating (1-5; unrated hotels are
  // excluded when a rating filter is set), and sort the results by that price or by rating."
  describe('HTL-12: price and rating filters, sorting', () => {
    // A hotel whose free rooms cost these prices per night.
    const hotelWith = async (
      name: string,
      prices: number[],
      rating: { avgRating: number; reviewCount: number } = {
        avgRating: 0,
        reviewCount: 0,
      },
      fields: Record<string, unknown> = {},
    ) => {
      const id = await insertHotel({ name, ...rating, ...fields });
      for (const price of prices) {
        await insertRoom(id, { basePriceMinor: price });
      }
      return id;
    };
    const names = (res: request.Response) =>
      (res.body.items as { name: string }[]).map((item) => item.name);

    it("each result's price is its cheapest free room, in the result fields", async () => {
      await hotelWith('Nile Palace', [12000, 8000, 15000]);

      const res = await search({ cityId: 'cairo' });

      expect(res.body.items[0]).toMatchObject({
        pricePerNightMinor: 8000,
        currency: 'USD',
      });
    });

    it('a cheaper room that is not free for the whole stay does not set the price', async () => {
      const id = await hotelWith('Nile Palace', [12000]);
      // Cheaper rooms: blocked one night, held by an unexpired hold, deactivated, too few nights.
      await insertRoom(id, { basePriceMinor: 1000 }, { [CHECK_IN]: { status: 'BLOCKED' } });
      await insertRoom(
        id,
        { basePriceMinor: 2000 },
        {
          [SECOND_NIGHT]: {
            status: 'HELD',
            bookingId: new Types.ObjectId(),
            heldUntil: new Date(Date.now() + 600_000),
          },
        },
      );
      await insertRoom(id, { basePriceMinor: 3000, status: 'INACTIVE' });
      await insertRoom(id, { basePriceMinor: 4000 }, {}, [CHECK_IN]);

      const res = await search({ cityId: 'cairo' });

      expect(res.body.items[0].pricePerNightMinor).toBe(12000);
      // Only rooms free for the stay qualify, so a 1000-9999 range finds nothing.
      const cheap = await search({ cityId: 'cairo', maxPriceMinor: 9999 });
      expect(cheap.body.total).toBe(0);
    });

    it('a held room whose hold has ended is free again and can set the price (HTL-18)', async () => {
      const id = await hotelWith('Nile Palace', [12000]);
      await insertRoom(
        id,
        { basePriceMinor: 5000 },
        {
          [CHECK_IN]: {
            status: 'HELD',
            bookingId: new Types.ObjectId(),
            heldUntil: new Date(Date.now() - 1000),
          },
        },
      );

      const res = await search({ cityId: 'cairo' });

      expect(res.body.items[0].pricePerNightMinor).toBe(5000);
    });

    it('price bounds are inclusive at both ends', async () => {
      await hotelWith('A', [5000]);
      await hotelWith('B', [10000]);
      await hotelWith('C', [15000]);
      await hotelWith('D', [20000]);

      const res = await search({
        cityId: 'cairo',
        minPriceMinor: 10000,
        maxPriceMinor: 15000,
      });

      expect(res.status).toBe(200);
      expect(names(res)).toEqual(['B', 'C']);
      expect(res.body.total).toBe(2);
    });

    it.each([
      [{ minPriceMinor: 10000 }, ['B', 'C', 'D']],
      [{ maxPriceMinor: 10000 }, ['A', 'B']],
      [{ minPriceMinor: 15000, maxPriceMinor: 15000 }, ['C']],
      [{ minPriceMinor: 10001, maxPriceMinor: 14999 }, []],
      [{ minPriceMinor: 0 }, ['A', 'B', 'C', 'D']],
    ])('bounds %j keep %j', async (bounds, expected) => {
      await hotelWith('A', [5000]);
      await hotelWith('B', [10000]);
      await hotelWith('C', [15000]);
      await hotelWith('D', [20000]);

      const res = await search({ cityId: 'cairo', ...bounds });

      expect(names(res)).toEqual(expected);
      expect(res.body.total).toBe(expected.length);
    });

    it("the price is the cheapest qualifying room's, so a hotel with one room in range matches", async () => {
      await hotelWith('Mixed', [30000, 9000]);

      const res = await search({
        cityId: 'cairo',
        minPriceMinor: 8000,
        maxPriceMinor: 10000,
      });

      expect(names(res)).toEqual(['Mixed']);
    });

    it('minimum price above maximum: 400 on maxPriceMinor', async () => {
      const res = await search({
        cityId: 'cairo',
        minPriceMinor: 20000,
        maxPriceMinor: 10000,
      });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.details)).toEqual(['maxPriceMinor']);
    });

    it.each([
      ['minPriceMinor', { minPriceMinor: -1 }],
      ['minPriceMinor', { minPriceMinor: 'abc' }],
      ['maxPriceMinor', { maxPriceMinor: 12.5 }],
      ['minRating', { minRating: 0 }],
      ['minRating', { minRating: 6 }],
      ['minRating', { minRating: 'high' }],
      ['sortBy', { sortBy: 'STARS' }],
      ['sortOrder', { sortOrder: 'SIDEWAYS' }],
    ])('rejects a bad %s', async (field, query) => {
      const res = await search({ cityId: 'cairo', ...query });

      expect(res.status).toBe(400);
      expect(Object.keys(res.body.details)).toEqual([field]);
    });

    it('minRating keeps hotels rated at least that, inclusive, and excludes unrated hotels', async () => {
      await hotelWith('Unrated', [9000]);
      await hotelWith('Three', [9000], { avgRating: 3, reviewCount: 2 });
      await hotelWith('Four', [9000], { avgRating: 4, reviewCount: 5 });
      await hotelWith('FourFive', [9000], { avgRating: 4.5, reviewCount: 1 });

      const four = await search({ cityId: 'cairo', minRating: 4 });
      const one = await search({ cityId: 'cairo', minRating: 1 });
      const decimal = await search({ cityId: 'cairo', minRating: 4.5 });
      const none = await search({ cityId: 'cairo' });

      expect(names(four)).toEqual(['Four', 'FourFive']);
      expect(four.body.total).toBe(2);
      expect(names(one)).toEqual(['Four', 'FourFive', 'Three']);
      expect(names(decimal)).toEqual(['FourFive']);
      // Without a rating filter, unrated hotels are listed.
      expect(names(none)).toEqual(['Four', 'FourFive', 'Three', 'Unrated']);
    });

    it('"unrated" means no ratings: a hotel with no ratings is excluded whatever avgRating holds', async () => {
      await hotelWith('NoRatings', [9000], { avgRating: 4.8, reviewCount: 0 });
      await hotelWith('Rated', [9000], { avgRating: 4.1, reviewCount: 1 });

      const res = await search({ cityId: 'cairo', minRating: 4 });

      expect(names(res)).toEqual(['Rated']);
    });

    it('sorts by price both ways, ties by name', async () => {
      await hotelWith('Delta', [9000]);
      await hotelWith('Alpha', [12000]);
      await hotelWith('Charlie', [5000]);
      await hotelWith('Bravo', [9000]);

      const asc = await search({ cityId: 'cairo', sortBy: 'PRICE' });
      const desc = await search({
        cityId: 'cairo',
        sortBy: 'PRICE',
        sortOrder: 'DESC',
      });

      expect(names(asc)).toEqual(['Charlie', 'Bravo', 'Delta', 'Alpha']);
      expect(names(desc)).toEqual(['Alpha', 'Bravo', 'Delta', 'Charlie']);
    });

    it('sorts by rating both ways, ties by name, unrated last when descending', async () => {
      await hotelWith('Unrated', [9000]);
      await hotelWith('Bravo', [9000], { avgRating: 4.2, reviewCount: 3 });
      await hotelWith('Alpha', [9000], { avgRating: 4.2, reviewCount: 8 });
      await hotelWith('Charlie', [9000], { avgRating: 4.9, reviewCount: 1 });

      const desc = await search({
        cityId: 'cairo',
        sortBy: 'RATING',
        sortOrder: 'DESC',
      });
      const asc = await search({ cityId: 'cairo', sortBy: 'RATING' });

      expect(names(desc)).toEqual(['Charlie', 'Alpha', 'Bravo', 'Unrated']);
      expect(names(asc)).toEqual(['Unrated', 'Alpha', 'Bravo', 'Charlie']);
    });

    it('pages a filtered, price-sorted list, with the total after filtering', async () => {
      for (const [index, price] of [9000, 7000, 8000, 6000, 30000].entries()) {
        await hotelWith(`H${index}`, [price]);
      }

      const first = await search({
        cityId: 'cairo',
        maxPriceMinor: 10000,
        sortBy: 'PRICE',
        limit: 2,
      });
      const second = await search({
        cityId: 'cairo',
        maxPriceMinor: 10000,
        sortBy: 'PRICE',
        limit: 2,
        page: 2,
      });
      const beyond = await search({
        cityId: 'cairo',
        maxPriceMinor: 10000,
        sortBy: 'PRICE',
        limit: 2,
        page: 3,
      });

      expect(names(first)).toEqual(['H3', 'H1']);
      expect(names(second)).toEqual(['H2', 'H0']);
      expect(first.body.total).toBe(4);
      expect(beyond.body.items).toEqual([]);
      expect(beyond.body.total).toBe(4);
    });

    it('combines with the HTL-11 criteria: place, guests and rooms still apply', async () => {
      // Matches price and rating, but is in Luxor.
      await hotelWith('Luxor Inn', [9000], { avgRating: 5, reviewCount: 1 }, {
        cityId: 'luxor',
      });
      // In Cairo with the right price and rating, but only one free room.
      await hotelWith('Single', [9000], { avgRating: 5, reviewCount: 1 });
      // Matches everything.
      await hotelWith('Double', [9000, 9500], { avgRating: 5, reviewCount: 1 });

      const res = await search({
        cityId: 'cairo',
        guests: 3,
        rooms: 2,
        minPriceMinor: 9000,
        maxPriceMinor: 9000,
        minRating: 4,
      });

      expect(names(res)).toEqual(['Double']);
      expect(res.body.items[0].freeRoomCount).toBe(2);
      const country = await search({
        countryCode: 'EG',
        minRating: 5,
        sortBy: 'NAME',
        sortOrder: 'DESC',
      });
      expect(names(country)).toEqual(['Single', 'Luxor Inn', 'Double']);
    });

    it('a registered user gets the same results as a guest', async () => {
      await hotelWith('Nile Palace', [9000], { avgRating: 4, reviewCount: 2 });

      await connection.collection('users').deleteMany({});
      await insertUser(connection, {
        email: 'traveler@example.com',
        password: 'secret123',
      });
      const login = await http()
        .post('/api/auth/login')
        .send({ email: 'traveler@example.com', password: 'secret123' });
      expect(login.status).toBe(200);

      const guest = await search({ cityId: 'cairo', minRating: 4 });
      const withCookie = await http()
        .get('/api/hotels/search')
        .set('Cookie', cookieHeader(login))
        .query({
          checkInDate: CHECK_IN,
          checkOutDate: CHECK_OUT,
          guests: 2,
          cityId: 'cairo',
          minRating: 4,
        });

      expect(guest.status).toBe(200);
      expect(withCookie.status).toBe(200);
      expect(withCookie.body).toEqual(guest.body);
    });
  });
});
