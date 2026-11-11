// GEN-07: airline creation, hotel creation (admin) and FLT-05 flight schedule changes
// (airline moderator) write their audit entry in the same transaction as the action, through
// the recorder the administration module registers on FlightsService and HotelsService.
// For each action:
//   - the entry is written inside a MongoDB transaction, with the right actor and content, and
//   - when the entry cannot be written, the request fails and nothing is saved.
// Requests go over HTTP; the database is touched to arrange fixtures and inspect results.
import { Connection, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import request from 'supertest';

import { AuditService } from '../src/modules/administration/audit.service';
import type { AuditEntry } from '../src/modules/administration/audit.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

interface Case {
  name: string;
  status: number;
  run: () => Promise<request.Response>;
  // Checks the stored entry against the response of the successful request.
  entry: (res: request.Response) => Record<string, unknown>;
  unchanged: () => Promise<void>;
}

describe('Provider actions and their audit entries are atomic (e2e, GEN-07)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let auditService: AuditService;
  let adminId: Types.ObjectId;
  let moderatorId: Types.ObjectId;
  let adminCookie: string;
  let moderatorCookie: string;
  let otherModeratorCookie: string;
  let airlineId: Types.ObjectId;

  // record() calls seen by the spy: was each inside a transaction?
  let inTransaction: boolean[] = [];
  // Call number (1-based) that fails, or 0 for none.
  let failAt = 0;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const audits = () => col('audit_logs').find({}).sort({ _id: 1 }).toArray();

  let flightCounter = 100;
  const newFlight = async () => {
    const res = await http()
      .post('/api/flights')
      .set('Cookie', moderatorCookie)
      .send({
        flightNumber: `MS${flightCounter++}`,
        originAirportId: 'CAI',
        destinationAirportId: 'LHR',
        departureLocal: '2030-11-20T10:00',
        arrivalLocal: '2030-11-20T14:30',
      });
    expect(res.status).toBe(201);
    const cabin = await http()
      .post(`/api/flights/${res.body.id as string}/cabins`)
      .set('Cookie', moderatorCookie)
      .send({
        cabinClass: 'ECONOMY',
        capacity: 100,
        priceMinor: 20000,
        freeBagCount: 1,
        maxWeightKgPerBag: 23,
      });
    expect(cabin.status).toBe(201);
    return {
      id: res.body.id as string,
      flightNumber: res.body.flightNumber as string,
      cabinId: cabin.body.cabins[0].id as string,
    };
  };
  const patchFlight = (id: string, body: object, cookie = moderatorCookie) =>
    http().patch(`/api/flights/${id}`).set('Cookie', cookie).send(body);
  const storedFlight = (id: string) =>
    col('flights').findOne({ _id: new Types.ObjectId(id) });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    auditService = testApp.app.get(AuditService);

    await connection.model('Airport').create([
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
    ]);
    await col('cities').insertOne({
      _id: 'cairo' as unknown as Types.ObjectId,
      name: 'Cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
    });
    airlineId = (
      await connection
        .model('Airline')
        .create({ name: 'EgyptAir', code: 'MS', isActive: true })
    )._id as Types.ObjectId;
    const otherAirlineId = (
      await connection
        .model('Airline')
        .create({ name: 'Emirates', code: 'EK', isActive: true })
    )._id as Types.ObjectId;

    const moderator = (providerId: Types.ObjectId) => ({
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    adminId = await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
      name: 'Ada Admin',
    });
    moderatorId = await insertUser(connection, {
      email: 'mod@example.com',
      password: PASSWORD,
      name: 'Mo Moderator',
      ...moderator(airlineId),
    });
    await insertUser(connection, {
      email: 'other.mod@example.com',
      password: PASSWORD,
      ...moderator(otherAirlineId),
    });
    adminCookie = await login('admin@example.com');
    moderatorCookie = await login('mod@example.com');
    otherModeratorCookie = await login('other.mod@example.com');
  });

  beforeEach(async () => {
    // Raw driver cleanup: the append-only hooks only guard the AuditLog model.
    await col('audit_logs').deleteMany({});
    await col('hotels').deleteMany({});
    await col('airlines').deleteMany({ _id: { $nin: [airlineId] } });

    inTransaction = [];
    failAt = 0;
    // Bound before the spy replaces it, so the pass-through writes for real.
    const record = auditService.record.bind(auditService);
    jest
      .spyOn(auditService, 'record')
      .mockImplementation((entry: AuditEntry, session?: ClientSession) => {
        inTransaction.push(session?.inTransaction() === true);
        if (inTransaction.length === failAt) {
          return Promise.reject(new Error('audit insert failed'));
        }
        return record(entry, session);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  let flight: { id: string; flightNumber: string; cabinId: string };

  const cases: Case[] = [
    {
      name: 'an admin creates an airline (FLT-01)',
      status: 201,
      run: () =>
        http()
          .post('/api/airlines')
          .set('Cookie', adminCookie)
          .send({ name: 'Nile Air', code: 'nl' }),
      entry: (res) => ({
        actorUserId: adminId,
        actorRole: 'ADMIN',
        action: 'PROVIDER_CREATED',
        targetType: 'AIRLINE',
        targetId: new Types.ObjectId(res.body.id as string),
        metadata: { name: 'Nile Air', code: 'NL' },
      }),
      unchanged: async () => {
        expect(await col('airlines').countDocuments({ code: 'NL' })).toBe(0);
      },
    },
    {
      name: 'an admin creates a hotel (HTL-01)',
      status: 201,
      run: () =>
        http().post('/api/hotels').set('Cookie', adminCookie).send({
          name: 'Nile Palace',
          address: '1 Corniche El Nil',
          cityId: 'cairo',
          checkInTime: '14:00',
          checkOutTime: '12:00',
        }),
      entry: (res) => ({
        actorUserId: adminId,
        actorRole: 'ADMIN',
        action: 'PROVIDER_CREATED',
        targetType: 'HOTEL',
        targetId: new Types.ObjectId(res.body.id as string),
        metadata: { name: 'Nile Palace', cityId: 'cairo' },
      }),
      unchanged: async () => {
        expect(await col('hotels').countDocuments({})).toBe(0);
      },
    },
    {
      name: 'an airline moderator changes a flight schedule (FLT-05)',
      status: 200,
      run: async () => {
        flight = await newFlight();
        return patchFlight(flight.id, {
          departureLocal: '2030-11-20T11:00',
          arrivalLocal: '2030-11-20T15:30',
        });
      },
      entry: () => ({
        actorUserId: moderatorId,
        actorRole: 'AIRLINE_MODERATOR',
        action: 'FLIGHT_SCHEDULE_CHANGED',
        targetType: 'FLIGHT',
        targetId: new Types.ObjectId(flight.id),
        metadata: {
          flightNumber: flight.flightNumber,
          airlineId: airlineId.toString(),
          before: {
            originAirportId: 'CAI',
            destinationAirportId: 'LHR',
            departureLocal: '2030-11-20T10:00',
            arrivalLocal: '2030-11-20T14:30',
            // Cairo is UTC+2 and London UTC+0 in November 2030.
            departureUtc: new Date('2030-11-20T08:00:00.000Z'),
            arrivalUtc: new Date('2030-11-20T14:30:00.000Z'),
          },
          after: {
            originAirportId: 'CAI',
            destinationAirportId: 'LHR',
            departureLocal: '2030-11-20T11:00',
            arrivalLocal: '2030-11-20T15:30',
            departureUtc: new Date('2030-11-20T09:00:00.000Z'),
            arrivalUtc: new Date('2030-11-20T15:30:00.000Z'),
          },
        },
      }),
      unchanged: async () => {
        expect(await storedFlight(flight.id)).toMatchObject({
          departureLocal: '2030-11-20T10:00',
          arrivalLocal: '2030-11-20T14:30',
          lastScheduleChangeAt: null,
        });
      },
    },
  ];

  describe.each(cases)('$name', (c) => {
    it('writes its audit entry inside the transaction, with the actor and the change', async () => {
      const res = await c.run();

      expect(res.status).toBe(c.status);
      expect(inTransaction).toEqual([true]);
      const stored = await audits();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({
        ...c.entry(res),
        ip: expect.any(String),
      });
    });

    it('saves nothing when its audit entry cannot be written', async () => {
      failAt = 1;

      const res = await c.run();

      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
      });
      expect(inTransaction).toHaveLength(1);
      expect(await col('audit_logs').countDocuments()).toBe(0);
      await c.unchanged();
    });
  });

  describe('no entry without a change', () => {
    it('writes nothing when an airline code is taken (409)', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({ name: 'Another EgyptAir', code: 'MS' });

      expect(res.status).toBe(409);
      expect(await audits()).toHaveLength(0);
    });

    it("writes nothing when a moderator edits another airline's flight (403)", async () => {
      const { id } = await newFlight();

      const res = await patchFlight(
        id,
        { departureLocal: '2030-11-20T11:00' },
        otherModeratorCookie,
      );

      expect(res.status).toBe(403);
      expect(await audits()).toHaveLength(0);
    });

    it('writes nothing for a cabin-only edit, which is not a schedule change', async () => {
      const { id, cabinId } = await newFlight();

      const res = await patchFlight(id, {
        cabins: [{ cabinId, priceMinor: 25000 }],
      });

      expect(res.status).toBe(200);
      expect(inTransaction).toEqual([]);
      expect(await audits()).toHaveLength(0);
    });

    it('writes nothing when the schedule sent is the one already stored', async () => {
      const { id } = await newFlight();

      const res = await patchFlight(id, { departureLocal: '2030-11-20T10:00' });

      expect(res.status).toBe(200);
      expect(await audits()).toHaveLength(0);
    });
  });

  it('shows the entries in the admin audit log with their actors', async () => {
    const created = await http()
      .post('/api/hotels')
      .set('Cookie', adminCookie)
      .send({
        name: 'Nile Palace',
        address: '1 Corniche El Nil',
        cityId: 'cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
      });
    expect(created.status).toBe(201);
    const { id } = await newFlight();
    const moved = await patchFlight(id, { departureLocal: '2030-11-20T09:00' });
    expect(moved.status).toBe(200);

    const res = await http()
      .get('/api/admin/audit-logs')
      .set('Cookie', adminCookie);

    expect(res.status).toBe(200);
    expect(res.body.items).toEqual([
      expect.objectContaining({
        action: 'FLIGHT_SCHEDULE_CHANGED',
        actor: expect.objectContaining({
          id: moderatorId.toString(),
          role: 'AIRLINE_MODERATOR',
          name: 'Mo Moderator',
        }),
        targetType: 'FLIGHT',
        targetId: id,
      }),
      expect.objectContaining({
        action: 'PROVIDER_CREATED',
        actor: expect.objectContaining({
          id: adminId.toString(),
          role: 'ADMIN',
          name: 'Ada Admin',
        }),
        targetType: 'HOTEL',
        targetId: created.body.id,
      }),
    ]);
  });
});
