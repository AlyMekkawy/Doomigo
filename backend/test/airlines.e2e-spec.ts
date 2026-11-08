import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { Role } from '../src/common/enums/shared.enums';
import { ProviderType } from '../src/modules/users/users.enums';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const MODERATOR_EMAIL = 'mod@example.com';
const OTHER_MOD_EMAIL = 'other.mod@example.com';

const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(32, 1),
]);

describe('Airlines API (FLT-01, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let uploadDir: string;

  let adminCookie: string;
  let travelerCookie: string;
  let moderatorCookie: string;
  let otherModCookie: string;

  let airlineId: string;

  const http = () => request(testApp.app.getHttpServer());

  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-airlines-e2e-'));
    process.env.UPLOAD_DIR = uploadDir;

    testApp = await createTestApp();
    connection = testApp.connection;

    // Create an initial airline for moderator assignment
    const airlineModel = connection.model('Airline');
    const createdAirline = await airlineModel.create({
      name: 'EgyptAir',
      code: 'MS',
      description: 'Flag carrier of Egypt',
      isActive: true,
    });
    airlineId = createdAirline._id.toString();

    // Insert users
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
      email: MODERATOR_EMAIL,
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
        providerId: new Types.ObjectId(),
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });

    adminCookie = await loggedIn(ADMIN_EMAIL);
    travelerCookie = await loggedIn(TRAVELER_EMAIL);
    moderatorCookie = await loggedIn(MODERATOR_EMAIL);
    otherModCookie = await loggedIn(OTHER_MOD_EMAIL);
  });

  afterAll(async () => {
    await rm(uploadDir, { recursive: true, force: true });
    await testApp.close();
  });

  describe('POST /api/airlines (FLT-01: Admin creates airline profile)', () => {
    it('creates an airline profile as admin with JSON payload', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({
          name: 'Emirates',
          code: 'ek',
          description: 'Dubai international airline',
        });

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('Emirates');
      expect(res.body.code).toBe('EK');
      expect(res.body.description).toBe('Dubai international airline');
      expect(res.body.isActive).toBe(true);
      expect(res.body.logo).toBeNull();
      expect(res.body._id).toBeDefined();
    });

    it('creates an airline profile with logo file via multipart/form-data', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .field('name', 'Qatar Airways')
        .field('code', 'QR')
        .attach('logo', PNG, 'qatar-logo.png');

      expect(res.status).toBe(201);
      expect(res.body.name).toBe('Qatar Airways');
      expect(res.body.code).toBe('QR');
      expect(res.body.logo).toBeDefined();
      expect(res.body.logo.url).toContain('/uploads/');
      expect(res.body.logo.mimeType).toBe('image/png');

      const files = await readdir(uploadDir);
      expect(files.length).toBeGreaterThanOrEqual(1);
    });

    it('rejects duplicate airline code with 409 ConflictException', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({
          name: 'Another EgyptAir',
          code: 'ms',
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AIRLINE_CODE_EXISTS');
    });

    it('rejects non-admin caller with 403 FORBIDDEN', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', travelerCookie)
        .send({
          name: 'Traveler Airlines',
          code: 'TA',
        });

      expect(res.status).toBe(403);
    });

    it('rejects unauthenticated caller with 401', async () => {
      const res = await http()
        .post('/api/airlines')
        .send({
          name: 'Unauth Airlines',
          code: 'UA',
        });

      expect(res.status).toBe(401);
    });
  });

  describe('GET /api/airlines/:id (FLT-01: Public read airline profile)', () => {
    it('returns the airline profile for any guest or caller', async () => {
      const res = await http().get(`/api/airlines/${airlineId}`);

      expect(res.status).toBe(200);
      expect(res.body._id).toBe(airlineId);
      expect(res.body.name).toBe('EgyptAir');
      expect(res.body.code).toBe('MS');
    });

    it('returns 404 NOT_FOUND for non-existent ID', async () => {
      const randomId = new Types.ObjectId().toString();
      const res = await http().get(`/api/airlines/${randomId}`);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 NOT_FOUND for invalid ObjectId', async () => {
      const res = await http().get('/api/airlines/not-an-id');

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });
  });

  describe('PATCH /api/airlines/:id (FLT-01: Moderator edits profile)', () => {
    it('updates name and description as assigned moderator', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .send({
          name: 'EgyptAir Updated',
          description: 'Updated flag carrier description',
        });

      expect(res.status).toBe(200);
      expect(res.body.name).toBe('EgyptAir Updated');
      expect(res.body.description).toBe('Updated flag carrier description');
      expect(res.body.code).toBe('MS');
    });

    it('updates logo file and deletes old logo file', async () => {
      // First upload a logo
      const res1 = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', PNG, 'logo1.png');

      expect(res1.status).toBe(200);
      const firstStorageKey = res1.body.logo.storageKey;
      expect(firstStorageKey).toBeDefined();

      const filesAfterFirst = await readdir(uploadDir);
      expect(filesAfterFirst).toContain(firstStorageKey);

      // Now upload second logo to replace it
      const res2 = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', PNG, 'logo2.png');

      expect(res2.status).toBe(200);
      const secondStorageKey = res2.body.logo.storageKey;
      expect(secondStorageKey).not.toBe(firstStorageKey);

      // Verify old logo was deleted from disk
      const filesAfterSecond = await readdir(uploadDir);
      expect(filesAfterSecond).not.toContain(firstStorageKey);
      expect(filesAfterSecond).toContain(secondStorageKey);
    });

    it('rejects update by an unassigned moderator with 403 FORBIDDEN', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', otherModCookie)
        .send({ name: 'Hacked Airlines' });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    });

    it('rejects update by a traveler with 403 FORBIDDEN', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', travelerCookie)
        .send({ name: 'Traveler Name' });

      expect(res.status).toBe(403);
    });

    it('rejects duplicate code if another airline already uses it', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .send({ code: 'EK' }); // EK was created by Emirates in earlier test

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AIRLINE_CODE_EXISTS');
    });
  });
});
