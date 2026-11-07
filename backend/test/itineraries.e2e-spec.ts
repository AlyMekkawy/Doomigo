// Black-box tests for creating, editing and deleting itineraries (ITN-01).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

interface CountryFixture {
  _id: string;
  name: string;
  currency: string;
}

const PASSWORD = 'secret123';
const VALID = { title: 'Cairo and Dubai', countryIds: ['EG', 'AE'], startDate: '2026-12-01' };

describe('Itineraries ITN-01 (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const itineraries = () => connection.collection('itineraries');

  const signIn = async (email: string) => {
    await insertUser(connection, { email, password: PASSWORD });
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const create = (body: unknown, cookie: string) =>
    http().post('/api/itineraries').set('Cookie', cookie).send(body);
  const patch = (id: string, body: unknown, cookie: string) =>
    http().patch(`/api/itineraries/${id}`).set('Cookie', cookie).send(body);
  const remove = (id: string, cookie: string) =>
    http().delete(`/api/itineraries/${id}`).set('Cookie', cookie);

  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };

  let owner: string;

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await itineraries().deleteMany({});
    await connection.collection<CountryFixture>('countries').deleteMany({});
    await connection.collection<CountryFixture>('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
    ]);
    owner = await signIn('owner@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/itineraries', () => {
    it('requires a session', async () => {
      const res = await http().post('/api/itineraries').send(VALID);
      expect(res.status).toBe(401);
    });

    it('creates a private itinerary owned by the caller', async () => {
      const res = await create(VALID, owner);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        title: 'Cairo and Dubai',
        countryIds: ['EG', 'AE'],
        startDate: '2026-12-01',
        visibility: 'PRIVATE',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(res.body.id) });
      expect(stored?.visibility).toBe('PRIVATE');
      expect(stored?.days).toEqual([]);
    });

    it('trims the title and normalizes and de-duplicates country codes', async () => {
      const res = await create(
        { ...VALID, title: '  Trip  ', countryIds: ['eg', ' EG ', 'ae'] },
        owner,
      );

      expect(res.status).toBe(201);
      expect(res.body.title).toBe('Trip');
      expect(res.body.countryIds).toEqual(['EG', 'AE']);
    });

    it('accepts a 100-character title and rejects 101', async () => {
      expect((await create({ ...VALID, title: 'a'.repeat(100) }, owner)).status).toBe(201);
      expectFieldError(await create({ ...VALID, title: 'a'.repeat(101) }, owner), 'title');
    });

    it('rejects a missing or blank title', async () => {
      const { title: _title, ...noTitle } = VALID;
      expectFieldError(await create(noTitle, owner), 'title');
      expectFieldError(await create({ ...VALID, title: '   ' }, owner), 'title');
    });

    it('requires at least one country', async () => {
      const { countryIds: _countries, ...noCountries } = VALID;
      expectFieldError(await create(noCountries, owner), 'countryIds');
      expectFieldError(await create({ ...VALID, countryIds: [] }, owner), 'countryIds');
    });

    it('rejects a country that is not in the predefined list', async () => {
      const res = await create({ ...VALID, countryIds: ['EG', 'ZZ'] }, owner);

      expectFieldError(res, 'countryIds');
      expect(res.body.details.countryIds[0]).toContain('ZZ');
      expect(await itineraries().countDocuments()).toBe(0);
    });

    it('rejects a missing or invalid start date', async () => {
      const { startDate: _date, ...noDate } = VALID;
      expectFieldError(await create(noDate, owner), 'startDate');
      expectFieldError(await create({ ...VALID, startDate: '2026-02-30' }, owner), 'startDate');
      expectFieldError(await create({ ...VALID, startDate: '01/12/2026' }, owner), 'startDate');
    });

    it('rejects fields outside ITN-01', async () => {
      const res = await create({ ...VALID, description: 'x', visibility: 'PUBLIC' }, owner);
      expect(res.status).toBe(400);
      expect(await itineraries().countDocuments()).toBe(0);
    });
  });

  describe('PATCH /api/itineraries/:id', () => {
    let id: string;

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
    });

    it('changes only the supplied fields', async () => {
      const res = await patch(id, { title: 'Renamed' }, owner);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id,
        title: 'Renamed',
        countryIds: ['EG', 'AE'],
        startDate: '2026-12-01',
      });
    });

    it('edits countries and start date', async () => {
      const res = await patch(id, { countryIds: ['AE'], startDate: '2027-01-15' }, owner);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ countryIds: ['AE'], startDate: '2027-01-15' });
    });

    it('validates edited fields like creation does', async () => {
      expectFieldError(await patch(id, { title: 'a'.repeat(101) }, owner), 'title');
      expectFieldError(await patch(id, { countryIds: [] }, owner), 'countryIds');
      expectFieldError(await patch(id, { countryIds: ['ZZ'] }, owner), 'countryIds');
      expectFieldError(await patch(id, { startDate: '2026-13-01' }, owner), 'startDate');
    });

    it('rejects an empty update', async () => {
      expectFieldError(await patch(id, {}, owner), 'body');
    });

    it("returns 404 for someone else's itinerary and leaves it unchanged", async () => {
      const other = await signIn('other@example.com');

      const res = await patch(id, { title: 'Hijacked' }, other);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.title).toBe('Cairo and Dubai');
    });

    it('returns 404 for an unknown or malformed id', async () => {
      expect((await patch(new Types.ObjectId().toString(), { title: 'x' }, owner)).status).toBe(404);
      expect((await patch('not-an-id', { title: 'x' }, owner)).status).toBe(404);
    });
  });

  describe('DELETE /api/itineraries/:id', () => {
    let id: string;

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
    });

    it('deletes the itinerary', async () => {
      const res = await remove(id, owner);

      expect(res.status).toBe(204);
      expect(await itineraries().countDocuments({ _id: new Types.ObjectId(id) })).toBe(0);
      expect((await remove(id, owner)).status).toBe(404);
    });

    it("returns 404 for someone else's itinerary and keeps it", async () => {
      const other = await signIn('other@example.com');

      expect((await remove(id, other)).status).toBe(404);
      expect(await itineraries().countDocuments({ _id: new Types.ObjectId(id) })).toBe(1);
    });

    it('leaves clones made by other users untouched', async () => {
      const cloneId = new Types.ObjectId();
      await itineraries().insertOne({
        _id: cloneId,
        ownerUserId: new Types.ObjectId(),
        title: 'Cairo and Dubai',
        countryIds: ['EG', 'AE'],
        startDate: '2026-12-01',
        visibility: 'PRIVATE',
        displayCurrency: 'USD',
        days: [],
        transportCosts: [],
        clonedFrom: {
          itineraryId: new Types.ObjectId(id),
          authorUserId: new Types.ObjectId(),
          authorName: 'Owner',
          title: 'Cairo and Dubai',
          clonedAt: new Date(),
        },
      });

      expect((await remove(id, owner)).status).toBe(204);

      const clone = await itineraries().findOne({ _id: cloneId });
      expect(clone?.clonedFrom?.itineraryId.toString()).toBe(id);
    });
  });
});
