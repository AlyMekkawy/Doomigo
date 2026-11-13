// Black-box tests for FLT-11 and FLT-15 (price filter, sorting): GET /api/flights/search.
// Flights and cabins are created through their own endpoints (FLT-03 POST /api/flights, FLT-04
// POST /api/flights/:id/cabins, FLT-05 PATCH /api/flights/:id/cabins/:cabinId) and seats are held
// by FLT-22 Pending Payment bookings (POST /api/flight-bookings). Only states no endpoint can produce yet are
// written directly: a deactivated airline, confirmed seats (FLT-23), a cancelled flight (FLT-06)
// and a flight whose departure has passed.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MAX_PASSENGERS_PER_BOOKING } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const DAY_MS = 24 * 60 * 60 * 1000;

interface SearchCabin {
  id: string;
  cabinClass: string;
  seatsAvailable: number;
  capacity: number;
  priceMinor: number;
}
interface SearchItem {
  id: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  departureLocalDate: string;
  departureUtc: string;
  arrivalUtc: string;
  status: string;
  cabins: SearchCabin[];
  airline: { id: string; name: string; code: string; logoUrl: string | null };
}

describe('GET /api/flights/search (e2e, FLT-11)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let modCookie: string;
  let otherModCookie: string;
  let travelerCookie: string;
  const airlineId = new Types.ObjectId();
  const otherAirlineId = new Types.ObjectId();

  // Each test searches its own future date, so flights from other tests never interfere.
  let nextDay = 30;
  const freshDate = () =>
    new Date(Date.now() + nextDay++ * DAY_MS).toISOString().slice(0, 10);
  let flightSeq = 100;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const search = (query: Record<string, string | number>, cookie?: string) => {
    const req = http().get('/api/flights/search').query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const route = (
    date: string,
    extra: Record<string, string | number> = {},
  ) => ({
    originAirportId: 'CAI',
    destinationAirportId: 'DXB',
    departureDate: date,
    adults: 1,
    ...extra,
  });
  const items = (res: request.Response) => res.body.items as SearchItem[];
  const ids = (res: request.Response) => items(res).map((item) => item.id);

  // FLT-03 + FLT-04: a flight created by its airline's moderator, with the given cabins.
  const createFlight = async (options: {
    date: string;
    departure?: string;
    arrival?: string;
    origin?: string;
    destination?: string;
    cabins?: { cabinClass: string; capacity: number; priceMinor?: number }[];
    cookie?: string;
  }) => {
    const {
      date,
      departure = '10:00',
      arrival = '16:00',
      origin = 'CAI',
      destination = 'DXB',
      cabins = [{ cabinClass: 'ECONOMY', capacity: 5 }],
      cookie = modCookie,
    } = options;
    const created = await http()
      .post('/api/flights')
      .set('Cookie', cookie)
      .send({
        flightNumber: `MS${flightSeq++}`,
        originAirportId: origin,
        destinationAirportId: destination,
        departureLocal: `${date}T${departure}`,
        arrivalLocal: options.arrival?.includes('T')
          ? arrival
          : `${date}T${arrival}`,
      });
    expect(created.status).toBe(201);
    const flightId = created.body.id as string;
    const cabinIds: Record<string, string> = {};
    for (const cabin of cabins) {
      const res = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', cookie)
        .send({
          priceMinor: 25000,
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
          ...cabin,
        });
      expect(res.status).toBe(201);
      const added = (res.body.cabins as SearchCabin[]).find(
        (c) => c.cabinClass === cabin.cabinClass,
      );
      cabinIds[cabin.cabinClass] = added!.id;
    }
    return { flightId, cabinId: cabinIds.ECONOMY, cabinIds };
  };

  // FLT-22: hold seats as the verified traveler, by creating a Pending Payment booking (which
  // reserves its seats) for that many adults, children and infants (FLT-19 passenger details;
  // the dates of birth fit those types on every date this suite searches).
  const holdSeats = (
    flightId: string,
    cabinId: string,
    passengerCounts: { adults: number; children: number; infants: number },
  ) => {
    const passenger = (passengerType: string, dateOfBirth: string) => ({
      fullName: `${passengerType} Traveler`,
      dateOfBirth,
      documentNumber: 'A1234567',
      passengerType,
    });
    return http()
      .post('/api/flight-bookings')
      .set('Cookie', travelerCookie)
      .send({
        tripType: 'ONE_WAY',
        segments: [{ direction: 'OUTBOUND', flightId, cabinId }],
        passengers: [
          ...Array.from({ length: passengerCounts.adults }, () =>
            passenger('ADULT', '1990-01-01'),
          ),
          ...Array.from({ length: passengerCounts.children }, () =>
            passenger('CHILD', '2020-01-01'),
          ),
          ...Array.from({ length: passengerCounts.infants }, () =>
            passenger('INFANT', '2026-01-01'),
          ),
        ],
      });
  };

  const flights = () => connection.collection('flights');

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await connection.model('Airport').create([
      {
        _id: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'DXB',
        name: 'Dubai International Airport',
        cityId: 'dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
      {
        _id: 'LHR',
        name: 'Heathrow Airport',
        cityId: 'london',
        countryCode: 'GB',
        timeZone: 'Europe/London',
      },
    ]);
    await connection.model('Airline').create([
      { _id: airlineId, name: 'EgyptAir', code: 'MS', isActive: true },
      { _id: otherAirlineId, name: 'Emirates', code: 'EK', isActive: true },
    ]);

    const moderator = (email: string, providerId: Types.ObjectId) =>
      insertUser(connection, {
        email,
        password: PASSWORD,
        role: 'AIRLINE_MODERATOR',
        moderatorAssignment: {
          providerType: 'AIRLINE',
          providerId,
          assignedAt: new Date(),
          assignedBy: new Types.ObjectId(),
        },
      });
    await moderator('mod.ms@example.com', airlineId);
    await moderator('mod.ek@example.com', otherAirlineId);
    await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });

    modCookie = await login('mod.ms@example.com');
    otherModCookie = await login('mod.ek@example.com');
    travelerCookie = await login('traveler@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('matching flights', () => {
    it('lets a guest (no session) find a flight, with its airline, local times and cabin ids', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({ date });

      const res = await search(route(date));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 1 });
      const [item] = items(res);
      expect(item).toMatchObject({
        id: flightId,
        originAirportId: 'CAI',
        destinationAirportId: 'DXB',
        departureLocal: `${date}T10:00`,
        arrivalLocal: `${date}T16:00`,
        departureLocalDate: date,
        originTimeZone: 'Africa/Cairo',
        destinationTimeZone: 'Asia/Dubai',
        status: 'SCHEDULED',
        airline: {
          id: airlineId.toString(),
          name: 'EgyptAir',
          code: 'MS',
          logoUrl: null,
        },
      });
      expect(item.cabins).toEqual([
        expect.objectContaining({
          id: cabinId,
          cabinClass: 'ECONOMY',
          capacity: 5,
          seatsAvailable: 5,
          priceMinor: 25000,
          fares: { adultMinor: 25000, childMinor: 25000, infantMinor: 2500 },
        }),
      ]);
      expect(item.cabins[0]).not.toHaveProperty('heldCount');
      expect(item.cabins[0]).not.toHaveProperty('confirmedCount');
    });

    it('gives a registered user the same results', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({ date });

      const guest = await search(route(date));
      const traveler = await search(route(date), travelerCookie);

      expect(traveler.status).toBe(200);
      expect(ids(traveler)).toEqual([flightId]);
      expect(traveler.body).toEqual(guest.body);
    });

    it('accepts lowercase airport codes', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({ date });

      const res = await search(
        route(date, { originAirportId: 'cai', destinationAirportId: 'dxb' }),
      );

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([flightId]);
    });

    it('only returns flights on that date between those two airports, in that direction', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({ date });
      await createFlight({ date, destination: 'LHR', arrival: '15:00' });
      await createFlight({
        date,
        origin: 'DXB',
        destination: 'CAI',
        departure: '10:00',
        arrival: '12:00',
      });
      const nextDate = freshDate();
      await createFlight({ date: nextDate });

      expect(ids(await search(route(date)))).toEqual([flightId]);
      const reverse = await search(
        route(date, { originAirportId: 'DXB', destinationAirportId: 'CAI' }),
      );
      expect(ids(reverse)).toHaveLength(1);
      expect(ids(reverse)).not.toContain(flightId);
    });

    it('uses the local date at the departure airport, not the UTC date', async () => {
      // 00:30 in Cairo is 22:30 or 21:30 UTC on the previous day.
      const date = freshDate();
      const { flightId } = await createFlight({
        date,
        departure: '00:30',
        arrival: '06:00',
      });
      const created = await flights().findOne({
        _id: new Types.ObjectId(flightId),
      });
      const utcDate = (created!.departureUtc as Date)
        .toISOString()
        .slice(0, 10);
      expect(utcDate).not.toBe(date);

      expect(ids(await search(route(date)))).toEqual([flightId]);
      expect(ids(await search(route(utcDate)))).not.toContain(flightId);
    });

    it('lists flights of several airlines in departure order and paginates them', async () => {
      const date = freshDate();
      const late = await createFlight({
        date,
        departure: '18:00',
        arrival: '23:00',
      });
      const early = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
      });
      const middle = await createFlight({
        date,
        departure: '12:00',
        arrival: '18:00',
        cookie: otherModCookie,
      });

      const first = await search(route(date, { limit: 2 }));
      const second = await search(route(date, { limit: 2, page: 2 }));

      expect(first.body).toMatchObject({ page: 1, limit: 2, total: 3 });
      expect(ids(first)).toEqual([early.flightId, middle.flightId]);
      expect(items(first)[1].airline.code).toBe('EK');
      expect(second.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect(ids(second)).toEqual([late.flightId]);
    });
  });

  describe('excluded flights', () => {
    it('leaves out Cancelled flights (FLT-30)', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({ date });
      const kept = await createFlight({
        date,
        departure: '11:00',
        arrival: '17:00',
      });
      await flights().updateOne(
        { _id: new Types.ObjectId(flightId) },
        { $set: { status: 'CANCELLED' } },
      );

      expect(ids(await search(route(date)))).toEqual([kept.flightId]);
    });

    it('leaves out a flight whose departure has passed, even while still stored as Scheduled', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({ date });
      await flights().updateOne(
        { _id: new Types.ObjectId(flightId) },
        { $set: { departureUtc: new Date(Date.now() - 60_000) } },
      );

      const res = await search(route(date));

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([]);
    });

    it('leaves out flights of a deactivated airline (ACC-15)', async () => {
      const date = freshDate();
      const kept = await createFlight({ date });
      await createFlight({ date, cookie: otherModCookie });
      await connection
        .collection('airlines')
        .updateOne({ _id: otherAirlineId }, { $set: { isActive: false } });
      try {
        expect(ids(await search(route(date)))).toEqual([kept.flightId]);
      } finally {
        await connection
          .collection('airlines')
          .updateOne({ _id: otherAirlineId }, { $set: { isActive: true } });
      }
    });

    it('leaves out a flight with no cabins yet', async () => {
      const date = freshDate();
      await createFlight({ date, cabins: [] });

      expect(ids(await search(route(date)))).toEqual([]);
    });
  });

  describe('available seats (total - booked - held)', () => {
    it('includes a flight with exactly enough seats and leaves it out when one more is needed', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({
        date,
        cabins: [{ cabinClass: 'ECONOMY', capacity: 3 }],
      });

      expect(ids(await search(route(date, { adults: 3 })))).toEqual([flightId]);
      expect(
        ids(await search(route(date, { adults: 2, children: 1 }))),
      ).toEqual([flightId]);
      expect(ids(await search(route(date, { adults: 4 })))).toEqual([]);
      expect(
        ids(await search(route(date, { adults: 3, children: 1 }))),
      ).toEqual([]);
    });

    it('subtracts seats held by a Pending Payment booking (POST /api/flight-bookings, FLT-22)', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({ date });
      const held = await holdSeats(flightId, cabinId, {
        adults: 2,
        children: 1,
        infants: 0,
      });
      expect(held.status).toBe(201);

      const two = await search(route(date, { adults: 2 }));
      expect(ids(two)).toEqual([flightId]);
      expect(items(two)[0].cabins[0]).toMatchObject({
        capacity: 5,
        seatsAvailable: 2,
      });
      expect(ids(await search(route(date, { adults: 3 })))).toEqual([]);
    });

    it('subtracts booked (confirmed) seats', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({ date });
      // FLT-23 (payment confirmation) has no endpoint yet: confirm 4 seats as it will.
      await flights().updateOne(
        {
          _id: new Types.ObjectId(flightId),
          'cabins._id': new Types.ObjectId(cabinId),
        },
        {
          $inc: { 'cabins.$.seatsAvailable': -4, 'cabins.$.confirmedCount': 4 },
        },
      );

      expect(ids(await search(route(date, { adults: 1 })))).toEqual([flightId]);
      expect(ids(await search(route(date, { adults: 2 })))).toEqual([]);
    });

    it('subtracts held and booked seats together', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({
        date,
        cabins: [{ cabinClass: 'ECONOMY', capacity: 6 }],
      });
      await flights().updateOne(
        {
          _id: new Types.ObjectId(flightId),
          'cabins._id': new Types.ObjectId(cabinId),
        },
        {
          $inc: { 'cabins.$.seatsAvailable': -2, 'cabins.$.confirmedCount': 2 },
        },
      );
      expect(
        (
          await holdSeats(flightId, cabinId, {
            adults: 2,
            children: 0,
            infants: 0,
          })
        ).status,
      ).toBe(201);

      // 6 total - 2 booked - 2 held = 2 available.
      expect(ids(await search(route(date, { adults: 2 })))).toEqual([flightId]);
      expect(ids(await search(route(date, { adults: 3 })))).toEqual([]);
    });

    it('finds the flight again after the moderator raises the seat count (FLT-05)', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({
        date,
        cabins: [{ cabinClass: 'ECONOMY', capacity: 2 }],
      });
      expect(ids(await search(route(date, { adults: 4 })))).toEqual([]);

      const patched = await http()
        .patch(`/api/flights/${flightId}/cabins/${cabinId}`)
        .set('Cookie', modCookie)
        .send({ capacity: 4 });
      expect(patched.status).toBe(200);

      expect(ids(await search(route(date, { adults: 4 })))).toEqual([flightId]);
    });

    it('returns only the cabins with enough seats', async () => {
      const date = freshDate();
      const { flightId, cabinIds } = await createFlight({
        date,
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 2 },
          { cabinClass: 'BUSINESS', capacity: 4 },
          { cabinClass: 'FIRST', capacity: 3 },
        ],
      });

      const res = await search(route(date, { adults: 3 }));

      expect(ids(res)).toEqual([flightId]);
      expect(
        items(res)[0]
          .cabins.map((c) => c.id)
          .sort(),
      ).toEqual([cabinIds.BUSINESS, cabinIds.FIRST].sort());
    });

    it('does not count infants as seats (lap infants)', async () => {
      const date = freshDate();
      const { flightId } = await createFlight({
        date,
        cabins: [{ cabinClass: 'ECONOMY', capacity: 2 }],
      });

      expect(ids(await search(route(date, { adults: 2, infants: 2 })))).toEqual(
        [flightId],
      );
    });
  });

  describe('select a flight and cabin to continue', () => {
    it('holds a result with the same passenger counts, after which it no longer fits a larger search', async () => {
      const date = freshDate();
      await createFlight({ date });
      const passengers = { adults: 2, children: 1, infants: 1 };

      const found = await search(route(date, passengers));
      const [flight] = items(found);
      const [cabin] = flight.cabins;
      const held = await holdSeats(flight.id, cabin.id, passengers);
      expect(held.status).toBe(201);

      // 5 seats - 3 held (the infant has no seat) = 2 left.
      const after = await search(route(date, { adults: 2 }));
      expect(items(after)[0].cabins[0].seatsAvailable).toBe(2);
      expect(ids(await search(route(date, { adults: 3 })))).toEqual([]);
    });
  });

  describe('no flights found', () => {
    it('returns an empty page when nothing matches', async () => {
      const res = await search(route(freshDate()));

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('returns an empty page for a date in the past', async () => {
      const res = await search(route('2020-01-01'));

      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
    });
  });

  // ==========================================
  // FLT-15: filter by price, sort by price, duration or departure time
  // ==========================================
  describe('FLT-15 price filter', () => {
    // One flight per price, departing an hour apart; returns the flight ids in price order.
    const createPricedFlights = async (date: string, prices: number[]) => {
      const created: string[] = [];
      for (const [index, priceMinor] of prices.entries()) {
        const hour = String(6 + index).padStart(2, '0');
        const { flightId } = await createFlight({
          date,
          departure: `${hour}:00`,
          arrival: `${12 + index}:30`,
          cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor }],
        });
        created.push(flightId);
      }
      return created;
    };

    it('keeps flights priced exactly at the minimum and at the maximum (inclusive)', async () => {
      const date = freshDate();
      const [below, atMin, between, atMax, above] = await createPricedFlights(
        date,
        [9999, 10000, 15000, 20000, 20001],
      );

      const res = await search(
        route(date, { minPriceMinor: 10000, maxPriceMinor: 20000 }),
      );

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
      expect(ids(res)).toEqual([atMin, between, atMax]);
      expect(ids(res)).not.toContain(below);
      expect(ids(res)).not.toContain(above);
    });

    it('accepts only a minimum or only a maximum', async () => {
      const date = freshDate();
      const [cheap, mid, dear] = await createPricedFlights(
        date,
        [5000, 15000, 30000],
      );

      expect(ids(await search(route(date, { minPriceMinor: 15000 })))).toEqual([
        mid,
        dear,
      ]);
      expect(ids(await search(route(date, { maxPriceMinor: 15000 })))).toEqual([
        cheap,
        mid,
      ]);
    });

    it('accepts a minimum equal to the maximum (one exact price)', async () => {
      const date = freshDate();
      const [, exact] = await createPricedFlights(date, [14999, 15000, 15001]);

      expect(
        ids(
          await search(
            route(date, { minPriceMinor: 15000, maxPriceMinor: 15000 }),
          ),
        ),
      ).toEqual([exact]);
    });

    it('rejects a minimum above the maximum with an error on maxPriceMinor', async () => {
      const date = freshDate();
      await createPricedFlights(date, [15000]);

      const res = await search(
        route(date, { minPriceMinor: 20001, maxPriceMinor: 20000 }),
      );

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details).toEqual({
        maxPriceMinor: [
          'maxPriceMinor must be greater than or equal to minPriceMinor',
        ],
      });
    });

    it.each([
      [{ minPriceMinor: -1 }, 'minPriceMinor'],
      [{ maxPriceMinor: 'cheap' }, 'maxPriceMinor'],
      [{ minPriceMinor: '99.5' }, 'minPriceMinor'],
      [{ sortBy: 'price' }, 'sortBy'],
      [{ sortBy: 'ARRIVAL_TIME' }, 'sortBy'],
      [{ sortOrder: 'UP' }, 'sortOrder'],
    ])('rejects %j on %s', async (extra, field) => {
      const res = await search(route('2030-06-01', extra));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.details)).toEqual([field]);
    });

    it('lists only the cabins inside the range, and a flight with none in range is left out', async () => {
      const date = freshDate();
      const mixed = await createFlight({
        date,
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 10000 },
          { cabinClass: 'BUSINESS', capacity: 5, priceMinor: 50000 },
          { cabinClass: 'FIRST', capacity: 5, priceMinor: 90000 },
        ],
      });
      await createFlight({
        date,
        departure: '11:00',
        arrival: '17:00',
        cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor: 10000 }],
      });

      const res = await search(
        route(date, { minPriceMinor: 40000, maxPriceMinor: 60000 }),
      );

      expect(ids(res)).toEqual([mixed.flightId]);
      expect(items(res)[0].cabins).toEqual([
        expect.objectContaining({
          id: mixed.cabinIds.BUSINESS,
          cabinClass: 'BUSINESS',
          priceMinor: 50000,
        }),
      ]);
    });

    it('needs the same cabin to have both enough seats and an in-range price', async () => {
      const date = freshDate();
      // BUSINESS is in range but has 1 seat; ECONOMY has seats but is too cheap.
      await createFlight({
        date,
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 10000 },
          { cabinClass: 'BUSINESS', capacity: 1, priceMinor: 50000 },
        ],
      });

      const twoAdults = await search(
        route(date, { adults: 2, minPriceMinor: 40000 }),
      );
      expect(twoAdults.status).toBe(200);
      expect(ids(twoAdults)).toEqual([]);
      expect(twoAdults.body.total).toBe(0);

      const oneAdult = await search(
        route(date, { adults: 1, minPriceMinor: 40000 }),
      );
      expect(items(oneAdult)[0].cabins.map((c) => c.cabinClass)).toEqual([
        'BUSINESS',
      ]);
    });

    it('keeps applying held seats to the price filter (FLT-22)', async () => {
      const date = freshDate();
      const { flightId, cabinId } = await createFlight({
        date,
        cabins: [{ cabinClass: 'ECONOMY', capacity: 2, priceMinor: 30000 }],
      });
      const range = { minPriceMinor: 20000, maxPriceMinor: 40000 };
      expect(ids(await search(route(date, { adults: 2, ...range })))).toEqual([
        flightId,
      ]);

      const hold = await holdSeats(flightId, cabinId, {
        adults: 1,
        children: 0,
        infants: 0,
      });
      expect(hold.status).toBe(201);

      expect(ids(await search(route(date, { adults: 2, ...range })))).toEqual(
        [],
      );
      expect(ids(await search(route(date, { adults: 1, ...range })))).toEqual([
        flightId,
      ]);
    });

    it('preserves the other search criteria (route, date, status, active airline)', async () => {
      const date = freshDate();
      const otherDate = freshDate();
      const inRange = [
        { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 30000 },
      ];
      const kept = await createFlight({ date, cabins: inRange });
      // All in range, but each misses another criterion.
      await createFlight({
        date,
        destination: 'LHR',
        departure: '07:00',
        arrival: '11:00',
        cabins: inRange,
      });
      await createFlight({ date: otherDate, cabins: inRange });
      const cancelled = await createFlight({
        date,
        departure: '12:00',
        arrival: '18:00',
        cabins: inRange,
      });
      await flights().updateOne(
        { _id: new Types.ObjectId(cancelled.flightId) },
        { $set: { status: 'CANCELLED' } },
      );
      await createFlight({
        date,
        departure: '13:00',
        arrival: '19:00',
        cabins: inRange,
        cookie: otherModCookie,
      });
      await connection
        .collection('airlines')
        .updateOne({ _id: otherAirlineId }, { $set: { isActive: false } });
      try {
        const res = await search(
          route(date, { minPriceMinor: 20000, maxPriceMinor: 40000 }),
        );
        expect(res.body.total).toBe(1);
        expect(ids(res)).toEqual([kept.flightId]);
        expect(items(res)[0]).toMatchObject({
          originAirportId: 'CAI',
          destinationAirportId: 'DXB',
          departureLocalDate: date,
          status: 'SCHEDULED',
        });
      } finally {
        await connection
          .collection('airlines')
          .updateOne({ _id: otherAirlineId }, { $set: { isActive: true } });
      }
    });

    it('counts and pages only the flights in range', async () => {
      const date = freshDate();
      const [a, b, c] = await createPricedFlights(
        date,
        [20000, 21000, 22000, 99000, 99001],
      );
      const range = { maxPriceMinor: 30000, limit: 2 };

      const first = await search(route(date, { ...range, page: 1 }));
      const second = await search(route(date, { ...range, page: 2 }));

      expect(first.body).toMatchObject({ page: 1, limit: 2, total: 3 });
      expect(second.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect([...ids(first), ...ids(second)]).toEqual([a, b, c]);
    });

    it('works the same for a registered user', async () => {
      const date = freshDate();
      const [, inRange] = await createPricedFlights(date, [1000, 30000]);

      const res = await search(
        route(date, { minPriceMinor: 20000 }),
        travelerCookie,
      );

      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([inRange]);
    });
  });

  describe('FLT-15 sorting', () => {
    it('sorts by departure time ascending by default and descending on request', async () => {
      const date = freshDate();
      const late = await createFlight({
        date,
        departure: '15:00',
        arrival: '21:00',
      });
      const early = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
      });
      const mid = await createFlight({
        date,
        departure: '10:00',
        arrival: '16:00',
      });
      const ascending = [early.flightId, mid.flightId, late.flightId];

      expect(ids(await search(route(date)))).toEqual(ascending);
      expect(
        ids(await search(route(date, { sortBy: 'DEPARTURE_TIME' }))),
      ).toEqual(ascending);
      expect(
        ids(
          await search(
            route(date, { sortBy: 'DEPARTURE_TIME', sortOrder: 'DESC' }),
          ),
        ),
      ).toEqual([...ascending].reverse());
    });

    it('sorts by the lowest listed per-person fare, ascending and descending', async () => {
      const date = freshDate();
      // Lowest fares: A 30000, B 10000, C 20000 (C's FIRST is dearer but its ECONOMY counts).
      const a = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
        cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor: 30000 }],
      });
      const b = await createFlight({
        date,
        departure: '07:00',
        arrival: '13:00',
        cabins: [{ cabinClass: 'BUSINESS', capacity: 5, priceMinor: 10000 }],
      });
      const c = await createFlight({
        date,
        departure: '08:00',
        arrival: '14:00',
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 20000 },
          { cabinClass: 'FIRST', capacity: 5, priceMinor: 90000 },
        ],
      });

      expect(ids(await search(route(date, { sortBy: 'PRICE' })))).toEqual([
        b.flightId,
        c.flightId,
        a.flightId,
      ]);
      expect(
        ids(await search(route(date, { sortBy: 'PRICE', sortOrder: 'DESC' }))),
      ).toEqual([a.flightId, c.flightId, b.flightId]);
    });

    it('sorts by price using only the cabins the result lists (seats and range)', async () => {
      const date = freshDate();
      // X's cheapest cabin (5000) has 1 seat, so for 2 adults it is not listed: X costs 40000.
      const x = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 1, priceMinor: 5000 },
          { cabinClass: 'BUSINESS', capacity: 5, priceMinor: 40000 },
        ],
      });
      const y = await createFlight({
        date,
        departure: '07:00',
        arrival: '13:00',
        cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor: 20000 }],
      });
      // Z's cheapest cabin (15000) is below the range, so Z sorts by 60000.
      const z = await createFlight({
        date,
        departure: '08:00',
        arrival: '14:00',
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 15000 },
          { cabinClass: 'FIRST', capacity: 5, priceMinor: 60000 },
        ],
      });

      const bySeats = await search(route(date, { adults: 2, sortBy: 'PRICE' }));
      expect(ids(bySeats)).toEqual([z.flightId, y.flightId, x.flightId]);

      const byRange = await search(
        route(date, { adults: 2, sortBy: 'PRICE', minPriceMinor: 16000 }),
      );
      expect(ids(byRange)).toEqual([y.flightId, x.flightId, z.flightId]);
    });

    it('orders equal prices by departure time, in both directions', async () => {
      const date = freshDate();
      const same = [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor: 25000 }];
      const second = await createFlight({
        date,
        departure: '09:00',
        arrival: '15:00',
        cabins: same,
      });
      const first = await createFlight({
        date,
        departure: '07:00',
        arrival: '13:00',
        cabins: same,
      });
      const cheapest = await createFlight({
        date,
        departure: '11:00',
        arrival: '17:00',
        cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor: 1000 }],
      });

      expect(ids(await search(route(date, { sortBy: 'PRICE' })))).toEqual([
        cheapest.flightId,
        first.flightId,
        second.flightId,
      ]);
      expect(
        ids(await search(route(date, { sortBy: 'PRICE', sortOrder: 'DESC' }))),
      ).toEqual([first.flightId, second.flightId, cheapest.flightId]);
    });

    it('sorts by duration measured in UTC, not by the local clock times', async () => {
      const date = freshDate();
      const next = new Date(Date.parse(`${date}T00:00:00Z`) + DAY_MS)
        .toISOString()
        .slice(0, 10);
      // CAI is UTC+2 and DXB UTC+4 here, so each duration is the local gap minus 2 hours.
      const fiveHours = await createFlight({
        date,
        departure: '06:00',
        arrival: '13:00',
      });
      const threeHours = await createFlight({
        date,
        departure: '07:00',
        arrival: '12:00',
      });
      // Overnight: 23:00 to 05:30 next day locally is 4h30 in UTC.
      const overnight = await createFlight({
        date,
        departure: '23:00',
        arrival: `${next}T05:30`,
      });
      // 2h30 on the clocks, only 30 minutes in the air.
      const halfHour = await createFlight({
        date,
        departure: '08:00',
        arrival: '10:30',
      });

      const res = await search(route(date, { sortBy: 'DURATION' }));
      expect(ids(res)).toEqual([
        halfHour.flightId,
        threeHours.flightId,
        overnight.flightId,
        fiveHours.flightId,
      ]);
      const minutes = items(res).map(
        (item) =>
          (Date.parse(item.arrivalUtc) - Date.parse(item.departureUtc)) / 60000,
      );
      expect(minutes).toEqual([30, 180, 270, 300]);

      expect(
        ids(
          await search(route(date, { sortBy: 'DURATION', sortOrder: 'DESC' })),
        ),
      ).toEqual([
        fiveHours.flightId,
        overnight.flightId,
        threeHours.flightId,
        halfHour.flightId,
      ]);
    });

    it('orders equal durations by departure time', async () => {
      const date = freshDate();
      const later = await createFlight({
        date,
        departure: '12:00',
        arrival: '18:00',
      });
      const earlier = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
      });

      for (const sortOrder of ['ASC', 'DESC']) {
        expect(
          ids(await search(route(date, { sortBy: 'DURATION', sortOrder }))),
        ).toEqual([earlier.flightId, later.flightId]);
      }
    });

    it('combines the price filter, a sort and paging without changing the response shape', async () => {
      const date = freshDate();
      const make = (departure: string, arrival: string, priceMinor: number) =>
        createFlight({
          date,
          departure,
          arrival,
          cabins: [{ cabinClass: 'ECONOMY', capacity: 5, priceMinor }],
        });
      const p30 = await make('06:00', '12:00', 30000);
      const p10 = await make('07:00', '13:00', 10000);
      await make('08:00', '14:00', 50000);
      const p20 = await make('09:00', '15:00', 20000);
      await make('10:00', '16:00', 5000);
      const query = {
        minPriceMinor: 10000,
        maxPriceMinor: 30000,
        sortBy: 'PRICE',
        sortOrder: 'DESC',
        limit: 2,
      };

      const first = await search(route(date, { ...query, page: 1 }));
      const second = await search(route(date, { ...query, page: 2 }));

      expect(first.body.total).toBe(3);
      expect([...ids(first), ...ids(second)]).toEqual([
        p30.flightId,
        p20.flightId,
        p10.flightId,
      ]);
      // The internal sort keys never leak into the response.
      for (const item of [...items(first), ...items(second)]) {
        expect(item).not.toHaveProperty('lowestPriceMinor');
        expect(item).not.toHaveProperty('durationMs');
      }
    });
  });

  describe('validation (400 VALIDATION_FAILED)', () => {
    const date = '2030-06-01';
    const expectFieldError = async (
      query: Record<string, string | number>,
      field: string,
    ) => {
      const res = await search(query);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details).toHaveProperty(field);
    };

    it.each([
      'originAirportId',
      'destinationAirportId',
      'departureDate',
      'adults',
    ])('requires %s', async (field) => {
      const query: Record<string, string | number> = route(date);
      delete query[field];
      await expectFieldError(query, field);
    });

    it.each(['2026-02-30', '2027-02-29', '2026-12-1', 'tomorrow'])(
      'rejects the date %p',
      async (departureDate) => {
        await expectFieldError(route(departureDate), 'departureDate');
      },
    );

    it('rejects a malformed airport code', async () => {
      await expectFieldError(
        route(date, { originAirportId: 'CAIRO' }),
        'originAirportId',
      );
    });

    it('rejects an airport that is not in the list (FLT-02)', async () => {
      await expectFieldError(
        route(date, { destinationAirportId: 'JFK' }),
        'destinationAirportId',
      );
    });

    it('rejects identical departure and arrival airports', async () => {
      await expectFieldError(
        route(date, { destinationAirportId: 'CAI' }),
        'destinationAirportId',
      );
    });

    it('rejects a search without an adult', async () => {
      await expectFieldError(route(date, { adults: 0 }), 'adults');
    });

    it('rejects more infants than adults', async () => {
      await expectFieldError(route(date, { adults: 1, infants: 2 }), 'infants');
    });

    it(`rejects more than ${MAX_PASSENGERS_PER_BOOKING} passengers`, async () => {
      await expectFieldError(
        route(date, {
          adults: 5,
          children: MAX_PASSENGERS_PER_BOOKING - 5,
          infants: 1,
        }),
        'infants',
      );
    });

    it('rejects a non-numeric passenger count', async () => {
      await expectFieldError(route(date, { children: 'two' }), 'children');
    });

    it('rejects an unknown query parameter', async () => {
      await expectFieldError(route(date, { airline: 'MS' }), 'airline');
    });

    it('rejects an unknown cabin class (FLT-12(c))', async () => {
      await expectFieldError(
        route(date, { cabinClass: 'COACH' }),
        'cabinClass',
      );
    });

    it('rejects a returnDate that is not a real date or is before departureDate (FLT-12(a))', async () => {
      await expectFieldError(
        route(date, { returnDate: '2026-02-30' }),
        'returnDate',
      );
      const dayBefore = new Date(Date.parse(date) - DAY_MS)
        .toISOString()
        .slice(0, 10);
      await expectFieldError(
        route(date, { returnDate: dayBefore }),
        'returnDate',
      );
    });
  });

  // FLT-12(c): "an optional cabin-class filter in search".
  describe('FLT-12 cabin-class filter', () => {
    it('lists only flights with a cabin of that class, and only that cabin', async () => {
      const date = freshDate();
      const both = await createFlight({
        date,
        departure: '08:00',
        arrival: '12:00',
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5 },
          { cabinClass: 'BUSINESS', capacity: 2, priceMinor: 90000 },
        ],
      });
      const economyOnly = await createFlight({ date, departure: '09:00' });

      const business = await search(route(date, { cabinClass: 'business' }));
      expect(business.status).toBe(200);
      expect(ids(business)).toEqual([both.flightId]);
      expect(business.body.total).toBe(1);
      expect(items(business)[0].cabins.map((c) => c.cabinClass)).toEqual([
        'BUSINESS',
      ]);

      const economy = await search(route(date, { cabinClass: 'ECONOMY' }));
      expect(ids(economy)).toEqual([both.flightId, economyOnly.flightId]);
      for (const item of items(economy)) {
        expect(item.cabins.map((c) => c.cabinClass)).toEqual(['ECONOMY']);
      }

      expect(ids(await search(route(date, { cabinClass: 'FIRST' })))).toEqual(
        [],
      );
      // Without the filter every cabin with enough seats is listed.
      const all = await search(route(date));
      expect(
        items(all)
          .find((item) => item.id === both.flightId)!
          .cabins.map((c) => c.cabinClass)
          .sort(),
      ).toEqual(['BUSINESS', 'ECONOMY']);
    });

    it('needs the cabin of that class to have enough seats', async () => {
      const date = freshDate();
      await createFlight({
        date,
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 9 },
          { cabinClass: 'FIRST', capacity: 2 },
        ],
      });
      expect(
        (await search(route(date, { cabinClass: 'FIRST', adults: 2 }))).body
          .total,
      ).toBe(1);
      // Three seats: Economy has them, but First does not, so nothing matches.
      expect(
        (await search(route(date, { cabinClass: 'FIRST', adults: 3 }))).body
          .total,
      ).toBe(0);
    });

    it('needs the same cabin to be of that class and inside the price range', async () => {
      const date = freshDate();
      await createFlight({
        date,
        cabins: [
          { cabinClass: 'ECONOMY', capacity: 5, priceMinor: 20000 },
          { cabinClass: 'BUSINESS', capacity: 5, priceMinor: 80000 },
        ],
      });
      // A cheap Economy fare does not let the Business cabin match a low range.
      expect(
        (
          await search(
            route(date, { cabinClass: 'BUSINESS', maxPriceMinor: 30000 }),
          )
        ).body.total,
      ).toBe(0);
      const inRange = await search(
        route(date, { cabinClass: 'BUSINESS', minPriceMinor: 80000 }),
      );
      expect(inRange.body.total).toBe(1);
      expect(items(inRange)[0].cabins.map((c) => c.priceMinor)).toEqual([
        80000,
      ]);
    });
  });

  // FLT-12(a): "round-trip search returning outbound and return options".
  describe('FLT-12 round trip', () => {
    interface RoundTripBody {
      outbound: {
        items: SearchItem[];
        page: number;
        limit: number;
        total: number;
      };
      return: {
        items: SearchItem[];
        page: number;
        limit: number;
        total: number;
      };
    }

    it('returns the outbound flights on departureDate and the return flights on returnDate', async () => {
      const outDate = freshDate();
      const backDate = freshDate();
      const out = await createFlight({ date: outDate });
      const back = await createFlight({
        date: backDate,
        origin: 'DXB',
        destination: 'CAI',
        departure: '09:00',
        arrival: '11:00',
      });
      // Not options: the return route on the outbound date, and the outbound route on the
      // return date.
      await createFlight({ date: outDate, origin: 'DXB', destination: 'CAI' });
      await createFlight({ date: backDate });

      const res = await search(route(outDate, { returnDate: backDate }));
      expect(res.status).toBe(200);
      const body = res.body as RoundTripBody;
      expect(body.outbound.items.map((item) => item.id)).toEqual([
        out.flightId,
      ]);
      expect(body.return.items.map((item) => item.id)).toEqual([back.flightId]);
      expect(body.outbound).toMatchObject({ page: 1, limit: 10, total: 1 });
      expect(body.return).toMatchObject({ page: 1, limit: 10, total: 1 });
      // GEN-06: the return's times are in Dubai (departure) and Cairo (arrival) time.
      expect(body.return.items[0]).toMatchObject({
        originAirportId: 'DXB',
        destinationAirportId: 'CAI',
        departureLocal: `${backDate}T09:00`,
        originTimeZone: 'Asia/Dubai',
        destinationTimeZone: 'Africa/Cairo',
      });
    });

    it('applies the same passengers, cabin class and paging to both lists', async () => {
      const outDate = freshDate();
      const backDate = freshDate();
      const outFlights = [];
      for (const departure of ['06:00', '07:00', '08:00']) {
        outFlights.push(
          await createFlight({
            date: outDate,
            departure,
            arrival: '12:00',
            cabins: [{ cabinClass: 'BUSINESS', capacity: 4 }],
          }),
        );
      }
      const backBusiness = await createFlight({
        date: backDate,
        origin: 'DXB',
        destination: 'CAI',
        cabins: [{ cabinClass: 'BUSINESS', capacity: 4 }],
      });
      // Economy only, and a Business cabin too small for 3 seats: neither is a return option.
      await createFlight({ date: backDate, origin: 'DXB', destination: 'CAI' });
      await createFlight({
        date: backDate,
        origin: 'DXB',
        destination: 'CAI',
        cabins: [{ cabinClass: 'BUSINESS', capacity: 2 }],
      });

      const res = await search(
        route(outDate, {
          returnDate: backDate,
          cabinClass: 'BUSINESS',
          adults: 2,
          children: 1,
          infants: 1,
          page: 2,
          limit: 2,
        }),
      );
      expect(res.status).toBe(200);
      const body = res.body as RoundTripBody;
      expect(body.outbound).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect(body.outbound.items.map((item) => item.id)).toEqual([
        outFlights[2].flightId,
      ]);
      // One return option, so page 2 is empty but the total still counts it.
      expect(body.return).toEqual({ items: [], page: 2, limit: 2, total: 1 });

      const firstPage = await search(
        route(outDate, {
          returnDate: backDate,
          cabinClass: 'BUSINESS',
          adults: 2,
          children: 1,
          infants: 1,
        }),
      );
      expect(
        (firstPage.body as RoundTripBody).return.items.map((item) => item.id),
      ).toEqual([backBusiness.flightId]);
    });

    it('allows a same-day return, and returns an empty return list when nothing comes back', async () => {
      const date = freshDate();
      const out = await createFlight({
        date,
        departure: '06:00',
        arrival: '12:00',
      });
      const back = await createFlight({
        date,
        origin: 'DXB',
        destination: 'CAI',
        departure: '20:00',
        arrival: '22:00',
      });
      const sameDay = await search(route(date, { returnDate: date }));
      expect(sameDay.status).toBe(200);
      expect(
        (sameDay.body as RoundTripBody).outbound.items.map((item) => item.id),
      ).toEqual([out.flightId]);
      expect(
        (sameDay.body as RoundTripBody).return.items.map((item) => item.id),
      ).toEqual([back.flightId]);

      const nothingBack = await search(
        route(date, { returnDate: freshDate() }),
      );
      expect(nothingBack.status).toBe(200);
      expect((nothingBack.body as RoundTripBody).outbound.total).toBe(1);
      expect((nothingBack.body as RoundTripBody).return).toEqual({
        items: [],
        page: 1,
        limit: 10,
        total: 0,
      });
    });

    it('keeps the one-way response unchanged when there is no returnDate', async () => {
      const date = freshDate();
      await createFlight({ date });
      const res = await search(route(date));
      expect(res.status).toBe(200);
      expect(Object.keys(res.body).sort()).toEqual([
        'items',
        'limit',
        'page',
        'total',
      ]);
    });
  });
});
