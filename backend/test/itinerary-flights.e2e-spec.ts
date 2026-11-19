// ITN-26: GET /api/itineraries/:id/flights. Searches flights from a chosen origin to the airport
// of the itinerary's first-day city by reusing FLT-11/FLT-12 (GET /api/flights/search), with the
// outbound date defaulting to the start date and the return date to the last day's date.
// Flights and cabins are created through their own endpoints (FLT-03, FLT-04), as in
// flights-search.e2e-spec.ts.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const DAY_MS = 24 * 60 * 60 * 1000;

const isoDate = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY_MS).toISOString().slice(0, 10);

describe('GET /api/itineraries/:id/flights (e2e, ITN-26)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let modCookie: string;
  let owner: string;
  let other: string;
  const airlineId = new Types.ObjectId();
  let flightSeq = 500;

  // The itinerary: days 1-2 in Dubai and day 3 in Cairo, starting START.
  const START = isoDate(40);
  const LAST = isoDate(42);
  let itineraryId: string;
  let dayIds: string[];

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const itineraryFlights = (
    query: Record<string, string | number>,
    cookie = owner,
    id = itineraryId,
  ) => http().get(`/api/itineraries/${id}/flights`).query(query).set('Cookie', cookie);
  const flightSearch = (query: Record<string, string | number>) =>
    http().get('/api/flights/search').query(query);
  const ids = (page: { items: { id: string }[] }) => page.items.map((item) => item.id);
  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };

  // FLT-03 + FLT-04: a flight created by its airline's moderator, with the given cabins.
  const createFlight = async (
    origin: string,
    destination: string,
    date: string,
    cabins: string[] = ['ECONOMY'],
  ) => {
    const created = await http()
      .post('/api/flights')
      .set('Cookie', modCookie)
      .send({
        flightNumber: `MS${flightSeq++}`,
        originAirportId: origin,
        destinationAirportId: destination,
        departureLocal: `${date}T10:00`,
        arrivalLocal: `${date}T16:00`,
      });
    expect(created.status).toBe(201);
    for (const cabinClass of cabins) {
      const res = await http()
        .post(`/api/flights/${created.body.id}/cabins`)
        .set('Cookie', modCookie)
        .send({ cabinClass, capacity: 5, priceMinor: 25000, freeBagCount: 1, maxWeightKgPerBag: 23 });
      expect(res.status).toBe(201);
    }
    return created.body.id as string;
  };

  let outboundId: string;
  let returnId: string;
  let earlyId: string;
  let toCairoId: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await connection.collection('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      { _id: 'GB', name: 'United Kingdom', currency: 'GBP' },
    ] as never[]);
    await connection.collection('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'dubai', name: 'Dubai', countryCode: 'AE', timeZone: 'Asia/Dubai' },
      { _id: 'london', name: 'London', countryCode: 'GB', timeZone: 'Europe/London' },
    ] as never[]);
    await connection.model('Airport').create([
      { _id: 'CAI', name: 'Cairo International Airport', cityId: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'DXB', name: 'Dubai International Airport', cityId: 'dubai', countryCode: 'AE', timeZone: 'Asia/Dubai' },
      { _id: 'LHR', name: 'Heathrow Airport', cityId: 'london', countryCode: 'GB', timeZone: 'Europe/London' },
    ]);
    await connection.model('Airline').create([{ _id: airlineId, name: 'EgyptAir', code: 'MS', isActive: true }]);

    await insertUser(connection, {
      email: 'mod.ms@example.com',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: airlineId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    await insertUser(connection, { email: 'owner@example.com', password: PASSWORD });
    await insertUser(connection, { email: 'other@example.com', password: PASSWORD });
    modCookie = await login('mod.ms@example.com');
    owner = await login('owner@example.com');
    other = await login('other@example.com');

    outboundId = await createFlight('LHR', 'DXB', START, ['ECONOMY', 'BUSINESS']);
    returnId = await createFlight('DXB', 'LHR', LAST);
    earlyId = await createFlight('LHR', 'DXB', isoDate(39));
    toCairoId = await createFlight('LHR', 'CAI', START);
  });

  beforeEach(async () => {
    const created = await http()
      .post('/api/itineraries')
      .set('Cookie', owner)
      .send({ title: 'Dubai and Cairo', countryIds: ['AE', 'EG'], startDate: START });
    itineraryId = created.body.id;
    for (const cityId of ['dubai', 'dubai', 'cairo']) {
      const res = await http()
        .post(`/api/itineraries/${itineraryId}/days`)
        .set('Cookie', owner)
        .send({ cityId });
      expect(res.status).toBe(201);
    }
    const detail = await http().get(`/api/itineraries/${itineraryId}`).set('Cookie', owner);
    dayIds = detail.body.days.map((day: { id: string }) => day.id);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('requires a session', async () => {
    const res = await http()
      .get(`/api/itineraries/${itineraryId}/flights`)
      .query({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1 });
    expect(res.status).toBe(401);
  });

  it("searches one-way to the first day's city on the start date, exactly as FLT-11 does", async () => {
    const res = await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      tripType: 'ONE_WAY',
      cityId: 'dubai',
      originAirportId: 'LHR',
      destinationAirportId: 'DXB',
      departureDate: START,
      returnDate: null,
    });
    expect(ids(res.body.results)).toEqual([outboundId]);

    const direct = await flightSearch({
      originAirportId: 'LHR',
      destinationAirportId: 'DXB',
      departureDate: START,
      adults: 1,
    });
    expect(res.body.results).toEqual(direct.body);
  });

  it("searches a round trip returning on the last day's date, exactly as FLT-12 does", async () => {
    const res = await itineraryFlights({ tripType: 'ROUND_TRIP', originAirportId: 'LHR', adults: 1 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ tripType: 'ROUND_TRIP', departureDate: START, returnDate: LAST });
    expect(ids(res.body.results.outbound)).toEqual([outboundId]);
    expect(ids(res.body.results.return)).toEqual([returnId]);

    const direct = await flightSearch({
      originAirportId: 'LHR',
      destinationAirportId: 'DXB',
      departureDate: START,
      returnDate: LAST,
      adults: 1,
    });
    expect(res.body.results).toEqual(direct.body);
  });

  it('lets the user change the dates, even outside the itinerary', async () => {
    const res = await itineraryFlights({
      tripType: 'ONE_WAY',
      originAirportId: 'LHR',
      adults: 1,
      departureDate: isoDate(39),
    });

    expect(res.body.departureDate).toBe(isoDate(39));
    expect(ids(res.body.results)).toEqual([earlyId]);
  });

  it('passes the FLT-12 cabin filter and passenger types through', async () => {
    const business = await itineraryFlights({
      tripType: 'ONE_WAY',
      originAirportId: 'LHR',
      adults: 2,
      children: 1,
      infants: 1,
      cabinClass: 'BUSINESS',
    });

    expect(business.status).toBe(200);
    expect(business.body.results.items).toHaveLength(1);
    expect(business.body.results.items[0].cabins.map((c: { cabinClass: string }) => c.cabinClass)).toEqual([
      'BUSINESS',
    ]);

    expectFieldError(
      await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1, infants: 2 }),
      'infants',
    );
    expectFieldError(await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 0 }), 'adults');
  });

  it('shows "no flights found" as an empty page', async () => {
    const res = await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'CAI', adults: 1 });

    expect(res.status).toBe(200);
    expect(res.body.results).toMatchObject({ items: [], total: 0 });
  });

  it('validates the trip type, origin and dates', async () => {
    expectFieldError(await itineraryFlights({ originAirportId: 'LHR', adults: 1 }), 'tripType');
    expectFieldError(await itineraryFlights({ tripType: 'MULTI_CITY', originAirportId: 'LHR', adults: 1 }), 'tripType');
    expectFieldError(await itineraryFlights({ tripType: 'ONE_WAY', adults: 1 }), 'originAirportId');
    expectFieldError(
      await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1, returnDate: LAST }),
      'returnDate',
    );
    expectFieldError(
      await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1, departureDate: '2027-02-30' }),
      'departureDate',
    );
    // FLT-02: only airports from the list.
    expectFieldError(await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'JFK', adults: 1 }), 'originAirportId');
  });

  it('reports the supplied date responsible for an invalid round trip', async () => {
    const query = {
      tripType: 'ROUND_TRIP',
      originAirportId: 'LHR',
      adults: 1,
      departureDate: isoDate(43),
    };

    const defaulted = await itineraryFlights(query);
    expectFieldError(defaulted, 'departureDate');
    expect(defaulted.body.details.departureDate[0]).toContain(LAST);
    expect(defaulted.body.details.returnDate).toBeUndefined();

    const explicit = await itineraryFlights({ ...query, returnDate: LAST });
    expectFieldError(explicit, 'returnDate');
    expect(explicit.body.details.returnDate).toEqual(['returnDate must be on or after departureDate']);
  });

  it('reports the origin for an automatic airport match and the destination for an explicit match', async () => {
    const query = { tripType: 'ONE_WAY', originAirportId: 'DXB', adults: 1 };

    const automatic = await itineraryFlights(query);
    expectFieldError(automatic, 'originAirportId');
    expect(automatic.body.details.originAirportId[0]).toContain('DXB');
    expect(automatic.body.details.destinationAirportId).toBeUndefined();

    const explicit = await itineraryFlights({ ...query, destinationAirportId: 'DXB' });
    expectFieldError(explicit, 'destinationAirportId');
    expect(explicit.body.details.destinationAirportId).toEqual(['Departure and arrival airports must be different']);
  });

  it('does not take FLT-15 price or sort options', async () => {
    const res = await itineraryFlights({
      tripType: 'ONE_WAY',
      originAirportId: 'LHR',
      adults: 1,
      sortBy: 'PRICE',
    });
    expect(res.status).toBe(400);
  });

  it("only accepts a destination airport in the first day's city", async () => {
    const chosen = await itineraryFlights({
      tripType: 'ONE_WAY',
      originAirportId: 'LHR',
      adults: 1,
      destinationAirportId: 'dxb',
    });
    expect(chosen.status).toBe(200);
    expect(chosen.body.destinationAirportId).toBe('DXB');

    const res = await itineraryFlights({
      tripType: 'ONE_WAY',
      originAirportId: 'LHR',
      adults: 1,
      destinationAirportId: 'CAI',
    });
    expectFieldError(res, 'destinationAirportId');
  });

  it('follows the first day: moving Cairo to day 1 makes Cairo the destination', async () => {
    const reorder = await http()
      .patch(`/api/itineraries/${itineraryId}/days/reorder`)
      .set('Cookie', owner)
      .send({ dayIds: [dayIds[2], dayIds[0], dayIds[1]] });
    expect(reorder.status).toBe(200);

    const res = await itineraryFlights({ tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1 });

    expect(res.body).toMatchObject({ cityId: 'cairo', destinationAirportId: 'CAI' });
    expect(ids(res.body.results)).toEqual([toCairoId]);
  });

  it('rejects an itinerary that has no days yet', async () => {
    const empty = await http()
      .post('/api/itineraries')
      .set('Cookie', owner)
      .send({ title: 'Empty', countryIds: ['AE'], startDate: START });

    const res = await itineraryFlights(
      { tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1 },
      owner,
      empty.body.id,
    );

    expectFieldError(res, 'days');
  });

  it("returns 404 for someone else's, an unknown or a malformed itinerary", async () => {
    const query = { tripType: 'ONE_WAY', originAirportId: 'LHR', adults: 1 };
    expect((await itineraryFlights(query, other)).status).toBe(404);
    expect((await itineraryFlights(query, owner, new Types.ObjectId().toString())).status).toBe(404);
    expect((await itineraryFlights(query, owner, 'not-an-id')).status).toBe(404);
  });
});
