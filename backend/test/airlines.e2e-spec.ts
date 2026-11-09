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

// The stored file's name is the last segment of its public URL.
const fileOf = (url: string) => url.split('/').pop() as string;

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
      expect(res.body).toEqual({
        id: expect.any(String),
        name: 'Emirates',
        code: 'EK',
        description: 'Dubai international airline',
        logo: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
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
      expect(res.body.description).toBeNull();
      expect(res.body.logo).toEqual({
        id: expect.any(String),
        url: expect.stringMatching(/^\/uploads\//),
        mimeType: 'image/png',
        sizeBytes: PNG.length,
        uploadedAt: expect.any(String),
      });
      expect(await readdir(uploadDir)).toContain(fileOf(res.body.logo.url));

      const served = await http().get(res.body.logo.url);
      expect(served.status).toBe(200);
    });

    it('decides the logo type from its bytes, not its name', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .field('name', 'Saudia')
        .field('code', 'SV')
        .attach('logo', PNG, {
          filename: 'logo.jpg',
          contentType: 'image/jpeg',
        });

      expect(res.status).toBe(201);
      expect(res.body.logo.mimeType).toBe('image/png');
    });

    it('rejects a logo that is not a JPG or PNG on the logo field, creating nothing', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .field('name', 'Gif Air')
        .field('code', 'GF')
        .attach('logo', Buffer.from('GIF89a-not-allowed'), {
          filename: 'logo.png',
          contentType: 'image/png',
        });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.logo.length).toBeGreaterThan(0);
      expect(
        await connection.collection('airlines').countDocuments({ code: 'GF' }),
      ).toBe(0);
    });

    it('rejects duplicate airline code with 409 AIRLINE_CODE_TAKEN', async () => {
      const res = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({
          name: 'Another EgyptAir',
          code: 'ms',
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AIRLINE_CODE_TAKEN');
      expect(res.body.details.code.length).toBeGreaterThan(0);
    });

    it('lets only one of two simultaneous requests take a code', async () => {
      const create = (name: string) =>
        http()
          .post('/api/airlines')
          .set('Cookie', adminCookie)
          .send({ name, code: 'RJ' });

      const results = await Promise.all([
        create('Royal Jordanian'),
        create('Royal Jordanian 2'),
      ]);

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect(
        await connection.collection('airlines').countDocuments({ code: 'RJ' }),
      ).toBe(1);
    });

    it('bounds multipart forms: too many fields or an oversized field is a 400', async () => {
      let tooMany = http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .field('name', 'Many Fields')
        .field('code', 'MF');
      for (let i = 0; i < 60; i++) tooMany = tooMany.field(`extra${i}`, 'x');
      const manyRes = await tooMany.attach('logo', PNG, 'logo.png');

      expect(manyRes.status).toBe(400);
      expect(manyRes.body.code).toBe('VALIDATION_FAILED');
      expect(manyRes.body.details.body.length).toBeGreaterThan(0);

      const bigRes = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .field('name', 'Big Field')
        .field('code', 'BF')
        .field('description', 'd'.repeat(300 * 1024))
        .attach('logo', PNG, 'logo.png');

      expect(bigRes.status).toBe(400);
      expect(bigRes.body.details.description.length).toBeGreaterThan(0);
      expect(
        await connection
          .collection('airlines')
          .countDocuments({ code: { $in: ['MF', 'BF'] } }),
      ).toBe(0);
    });

    it('rejects an invalid code or unknown field with 400', async () => {
      const badCode = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({ name: 'Bad', code: 'ABC' });
      const unknown = await http()
        .post('/api/airlines')
        .set('Cookie', adminCookie)
        .send({ name: 'Bad', code: 'BD', isActive: false });

      expect(badCode.status).toBe(400);
      expect(badCode.body.details.code.length).toBeGreaterThan(0);
      expect(unknown.status).toBe(400);
      expect(unknown.body.details.isActive.length).toBeGreaterThan(0);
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
      const res = await http().post('/api/airlines').send({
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
      expect(res.body).toEqual({
        id: airlineId,
        name: 'EgyptAir',
        code: 'MS',
        description: 'Flag carrier of Egypt',
        logo: null,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it('returns 404 NOT_FOUND for an inactive airline', async () => {
      const inactive = await connection
        .model('Airline')
        .create({ name: 'Gone Air', code: 'GO', isActive: false });

      const res = await http().get(`/api/airlines/${inactive._id.toString()}`);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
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
      expect(res1.body.logo.storageKey).toBeUndefined();
      const firstStorageKey = fileOf(res1.body.logo.url);

      const filesAfterFirst = await readdir(uploadDir);
      expect(filesAfterFirst).toContain(firstStorageKey);

      // Now upload second logo to replace it
      const res2 = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', PNG, 'logo2.png');

      expect(res2.status).toBe(200);
      const secondStorageKey = fileOf(res2.body.logo.url);
      expect(secondStorageKey).not.toBe(firstStorageKey);

      // Verify old logo was deleted from disk
      const filesAfterSecond = await readdir(uploadDir);
      expect(filesAfterSecond).not.toContain(firstStorageKey);
      expect(filesAfterSecond).toContain(secondStorageKey);
    });

    it('keeps the current logo when the new one is rejected', async () => {
      const before = await http().get(`/api/airlines/${airlineId}`);

      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', Buffer.from('not an image'), 'logo.png');

      expect(res.status).toBe(400);
      expect(res.body.details.logo.length).toBeGreaterThan(0);
      const after = await http().get(`/api/airlines/${airlineId}`);
      expect(after.body.logo).toEqual(before.body.logo);
      expect(await readdir(uploadDir)).toContain(fileOf(after.body.logo.url));
    });

    it('rejects an empty change with 400 VALIDATION_FAILED', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .send({});

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('lets the moderator change the code, stored uppercase', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .send({ code: 'ms' });

      expect(res.status).toBe(200);
      expect(res.body.code).toBe('MS');
    });

    it('rejects an admin with 403 (only the airline moderator edits)', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', adminCookie)
        .send({ name: 'Admin Edit' });

      expect(res.status).toBe(403);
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

    it('lets only one of two parallel logo replacements win, leaving no stray file', async () => {
      const replace = () =>
        http()
          .patch(`/api/airlines/${airlineId}`)
          .set('Cookie', moderatorCookie)
          .attach('logo', PNG, 'logo.png');

      const results = await Promise.all([replace(), replace()]);
      const statuses = results.map((r) => r.status).sort((a, b) => a - b);

      // Either both ran one after the other (200, 200) or one lost the race (200, 409).
      expect([[200, 200], [200, 409]]).toContainEqual(statuses);
      const loser = results.find((r) => r.status === 409);
      if (loser) expect(loser.body.code).toBe('AIRLINE_LOGO_CHANGED');

      // Exactly the current logo's file is left for this airline.
      const current = await http().get(`/api/airlines/${airlineId}`);
      const files = await readdir(uploadDir);
      for (const res of results.filter((r) => r.status === 200)) {
        const file = fileOf(res.body.logo.url);
        expect(files.includes(file)).toBe(file === fileOf(current.body.logo.url));
      }
    });

    it('rejects a logo over 5 MB with 413 FILE_TOO_LARGE and keeps the current one', async () => {
      const before = await http().get(`/api/airlines/${airlineId}`);
      const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);

      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', big, 'big.png');

      expect(res.status).toBe(413);
      expect(res.body.code).toBe('FILE_TOO_LARGE');
      expect((await http().get(`/api/airlines/${airlineId}`)).body.logo).toEqual(
        before.body.logo,
      );
    });

    it('accepts only one logo file (GEN-08: 1 logo per airline)', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .attach('logo', PNG, 'a.png')
        .attach('logo', PNG, 'b.png');

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });

    it('returns 404 for a malformed airline id', async () => {
      const res = await http()
        .patch('/api/airlines/not-an-id')
        .set('Cookie', moderatorCookie)
        .send({ name: 'X' });

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('rejects duplicate code if another airline already uses it', async () => {
      const res = await http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', moderatorCookie)
        .send({ code: 'EK' }); // EK was created by Emirates in earlier test

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('AIRLINE_CODE_TAKEN');
    });
  });
});
