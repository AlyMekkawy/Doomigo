import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { CabinClass, Role } from '../src/common/enums/shared.enums';
import { FlightStatus } from '../src/modules/flights/flights.enums';
import { ProviderType } from '../src/modules/users/users.enums';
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
  // FLT-03, FLT-30: POST /api/flights
  // ==========================================

  describe('POST /api/flights (FLT-03, FLT-30)', () => {
    const validFlightPayload = {
      flightNumber: 'MS777',
      originAirportId: 'CAI',
      destinationAirportId: 'LHR',
      departureLocal: '2026-11-20T10:00',
      arrivalLocal: '2026-11-20T14:30',
    };

    it('rejects unauthenticated requests with 401', async () => {
      const res = await http()
        .post('/api/flights')
        .send(validFlightPayload);

      expect(res.status).toBe(401);
    });

    it('rejects traveler callers with 403', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', travelerCookie)
        .send(validFlightPayload);

      expect(res.status).toBe(403);
    });

    it('rejects unassigned moderators with 403', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', unassignedModCookie)
        .send(validFlightPayload);

      expect(res.status).toBe(403);
    });

    it('creates a flight with SCHEDULED status, UTC conversions, and derived date', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send(validFlightPayload);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        airlineId,
        flightNumber: 'MS777',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2026-11-20T10:00',
        arrivalLocal: '2026-11-20T14:30',
        departureLocalDate: '2026-11-20',
        departureUtc: '2026-11-20T08:00:00.000Z',
        arrivalUtc: '2026-11-20T14:30:00.000Z',
        status: FlightStatus.SCHEDULED,
        cabins: [],
      });
      expect(res.body.id || res.body._id).toBeDefined();
    });

    it('rejects duplicate flight number on same departure date for same airline (409)', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send(validFlightPayload);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('FLIGHT_NUMBER_EXISTS');
    });

    it('allows same flight number on different departure date (201)', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          ...validFlightPayload,
          departureLocal: '2026-11-21T10:00',
          arrivalLocal: '2026-11-21T14:30',
        });

      expect(res.status).toBe(201);
      expect(res.body.departureLocalDate).toBe('2026-11-21');
    });

    it('rejects identical origin and destination airports with 400', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          ...validFlightPayload,
          flightNumber: 'MS888',
          destinationAirportId: 'CAI',
        });

      expect(res.status).toBe(400);
    });

    it('rejects departure in the past with 400', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          ...validFlightPayload,
          flightNumber: 'MS889',
          departureLocal: '2020-01-01T10:00',
          arrivalLocal: '2020-01-01T14:00',
        });

      expect(res.status).toBe(400);
    });

    it('rejects arrival before or equal to departure in UTC with 400', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          ...validFlightPayload,
          flightNumber: 'MS890',
          departureLocal: '2026-11-20T14:00', // 12:00Z
          arrivalLocal: '2026-11-20T10:00', // 10:00Z (before departure!)
        });

      expect(res.status).toBe(400);
    });

    it('allows admin to create flight by specifying airlineId', async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', adminCookie)
        .send({
          airlineId: otherAirlineId,
          flightNumber: 'EK101',
          originAirportId: 'DXB',
          destinationAirportId: 'LHR',
          departureLocal: '2026-12-01T08:00',
          arrivalLocal: '2026-12-01T12:00',
        });

      expect(res.status).toBe(201);
      expect(res.body.airlineId).toBe(otherAirlineId);
      expect(res.body.flightNumber).toBe('EK101');
    });
  });

  // ==========================================
  // FLT-03, FLT-30: GET /api/flights/:id
  // ==========================================

  describe('GET /api/flights/:id (FLT-03, FLT-30)', () => {
    let flightId: string;

    beforeAll(async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS900',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-12-10T10:00',
          arrivalLocal: '2026-12-10T14:30',
        });
      flightId = res.body._id;
    });

    it('is publicly accessible and returns flight details', async () => {
      const res = await http().get(`/api/flights/${flightId}`);

      expect(res.status).toBe(200);
      expect(res.body.flightNumber).toBe('MS900');
      expect(res.body.status).toBe(FlightStatus.SCHEDULED);
    });

    it('returns 404 for unknown flight ID', async () => {
      const res = await http().get(
        `/api/flights/${new Types.ObjectId().toString()}`,
      );
      expect(res.status).toBe(404);
    });

    it('lazily transitions status to DEPARTED if departureUtc has passed (FLT-30)', async () => {
      // Seed a past flight directly in DB
      const flightModel = connection.model('Flight');
      const past = await flightModel.create({
        airlineId: new Types.ObjectId(airlineId),
        flightNumber: 'MS111',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2025-01-01T10:00',
        arrivalLocal: '2025-01-01T14:30',
        departureLocalDate: '2025-01-01',
        departureUtc: new Date('2025-01-01T08:00:00.000Z'),
        arrivalUtc: new Date('2025-01-01T14:30:00.000Z'),
        status: FlightStatus.SCHEDULED,
        cabins: [],
      });

      const res = await http().get(`/api/flights/${past._id}`);
      expect(res.status).toBe(200);
      expect(res.body.status).toBe(FlightStatus.DEPARTED);
    });
  });

  // ==========================================
  // FLT-04: POST /api/flights/:id/cabins
  // ==========================================

  describe('POST /api/flights/:id/cabins (FLT-04)', () => {
    let flightId: string;

    beforeAll(async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS905',
          originAirportId: 'CAI',
          destinationAirportId: 'DXB',
          departureLocal: '2026-12-15T09:00',
          arrivalLocal: '2026-12-15T14:00',
        });
      flightId = res.body._id;
    });

    it('rejects unauthorized moderators from adding cabins (403)', async () => {
      const res = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', otherModCookie)
        .send({
          cabinClass: CabinClass.ECONOMY,
          capacity: 150,
          priceMinor: 25000,
        });

      expect(res.status).toBe(403);
    });

    it('adds an ECONOMY cabin with full initial inventory and fares (201)', async () => {
      const res = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', assignedModCookie)
        .send({
          cabinClass: CabinClass.ECONOMY,
          capacity: 180,
          priceMinor: 25000,
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        });

      expect(res.status).toBe(201);
      expect(res.body.cabins).toHaveLength(1);
      const cabin = res.body.cabins[0];
      expect(cabin.cabinClass).toBe(CabinClass.ECONOMY);
      expect(cabin.capacity).toBe(180);
      expect(cabin.seatsAvailable).toBe(180);
      expect(cabin.heldCount).toBe(0);
      expect(cabin.confirmedCount).toBe(0);
      expect(cabin.priceMinor).toBe(25000);
      expect(cabin.fares).toMatchObject({
        adultMinor: 25000,
        childMinor: 25000,
        infantMinor: 2500,
      });
      expect(cabin.freeBagCount).toBe(1);
      expect(cabin.maxWeightKgPerBag).toBe(23);
    });

    it('adds a BUSINESS cabin category as well (201)', async () => {
      const res = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', assignedModCookie)
        .send({
          cabinClass: CabinClass.BUSINESS,
          capacity: 24,
          priceMinor: 75000,
          freeBagCount: 2,
          maxWeightKgPerBag: 32,
        });

      expect(res.status).toBe(201);
      expect(res.body.cabins).toHaveLength(2);
    });

    it('rejects duplicate cabin class ECONOMY on the same flight (409)', async () => {
      const res = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', assignedModCookie)
        .send({
          cabinClass: CabinClass.ECONOMY,
          capacity: 50,
          priceMinor: 30000,
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CABIN_CLASS_EXISTS');
    });
  });

  // ==========================================
  // FLT-04, FLT-05: PATCH /api/flights/:id/cabins/:cabinId
  // ==========================================

  describe('PATCH /api/flights/:id/cabins/:cabinId (FLT-04, FLT-05)', () => {
    let flightId: string;
    let cabinId: string;

    beforeAll(async () => {
      const flightRes = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS910',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-12-20T10:00',
          arrivalLocal: '2026-12-20T14:30',
        });
      flightId = flightRes.body._id;

      const cabinRes = await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', assignedModCookie)
        .send({
          cabinClass: CabinClass.ECONOMY,
          capacity: 100,
          priceMinor: 20000,
        });
      cabinId = cabinRes.body.cabins[0]._id;
    });

    it('updates cabin capacity and priceMinor successfully (200)', async () => {
      const res = await http()
        .patch(`/api/flights/${flightId}/cabins/${cabinId}`)
        .set('Cookie', assignedModCookie)
        .send({
          capacity: 120,
          priceMinor: 22000,
        });

      expect(res.status).toBe(200);
      const cabin = res.body.cabins.find((c: any) => c._id === cabinId);
      expect(cabin.capacity).toBe(120);
      expect(cabin.seatsAvailable).toBe(120);
      expect(cabin.priceMinor).toBe(22000);
      expect(cabin.fares.adultMinor).toBe(22000);
    });

    it('rejects capacity reduction below heldCount + confirmedCount with 409 (FLT-05)', async () => {
      // Simulate 15 active bookings directly in DB
      const flightModel = connection.model('Flight');
      await flightModel.updateOne(
        { _id: flightId, 'cabins._id': cabinId },
        {
          $set: {
            'cabins.$.heldCount': 5,
            'cabins.$.confirmedCount': 10,
            'cabins.$.seatsAvailable': 105,
          },
        },
      );

      const res = await http()
        .patch(`/api/flights/${flightId}/cabins/${cabinId}`)
        .set('Cookie', assignedModCookie)
        .send({
          capacity: 10, // 10 < (5 + 10 = 15)
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
    });

    it('allows capacity reduction to exact held + confirmed count (200)', async () => {
      const res = await http()
        .patch(`/api/flights/${flightId}/cabins/${cabinId}`)
        .set('Cookie', assignedModCookie)
        .send({
          capacity: 15, // exactly 15 active bookings
        });

      expect(res.status).toBe(200);
      const cabin = res.body.cabins.find((c: any) => c._id === cabinId);
      expect(cabin.capacity).toBe(15);
      expect(cabin.seatsAvailable).toBe(0);
    });
  });

  // ==========================================
  // FLT-05, FLT-30: PATCH /api/flights/:id
  // ==========================================

  describe('PATCH /api/flights/:id (FLT-05, FLT-30)', () => {
    let flightId: string;

    beforeAll(async () => {
      const res = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS920',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-12-25T10:00',
          arrivalLocal: '2026-12-25T14:30',
        });
      flightId = res.body._id;

      await http()
        .post(`/api/flights/${flightId}/cabins`)
        .set('Cookie', assignedModCookie)
        .send({
          cabinClass: CabinClass.ECONOMY,
          capacity: 100,
          priceMinor: 20000,
        });
    });

    it('updates departure/arrival times and sets lastScheduleChangeAt (200)', async () => {
      const res = await http()
        .patch(`/api/flights/${flightId}`)
        .set('Cookie', assignedModCookie)
        .send({
          departureLocal: '2026-12-25T12:00',
          arrivalLocal: '2026-12-25T16:30',
        });

      expect(res.status).toBe(200);
      expect(res.body.departureLocal).toBe('2026-12-25T12:00');
      expect(res.body.departureUtc).toBe('2026-12-25T10:00:00.000Z');
      expect(res.body.lastScheduleChangeAt).toBeDefined();
    });

    it('rejects airport changes once the flight has holds or bookings (409) (FLT-05)', async () => {
      // Simulate booking hold
      const flightModel = connection.model('Flight');
      await flightModel.updateOne(
        { _id: flightId },
        { $set: { 'cabins.0.heldCount': 2 } },
      );

      const res = await http()
        .patch(`/api/flights/${flightId}`)
        .set('Cookie', assignedModCookie)
        .send({
          destinationAirportId: 'DXB',
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('FLIGHT_HAS_BOOKINGS');
    });

    it('allows changing destination airport when no bookings exist (200)', async () => {
      // Create fresh flight without bookings
      const freshRes = await http()
        .post('/api/flights')
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS930',
          originAirportId: 'CAI',
          destinationAirportId: 'LHR',
          departureLocal: '2026-12-30T10:00',
          arrivalLocal: '2026-12-30T14:30',
        });
      const freshFlightId = freshRes.body._id;

      const patchRes = await http()
        .patch(`/api/flights/${freshFlightId}`)
        .set('Cookie', assignedModCookie)
        .send({
          destinationAirportId: 'DXB',
          arrivalLocal: '2026-12-30T15:00',
        });

      expect(patchRes.status).toBe(200);
      expect(patchRes.body.destinationAirportId).toBe('DXB');
    });

    it('rejects editing a DEPARTED flight (409) (FLT-30)', async () => {
      // Seed departed flight
      const flightModel = connection.model('Flight');
      const departed = await flightModel.create({
        airlineId: new Types.ObjectId(airlineId),
        flightNumber: 'MS999',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2024-01-01T10:00',
        arrivalLocal: '2024-01-01T14:30',
        departureLocalDate: '2024-01-01',
        departureUtc: new Date('2024-01-01T08:00:00.000Z'),
        arrivalUtc: new Date('2024-01-01T14:30:00.000Z'),
        status: FlightStatus.DEPARTED,
        cabins: [],
      });

      const res = await http()
        .patch(`/api/flights/${departed._id}`)
        .set('Cookie', assignedModCookie)
        .send({
          flightNumber: 'MS998',
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('records DEPARTED when someone tries to edit a Scheduled flight past its departure time (FLT-30)', async () => {
      const flightModel = connection.model('Flight');
      const overdue = await flightModel.create({
        airlineId: new Types.ObjectId(airlineId),
        flightNumber: 'MS990',
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2024-02-01T10:00',
        arrivalLocal: '2024-02-01T14:30',
        departureLocalDate: '2024-02-01',
        departureUtc: new Date('2024-02-01T08:00:00.000Z'),
        arrivalUtc: new Date('2024-02-01T14:30:00.000Z'),
        status: FlightStatus.SCHEDULED,
        cabins: [],
      });

      const res = await http()
        .patch(`/api/flights/${overdue._id}`)
        .set('Cookie', assignedModCookie)
        .send({ departureLocal: '2030-01-01T10:00' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      const stored = await flightModel.findById(overdue._id).lean<{ status: string }>();
      expect(stored?.status).toBe(FlightStatus.DEPARTED);
    });

    it('only uses the three FLT-30 statuses', () => {
      expect(Object.values(FlightStatus).sort()).toEqual(['CANCELLED', 'DEPARTED', 'SCHEDULED']);
    });
  });
});
