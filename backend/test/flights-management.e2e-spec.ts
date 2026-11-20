import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { CabinClass, Role } from '../src/common/enums/shared.enums';
import { FlightStatus } from '../src/modules/flights/flights.enums';
import { localDateTimeToUtc } from '../src/modules/flights/utils/flight-time.util';
import { ProviderType } from '../src/modules/users/users.enums';
import {
  backfillFlightLocalTimes,
  seedAirlines,
  seedFlights,
} from '../src/seed/flights.seed';
import { AnyModel, SeedReport } from '../src/seed/seed.utils';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const MOD_EMAIL = 'mod.airline@example.com';
const OTHER_MOD_EMAIL = 'other.mod@example.com';
const UNASSIGNED_MOD_EMAIL = 'unassigned.mod@example.com';

describe('Flights Management API (FLT-03, FLT-04, FLT-05, FLT-30, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  let adminCookie: string;
  let travelerCookie: string;
  let assignedModCookie: string;
  let otherModCookie: string;
  let unassignedModCookie: string;

  let airlineId: string;
  let otherAirlineId: string;

  const http = () => request(testApp.app.getHttpServer());

  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    // 1. Seed airports
    const airportModel = connection.model('Airport');
    await airportModel.create([
      {
        _id: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'LHR',
        name: 'Heathrow Airport',
        cityId: 'london',
        countryCode: 'GB',
        timeZone: 'Europe/London',
      },
      {
        _id: 'DXB',
        name: 'Dubai International Airport',
        cityId: 'dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
    ]);

    // 2. Seed airlines
    const airlineModel = connection.model('Airline');
    const createdAirline = await airlineModel.create({
      name: 'EgyptAir',
      code: 'MS',
      description: 'Flag carrier of Egypt',
      isActive: true,
    });
    airlineId = createdAirline._id.toString();

    const otherAirline = await airlineModel.create({
      name: 'Emirates',
      code: 'EK',
      description: 'Emirates airline',
      isActive: true,
    });
    otherAirlineId = otherAirline._id.toString();

    // 3. Seed users
    await insertUser(connection, {
      email: ADMIN_EMAIL,
      password: PASSWORD,
      role: Role.ADMIN,
    });
    await insertUser(connection, {
      email: TRAVELER_EMAIL,
      password: PASSWORD,
      role: Role.TRAVELER,
    });
    await insertUser(connection, {
      email: MOD_EMAIL,
      password: PASSWORD,
      role: Role.AIRLINE_MODERATOR,
      moderatorAssignment: {
        providerType: ProviderType.AIRLINE,
        providerId: createdAirline._id,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    await insertUser(connection, {
      email: OTHER_MOD_EMAIL,
      password: PASSWORD,
      role: Role.AIRLINE_MODERATOR,
      moderatorAssignment: {
        providerType: ProviderType.AIRLINE,
        providerId: otherAirline._id,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    await insertUser(connection, {
      email: UNASSIGNED_MOD_EMAIL,
      password: PASSWORD,
      role: Role.AIRLINE_MODERATOR,
    });

    // 4. Authenticate users
    adminCookie = await loggedIn(ADMIN_EMAIL);
    travelerCookie = await loggedIn(TRAVELER_EMAIL);
    assignedModCookie = await loggedIn(MOD_EMAIL);
    otherModCookie = await loggedIn(OTHER_MOD_EMAIL);
    unassignedModCookie = await loggedIn(UNASSIGNED_MOD_EMAIL);
  });

  afterAll(async () => {
    await testApp.close();
  });

  // ==========================================
  // Helpers
  // ==========================================

  // Every flight gets its own number, so tests never collide on (airline, number, date).
  let flightCounter = 100;
  const nextNumber = () => `MS${flightCounter++}`;

  // Cairo is UTC+2 and London UTC+0 in November 2030.
  const flightPayload = (fields: Record<string, unknown> = {}) => ({
    flightNumber: nextNumber(),
    originAirportId: 'CAI',
    destinationAirportId: 'LHR',
    departureLocal: '2030-11-20T10:00',
    arrivalLocal: '2030-11-20T14:30',
    ...fields,
  });

  const cabinPayload = (fields: Record<string, unknown> = {}) => ({
    cabinClass: CabinClass.ECONOMY,
    capacity: 100,
    priceMinor: 20000,
    freeBagCount: 1,
    maxWeightKgPerBag: 23,
    ...fields,
  });

  const createFlight = (
    fields: Record<string, unknown> = {},
    cookie = assignedModCookie,
  ) =>
    http()
      .post('/api/flights')
      .set('Cookie', cookie)
      .send(flightPayload(fields));

  const newFlight = async (fields: Record<string, unknown> = {}) => {
    const res = await createFlight(fields);
    expect(res.status).toBe(201);
    return res.body as { id: string; flightNumber: string; [key: string]: any };
  };

  const addCabin = (
    flightId: string,
    fields: Record<string, unknown> = {},
    cookie = assignedModCookie,
  ) =>
    http()
      .post(`/api/flights/${flightId}/cabins`)
      .set('Cookie', cookie)
      .send(cabinPayload(fields));

  const newFlightWithCabin = async (cabin: Record<string, unknown> = {}) => {
    const flight = await newFlight();
    const res = await addCabin(flight.id, cabin);
    expect(res.status).toBe(201);
    return { flightId: flight.id, cabinId: res.body.cabins[0].id as string };
  };

  const patchFlight = (
    flightId: string,
    body: Record<string, unknown>,
    cookie = assignedModCookie,
  ) =>
    http().patch(`/api/flights/${flightId}`).set('Cookie', cookie).send(body);

  const patchCabin = (
    flightId: string,
    cabinId: string,
    body: Record<string, unknown>,
    cookie = assignedModCookie,
  ) =>
    http()
      .patch(`/api/flights/${flightId}/cabins/${cabinId}`)
      .set('Cookie', cookie)
      .send(body);

  const flights = () => connection.model('Flight');

  const storedFlight = (id: string) => flights().findById(id).lean<any>();

  // What booking will do (FLT-12/13): hold or confirm seats on a cabin.
  const setSeatsTaken = (
    flightId: string,
    cabinId: string,
    held: number,
    confirmed: number,
  ) =>
    flights().updateOne(
      { _id: flightId, 'cabins._id': cabinId },
      [
        {
          $set: {
            cabins: {
              $map: {
                input: '$cabins',
                as: 'c',
                in: {
                  $cond: [
                    { $eq: ['$$c._id', new Types.ObjectId(cabinId)] },
                    {
                      $mergeObjects: [
                        '$$c',
                        {
                          heldCount: held,
                          confirmedCount: confirmed,
                          seatsAvailable: {
                            $subtract: ['$$c.capacity', held + confirmed],
                          },
                        },
                      ],
                    },
                    '$$c',
                  ],
                },
              },
            },
          },
        },
      ],
      { updatePipeline: true },
    );

  // A flight written straight to the database (past or non-Scheduled flights cannot be created).
  const insertFlight = async (fields: Record<string, unknown> = {}) => {
    const flight = await flights().create({
      airlineId: new Types.ObjectId(airlineId),
      flightNumber: nextNumber(),
      originAirportId: 'CAI',
      destinationAirportId: 'LHR',
      departureLocal: '2024-02-01T10:00',
      arrivalLocal: '2024-02-01T14:30',
      departureLocalDate: '2024-02-01',
      departureUtc: new Date('2024-02-01T08:00:00.000Z'),
      arrivalUtc: new Date('2024-02-01T14:30:00.000Z'),
      status: FlightStatus.SCHEDULED,
      cabins: [],
      ...fields,
    });
    return flight._id.toString();
  };

  // YYYY-MM-DDTHH:mm in Dubai (UTC+4 all year), `minutes` from now.
  const dubaiLocalIn = (minutes: number) =>
    new Date(Date.now() + 4 * 3_600_000 + minutes * 60_000)
      .toISOString()
      .slice(0, 16);

  // ==========================================
  // FLT-03: POST /api/flights
  // ==========================================

  describe('POST /api/flights (FLT-03)', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const res = await http().post('/api/flights').send(flightPayload());
      expect(res.status).toBe(401);
    });

    it.each([
      ['traveler', () => travelerCookie],
      ['admin', () => adminCookie],
    ])(
      'rejects a %s with 403: only airline moderators create flights',
      async (_role, cookie) => {
        const res = await createFlight({}, cookie());
        expect(res.status).toBe(403);
      },
    );

    it('rejects a moderator with no assigned airline with 403', async () => {
      const res = await createFlight({}, unassignedModCookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it("creates a Scheduled flight for the moderator's own airline, stored in UTC", async () => {
      const payload = flightPayload({ flightNumber: 'ms777' });
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send(payload);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        airlineId,
        flightNumber: 'MS777',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2030-11-20T10:00',
        arrivalLocal: '2030-11-20T14:30',
        originTimeZone: 'Africa/Cairo',
        destinationTimeZone: 'Europe/London',
        departureUtcOffset: '+02:00',
        arrivalUtcOffset: '+00:00',
        departureLocalDate: '2030-11-20',
        departureUtc: '2030-11-20T08:00:00.000Z',
        arrivalUtc: '2030-11-20T14:30:00.000Z',
        status: FlightStatus.SCHEDULED,
        cabins: [],
        lastScheduleChangeAt: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      const stored = await storedFlight(res.body.id);
      expect(stored.departureUtc).toEqual(new Date('2030-11-20T08:00:00.000Z'));
      expect(stored.airlineId.toString()).toBe(airlineId);
    });

    it('rejects an airlineId in the body: a moderator cannot create flights for another airline', async () => {
      const res = await createFlight({ airlineId: otherAirlineId });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('rejects a flight number the airline already uses on the same departure date with 409', async () => {
      const first = await newFlight();
      const res = await createFlight({
        flightNumber: first.flightNumber,
        departureLocal: '2030-11-20T22:00',
        arrivalLocal: '2030-11-21T02:00',
      });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'FLIGHT_NUMBER_TAKEN',
        details: { flightNumber: [expect.any(String)] },
      });
    });

    it('allows the same flight number on another date, and for another airline on the same date', async () => {
      const first = await newFlight();

      const nextDay = await createFlight({
        flightNumber: first.flightNumber,
        departureLocal: '2030-11-21T10:00',
        arrivalLocal: '2030-11-21T14:30',
      });
      expect(nextDay.status).toBe(201);
      expect(nextDay.body.departureLocalDate).toBe('2030-11-21');

      const otherAirline = await createFlight(
        { flightNumber: first.flightNumber },
        otherModCookie,
      );
      expect(otherAirline.status).toBe(201);
      expect(otherAirline.body.airlineId).toBe(otherAirlineId);
    });

    it('compares the departure date in local time, not UTC', async () => {
      // 01:00 on 21 Nov in Cairo is 23:00Z on 20 Nov: a different local date from a 10:00 flight on
      // the 20th, though the same UTC date.
      const first = await newFlight();
      const res = await createFlight({
        flightNumber: first.flightNumber,
        departureLocal: '2030-11-21T01:00',
        arrivalLocal: '2030-11-21T05:00',
      });
      expect(res.status).toBe(201);
      expect(res.body.departureUtc).toBe('2030-11-20T23:00:00.000Z');
      expect(res.body.departureLocalDate).toBe('2030-11-21');
    });

    it('rejects identical airports with 400 on destinationAirportId', async () => {
      const res = await createFlight({ destinationAirportId: 'cai' });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty('destinationAirportId');
    });

    it('rejects an airport that is not in the list with 400 on that field', async () => {
      const res = await createFlight({ originAirportId: 'ZZZ' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details).toHaveProperty('originAirportId');
    });

    it('rejects a departure in the past with 400 on departureLocal', async () => {
      const res = await createFlight({
        departureLocal: '2020-01-01T10:00',
        arrivalLocal: '2020-01-01T14:00',
      });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty('departureLocal');
    });

    it('accepts a departure two minutes from now and rejects one a minute ago', async () => {
      const soon = await createFlight({
        originAirportId: 'DXB',
        destinationAirportId: 'CAI',
        departureLocal: dubaiLocalIn(2),
        arrivalLocal: '2030-11-20T14:30',
      });
      expect(soon.status).toBe(201);

      const past = await createFlight({
        originAirportId: 'DXB',
        destinationAirportId: 'CAI',
        departureLocal: dubaiLocalIn(-1),
        arrivalLocal: '2030-11-20T14:30',
      });
      expect(past.status).toBe(400);
      expect(past.body.details).toHaveProperty('departureLocal');
    });

    it('accepts an arrival earlier in local time but later in UTC', async () => {
      // 10:00 in Cairo is 08:00Z; 09:00 in London is 09:00Z.
      const res = await createFlight({ arrivalLocal: '2030-11-20T09:00' });
      expect(res.status).toBe(201);
      expect(res.body.arrivalUtc).toBe('2030-11-20T09:00:00.000Z');
    });

    it('rejects an arrival later in local time but not after the departure in UTC', async () => {
      // 10:00 in London is 10:00Z; 13:30 in Dubai is 09:30Z; 14:00 in Dubai is exactly 10:00Z.
      for (const arrivalLocal of ['2030-11-20T13:30', '2030-11-20T14:00']) {
        const res = await createFlight({
          originAirportId: 'LHR',
          destinationAirportId: 'DXB',
          departureLocal: '2030-11-20T10:00',
          arrivalLocal,
        });
        expect(res.status).toBe(400);
        expect(res.body.details).toHaveProperty('arrivalLocal');
      }
    });

    it('accepts an arrival one minute after the departure in UTC', async () => {
      const res = await createFlight({
        originAirportId: 'LHR',
        destinationAirportId: 'DXB',
        departureLocal: '2030-11-20T10:00',
        arrivalLocal: '2030-11-20T14:01',
      });
      expect(res.status).toBe(201);
    });

    it('rejects a local time the clocks skip (DST gap) with 400 on that field', async () => {
      // London goes from 01:00 straight to 02:00 on 30 March 2031.
      const res = await createFlight({
        originAirportId: 'LHR',
        destinationAirportId: 'CAI',
        departureLocal: '2031-03-30T01:30',
        arrivalLocal: '2031-03-30T09:00',
      });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty('departureLocal');

      const arrival = await createFlight({
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2031-03-29T22:00',
        arrivalLocal: '2031-03-30T01:59',
      });
      expect(arrival.status).toBe(400);
      expect(arrival.body.details).toHaveProperty('arrivalLocal');
    });

    it('stores a local time that occurs twice (DST overlap) as the earlier instant', async () => {
      // 01:30 on 27 October 2030 happens in London at 00:30Z (BST) and again at 01:30Z (GMT).
      const res = await createFlight({
        originAirportId: 'LHR',
        destinationAirportId: 'CAI',
        departureLocal: '2030-10-27T01:30',
        arrivalLocal: '2030-10-27T08:00',
      });
      expect(res.status).toBe(201);
      expect(res.body.departureUtc).toBe('2030-10-27T00:30:00.000Z');
    });

    it('accepts 29 February in a leap year and rejects it otherwise, on the field', async () => {
      const leap = await createFlight({
        departureLocal: '2032-02-29T10:00',
        arrivalLocal: '2032-02-29T14:30',
      });
      expect(leap.status).toBe(201);
      expect(leap.body.departureLocalDate).toBe('2032-02-29');

      const notLeap = await createFlight({
        departureLocal: '2031-02-29T10:00',
        arrivalLocal: '2031-03-01T14:30',
      });
      expect(notLeap.status).toBe(400);
      expect(notLeap.body.details).toHaveProperty('departureLocal');
    });

    it.each([
      ['departureLocal', '2030-11-20T24:00'],
      ['departureLocal', '2030-13-01T10:00'],
      ['arrivalLocal', '2030-11-31T10:00'],
      ['arrivalLocal', '2030-11-20T14:30:00'],
      ['arrivalLocal', '2030-11-20T14:30Z'],
    ])('rejects %s = %s with 400 on that field', async (field, value) => {
      const res = await createFlight({ [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty(field);
    });

    it('rejects a missing or malformed flight number', async () => {
      for (const flightNumber of [
        undefined,
        '',
        'M',
        'MS-777',
        'MS 777',
        'ABCDEFGHI',
      ]) {
        const res = await createFlight({ flightNumber });
        expect(res.status).toBe(400);
      }
    });

    it('creates exactly one flight when the same number and date are sent in parallel (x3)', async () => {
      for (let round = 0; round < 3; round++) {
        const flightNumber = nextNumber();
        const results = await Promise.all(
          Array.from({ length: 6 }, () => createFlight({ flightNumber })),
        );

        const statuses = results.map((r) => r.status).sort((a, b) => a - b);
        expect(statuses).toEqual([201, 409, 409, 409, 409, 409]);
        for (const r of results.filter((r) => r.status === 409)) {
          expect(r.body.code).toBe('FLIGHT_NUMBER_TAKEN');
        }
        expect(
          await flights().countDocuments({
            flightNumber,
            departureLocalDate: '2030-11-20',
          }),
        ).toBe(1);
      }
    });
  });

  // ==========================================
  // FLT-03, FLT-30: GET /api/flights/:id
  // ==========================================

  describe('GET /api/flights/:id (FLT-03, FLT-30)', () => {
    it('is public and hides the internal seat counters', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 2, 3);

      const res = await http().get(`/api/flights/${flightId}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(FlightStatus.SCHEDULED);
      expect(res.body.cabins[0]).toEqual({
        id: cabinId,
        cabinClass: CabinClass.ECONOMY,
        capacity: 100,
        seatsAvailable: 95,
        priceMinor: 20000,
        fares: { adultMinor: 20000, childMinor: 20000, infantMinor: 2000 },
        currency: expect.any(String),
        freeBagCount: 1,
        maxWeightKgPerBag: 23,
      });
    });

    it('returns 404 for an unknown or malformed id', async () => {
      expect(
        (await http().get(`/api/flights/${new Types.ObjectId().toString()}`))
          .status,
      ).toBe(404);
      expect((await http().get('/api/flights/not-an-id')).status).toBe(404);
    });

    // FLT-17: "a flight details page showing airline, flight number, airports, local departure
    // and arrival times, duration, each cabin category with price, seats remaining and baggage
    // allowance, and the airline's cancellation policy".
    it('FLT-17: shows a guest the airline, airports, local times, duration, cabins and the cancellation policy', async () => {
      const { flightId } = await newFlightWithCabin();
      const policy = await http()
        .put(`/api/airlines/${airlineId}/cancellation-policy`)
        .set('Cookie', assignedModCookie)
        .send({
          cancellationTiers: [
            { daysBeforeDeparture: 1, refundPercent: 25 },
            { daysBeforeDeparture: 7, refundPercent: 75 },
          ],
        });
      expect(policy.status).toBe(200);

      try {
        const res = await http().get(`/api/flights/${flightId}`);

        expect(res.status).toBe(200);
        const flight = res.body as Record<string, unknown> & {
          departureUtc: string;
          arrivalUtc: string;
        };
        expect(flight).toMatchObject({
          id: flightId,
          flightNumber: expect.any(String),
          status: FlightStatus.SCHEDULED,
          airline: {
            id: airlineId,
            name: 'EgyptAir',
            code: 'MS',
            logoUrl: null,
          },
          originAirport: {
            code: 'CAI',
            name: 'Cairo International Airport',
            city: { id: 'cairo', name: expect.any(String) },
            country: { code: 'EG', name: expect.any(String) },
          },
          destinationAirport: { code: 'LHR', name: 'Heathrow Airport' },
          departureLocal: expect.stringMatching(
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/,
          ),
          originTimeZone: 'Africa/Cairo',
          destinationTimeZone: 'Europe/London',
          cancellationPolicy: {
            refundable: true,
            tiers: [
              { daysBeforeDeparture: 7, refundPercent: 75 },
              { daysBeforeDeparture: 1, refundPercent: 25 },
            ],
          },
        });
        // The duration comes from the UTC instants, never from the two local clocks.
        expect(flight.durationMinutes).toBe(
          (Date.parse(flight.arrivalUtc) - Date.parse(flight.departureUtc)) /
            60_000,
        );
        expect(flight.cabins).toEqual([
          expect.objectContaining({
            cabinClass: CabinClass.ECONOMY,
            priceMinor: 20000,
            seatsAvailable: 100,
            freeBagCount: 1,
            maxWeightKgPerBag: 23,
          }),
        ]);
      } finally {
        await http()
          .put(`/api/airlines/${airlineId}/cancellation-policy`)
          .set('Cookie', assignedModCookie)
          .send({ cancellationTiers: [] });
      }
    });

    it('FLT-17: an airline with no refund tiers is shown as non-refundable', async () => {
      const { flightId } = await newFlightWithCabin();

      const res = await http().get(`/api/flights/${flightId}`);

      expect(res.body.cancellationPolicy).toEqual({
        refundable: false,
        tiers: [],
      });
    });

    it("FLT-17: a deactivated airline's flight is not shown (404, ACC-15)", async () => {
      const { flightId } = await newFlightWithCabin();
      const airlines = connection.collection('airlines');
      await airlines.updateOne(
        { _id: new Types.ObjectId(airlineId) },
        { $set: { isActive: false } },
      );

      try {
        expect((await http().get(`/api/flights/${flightId}`)).status).toBe(404);
      } finally {
        await airlines.updateOne(
          { _id: new Types.ObjectId(airlineId) },
          { $set: { isActive: true } },
        );
      }
    });

    it('records and shows DEPARTED once the departure time has passed (FLT-30)', async () => {
      const id = await insertFlight();

      const res = await http().get(`/api/flights/${id}`);

      expect(res.status).toBe(200);
      expect(res.body.status).toBe(FlightStatus.DEPARTED);
      expect((await storedFlight(id)).status).toBe(FlightStatus.DEPARTED);
    });

    it('keeps a Cancelled flight Cancelled after its departure time', async () => {
      const id = await insertFlight({ status: FlightStatus.CANCELLED });

      const res = await http().get(`/api/flights/${id}`);

      expect(res.body.status).toBe(FlightStatus.CANCELLED);
      expect((await storedFlight(id)).status).toBe(FlightStatus.CANCELLED);
    });

    it('only uses the three FLT-30 statuses, and the schema rejects any other', async () => {
      expect(Object.values(FlightStatus).sort()).toEqual([
        'CANCELLED',
        'DEPARTED',
        'SCHEDULED',
      ]);
      await expect(insertFlight({ status: 'DELAYED' })).rejects.toThrow();
    });
  });

  // ==========================================
  // FLT-04: POST /api/flights/:id/cabins
  // ==========================================

  describe('POST /api/flights/:id/cabins (FLT-04)', () => {
    it('adds each of the four categories once, with its seats, price and baggage allowance', async () => {
      const flight = await newFlight();
      const classes = [
        CabinClass.ECONOMY,
        CabinClass.PREMIUM_ECONOMY,
        CabinClass.BUSINESS,
        CabinClass.FIRST,
      ];

      for (const [i, cabinClass] of classes.entries()) {
        const res = await addCabin(flight.id, {
          cabinClass,
          capacity: 10 + i,
          priceMinor: 10005 + i,
          freeBagCount: i,
          maxWeightKgPerBag: 20.5 + i,
        });
        expect(res.status).toBe(201);
        expect(res.body.cabins).toHaveLength(i + 1);
        expect(res.body.cabins[i]).toMatchObject({
          cabinClass,
          capacity: 10 + i,
          seatsAvailable: 10 + i,
          priceMinor: 10005 + i,
          fares: {
            adultMinor: 10005 + i,
            childMinor: 10005 + i,
            infantMinor: Math.floor((10005 + i) / 10),
          },
          freeBagCount: i,
          maxWeightKgPerBag: 20.5 + i,
        });
      }

      const stored = await storedFlight(flight.id);
      expect(stored.cabins.map((c: any) => c.cabinClass)).toEqual(classes);
      expect(
        stored.cabins.every(
          (c: any) => c.heldCount === 0 && c.confirmedCount === 0,
        ),
      ).toBe(true);
    });

    it('rejects a category the flight already has with 409 CABIN_CLASS_TAKEN', async () => {
      const { flightId } = await newFlightWithCabin();

      const res = await addCabin(flightId, { capacity: 5 });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'CABIN_CLASS_TAKEN',
        details: { cabinClass: [expect.any(String)] },
      });
    });

    it('stores a category only once when it is added in parallel (x3)', async () => {
      for (let round = 0; round < 3; round++) {
        const flight = await newFlight();
        const results = await Promise.all(
          Array.from({ length: 5 }, () =>
            addCabin(flight.id, { cabinClass: CabinClass.FIRST }),
          ),
        );

        expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
          201, 409, 409, 409, 409,
        ]);
        const stored = await storedFlight(flight.id);
        expect(stored.cabins).toHaveLength(1);

        // The flight is still editable afterwards.
        const edit = await patchFlight(flight.id, {
          departureLocal: '2030-11-20T10:30',
        });
        expect(edit.status).toBe(200);
      }
    });

    it('keeps every category when different ones are added in parallel', async () => {
      const flight = await newFlight();
      const results = await Promise.all(
        Object.values(CabinClass).map((cabinClass) =>
          addCabin(flight.id, { cabinClass }),
        ),
      );

      expect(results.every((r) => r.status === 201)).toBe(true);
      expect((await storedFlight(flight.id)).cabins).toHaveLength(4);
    });

    it.each([
      ['capacity', 0],
      ['capacity', 1.5],
      ['capacity', 1_000_000_000],
      ['capacity', '100'],
      ['priceMinor', 0],
      ['priceMinor', -100],
      ['priceMinor', 99.5],
      ['priceMinor', 1e16],
      ['freeBagCount', -1],
      ['freeBagCount', 1_000_000],
      ['maxWeightKgPerBag', 0],
      ['maxWeightKgPerBag', 1e9],
      ['cabinClass', 'PREMIUM'],
      ['cabinClass', 'economy'],
    ])('rejects %s = %p with 400 VALIDATION_FAILED', async (field, value) => {
      const flight = await newFlight();
      const res = await addCabin(flight.id, { [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details).toHaveProperty(field);
    });

    it.each(['freeBagCount', 'maxWeightKgPerBag'])(
      'requires %s: there is no default baggage allowance',
      async (field) => {
        const flight = await newFlight();
        const payload: Record<string, unknown> = cabinPayload();
        delete payload[field];

        const res = await http()
          .post(`/api/flights/${flight.id}/cabins`)
          .set('Cookie', assignedModCookie)
          .send(payload);

        expect(res.status).toBe(400);
        expect(res.body.details).toHaveProperty(field);
      },
    );

    it('accepts zero free bags', async () => {
      const flight = await newFlight();
      const res = await addCabin(flight.id, { freeBagCount: 0 });
      expect(res.status).toBe(201);
      expect(res.body.cabins[0].freeBagCount).toBe(0);
    });

    it.each([
      ['another airline’s moderator', () => otherModCookie, 403],
      ['an admin', () => adminCookie, 403],
      ['a traveler', () => travelerCookie, 403],
    ])('rejects %s with %i', async (_who, cookie, status) => {
      const flight = await newFlight();
      const res = await addCabin(flight.id, {}, cookie());
      expect(res.status).toBe(status);
      expect((await storedFlight(flight.id)).cabins).toHaveLength(0);
    });

    it('returns 404 for an unknown flight', async () => {
      const res = await addCabin(new Types.ObjectId().toString());
      expect(res.status).toBe(404);
    });

    it.each([
      ['Departed', { status: FlightStatus.DEPARTED }],
      [
        'Cancelled',
        {
          status: FlightStatus.CANCELLED,
          departureUtc: new Date('2030-11-20T08:00:00.000Z'),
          arrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
        },
      ],
      ['past-departure Scheduled', {}],
    ])(
      'rejects adding a cabin to a %s flight with 409 INVALID_STATE_TRANSITION',
      async (_what, fields) => {
        const id = await insertFlight(fields);
        const res = await addCabin(id);
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
        expect((await storedFlight(id)).cabins).toHaveLength(0);
      },
    );
  });

  // ==========================================
  // FLT-05: PATCH /api/flights/:id/cabins/:cabinId
  // ==========================================

  describe('PATCH /api/flights/:id/cabins/:cabinId (FLT-05)', () => {
    it('changes the seat count and price, keeping the seats taken', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 5, 10);

      const res = await patchCabin(flightId, cabinId, {
        capacity: 120,
        priceMinor: 22009,
      });

      expect(res.status).toBe(200);
      expect(res.body.cabins[0]).toMatchObject({
        capacity: 120,
        seatsAvailable: 105,
        priceMinor: 22009,
        fares: { adultMinor: 22009, childMinor: 22009, infantMinor: 2200 },
      });
      const stored = (await storedFlight(flightId)).cabins[0];
      expect(stored).toMatchObject({
        heldCount: 5,
        confirmedCount: 10,
        seatsAvailable: 105,
      });
    });

    it('allows a seat count exactly equal to the seats booked and held', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 5, 10);

      const res = await patchCabin(flightId, cabinId, { capacity: 15 });

      expect(res.status).toBe(200);
      expect(res.body.cabins[0]).toMatchObject({
        capacity: 15,
        seatsAvailable: 0,
      });
    });

    it('rejects a seat count one below the seats booked and held with 409', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 5, 10);

      const res = await patchCabin(flightId, cabinId, { capacity: 14 });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'INSUFFICIENT_INVENTORY',
        details: { capacity: [expect.stringContaining('15')] },
      });
      expect((await storedFlight(flightId)).cabins[0].capacity).toBe(100);
    });

    it('counts held seats too, not only confirmed ones', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 8, 0);

      expect(
        (await patchCabin(flightId, cabinId, { capacity: 7 })).status,
      ).toBe(409);
      expect(
        (await patchCabin(flightId, cabinId, { capacity: 8 })).status,
      ).toBe(200);
    });

    it('never lets the seat count fall below the seats held while holds race the edit (x3)', async () => {
      for (let round = 0; round < 3; round++) {
        const { flightId, cabinId } = await newFlightWithCabin({
          capacity: 60,
        });

        // 40 holds race a reduction to 30 seats.
        const hold = () =>
          flights().updateOne(
            {
              _id: flightId,
              cabins: {
                $elemMatch: { _id: cabinId, seatsAvailable: { $gt: 0 } },
              },
            },
            {
              $inc: { 'cabins.$.heldCount': 1, 'cabins.$.seatsAvailable': -1 },
            },
          );
        const [edit] = await Promise.all([
          patchCabin(flightId, cabinId, { capacity: 30 }),
          ...Array.from({ length: 40 }, hold),
        ]);

        expect([200, 409]).toContain(edit.status);
        const cabin = (await storedFlight(flightId)).cabins[0];
        expect(cabin.capacity).toBeGreaterThanOrEqual(
          cabin.heldCount + cabin.confirmedCount,
        );
        expect(cabin.seatsAvailable).toBe(
          cabin.capacity - cabin.heldCount - cabin.confirmedCount,
        );
        expect(cabin.seatsAvailable).toBeGreaterThanOrEqual(0);
        if (edit.status === 200) expect(cabin.capacity).toBe(30);
      }
    });

    it('keeps both changes when two cabins are edited in parallel', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      const business = await addCabin(flightId, {
        cabinClass: CabinClass.BUSINESS,
      });
      const businessId = business.body.cabins[1].id;

      const results = await Promise.all([
        patchCabin(flightId, cabinId, { priceMinor: 11111 }),
        patchCabin(flightId, businessId, { capacity: 7 }),
        patchFlight(flightId, { departureLocal: '2030-11-20T11:00' }),
      ]);

      expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
      const stored = await storedFlight(flightId);
      expect(stored.cabins[0].fares.adultMinor).toBe(11111);
      expect(stored.cabins[1].capacity).toBe(7);
      expect(stored.departureLocal).toBe('2030-11-20T11:00');
    });

    it('rejects an empty change with 400', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      const res = await patchCabin(flightId, cabinId, {});
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it.each([
      ['freeBagCount', 3],
      ['maxWeightKgPerBag', 32],
      ['cabinClass', CabinClass.FIRST],
      ['seatsAvailable', 500],
      ['heldCount', 0],
    ])(
      'rejects editing %s with 400: only price and seat count are editable',
      async (field, value) => {
        const { flightId, cabinId } = await newFlightWithCabin();
        const res = await patchCabin(flightId, cabinId, { [field]: value });
        expect(res.status).toBe(400);
      },
    );

    it.each([
      ['capacity', 0],
      ['capacity', 10_000_000],
      ['capacity', null],
      ['priceMinor', 0],
      ['priceMinor', 1e16],
    ])('rejects %s = %p with 400', async (field, value) => {
      const { flightId, cabinId } = await newFlightWithCabin();
      const res = await patchCabin(flightId, cabinId, { [field]: value });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty(field);
    });

    it('returns 404 for a cabin the flight does not have, and for a malformed cabin id', async () => {
      const { flightId } = await newFlightWithCabin();
      const other = await newFlightWithCabin();

      expect(
        (await patchCabin(flightId, other.cabinId, { capacity: 5 })).status,
      ).toBe(404);
      expect((await patchCabin(flightId, 'nope', { capacity: 5 })).status).toBe(
        404,
      );
    });

    it('rejects another airline’s moderator and an admin with 403', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      expect(
        (await patchCabin(flightId, cabinId, { capacity: 5 }, otherModCookie))
          .status,
      ).toBe(403);
      expect(
        (await patchCabin(flightId, cabinId, { capacity: 5 }, adminCookie))
          .status,
      ).toBe(403);
      expect((await storedFlight(flightId)).cabins[0].capacity).toBe(100);
    });
  });

  // ==========================================
  // FLT-05, FLT-30: PATCH /api/flights/:id
  // ==========================================

  describe('PATCH /api/flights/:id (FLT-05, FLT-30)', () => {
    it('moves the times, re-derives UTC and the local date, and records lastScheduleChangeAt', async () => {
      const flight = await newFlight();

      const res = await patchFlight(flight.id, {
        departureLocal: '2030-11-21T01:30',
        arrivalLocal: '2030-11-21T05:00',
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        departureLocal: '2030-11-21T01:30',
        departureUtc: '2030-11-20T23:30:00.000Z',
        arrivalUtc: '2030-11-21T05:00:00.000Z',
        departureLocalDate: '2030-11-21',
        flightNumber: flight.flightNumber,
      });
      expect(new Date(res.body.lastScheduleChangeAt).getTime()).toBeGreaterThan(
        Date.now() - 60_000,
      );
    });

    it('does not record a schedule change when the times sent are the current ones', async () => {
      const flight = await newFlight();

      const res = await patchFlight(flight.id, {
        departureLocal: '2030-11-20T10:00',
      });

      expect(res.status).toBe(200);
      expect(res.body.lastScheduleChangeAt).toBeNull();
    });

    it('does not record a schedule change for a price or seat-count edit', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();

      const res = await patchFlight(flightId, {
        cabins: [{ cabinId, priceMinor: 999, capacity: 50 }],
      });

      expect(res.status).toBe(200);
      expect(res.body.cabins[0]).toMatchObject({
        priceMinor: 999,
        capacity: 50,
        seatsAvailable: 50,
      });
      expect(res.body.lastScheduleChangeAt).toBeNull();
    });

    it('validates the new times against each other and the clock', async () => {
      const flight = await newFlight();

      const beforeDeparture = await patchFlight(flight.id, {
        arrivalLocal: '2030-11-20T08:00',
      });
      expect(beforeDeparture.status).toBe(400);
      expect(beforeDeparture.body.details).toHaveProperty('arrivalLocal');

      const past = await patchFlight(flight.id, {
        departureLocal: '2021-11-20T10:00',
        arrivalLocal: '2021-11-20T14:30',
      });
      expect(past.status).toBe(400);
      expect(past.body.details).toHaveProperty('departureLocal');

      const gap = await patchFlight(flight.id, {
        departureLocal: '2031-03-30T01:30',
        arrivalLocal: '2031-03-30T09:00',
        originAirportId: 'LHR',
        destinationAirportId: 'CAI',
      });
      expect(gap.status).toBe(400);
      expect(gap.body.details).toHaveProperty('departureLocal');

      expect((await storedFlight(flight.id)).departureLocal).toBe(
        '2030-11-20T10:00',
      );
    });

    it('rejects moving to a date on which the airline already flies that number with 409', async () => {
      const flight = await newFlight();
      await newFlight({
        flightNumber: flight.flightNumber,
        departureLocal: '2030-11-22T10:00',
        arrivalLocal: '2030-11-22T14:30',
      });

      const res = await patchFlight(flight.id, {
        departureLocal: '2030-11-22T18:00',
        arrivalLocal: '2030-11-22T22:30',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('FLIGHT_NUMBER_TAKEN');
    });

    it('lets only one of two flights move onto the same date in parallel', async () => {
      const a = await newFlight({
        departureLocal: '2030-11-23T10:00',
        arrivalLocal: '2030-11-23T14:30',
      });
      const b = await newFlight({
        flightNumber: a.flightNumber,
        departureLocal: '2030-11-24T10:00',
        arrivalLocal: '2030-11-24T14:30',
      });
      const move = {
        departureLocal: '2030-11-25T10:00',
        arrivalLocal: '2030-11-25T14:30',
      };

      const results = await Promise.all([
        patchFlight(a.id, move),
        patchFlight(b.id, move),
      ]);

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(
        await flights().countDocuments({
          flightNumber: a.flightNumber,
          departureLocalDate: '2030-11-25',
        }),
      ).toBe(1);
    });

    it('changes the airports while the flight has no booking', async () => {
      const { flightId } = await newFlightWithCabin();

      const res = await patchFlight(flightId, {
        destinationAirportId: 'dxb',
        arrivalLocal: '2030-11-20T15:00',
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        destinationAirportId: 'DXB',
        arrivalUtc: '2030-11-20T11:00:00.000Z',
      });
    });

    it('re-reads the arrival in the new airport’s time zone', async () => {
      // 14:30 in London is 14:30Z; 14:30 in Dubai is 10:30Z.
      const flight = await newFlight();

      const res = await patchFlight(flight.id, { destinationAirportId: 'DXB' });

      expect(res.status).toBe(200);
      expect(res.body.arrivalUtc).toBe('2030-11-20T10:30:00.000Z');
    });

    it.each([
      ['a held seat', 1, 0],
      ['a confirmed seat', 0, 1],
    ])(
      'rejects an airport change once the flight has %s, with 409 FLIGHT_HAS_BOOKINGS',
      async (_what, held, confirmed) => {
        const { flightId, cabinId } = await newFlightWithCabin();
        await setSeatsTaken(flightId, cabinId, held, confirmed);

        for (const change of [
          { destinationAirportId: 'DXB' },
          { originAirportId: 'DXB' },
        ]) {
          const res = await patchFlight(flightId, change);
          expect(res.status).toBe(409);
          expect(res.body.code).toBe('FLIGHT_HAS_BOOKINGS');
        }
        const stored = await storedFlight(flightId);
        expect([stored.originAirportId, stored.destinationAirportId]).toEqual([
          'CAI',
          'LHR',
        ]);
      },
    );

    it('still lets a booked flight change its times, and accepts its current airports', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await setSeatsTaken(flightId, cabinId, 0, 3);

      const res = await patchFlight(flightId, {
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2030-11-20T11:00',
        arrivalLocal: '2030-11-20T15:30',
      });

      expect(res.status).toBe(200);
      expect(res.body.departureUtc).toBe('2030-11-20T09:00:00.000Z');
    });

    it('never changes the airports of a flight that got a booking during the edit (x3)', async () => {
      for (let round = 0; round < 3; round++) {
        const { flightId, cabinId } = await newFlightWithCabin();

        const hold = flights().updateOne(
          { _id: flightId, 'cabins._id': cabinId },
          { $inc: { 'cabins.$.heldCount': 1, 'cabins.$.seatsAvailable': -1 } },
        );
        const [edit] = await Promise.all([
          patchFlight(flightId, { destinationAirportId: 'DXB' }),
          hold,
        ]);

        const stored = await storedFlight(flightId);
        expect(stored.cabins[0].heldCount).toBe(1);
        if (edit.status === 200) {
          // The edit was written before the hold.
          expect(stored.destinationAirportId).toBe('DXB');
        } else {
          expect(edit.body.code).toBe('FLIGHT_HAS_BOOKINGS');
          expect(stored.destinationAirportId).toBe('LHR');
        }
      }
    });

    it('edits several cabins in one request, guarding each seat count', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      const second = await addCabin(flightId, {
        cabinClass: CabinClass.BUSINESS,
        capacity: 20,
      });
      const businessId = second.body.cabins[1].id;
      await setSeatsTaken(flightId, businessId, 0, 10);

      const rejected = await patchFlight(flightId, {
        departureLocal: '2030-11-20T12:00',
        cabins: [
          { cabinId, capacity: 50 },
          { cabinId: businessId, capacity: 9 },
        ],
      });
      expect(rejected.status).toBe(409);
      expect(rejected.body.code).toBe('INSUFFICIENT_INVENTORY');
      const unchanged = await storedFlight(flightId);
      expect(unchanged.cabins.map((c: any) => c.capacity)).toEqual([100, 20]);
      expect(unchanged.departureLocal).toBe('2030-11-20T10:00');

      const accepted = await patchFlight(flightId, {
        cabins: [
          { cabinId, capacity: 50, priceMinor: 1000 },
          { cabinId: businessId, capacity: 10 },
        ],
      });
      expect(accepted.status).toBe(200);
      expect(
        accepted.body.cabins.map((c: any) => [c.capacity, c.seatsAvailable]),
      ).toEqual([
        [50, 50],
        [10, 0],
      ]);
    });

    it('rejects an empty edit, an empty cabins list and a repeated cabin with 400', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();

      for (const body of [
        {},
        { cabins: [] },
        { cabins: [{ cabinId }] },
        {
          cabins: [
            { cabinId, capacity: 5 },
            { cabinId, priceMinor: 5 },
          ],
        },
      ]) {
        const res = await patchFlight(flightId, body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it.each([
      ['flightNumber', 'MS1'],
      ['airlineId', '672d2427a1b2c3d4e5f6a7b8'],
      ['status', FlightStatus.CANCELLED],
      ['departureUtc', '2030-11-20T08:00:00.000Z'],
    ])(
      'rejects editing %s with 400: FLT-05 does not allow it',
      async (field, value) => {
        const flight = await newFlight();
        const res = await patchFlight(flight.id, { [field]: value });
        expect(res.status).toBe(400);
        expect((await storedFlight(flight.id))[field]).not.toEqual(value);
      },
    );

    it('rejects an unknown airport with 400 on that field', async () => {
      const flight = await newFlight();
      const res = await patchFlight(flight.id, { destinationAirportId: 'ZZZ' });
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty('destinationAirportId');
    });

    it('rejects another airline’s moderator, an unassigned moderator, an admin and a traveler with 403', async () => {
      const flight = await newFlight();
      for (const cookie of [
        otherModCookie,
        unassignedModCookie,
        adminCookie,
        travelerCookie,
      ]) {
        const res = await patchFlight(
          flight.id,
          { departureLocal: '2030-11-20T11:00' },
          cookie,
        );
        expect(res.status).toBe(403);
      }
      expect((await storedFlight(flight.id)).departureLocal).toBe(
        '2030-11-20T10:00',
      );
    });

    it('returns 404 for an unknown flight', async () => {
      const res = await patchFlight(new Types.ObjectId().toString(), {
        departureLocal: '2030-11-20T11:00',
      });
      expect(res.status).toBe(404);
    });

    it.each([
      ['Departed', { status: FlightStatus.DEPARTED }],
      [
        'Cancelled',
        {
          status: FlightStatus.CANCELLED,
          departureUtc: new Date('2030-11-20T08:00:00.000Z'),
          arrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
        },
      ],
    ])(
      'rejects editing a %s flight with 409 INVALID_STATE_TRANSITION (FLT-30)',
      async (_what, fields) => {
        const id = await insertFlight(fields);

        const res = await patchFlight(id, {
          departureLocal: '2030-01-01T10:00',
          arrivalLocal: '2030-01-01T14:00',
        });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      },
    );

    it('records DEPARTED when someone edits a Scheduled flight past its departure time (FLT-30)', async () => {
      const id = await insertFlight();

      const res = await patchFlight(id, {
        departureLocal: '2030-01-01T10:00',
        arrivalLocal: '2030-01-01T14:00',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      const stored = await storedFlight(id);
      expect(stored.status).toBe(FlightStatus.DEPARTED);
      expect(stored.departureLocal).toBe('2024-02-01T10:00');
    });
  });

  // ==========================================
  // GEN-06: flight times in each airport's local time zone
  // ==========================================

  describe("flight times in each airport's local time zone (GEN-06)", () => {
    it('creates a flight and shows each time with its airport zone and offset', async () => {
      const res = await createFlight();

      expect(res.status).toBe(201);
      // Cairo is UTC+2 and London UTC+0 in November.
      expect(res.body).toMatchObject({
        departureLocal: '2030-11-20T10:00',
        arrivalLocal: '2030-11-20T14:30',
        originTimeZone: 'Africa/Cairo',
        destinationTimeZone: 'Europe/London',
        departureUtcOffset: '+02:00',
        arrivalUtcOffset: '+00:00',
        departureUtc: '2030-11-20T08:00:00.000Z',
        arrivalUtc: '2030-11-20T14:30:00.000Z',
      });
      // Shown, not stored: the airport list stays the one source of zones.
      const stored = await storedFlight(res.body.id);
      expect(stored).not.toHaveProperty('originTimeZone');
      expect(stored).not.toHaveProperty('departureUtcOffset');
    });

    it('shows the same local times publicly, and local + offset is the UTC instant', async () => {
      const flight = await newFlight({
        originAirportId: 'LHR',
        destinationAirportId: 'DXB',
        departureLocal: '2030-07-10T21:15',
        arrivalLocal: '2030-07-11T07:45',
      });

      const res = await http().get(`/api/flights/${flight.id}`);

      expect(res.status).toBe(200);
      // London is on summer time (UTC+1) in July; Dubai is UTC+4 all year.
      expect(res.body).toMatchObject({
        departureLocal: '2030-07-10T21:15',
        arrivalLocal: '2030-07-11T07:45',
        originTimeZone: 'Europe/London',
        destinationTimeZone: 'Asia/Dubai',
        departureUtcOffset: '+01:00',
        arrivalUtcOffset: '+04:00',
      });
      const { body } = res;
      expect(
        new Date(
          `${body.departureLocal}${body.departureUtcOffset}`,
        ).toISOString(),
      ).toBe(body.departureUtc);
      expect(
        new Date(`${body.arrivalLocal}${body.arrivalUtcOffset}`).toISOString(),
      ).toBe(body.arrivalUtc);
    });

    it('marks a local time the clocks repeat with the offset of the instant it means', async () => {
      // London clocks go back on 2030-10-27: 01:30 happens twice; FLT-03 takes the first (BST).
      const flight = await newFlight({
        originAirportId: 'LHR',
        destinationAirportId: 'CAI',
        departureLocal: '2030-10-27T01:30',
        arrivalLocal: '2030-10-27T07:30',
      });

      expect(flight).toMatchObject({
        departureLocal: '2030-10-27T01:30',
        departureUtcOffset: '+01:00',
        departureUtc: '2030-10-27T00:30:00.000Z',
      });
    });

    it('re-labels the arrival with the new airport zone when the destination changes', async () => {
      const flight = await newFlight();

      const res = await patchFlight(flight.id, {
        destinationAirportId: 'DXB',
        arrivalLocal: '2030-11-20T16:00',
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        destinationAirportId: 'DXB',
        arrivalLocal: '2030-11-20T16:00',
        destinationTimeZone: 'Asia/Dubai',
        arrivalUtcOffset: '+04:00',
        arrivalUtc: '2030-11-20T12:00:00.000Z',
        originTimeZone: 'Africa/Cairo',
      });
    });

    it('shows the zones on every flight response: added cabin and cabin edit', async () => {
      const flight = await newFlight();
      const zones = {
        originTimeZone: 'Africa/Cairo',
        destinationTimeZone: 'Europe/London',
        departureUtcOffset: '+02:00',
        arrivalUtcOffset: '+00:00',
      };

      const added = await addCabin(flight.id);
      expect(added.status).toBe(201);
      expect(added.body).toMatchObject(zones);

      const edited = await patchCabin(flight.id, added.body.cabins[0].id, {
        priceMinor: 30000,
      });
      expect(edited.status).toBe(200);
      expect(edited.body).toMatchObject(zones);
    });

    it('shows a departed flight in local time too', async () => {
      const id = await insertFlight();

      const res = await http().get(`/api/flights/${id}`);

      expect(res.body).toMatchObject({
        status: FlightStatus.DEPARTED,
        departureLocal: '2024-02-01T10:00',
        originTimeZone: 'Africa/Cairo',
        departureUtcOffset: '+02:00',
      });
    });
  });

  // ==========================================
  // Seed data (FLT-03, FLT-04)
  // ==========================================

  describe('seeded flights (FLT-03, FLT-04)', () => {
    const models = () => ({
      Flight: flights() as AnyModel,
      Airport: connection.model('Airport') as AnyModel,
    });

    beforeAll(async () => {
      await connection.model('Airport').create([
        {
          _id: 'JFK',
          name: 'John F. Kennedy',
          cityId: 'new-york',
          countryCode: 'US',
          timeZone: 'America/New_York',
        },
        {
          _id: 'CDG',
          name: 'Charles de Gaulle',
          cityId: 'paris',
          countryCode: 'FR',
          timeZone: 'Europe/Paris',
        },
        {
          _id: 'FRA',
          name: 'Frankfurt',
          cityId: 'frankfurt',
          countryCode: 'DE',
          timeZone: 'Europe/Berlin',
        },
        {
          _id: 'HND',
          name: 'Haneda',
          cityId: 'tokyo',
          countryCode: 'JP',
          timeZone: 'Asia/Tokyo',
        },
      ]);
    });

    it('stores local times, the local date, prices and baggage that match the rules, and re-runs safely', async () => {
      const report = new SeedReport();
      const airlineIds = await seedAirlines(
        connection.model('Airline') as AnyModel,
        report,
      );
      await seedFlights(models(), airlineIds, report);

      const filter = { airlineId: { $in: Object.values(airlineIds) } };
      const seeded = await flights().find(filter).lean<any[]>();
      expect(seeded).toHaveLength(30 * 12);

      const zones = new Map(
        (await connection.model('Airport').find().lean<any[]>()).map((a) => [
          a._id,
          a.timeZone,
        ]),
      );
      for (const flight of seeded) {
        expect(
          localDateTimeToUtc(
            flight.departureLocal,
            zones.get(flight.originAirportId),
          ),
        ).toEqual(flight.departureUtc);
        expect(
          localDateTimeToUtc(
            flight.arrivalLocal,
            zones.get(flight.destinationAirportId),
          ),
        ).toEqual(flight.arrivalUtc);
        expect(flight.departureLocalDate).toBe(
          flight.departureLocal.slice(0, 10),
        );
        for (const cabin of flight.cabins) {
          expect(cabin.priceMinor).toBe(cabin.fares.adultMinor);
          expect(cabin.fares.childMinor).toBe(cabin.priceMinor);
          expect(cabin.fares.infantMinor).toBe(
            Math.floor(cabin.priceMinor * 0.1),
          );
          expect(cabin.freeBagCount).toBeGreaterThanOrEqual(1);
          expect(cabin.maxWeightKgPerBag).toBeGreaterThan(0);
        }
        await expect(
          flights().hydrate(flight).validate(),
        ).resolves.toBeUndefined();
      }

      await seedFlights(models(), airlineIds, new SeedReport());
      expect(await flights().countDocuments(filter)).toBe(30 * 12);

      const res = await http().get(`/api/flights/${seeded[0]._id.toString()}`);
      expect(res.status).toBe(200);
      expect(res.body.departureLocal).toBe(seeded[0].departureLocal);
    });

    it('gives flights stored without local times their local times and cabin prices, once', async () => {
      const _id = new Types.ObjectId();
      const cabinId = new Types.ObjectId();
      await flights().collection.insertOne({
        _id,
        airlineId: new Types.ObjectId(airlineId),
        flightNumber: nextNumber(),
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        // 00:30 on 2 December in Cairo; 03:30 on 2 December in London.
        departureUtc: new Date('2030-12-01T22:30:00.000Z'),
        arrivalUtc: new Date('2030-12-02T03:30:00.000Z'),
        status: FlightStatus.SCHEDULED,
        cabins: [
          {
            _id: cabinId,
            cabinClass: CabinClass.ECONOMY,
            capacity: 10,
            seatsAvailable: 8,
            heldCount: 2,
            confirmedCount: 0,
            fares: { adultMinor: 5000, childMinor: 3750, infantMinor: 500 },
            currency: 'USD',
            freeBagCount: 1,
            maxWeightKgPerBag: 23,
          },
        ],
      });

      expect(await backfillFlightLocalTimes(models())).toBe(1);

      const stored = await storedFlight(_id.toString());
      expect(stored).toMatchObject({
        departureLocal: '2030-12-02T00:30',
        arrivalLocal: '2030-12-02T03:30',
        departureLocalDate: '2030-12-02',
      });
      expect(stored.cabins[0]).toMatchObject({
        _id: cabinId,
        priceMinor: 5000,
        heldCount: 2,
        seatsAvailable: 8,
        fares: { adultMinor: 5000, childMinor: 3750, infantMinor: 500 },
      });
      expect(await backfillFlightLocalTimes(models())).toBe(0);
    });
  });

  // FLT-05 / GEN-01: "Any time change sends an in-app notification to passengers with Confirmed
  // bookings", through the real module wiring (flight-bookings registers the notifier).
  describe('schedule-change notifications (FLT-05, GEN-01)', () => {
    let travelerId: Types.ObjectId;
    let refCounter = 0;

    // A booking on the flight, inserted directly (only what the notifier reads matters here).
    const insertBooking = async (flightId: string, status: string) => {
      const _id = new Types.ObjectId();
      await connection.collection('flight_bookings').insertOne({
        _id,
        userId: travelerId,
        tripType: 'ONE_WAY',
        segments: [
          { direction: 'OUTBOUND', flightId: new Types.ObjectId(flightId) },
        ],
        passengers: [],
        status,
        bookingReference:
          status === 'PENDING_PAYMENT'
            ? null
            : `SC${String(++refCounter).padStart(4, '0')}`,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      return _id.toString();
    };
    const scheduleNotifications = async (flightId: string) => {
      const res = await http()
        .get('/api/notifications')
        .query({ limit: 100 })
        .set('Cookie', travelerCookie);
      expect(res.status).toBe(200);
      return (
        res.body.items as {
          type: string;
          message: string;
          payload: { flightId?: string; bookingId?: string } | null;
        }[]
      ).filter(
        (item) =>
          item.type === 'FLIGHT_SCHEDULE_CHANGED' &&
          item.payload?.flightId === flightId,
      );
    };

    beforeAll(async () => {
      travelerId = (await connection
        .collection('users')
        .findOne({ email: TRAVELER_EMAIL }))!._id as Types.ObjectId;
    });

    it('tells each Confirmed booking, with the new local times, and no one else', async () => {
      const flight = await newFlight();
      const confirmed = await insertBooking(flight.id, 'CONFIRMED');
      await insertBooking(flight.id, 'PENDING_PAYMENT');
      await insertBooking(flight.id, 'CANCELLED');

      const res = await patchFlight(flight.id, {
        departureLocal: '2030-11-20T12:15',
        arrivalLocal: '2030-11-20T16:45',
      });
      expect(res.status).toBe(200);

      const told = await scheduleNotifications(flight.id);
      expect(told).toHaveLength(1);
      expect(told[0].payload).toMatchObject({
        bookingType: 'FLIGHT',
        bookingId: confirmed,
        flightId: flight.id,
      });
      // GEN-06: Cairo and London local times, previous and new.
      expect(told[0].message).toContain(
        'departure 2030-11-20 10:00 → 2030-11-20 12:15 (Africa/Cairo)',
      );
      expect(told[0].message).toContain(
        'arrival 2030-11-20 14:30 → 2030-11-20 16:45 (Europe/London)',
      );
    });

    it('sends nothing when the times do not change', async () => {
      const { flightId, cabinId } = await newFlightWithCabin();
      await insertBooking(flightId, 'CONFIRMED');

      const res = await patchCabin(flightId, cabinId, { priceMinor: 25000 });
      expect(res.status).toBe(200);

      expect(await scheduleNotifications(flightId)).toEqual([]);
    });

    // GEN-06: the booking shows the flight's times, so a schedule change must reach the times
    // the booking copied (details, list, e-ticket all read them), not only the notification.
    describe('the bookings show the new times (GEN-06)', () => {
      const OLD_DEPARTURE = new Date('2030-11-20T08:00:00.000Z'); // 10:00 Cairo
      const OLD_ARRIVAL = new Date('2030-11-20T14:30:00.000Z'); // 14:30 London
      const RETURN_DEPARTURE = new Date('2030-11-27T09:00:00.000Z');

      const leg = (
        direction: 'OUTBOUND' | 'RETURN',
        flightId: Types.ObjectId,
        departureUtc: Date,
        arrivalUtc: Date,
      ) => ({
        direction,
        flightId,
        cabinId: new Types.ObjectId(),
        cabinClass: 'ECONOMY',
        flightSnapshot: {
          airlineId: new Types.ObjectId(airlineId),
          airlineName: 'Air',
          airlineCode: 'AR',
          flightNumber: 'AR100',
          originAirportId: direction === 'OUTBOUND' ? 'CAI' : 'LHR',
          originTimeZone:
            direction === 'OUTBOUND' ? 'Africa/Cairo' : 'Europe/London',
          destinationAirportId: direction === 'OUTBOUND' ? 'LHR' : 'CAI',
          destinationTimeZone:
            direction === 'OUTBOUND' ? 'Europe/London' : 'Africa/Cairo',
          departureUtc,
          arrivalUtc,
        },
      });
      // A booking as checkout stores it (what the details view reads).
      const insertSnapshotted = async (
        status: string,
        segments: ReturnType<typeof leg>[],
      ) => {
        const _id = new Types.ObjectId();
        const reference =
          status === 'PENDING_PAYMENT'
            ? null
            : `GT${String(++refCounter).padStart(4, '0')}`;
        await connection.collection('flight_bookings').insertOne({
          _id,
          userId: travelerId,
          tripType: segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
          segments,
          passengers: [
            {
              _id: new Types.ObjectId(),
              fullName: 'Layla Hassan',
              passengerType: 'ADULT',
              dateOfBirth: '1990-05-17',
              documentNumber: 'A1234567',
              extraBags: [],
              ticketNumber: reference ? `${reference}-1` : null,
            },
          ],
          passengerCounts: { adults: 1, children: 0, infants: 0 },
          priceSnapshot: { currency: 'USD', lines: [], totalMinor: 20000 },
          status,
          holdExpiresAt:
            status === 'PENDING_PAYMENT'
              ? new Date(Date.now() + 5 * 60_000)
              : null,
          bookingReference: reference,
          confirmedAt: reference ? new Date() : null,
          policySnapshots: [],
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        return _id;
      };
      const storedTimes = async (bookingId: Types.ObjectId) => {
        const booking = await connection
          .collection('flight_bookings')
          .findOne({ _id: bookingId });
        return booking!.segments.map(
          (segment: {
            flightSnapshot: { departureUtc: Date; arrivalUtc: Date };
          }) => [
            segment.flightSnapshot.departureUtc.toISOString(),
            segment.flightSnapshot.arrivalUtc.toISOString(),
          ],
        );
      };

      it("moves the moved flight's times on Pending and Confirmed bookings and pending changes only", async () => {
        const flight = await newFlight();
        const moved = new Types.ObjectId(flight.id);
        const otherFlight = new Types.ObjectId();
        const roundTrip = await insertSnapshotted('CONFIRMED', [
          leg('OUTBOUND', moved, OLD_DEPARTURE, OLD_ARRIVAL),
          leg(
            'RETURN',
            otherFlight,
            RETURN_DEPARTURE,
            new Date('2030-11-27T15:00:00.000Z'),
          ),
        ]);
        const pending = await insertSnapshotted('PENDING_PAYMENT', [
          leg('OUTBOUND', moved, OLD_DEPARTURE, OLD_ARRIVAL),
        ]);
        const cancelled = await insertSnapshotted('CANCELLED', [
          leg('OUTBOUND', moved, OLD_DEPARTURE, OLD_ARRIVAL),
        ]);
        // FLT-27: a change waiting for payment that moves another booking onto this flight.
        const changeTo = leg('OUTBOUND', moved, OLD_DEPARTURE, OLD_ARRIVAL);
        const { insertedId: changeId } = await connection
          .collection('flight_booking_changes')
          .insertOne({
            userId: travelerId,
            bookingId: new Types.ObjectId(),
            direction: 'OUTBOUND',
            to: changeTo,
            status: 'PENDING_PAYMENT',
          });

        const res = await patchFlight(flight.id, {
          departureLocal: '2030-11-20T12:15',
          arrivalLocal: '2030-11-20T16:45',
        });
        expect(res.status).toBe(200);

        // The traveler's booking details: the new local times, and the other leg as it was.
        const details = await http()
          .get(`/api/flight-bookings/${roundTrip.toString()}`)
          .set('Cookie', travelerCookie);
        expect(details.status).toBe(200);
        const [outbound, inbound] = details.body.segments;
        expect(outbound.flight.departure).toMatchObject({
          local: '2030-11-20T12:15',
          timeZone: 'Africa/Cairo',
          utcOffset: '+02:00',
        });
        expect(outbound.flight.arrival).toMatchObject({
          local: '2030-11-20T16:45',
          timeZone: 'Europe/London',
        });
        expect(new Date(inbound.flight.departure.utc)).toEqual(
          RETURN_DEPARTURE,
        );

        // The pending booking moves too (it shows its times while waiting for payment);
        // the cancelled one keeps the times it ended with.
        const NEW = ['2030-11-20T10:15:00.000Z', '2030-11-20T16:45:00.000Z'];
        expect(await storedTimes(pending)).toEqual([NEW]);
        expect(await storedTimes(cancelled)).toEqual([
          [OLD_DEPARTURE.toISOString(), OLD_ARRIVAL.toISOString()],
        ]);
        const change = await connection
          .collection('flight_booking_changes')
          .findOne({ _id: changeId });
        expect([
          change!.to.flightSnapshot.departureUtc.toISOString(),
          change!.to.flightSnapshot.arrivalUtc.toISOString(),
        ]).toEqual(NEW);
      });
    });
  });
});
