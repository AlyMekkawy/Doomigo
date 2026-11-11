// Black-box tests for ACC-13: POST /api/admin/moderators (an admin creates an airline or
// hotel moderator with a temporary password; the moderator must change it at first login).
// Requests go over HTTP; the database is touched only to arrange hotels and an inactive
// airline (which have no admin route here) and to inspect what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader, cookieValue, findSetCookie } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const TEMP_PASSWORD = 'Temp4321x';
const NEW_PASSWORD = 'brandnew42';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';

describe('POST /api/admin/moderators (e2e, ACC-13)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminId: Types.ObjectId;
  let adminCookie: string;
  let travelerCookie: string;
  let airlineId: string;
  const hotelId = new Types.ObjectId();
  const inactiveHotelId = new Types.ObjectId();
  const inactiveAirlineId = new Types.ObjectId();
  let emailCounter = 0;

  const http = () => request(testApp.app.getHttpServer());
  const login = (email: string, password: string) =>
    http().post('/api/auth/login').send({ email, password });
  const loggedIn = async (email: string) => {
    const res = await login(email, PASSWORD);
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const create = (body: Record<string, unknown>, cookie = adminCookie) => {
    const req = http().post('/api/admin/moderators');
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const nextEmail = () => `moderator${(emailCounter += 1)}@example.com`;
  const hotelModerator = (overrides: Record<string, unknown> = {}) => ({
    name: 'Hana Hotel',
    email: nextEmail(),
    role: 'HOTEL_MODERATOR',
    providerId: hotelId.toString(),
    temporaryPassword: TEMP_PASSWORD,
    ...overrides,
  });
  const airlineModerator = (overrides: Record<string, unknown> = {}) => ({
    name: 'Ali Air',
    email: nextEmail(),
    role: 'AIRLINE_MODERATOR',
    providerId: airlineId,
    temporaryPassword: TEMP_PASSWORD,
    ...overrides,
  });
  const storedUser = (email: string) =>
    connection.collection('users').findOne({ email });
  const auditEntries = () =>
    connection
      .collection('audit_logs')
      .find({ action: 'MODERATOR_CREATED' })
      .toArray();

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    adminId = await insertUser(connection, {
      email: ADMIN_EMAIL,
      password: PASSWORD,
      name: 'Admin',
      role: 'ADMIN',
    });
    await insertUser(connection, {
      email: TRAVELER_EMAIL,
      password: PASSWORD,
      name: 'Traveler',
    });
    adminCookie = await loggedIn(ADMIN_EMAIL);
    travelerCookie = await loggedIn(TRAVELER_EMAIL);

    const airline = await http()
      .post('/api/airlines')
      .set('Cookie', adminCookie)
      .send({ name: 'Nile Air', code: 'NL' });
    expect(airline.status).toBe(201);
    airlineId = airline.body.id as string;

    const hotel = {
      cityId: 'cairo',
      address: '1 Corniche St',
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
    };
    await connection.collection('hotels').insertMany([
      { _id: hotelId, name: 'Nile Palace', isActive: true, ...hotel },
      { _id: inactiveHotelId, name: 'Closed Inn', isActive: false, ...hotel },
    ]);
    await connection.collection('airlines').insertOne({
      _id: inactiveAirlineId,
      name: 'Gone Air',
      code: 'GA',
      isActive: false,
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('access', () => {
    it('rejects a guest with 401', async () => {
      const res = await create(hotelModerator(), '');
      expect(res.status).toBe(401);
    });

    it('rejects a traveler and a moderator with 403, creating nothing', async () => {
      const body = hotelModerator();
      const traveler = await create(body, travelerCookie);
      expect(traveler.status).toBe(403);
      expect(traveler.body.code).toBe('FORBIDDEN');

      // A moderator created by the admin, past its first-login password change.
      const modBody = hotelModerator();
      expect((await create(modBody)).status).toBe(201);
      const changeCookie = `password_change_token=${cookieValue(
        findSetCookie(
          await login(modBody.email, TEMP_PASSWORD),
          'password_change_token',
        ),
      )}`;
      const changed = await http()
        .post('/api/auth/reset-password')
        .set('Cookie', changeCookie)
        .send({ newPassword: NEW_PASSWORD });
      expect(changed.status).toBe(200);

      const moderator = await create(hotelModerator(), cookieHeader(changed));
      expect(moderator.status).toBe(403);
      expect(await storedUser(body.email)).toBeNull();
    });
  });

  describe('creating a moderator', () => {
    it('creates a hotel moderator: 201 without the password, stored as a hash, linked and audited', async () => {
      const body = hotelModerator({
        name: '  Hana Hotel  ',
        email: '  Hana.Hotel@Example.COM ',
      });

      const res = await create(body);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        name: 'Hana Hotel',
        email: 'hana.hotel@example.com',
        role: 'HOTEL_MODERATOR',
        status: 'ACTIVE',
        provider: { type: 'HOTEL', id: hotelId.toString() },
        mustChangePassword: true,
        createdAt: expect.any(String),
      });
      expect(JSON.stringify(res.body)).not.toContain(TEMP_PASSWORD);

      const user = await storedUser('hana.hotel@example.com');
      expect(user).toMatchObject({
        role: 'HOTEL_MODERATOR',
        status: 'ACTIVE',
        mustChangePassword: true,
        moderatorAssignment: {
          providerType: 'HOTEL',
          providerId: hotelId,
          assignedBy: adminId,
        },
      });
      expect(user!.passwordHash).not.toBe(TEMP_PASSWORD);
      expect(JSON.stringify(user)).not.toContain(TEMP_PASSWORD);

      const entry = (await auditEntries()).find(
        (each) => each.targetId?.toString() === res.body.id,
      );
      expect(entry).toMatchObject({
        actorUserId: adminId,
        actorRole: 'ADMIN',
        targetType: 'USER',
        metadata: {
          targetRole: 'HOTEL_MODERATOR',
          providerType: 'HOTEL',
          providerId: hotelId.toString(),
        },
      });
      expect(JSON.stringify(entry)).not.toContain(TEMP_PASSWORD);
    });

    it('creates an airline moderator who must change the password, then manages that airline', async () => {
      const body = airlineModerator();
      const res = await create(body);
      expect(res.status).toBe(201);
      expect(res.body.provider).toEqual({ type: 'AIRLINE', id: airlineId });

      // First login: no session, only a password-change token (ACC-07a flow).
      const first = await login(body.email, TEMP_PASSWORD);
      expect(first.status).toBe(403);
      expect(first.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect(findSetCookie(first, 'access_token')).toBeUndefined();
      const changeCookie = `password_change_token=${cookieValue(
        findSetCookie(first, 'password_change_token'),
      )}`;

      const changed = await http()
        .post('/api/auth/reset-password')
        .set('Cookie', changeCookie)
        .send({ newPassword: NEW_PASSWORD });
      expect(changed.status).toBe(200);

      // The temporary password no longer works; the new one gives a session.
      expect((await login(body.email, TEMP_PASSWORD)).status).toBe(401);
      const session = await login(body.email, NEW_PASSWORD);
      expect(session.status).toBe(200);

      // The assignment works end to end: they can edit their own airline (FLT-01).
      const edit = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', cookieHeader(session))
        .send({ description: 'Edited by the new moderator' });
      expect(edit.status).toBe(200);
    });

    it('lets one provider have several moderators', async () => {
      const first = await create(hotelModerator());
      const second = await create(hotelModerator());

      expect(first.status).toBe(201);
      expect(second.status).toBe(201);
      expect(
        await connection
          .collection('users')
          .countDocuments({ 'moderatorAssignment.providerId': hotelId }),
      ).toBeGreaterThanOrEqual(2);
    });
  });

  describe('errors', () => {
    it('rejects a taken email, in any case, with the same 409 as registration and audits nothing', async () => {
      const email = nextEmail();
      const registered = await http().post('/api/auth/register').send({
        name: 'Someone',
        email,
        password: PASSWORD,
        acceptedTerms: true,
      });
      expect(registered.status).toBe(201);
      const again = await http().post('/api/auth/register').send({
        name: 'Someone',
        email,
        password: PASSWORD,
        acceptedTerms: true,
      });
      const auditsBefore = (await auditEntries()).length;

      const res = await create(hotelModerator({ email: email.toUpperCase() }));

      expect(res.status).toBe(409);
      expect(res.body).toEqual(again.body);
      expect(res.body.code).toBe('EMAIL_TAKEN');
      expect((await auditEntries()).length).toBe(auditsBefore);
    });

    it.each(['TRAVELER', 'ADMIN', 'MODERATOR'])(
      'rejects role %s with 400',
      async (role) => {
        const body = hotelModerator({ role });
        const res = await create(body);

        expect(res.status).toBe(400);
        expect(res.body.details.role).toBeDefined();
        expect(await storedUser(body.email)).toBeNull();
      },
    );

    it('rejects an unknown, malformed, wrong-type or inactive provider with 400 details.providerId', async () => {
      const cases = [
        hotelModerator({ providerId: new Types.ObjectId().toString() }),
        hotelModerator({ providerId: airlineId }),
        hotelModerator({ providerId: inactiveHotelId.toString() }),
        airlineModerator({ providerId: hotelId.toString() }),
        airlineModerator({ providerId: inactiveAirlineId.toString() }),
        airlineModerator({ providerId: 'not-an-id' }),
      ];
      const auditsBefore = (await auditEntries()).length;

      for (const body of cases) {
        const res = await create(body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.providerId).toHaveLength(1);
        expect(await storedUser(body.email)).toBeNull();
      }
      expect((await auditEntries()).length).toBe(auditsBefore);
    });

    it('rejects a temporary password that breaks the password rule, without echoing it', async () => {
      const res = await create(
        hotelModerator({ temporaryPassword: 'weakpass' }),
      );

      expect(res.status).toBe(400);
      expect(res.body.details.temporaryPassword).toBeDefined();
      expect(JSON.stringify(res.body)).not.toContain('weakpass');
    });

    it.each([
      ['mustChangePassword', false],
      ['status', 'SUSPENDED'],
      ['moderatorAssignment', {}],
    ])('rejects the extra field %s with 400', async (field, value) => {
      const res = await create(hotelModerator({ [field]: value }));

      expect(res.status).toBe(400);
      expect(res.body.details[field]).toBeDefined();
    });
  });

  // PR #168 review: creating a moderator and deactivating its provider at the same time.
  describe('provider deactivated before or during creation (ACC-13 + ACC-15)', () => {
    const insertActiveHotel = async () => {
      const id = new Types.ObjectId();
      await connection.collection('hotels').insertOne({
        _id: id,
        name: 'Race Hotel',
        cityId: 'cairo',
        address: '1 Corniche St',
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        isActive: true,
      });
      return id;
    };
    const deactivate = (id: Types.ObjectId) =>
      http()
        .patch(`/api/admin/providers/hotel/${id.toString()}/deactivate`)
        .set('Cookie', adminCookie)
        .send({});
    const deactivationNotices = (userId: unknown) =>
      connection
        .collection('notifications')
        .countDocuments({ userId, type: 'PROVIDER_DEACTIVATED' });

    it('rejects a moderator for a hotel that was just deactivated with 400', async () => {
      const id = await insertActiveHotel();
      expect((await deactivate(id)).status).toBe(200);
      const body = hotelModerator({ providerId: id.toString() });
      const auditsBefore = (await auditEntries()).length;

      const res = await create(body);

      expect(res.status).toBe(400);
      expect(res.body.details.providerId).toEqual(['Hotel does not exist']);
      expect(await storedUser(body.email)).toBeNull();
      expect((await auditEntries()).length).toBe(auditsBefore);
    });

    it('never leaves a moderator on a deactivated hotel without the deactivation notice', async () => {
      const outcomes: number[] = [];
      for (let run = 0; run < 10; run += 1) {
        const id = await insertActiveHotel();
        const body = hotelModerator({ providerId: id.toString() });

        const [created, deactivated] = await Promise.all([
          create(body),
          deactivate(id),
        ]);

        expect(deactivated.status).toBe(200);
        outcomes.push(created.status);
        const user = await storedUser(body.email);
        if (created.status === 400) {
          // The deactivation won: nothing was created.
          expect(user).toBeNull();
        } else {
          // The creation won: the moderator exists and was told about the deactivation.
          expect(created.status).toBe(201);
          expect(user).not.toBeNull();
          expect(await deactivationNotices(user!._id)).toBe(1);
        }
      }
      // Every run ended in one of the two allowed outcomes.
      expect(outcomes.every((status) => status === 201 || status === 400)).toBe(
        true,
      );
    });
  });
});
