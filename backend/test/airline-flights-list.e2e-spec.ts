// GET /api/airlines/:id/flights: the airline console's own flight list (FLT-03, FLT-30, GEN-05).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;

describe('Airline flight list (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  const airlineId = new Types.ObjectId();
  const otherAirlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const list = (id: Types.ObjectId | string, cookie?: string, query: Record<string, string | number> = {}) => {
    const req = http().get(`/api/airlines/${id.toString()}/flights`).query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const assignment = (providerId: Types.ObjectId) => ({
    providerType: 'AIRLINE',
    providerId,
    assignedAt: new Date(),
    assignedBy: new Types.ObjectId(),
  });

  const insertFlight = (
    airline: Types.ObjectId,
    flightNumber: string,
    departure: Date,
    status = 'SCHEDULED',
  ) => {
    const arrival = new Date(departure.getTime() + HOUR);
    const departureLocal = utcToLocalDateTime(departure, 'Africa/Cairo');
    return connection.collection('flights').insertOne({
      _id: new Types.ObjectId(),
      airlineId: airline,
      flightNumber,
      originAirportId: 'CAI',
      destinationAirportId: 'LXR',
      departureLocal,
      arrivalLocal: utcToLocalDateTime(arrival, 'Africa/Cairo'),
      departureLocalDate: departureLocal.slice(0, 10),
      departureUtc: departure,
      arrivalUtc: arrival,
      status,
      cabins: [],
      cancelledAt: status === 'CANCELLED' ? new Date() : null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });
  };

  let moderator: string;
  let otherModerator: string;
  let admin: string;
  let traveler: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await connection.model('Country').create([{ _id: 'EG', name: 'Egypt', currency: 'EGP' }]);
    await connection.model('City').create([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG' },
      { _id: 'luxor', name: 'Luxor', countryCode: 'EG' },
    ]);
    await connection.model('Airport').create([
      { _id: 'CAI', name: 'Cairo International', cityId: 'cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'LXR', name: 'Luxor International', cityId: 'luxor', countryCode: 'EG', timeZone: 'Africa/Cairo' },
    ]);
    await connection.collection('airlines').insertMany([
      { _id: airlineId, name: 'Nile Air', code: 'NL', isActive: true },
      { _id: otherAirlineId, name: 'Delta Sky', code: 'DS', isActive: true },
    ]);

    const now = Date.now();
    await insertFlight(airlineId, 'NL1', new Date(now + 24 * HOUR));
    await insertFlight(airlineId, 'NL2', new Date(now + 72 * HOUR));
    await insertFlight(airlineId, 'NL3', new Date(now - 24 * HOUR)); // past: shown as DEPARTED
    await insertFlight(airlineId, 'NL4', new Date(now + 48 * HOUR), 'CANCELLED');
    await insertFlight(otherAirlineId, 'DS1', new Date(now + 24 * HOUR));

    await insertUser(connection, { email: 'ops@nile.test', password: PASSWORD, role: 'AIRLINE_MODERATOR', moderatorAssignment: assignment(airlineId) });
    await insertUser(connection, { email: 'ops@delta.test', password: PASSWORD, role: 'AIRLINE_MODERATOR', moderatorAssignment: assignment(otherAirlineId) });
    await insertUser(connection, { email: 'admin@doomigo.test', password: PASSWORD, role: 'ADMIN' });
    await insertUser(connection, { email: 'jane@example.com', password: PASSWORD });

    moderator = await login('ops@nile.test');
    otherModerator = await login('ops@delta.test');
    admin = await login('admin@doomigo.test');
    traveler = await login('jane@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  it("lists the moderator's own flights, newest departure first, with effective status", async () => {
    const res = await list(airlineId, moderator);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 4 });
    expect(res.body.items.map((f: { flightNumber: string; status: string }) => [f.flightNumber, f.status])).toEqual([
      ['NL2', 'SCHEDULED'],
      ['NL4', 'CANCELLED'],
      ['NL1', 'SCHEDULED'],
      ['NL3', 'DEPARTED'],
    ]);
    expect(res.body.items[0]).toMatchObject({ originTimeZone: 'Africa/Cairo', airlineId: airlineId.toString() });
  });

  it.each([
    ['SCHEDULED', ['NL1', 'NL2']], // soonest departure first: what leaves next
    ['DEPARTED', ['NL3']],
    ['CANCELLED', ['NL4']],
  ])('filters by the shown status %s', async (status, numbers) => {
    const res = await list(airlineId, moderator, { status });
    expect(res.status).toBe(200);
    expect(res.body.items.map((f: { flightNumber: string }) => f.flightNumber)).toEqual(numbers);
  });

  it('pages the list (GEN-05)', async () => {
    const res = await list(airlineId, moderator, { page: 2, limit: 3 });
    expect(res.body).toMatchObject({ page: 2, limit: 3, total: 4 });
    expect(res.body.items.map((f: { flightNumber: string }) => f.flightNumber)).toEqual(['NL3']);
  });

  it("lets an admin list any airline's flights", async () => {
    const res = await list(otherAirlineId, admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
  });

  it("forbids another airline's moderator and travelers, and requires a session", async () => {
    expect((await list(airlineId, otherModerator)).status).toBe(403);
    expect((await list(airlineId, traveler)).status).toBe(403);
    expect((await list(airlineId)).status).toBe(401);
  });

  it('returns 404 for an unknown airline and 400 for an unknown status', async () => {
    expect((await list(new Types.ObjectId(), admin)).status).toBe(404);
    expect((await list('not-an-id', admin)).status).toBe(404);
    const bad = await list(airlineId, moderator, { status: 'LATE' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
  });
});
