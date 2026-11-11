// Black-box tests for FLT-11: GET /api/flights/search.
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
}
interface SearchItem {
  id: string;
  flightNumber: string;
  originAirportId: string;
  destinationAirportId: string;
  departureLocal: string;
  departureLocalDate: string;
  departureUtc: string;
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
    cabins?: { cabinClass: string; capacity: number }[];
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
          ...cabin,
          priceMinor: 25000,
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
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
      await expectFieldError(
        route(date, { cabinClass: 'ECONOMY' }),
        'cabinClass',
      );
    });
  });
});
