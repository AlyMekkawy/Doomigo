// Black-box tests for the itinerary endpoints (ITN-01, 03, 05, 07, 08, 09, 10, 12).
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MAX_IMAGE_BYTES } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

interface CountryFixture {
  _id: string;
  name: string;
  currency: string;
}

interface CityFixture {
  _id: string;
  name: string;
  countryCode: string;
  timeZone: string | null;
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

  const create = (body: object, cookie: string) =>
    http().post('/api/itineraries').set('Cookie', cookie).send(body);
  const patch = (id: string, body: object, cookie: string) =>
    http().patch(`/api/itineraries/${id}`).set('Cookie', cookie).send(body);
  const remove = (id: string, cookie: string) =>
    http().delete(`/api/itineraries/${id}`).set('Cookie', cookie);

  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };

  let owner: string;
  let uploadDir: string;
  let previousUploadDir: string | undefined;

  beforeAll(async () => {
    // A throwaway upload folder, so ITN-12 test images never land in the repository.
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-itineraries-'));
    previousUploadDir = process.env.UPLOAD_DIR;
    process.env.UPLOAD_DIR = uploadDir;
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
    await connection.collection<CityFixture>('cities').deleteMany({});
    await connection.collection<CityFixture>('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'alexandria', name: 'Alexandria', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'dubai', name: 'Dubai', countryCode: 'AE', timeZone: 'Asia/Dubai' },
    ]);
    owner = await signIn('owner@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
    if (previousUploadDir === undefined) {
      delete process.env.UPLOAD_DIR;
    } else {
      process.env.UPLOAD_DIR = previousUploadDir;
    }
    await rm(uploadDir, { recursive: true, force: true });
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
      const tooMany = Array.from({ length: 21 }, (_, i) => `C${String.fromCharCode(65 + i)}`);
      expectFieldError(await patch(id, { countryIds: tooMany }, owner), 'countryIds');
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

  // Days are written straight to Mongo here: the add-day endpoint is ITN-05.
  const setDays = (id: string, cityIds: string[]) =>
    itineraries().updateOne(
      { _id: new Types.ObjectId(id) },
      {
        $set: {
          days: cityIds.map((cityId) => ({
            _id: new Types.ObjectId(),
            cityId,
            activities: [],
            budgetEntries: [],
          })),
        },
      },
    );
  const setUpdatedAt = (id: string, iso: string) =>
    itineraries().updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { updatedAt: new Date(iso) } },
    );

  describe('GET /api/itineraries', () => {
    const list = (cookie: string, query = '') =>
      http().get(`/api/itineraries${query}`).set('Cookie', cookie);

    it('requires a session', async () => {
      expect((await http().get('/api/itineraries')).status).toBe(401);
    });

    it('returns an empty first page when the user has none', async () => {
      const res = await list(owner);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('lists only the caller\'s itineraries with title, countries, start date, days and visibility', async () => {
      const id = (await create(VALID, owner)).body.id;
      await setDays(id, ['cairo', 'cairo', 'dubai']);
      const other = await signIn('other@example.com');
      await create({ ...VALID, title: 'Not mine' }, other);

      const res = await list(owner);

      expect(res.status).toBe(200);
      expect(res.body.total).toBe(1);
      expect(res.body.items).toEqual([
        {
          id,
          title: 'Cairo and Dubai',
          countryIds: ['EG', 'AE'],
          startDate: '2026-12-01',
          dayCount: 3,
          visibility: 'PRIVATE',
          updatedAt: expect.any(String),
        },
      ]);
    });

    it('orders by most recently updated, and an edit moves an itinerary to the top', async () => {
      const older = (await create({ ...VALID, title: 'Older' }, owner)).body.id;
      const newer = (await create({ ...VALID, title: 'Newer' }, owner)).body.id;
      await setUpdatedAt(older, '2026-01-01T00:00:00.000Z');
      await setUpdatedAt(newer, '2026-01-02T00:00:00.000Z');

      expect((await list(owner)).body.items.map((i: { title: string }) => i.title)).toEqual([
        'Newer',
        'Older',
      ]);

      await patch(older, { title: 'Older, edited' }, owner);

      expect((await list(owner)).body.items.map((i: { title: string }) => i.title)).toEqual([
        'Older, edited',
        'Newer',
      ]);
    });

    it('paginates with page and limit', async () => {
      for (const [index, title] of ['A', 'B', 'C'].entries()) {
        const id = (await create({ ...VALID, title }, owner)).body.id;
        await setUpdatedAt(id, `2026-01-0${index + 1}T00:00:00.000Z`);
      }

      const res = await list(owner, '?page=2&limit=2');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect(res.body.items.map((i: { title: string }) => i.title)).toEqual(['A']);
    });

    it('rejects out-of-range paging', async () => {
      expectFieldError(await list(owner, '?limit=101'), 'limit');
      expectFieldError(await list(owner, '?page=0'), 'page');
    });
  });

  describe('GET /api/itineraries/:id', () => {
    const getOne = (id: string, cookie: string) =>
      http().get(`/api/itineraries/${id}`).set('Cookie', cookie);

    it('returns the full itinerary with numbered, dated days and city groups', async () => {
      const id = (await create({ ...VALID, startDate: '2026-12-31' }, owner)).body.id;
      await setDays(id, ['cairo', 'cairo', 'dubai']);

      const res = await getOne(id, owner);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id,
        title: 'Cairo and Dubai',
        description: null,
        countryIds: ['EG', 'AE'],
        startDate: '2026-12-31',
        visibility: 'PRIVATE',
        publishedAt: null,
        displayCurrency: 'USD',
        days: [
          { id: expect.any(String), dayNumber: 1, date: '2026-12-31', cityId: 'cairo', notes: null, activities: [], budgetEntries: [] },
          { id: expect.any(String), dayNumber: 2, date: '2027-01-01', cityId: 'cairo', notes: null, activities: [], budgetEntries: [] },
          { id: expect.any(String), dayNumber: 3, date: '2027-01-02', cityId: 'dubai', notes: null, activities: [], budgetEntries: [] },
        ],
        cityGroups: [
          { cityId: 'cairo', fromDay: 1, toDay: 2, dayCount: 2, budgetSubtotals: [] },
          { cityId: 'dubai', fromDay: 3, toDay: 3, dayCount: 1, budgetSubtotals: [] },
        ],
        transportCosts: [],
        clonedFrom: null,
        // ITN-27: the owner's view lists the bookings linked to the itinerary.
        linkedBookings: [],
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
      });
    });

    it("returns 404 for another user's itinerary, even a public one", async () => {
      const other = await signIn('other@example.com');
      const id = (await create(VALID, other)).body.id;
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { visibility: 'PUBLIC', publishedAt: new Date() } },
      );

      const res = await getOne(id, owner);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for an unknown or malformed id', async () => {
      expect((await getOne(new Types.ObjectId().toString(), owner)).status).toBe(404);
      expect((await getOne('not-an-id', owner)).status).toBe(404);
    });

    it('requires a session', async () => {
      const id = (await create(VALID, owner)).body.id;
      expect((await http().get(`/api/itineraries/${id}`)).status).toBe(401);
    });
  });

  describe('POST /api/itineraries/:id/days', () => {
    let id: string;
    const addDay = (body: object, cookie = owner, itineraryId = id) =>
      http().post(`/api/itineraries/${itineraryId}/days`).set('Cookie', cookie).send(body);
    const dayView = (day: { dayNumber: number; date: string; cityId: string }) => ({
      dayNumber: day.dayNumber,
      date: day.date,
      cityId: day.cityId,
    });

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
    });

    it('requires a session', async () => {
      expect((await http().post(`/api/itineraries/${id}/days`).send({ cityId: 'cairo' })).status).toBe(401);
    });

    it('numbers days in order and dates them from the start date', async () => {
      expect((await addDay({ cityId: 'cairo', notes: 'Pyramids' })).status).toBe(201);
      expect((await addDay({ cityId: 'cairo' })).status).toBe(201);
      const res = await addDay({ cityId: 'dubai' });

      expect(res.status).toBe(201);
      expect(res.body.days.map(dayView)).toEqual([
        { dayNumber: 1, date: '2026-12-01', cityId: 'cairo' },
        { dayNumber: 2, date: '2026-12-02', cityId: 'cairo' },
        { dayNumber: 3, date: '2026-12-03', cityId: 'dubai' },
      ]);
      expect(res.body.days[0].notes).toBe('Pyramids');
      expect(res.body.days[1].notes).toBeNull();
      expect(res.body.days[0].id).toEqual(expect.any(String));
      expect(res.body.cityGroups).toEqual([
        { cityId: 'cairo', fromDay: 1, toDay: 2, dayCount: 2, budgetSubtotals: [] },
        { cityId: 'dubai', fromDay: 3, toDay: 3, dayCount: 1, budgetSubtotals: [] },
      ]);
    });

    it('moves every date when the start date changes', async () => {
      await addDay({ cityId: 'cairo' });
      await addDay({ cityId: 'dubai' });

      await patch(id, { startDate: '2027-02-27' }, owner);
      const res = await http().get(`/api/itineraries/${id}`).set('Cookie', owner);

      expect(res.body.days.map((day: { date: string }) => day.date)).toEqual([
        '2027-02-27',
        '2027-02-28',
      ]);
    });

    it('rejects a missing, unknown or out-of-itinerary city', async () => {
      expectFieldError(await addDay({}), 'cityId');
      expectFieldError(await addDay({ cityId: '  ' }), 'cityId');
      expectFieldError(await addDay({ cityId: 'atlantis' }), 'cityId');

      await patch(id, { countryIds: ['EG'] }, owner);
      expectFieldError(await addDay({ cityId: 'dubai' }), 'cityId');

      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.days).toEqual([]);
    });

    it('rejects notes longer than 2000 characters and adds nothing', async () => {
      expectFieldError(await addDay({ cityId: 'cairo', notes: 'n'.repeat(2001) }), 'notes');
      expect(
        (await itineraries().findOne({ _id: new Types.ObjectId(id) }))?.days,
      ).toEqual([]);
    });

    it('allows at most 60 days', async () => {
      await setDays(id, Array.from({ length: 59 }, () => 'cairo'));

      const sixtieth = await addDay({ cityId: 'cairo' });
      expect(sixtieth.status).toBe(201);
      expect(sixtieth.body.days).toHaveLength(60);
      expect(sixtieth.body.days[59]).toMatchObject({ dayNumber: 60, date: '2027-01-29' });

      expectFieldError(await addDay({ cityId: 'cairo' }), 'days');
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.days).toHaveLength(60);
    });

    it("returns 404 for someone else's itinerary and adds nothing", async () => {
      const other = await signIn('other@example.com');

      const res = await addDay({ cityId: 'cairo' }, other);

      expect(res.status).toBe(404);
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.days).toEqual([]);
    });

    it('returns 404 for an unknown or malformed itinerary id', async () => {
      expect((await addDay({ cityId: 'cairo' }, owner, new Types.ObjectId().toString())).status).toBe(404);
      expect((await addDay({ cityId: 'cairo' }, owner, 'not-an-id')).status).toBe(404);
    });

    it('moves the itinerary to the top of the list', async () => {
      const other = (await create({ ...VALID, title: 'Other' }, owner)).body.id;
      await setUpdatedAt(id, '2026-01-01T00:00:00.000Z');
      await setUpdatedAt(other, '2026-01-02T00:00:00.000Z');

      await addDay({ cityId: 'cairo' });
      const res = await http().get('/api/itineraries').set('Cookie', owner);

      expect(res.body.items[0].id).toBe(id);
    });
  });

  describe('PATCH /api/itineraries/:id/days/:dayId', () => {
    let id: string;
    let dayId: string;
    const editDay = (body: object, cookie = owner, targetDay = dayId) =>
      http().patch(`/api/itineraries/${id}/days/${targetDay}`).set('Cookie', cookie).send(body);

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      await http()
        .post(`/api/itineraries/${id}/days`)
        .set('Cookie', owner)
        .send({ cityId: 'cairo', notes: 'Pyramids' });
      const res = await http()
        .post(`/api/itineraries/${id}/days`)
        .set('Cookie', owner)
        .send({ cityId: 'cairo' });
      dayId = res.body.days[1].id;
    });

    it("changes the day's city and keeps its notes and number", async () => {
      const res = await editDay({ cityId: 'dubai' });

      expect(res.status).toBe(200);
      expect(res.body.days[1]).toMatchObject({ id: dayId, dayNumber: 2, cityId: 'dubai', notes: null });
      expect(res.body.days[0]).toMatchObject({ cityId: 'cairo', notes: 'Pyramids' });
      expect(res.body.cityGroups).toEqual([
        { cityId: 'cairo', fromDay: 1, toDay: 1, dayCount: 1, budgetSubtotals: [] },
        { cityId: 'dubai', fromDay: 2, toDay: 2, dayCount: 1, budgetSubtotals: [] },
      ]);
    });

    it('changes notes and keeps the city; empty notes clear them', async () => {
      const set = await editDay({ notes: '  Khan el-Khalili  ' });
      expect(set.status).toBe(200);
      expect(set.body.days[1]).toMatchObject({ cityId: 'cairo', notes: 'Khan el-Khalili' });

      const cleared = await editDay({ notes: '' });
      expect(cleared.status).toBe(200);
      expect(cleared.body.days[1].notes).toBeNull();
    });

    it('drops transport costs to a city the edit leaves without days (SCHEMA.md §8.1)', async () => {
      await editDay({ cityId: 'dubai' });
      const toDubai = new Types.ObjectId();
      const toAlexandria = new Types.ObjectId();
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            transportCosts: [
              { _id: toDubai, fromCityId: 'cairo', toCityId: 'dubai', mode: 'FLIGHT', amountMinor: 18000, currency: 'USD' },
              { _id: toAlexandria, fromCityId: 'cairo', toCityId: 'alexandria', mode: 'TRAIN', amountMinor: 900, currency: 'EGP' },
            ],
          },
        },
      );

      // A notes-only edit leaves the costs alone.
      const notes = await editDay({ notes: 'Marina' });
      expect(notes.body.transportCosts).toHaveLength(2);

      // The only Dubai day moves to Alexandria: the Dubai cost goes, the Alexandria one is kept.
      const res = await editDay({ cityId: 'alexandria' });

      expect(res.status).toBe(200);
      expect(res.body.days[1]).toMatchObject({ cityId: 'alexandria', notes: 'Marina' });
      expect(res.body.transportCosts.map((cost: { id: string }) => cost.id)).toEqual([
        toAlexandria.toString(),
      ]);
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.transportCosts).toHaveLength(1);
    });

    it('does not read user text as an expression', async () => {
      const res = await editDay({ notes: '$days' });

      expect(res.status).toBe(200);
      expect(res.body.days[1].notes).toBe('$days');
    });

    it('validates the city like adding a day does', async () => {
      expectFieldError(await editDay({ cityId: 'atlantis' }), 'cityId');
      expectFieldError(await editDay({ cityId: '' }), 'cityId');

      await patch(id, { countryIds: ['EG'] }, owner);
      expectFieldError(await editDay({ cityId: 'dubai' }), 'cityId');
    });

    it('limits notes to 2000 characters', async () => {
      expect((await editDay({ notes: 'n'.repeat(2000) })).status).toBe(200);
      expectFieldError(await editDay({ notes: 'n'.repeat(2001) }), 'notes');
    });

    it("refuses to remove a country while a day's city is in it (ITN-01)", async () => {
      await editDay({ cityId: 'dubai' });

      const res = await patch(id, { countryIds: ['EG'] }, owner);

      expectFieldError(res, 'countryIds');
      expect(res.body.details.countryIds[0]).toMatch(/^Day 2 is in AE;/);
      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.countryIds).toEqual(['EG', 'AE']);
      // Once that day moves back to Egypt, the country can go.
      await editDay({ cityId: 'alexandria' });
      expect((await patch(id, { countryIds: ['EG'] }, owner)).status).toBe(200);
    });

    it('rejects an empty update', async () => {
      expectFieldError(await editDay({}), 'body');
    });

    it('returns 404 for an unknown or malformed day id', async () => {
      expect((await editDay({ notes: 'x' }, owner, new Types.ObjectId().toString())).status).toBe(404);
      expect((await editDay({ notes: 'x' }, owner, 'not-an-id')).status).toBe(404);
    });

    it("returns 404 for someone else's itinerary and changes nothing", async () => {
      const other = await signIn('other@example.com');

      expect((await editDay({ notes: 'Hijacked' }, other)).status).toBe(404);

      const stored = await itineraries().findOne({ _id: new Types.ObjectId(id) });
      expect(stored?.days[1].notes ?? null).toBeNull();
    });
  });

  describe('DELETE /api/itineraries/:id/days/:dayId', () => {
    let id: string;
    let dayIds: string[];
    const deleteDay = (dayId: string, cookie = owner, itineraryId = id) =>
      http().delete(`/api/itineraries/${itineraryId}/days/${dayId}`).set('Cookie', cookie);
    const stored = () => itineraries().findOne({ _id: new Types.ObjectId(id) });

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      await setDays(id, ['cairo', 'alexandria', 'dubai']);
      dayIds = ((await stored())?.days ?? []).map((day: { _id: Types.ObjectId }) =>
        day._id.toString(),
      );
    });

    it('requires a session', async () => {
      expect((await http().delete(`/api/itineraries/${id}/days/${dayIds[0]}`)).status).toBe(401);
    });

    it('renumbers and re-dates the remaining days', async () => {
      const res = await deleteDay(dayIds[1]);

      expect(res.status).toBe(200);
      expect(
        res.body.days.map((day: { id: string; dayNumber: number; date: string; cityId: string }) => ({
          id: day.id,
          dayNumber: day.dayNumber,
          date: day.date,
          cityId: day.cityId,
        })),
      ).toEqual([
        { id: dayIds[0], dayNumber: 1, date: '2026-12-01', cityId: 'cairo' },
        { id: dayIds[2], dayNumber: 2, date: '2026-12-02', cityId: 'dubai' },
      ]);
      expect(res.body.cityGroups).toEqual([
        { cityId: 'cairo', fromDay: 1, toDay: 1, dayCount: 1, budgetSubtotals: [] },
        { cityId: 'dubai', fromDay: 2, toDay: 2, dayCount: 1, budgetSubtotals: [] },
      ]);
      expect((await stored())?.days).toHaveLength(2);
    });

    it('can delete every day', async () => {
      for (const dayId of dayIds) {
        expect((await deleteDay(dayId)).status).toBe(200);
      }

      expect((await stored())?.days).toEqual([]);
    });

    it("removes the day's budget entries with it", async () => {
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            'days.1.budgetEntries': [
              { _id: new Types.ObjectId(), category: 'FOOD', amountMinor: 5000, currency: 'EGP' },
            ],
          },
        },
      );

      const res = await deleteDay(dayIds[1]);

      expect(res.status).toBe(200);
      expect(res.body.days.flatMap((day: { budgetEntries: unknown[] }) => day.budgetEntries)).toEqual([]);
    });

    it('removes transport costs to a city that no longer has a day', async () => {
      const toDubai = new Types.ObjectId();
      const toAlexandria = new Types.ObjectId();
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            transportCosts: [
              { _id: toDubai, fromCityId: 'cairo', toCityId: 'dubai', mode: 'FLIGHT', amountMinor: 18000, currency: 'USD' },
              { _id: toAlexandria, fromCityId: 'cairo', toCityId: 'alexandria', mode: 'TRAIN', amountMinor: 900, currency: 'EGP' },
            ],
          },
        },
      );

      const res = await deleteDay(dayIds[2]);

      expect(res.status).toBe(200);
      expect(res.body.transportCosts.map((cost: { id: string }) => cost.id)).toEqual([
        toAlexandria.toString(),
      ]);
      expect((await stored())?.transportCosts).toHaveLength(1);
    });

    it('returns 404 when the day was already deleted', async () => {
      expect((await deleteDay(dayIds[0])).status).toBe(200);

      const again = await deleteDay(dayIds[0]);

      expect(again.status).toBe(404);
      expect(again.body.message).toBe('Day not found');
    });

    it('returns 404 for an unknown or malformed day id', async () => {
      expect((await deleteDay(new Types.ObjectId().toString())).status).toBe(404);
      expect((await deleteDay('not-an-id')).status).toBe(404);
      expect((await stored())?.days).toHaveLength(3);
    });

    it('returns 404 for an unknown itinerary', async () => {
      expect((await deleteDay(dayIds[0], owner, new Types.ObjectId().toString())).status).toBe(404);
    });

    it("returns 404 for someone else's itinerary and changes nothing", async () => {
      const other = await signIn('other@example.com');

      expect((await deleteDay(dayIds[0], other)).status).toBe(404);
      expect((await stored())?.days).toHaveLength(3);
    });

    it('moves the itinerary to the top of the list', async () => {
      const newer = (await create({ ...VALID, title: 'Newer' }, owner)).body.id;
      await setUpdatedAt(id, '2026-01-01T00:00:00.000Z');
      await setUpdatedAt(newer, '2026-01-02T00:00:00.000Z');

      await deleteDay(dayIds[0]);
      const res = await http().get('/api/itineraries').set('Cookie', owner);

      expect(res.body.items[0].id).toBe(id);
    });
  });

  describe('PATCH /api/itineraries/:id/days/reorder', () => {
    let id: string;
    let cairo: string;
    let alexandria: string;
    let dubai: string;
    const reorder = (body: object, cookie = owner, itineraryId = id) =>
      http().patch(`/api/itineraries/${itineraryId}/days/reorder`).set('Cookie', cookie).send(body);
    const stored = () => itineraries().findOne({ _id: new Types.ObjectId(id) });
    const order = (res: request.Response) =>
      res.body.days.map((day: { id: string; dayNumber: number; date: string; cityId: string }) => ({
        id: day.id,
        dayNumber: day.dayNumber,
        date: day.date,
        cityId: day.cityId,
      }));

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      await setDays(id, ['cairo', 'alexandria', 'dubai']);
      [cairo, alexandria, dubai] = ((await stored())?.days ?? []).map(
        (day: { _id: Types.ObjectId }) => day._id.toString(),
      );
    });

    it('requires a session', async () => {
      const res = await http()
        .patch(`/api/itineraries/${id}/days/reorder`)
        .send({ dayIds: [dubai, cairo, alexandria] });
      expect(res.status).toBe(401);
    });

    it('moves a day to a new position and renumbers, re-dates and regroups', async () => {
      const res = await reorder({ dayIds: [dubai, cairo, alexandria] });

      expect(res.status).toBe(200);
      expect(order(res)).toEqual([
        { id: dubai, dayNumber: 1, date: '2026-12-01', cityId: 'dubai' },
        { id: cairo, dayNumber: 2, date: '2026-12-02', cityId: 'cairo' },
        { id: alexandria, dayNumber: 3, date: '2026-12-03', cityId: 'alexandria' },
      ]);
      expect(res.body.cityGroups).toEqual([
        { cityId: 'dubai', fromDay: 1, toDay: 1, dayCount: 1, budgetSubtotals: [] },
        { cityId: 'cairo', fromDay: 2, toDay: 2, dayCount: 1, budgetSubtotals: [] },
        { cityId: 'alexandria', fromDay: 3, toDay: 3, dayCount: 1, budgetSubtotals: [] },
      ]);
      const ids = (await stored())?.days.map((day: { _id: Types.ObjectId }) => day._id.toString());
      expect(ids).toEqual([dubai, cairo, alexandria]);
    });

    it('can move it back to restore the original order', async () => {
      await reorder({ dayIds: [dubai, cairo, alexandria] });

      const res = await reorder({ dayIds: [cairo, alexandria, dubai] });

      expect(order(res).map((day: { id: string }) => day.id)).toEqual([cairo, alexandria, dubai]);
    });

    it('keeps each day\'s notes, activities and budget entries with it', async () => {
      const budgetId = new Types.ObjectId();
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            'days.2.notes': 'Skyline evening',
            'days.2.budgetEntries': [
              { _id: budgetId, category: 'ACTIVITY', amountMinor: 18000, currency: 'AED' },
            ],
          },
        },
      );

      const res = await reorder({ dayIds: [dubai, cairo, alexandria] });

      expect(res.body.days[0]).toMatchObject({ id: dubai, notes: 'Skyline evening' });
      expect(res.body.days[0].budgetEntries).toEqual([
        expect.objectContaining({ id: budgetId.toString(), amountMinor: 18000 }),
      ]);
    });

    it("rejects a list that isn't exactly the itinerary's days", async () => {
      const unknown = new Types.ObjectId().toString();

      expectFieldError(await reorder({ dayIds: [dubai, cairo] }), 'dayIds');
      expectFieldError(await reorder({ dayIds: [dubai, cairo, alexandria, unknown] }), 'dayIds');
      expectFieldError(await reorder({ dayIds: [dubai, cairo, unknown] }), 'dayIds');
      expectFieldError(await reorder({ dayIds: [dubai, dubai, cairo] }), 'dayIds');

      const ids = (await stored())?.days.map((day: { _id: Types.ObjectId }) => day._id.toString());
      expect(ids).toEqual([cairo, alexandria, dubai]);
    });

    it('rejects a missing, empty or malformed list', async () => {
      expectFieldError(await reorder({}), 'dayIds');
      expectFieldError(await reorder({ dayIds: [] }), 'dayIds');
      expectFieldError(await reorder({ dayIds: 'not-a-list' }), 'dayIds');
      expectFieldError(await reorder({ dayIds: [dubai, 'not-an-id', alexandria] }), 'dayIds');
    });

    it('rejects a list longer than the 60-day limit', async () => {
      const tooMany = Array.from({ length: 61 }, () => new Types.ObjectId().toString());
      expectFieldError(await reorder({ dayIds: tooMany }), 'dayIds');
    });

    it("returns 404 for someone else's itinerary and changes nothing", async () => {
      const other = await signIn('other@example.com');

      expect((await reorder({ dayIds: [dubai, cairo, alexandria] }, other)).status).toBe(404);

      const ids = (await stored())?.days.map((day: { _id: Types.ObjectId }) => day._id.toString());
      expect(ids).toEqual([cairo, alexandria, dubai]);
    });

    it('returns 404 for an unknown or malformed itinerary id', async () => {
      const body = { dayIds: [dubai, cairo, alexandria] };
      expect((await reorder(body, owner, new Types.ObjectId().toString())).status).toBe(404);
      expect((await reorder(body, owner, 'not-an-id')).status).toBe(404);
    });

    it('moves the itinerary to the top of the list', async () => {
      const newer = (await create({ ...VALID, title: 'Newer' }, owner)).body.id;
      await setUpdatedAt(id, '2026-01-01T00:00:00.000Z');
      await setUpdatedAt(newer, '2026-01-02T00:00:00.000Z');

      await reorder({ dayIds: [dubai, cairo, alexandria] });
      const res = await http().get('/api/itineraries').set('Cookie', owner);

      expect(res.body.items[0].id).toBe(id);
    });

    it('still lets a single day be edited (the reorder route does not shadow it)', async () => {
      const res = await http()
        .patch(`/api/itineraries/${id}/days/${alexandria}`)
        .set('Cookie', owner)
        .send({ notes: 'Library' });

      expect(res.status).toBe(200);
      expect(res.body.days[1]).toMatchObject({ id: alexandria, notes: 'Library' });
    });
  });

  describe('City groups (ITN-09)', () => {
    let id: string;
    const getOne = () => http().get(`/api/itineraries/${id}`).set('Cookie', owner);
    const entry = (category: string, amountMinor: number, currency: string) => ({
      _id: new Types.ObjectId(),
      category,
      amountMinor,
      currency,
    });

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      // Budget entries and transport costs are written directly: ITN-14/16 are not built yet.
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            days: [
              { _id: new Types.ObjectId(), cityId: 'cairo', activities: [], budgetEntries: [entry('FOOD', 30000, 'EGP')] },
              {
                _id: new Types.ObjectId(),
                cityId: 'cairo',
                activities: [],
                budgetEntries: [entry('LOCAL_TRANSPORT', 50000, 'EGP'), entry('ACTIVITY', 2000, 'USD')],
              },
              { _id: new Types.ObjectId(), cityId: 'dubai', activities: [], budgetEntries: [entry('ACTIVITY', 18000, 'AED')] },
            ],
            transportCosts: [
              { _id: new Types.ObjectId(), fromCityId: 'cairo', toCityId: 'dubai', mode: 'FLIGHT', amountMinor: 18000, currency: 'USD' },
            ],
          },
        },
      );
    });

    it('shows each group with its day count and per-currency budget subtotal', async () => {
      const res = await getOne();

      expect(res.status).toBe(200);
      expect(res.body.cityGroups).toEqual([
        {
          cityId: 'cairo',
          fromDay: 1,
          toDay: 2,
          dayCount: 2,
          budgetSubtotals: [
            { currency: 'EGP', amountMinor: 80000 },
            { currency: 'USD', amountMinor: 2000 },
          ],
        },
        {
          cityId: 'dubai',
          fromDay: 3,
          toDay: 3,
          dayCount: 1,
          budgetSubtotals: [{ currency: 'AED', amountMinor: 18000 }],
        },
      ]);
    });

    it('splits and recalculates groups when days are reordered', async () => {
      const dayIds = (await getOne()).body.days.map((day: { id: string }) => day.id);

      const res = await http()
        .patch(`/api/itineraries/${id}/days/reorder`)
        .set('Cookie', owner)
        .send({ dayIds: [dayIds[0], dayIds[2], dayIds[1]] });

      expect(res.status).toBe(200);
      expect(res.body.cityGroups).toEqual([
        { cityId: 'cairo', fromDay: 1, toDay: 1, dayCount: 1, budgetSubtotals: [{ currency: 'EGP', amountMinor: 30000 }] },
        { cityId: 'dubai', fromDay: 2, toDay: 2, dayCount: 1, budgetSubtotals: [{ currency: 'AED', amountMinor: 18000 }] },
        {
          cityId: 'cairo',
          fromDay: 3,
          toDay: 3,
          dayCount: 1,
          budgetSubtotals: [
            { currency: 'EGP', amountMinor: 50000 },
            { currency: 'USD', amountMinor: 2000 },
          ],
        },
      ]);
    });

    it('recalculates a group when one of its days is deleted', async () => {
      const dayIds = (await getOne()).body.days.map((day: { id: string }) => day.id);

      const res = await http()
        .delete(`/api/itineraries/${id}/days/${dayIds[0]}`)
        .set('Cookie', owner);

      expect(res.body.cityGroups[0]).toEqual({
        cityId: 'cairo',
        fromDay: 1,
        toDay: 1,
        dayCount: 1,
        budgetSubtotals: [
          { currency: 'EGP', amountMinor: 50000 },
          { currency: 'USD', amountMinor: 2000 },
        ],
      });
    });

    it('requires every day to have a city', async () => {
      const add = (body: object) =>
        http().post(`/api/itineraries/${id}/days`).set('Cookie', owner).send(body);
      expectFieldError(await add({ notes: 'No city' }), 'cityId');
      expectFieldError(await add({ cityId: null }), 'cityId');

      const dayId = (await getOne()).body.days[0].id;
      const edit = await http()
        .patch(`/api/itineraries/${id}/days/${dayId}`)
        .set('Cookie', owner)
        .send({ cityId: '' });
      expectFieldError(edit, 'cityId');
      expect((await getOne()).body.days).toHaveLength(3);
    });
  });

  describe('Activities (ITN-10)', () => {
    let id: string;
    let dayId: string;
    const addActivity = (body: object, cookie = owner, targetDay = dayId, itineraryId = id) =>
      http()
        .post(`/api/itineraries/${itineraryId}/days/${targetDay}/activities`)
        .set('Cookie', cookie)
        .send(body);
    const editActivity = (activityId: string, body: object, cookie = owner) =>
      http().patch(`/api/activities/${activityId}`).set('Cookie', cookie).send(body);
    const deleteActivity = (activityId: string, cookie = owner) =>
      http().delete(`/api/activities/${activityId}`).set('Cookie', cookie);
    const stored = () => itineraries().findOne({ _id: new Types.ObjectId(id) });
    const GIZA = {
      title: 'Giza Pyramids',
      description: 'Guided tour',
      startTime: '09:00',
      cost: { amountMinor: 70000, currency: 'EGP' },
    };

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      await setDays(id, ['cairo', 'dubai']);
      dayId = (await stored())!.days[0]._id.toString();
    });

    describe('POST /api/itineraries/:id/days/:dayId/activities', () => {
      it('requires a session', async () => {
        const res = await http()
          .post(`/api/itineraries/${id}/days/${dayId}/activities`)
          .send({ title: 'x' });
        expect(res.status).toBe(401);
      });

      it('adds an activity with name, description, time and cost', async () => {
        const res = await addActivity(GIZA);

        expect(res.status).toBe(201);
        expect(res.body.days[0].activities).toEqual([
          {
            id: expect.any(String),
            title: 'Giza Pyramids',
            description: 'Guided tour',
            attractionId: null,
            startTime: '09:00',
            cost: { amountMinor: 70000, currency: 'EGP' },
            images: [],
          },
        ]);
        expect(res.body.days[1].activities).toEqual([]);
      });

      it('makes time and cost optional', async () => {
        const res = await addActivity({ title: 'Khan el-Khalili walk' });

        expect(res.status).toBe(201);
        expect(res.body.days[0].activities[0]).toMatchObject({
          title: 'Khan el-Khalili walk',
          description: null,
          startTime: null,
          cost: null,
        });
      });

      it('adds activities in order', async () => {
        await addActivity({ title: 'First' });
        const res = await addActivity({ title: 'Second' });

        expect(res.body.days[0].activities.map((a: { title: string }) => a.title)).toEqual([
          'First',
          'Second',
        ]);
      });

      it('validates the fields', async () => {
        expectFieldError(await addActivity({}), 'title');
        expectFieldError(await addActivity({ title: '   ' }), 'title');
        expectFieldError(await addActivity({ title: 'x', startTime: '25:00' }), 'startTime');
        expectFieldError(await addActivity({ title: 'x', startTime: '9am' }), 'startTime');
        expect(
          (await addActivity({ title: 'x', cost: { amountMinor: -1, currency: 'EGP' } })).status,
        ).toBe(400);
        expect(
          (await addActivity({ title: 'x', cost: { amountMinor: 10.5, currency: 'EGP' } })).status,
        ).toBe(400);
        expect(
          (await addActivity({ title: 'x', cost: { amountMinor: 100, currency: 'pounds' } })).status,
        ).toBe(400);
        expect((await addActivity({ title: 'x', cost: 100 })).status).toBe(400);
        expect((await addActivity({ title: 'x', attractionId: 'att-1' })).status).toBe(400);
        expect((await stored())!.days[0].activities).toEqual([]);
      });

      it('bounds the text and the cost, and only takes supported currencies', async () => {
        expectFieldError(await addActivity({ title: 'x'.repeat(101) }), 'title');
        expectFieldError(
          await addActivity({ title: 'x', description: 'x'.repeat(2001) }),
          'description',
        );
        expectFieldError(
          await addActivity({ title: 'x', cost: { amountMinor: 1_000_000_000_001, currency: 'EGP' } }),
          'cost.amountMinor',
        );
        // A well-formed code that no country uses and that is not the booking currency.
        expectFieldError(
          await addActivity({ title: 'x', cost: { amountMinor: 100, currency: 'ZZZ' } }),
          'cost.currency',
        );
        expect((await stored())!.days[0].activities).toEqual([]);

        const atLimits = await addActivity({
          title: 'x'.repeat(100),
          description: 'x'.repeat(2000),
          cost: { amountMinor: 1_000_000_000_000, currency: 'EGP' },
        });
        expect(atLimits.status).toBe(201);
      });

      it('allows at most 30 activities per day', async () => {
        await itineraries().updateOne(
          { _id: new Types.ObjectId(id) },
          {
            $set: {
              'days.0.activities': Array.from({ length: 29 }, (_, n) => ({
                _id: new Types.ObjectId(),
                title: `Activity ${n + 1}`,
                images: [],
              })),
            },
          },
        );

        expect((await addActivity({ title: 'Thirtieth' })).status).toBe(201);
        expectFieldError(await addActivity({ title: 'Thirty-first' }), 'activities');
        expect((await stored())!.days[0].activities).toHaveLength(30);
      });

      it('returns 404 for an unknown or malformed day, or an unknown itinerary', async () => {
        expect((await addActivity({ title: 'x' }, owner, new Types.ObjectId().toString())).status).toBe(404);
        expect((await addActivity({ title: 'x' }, owner, 'not-a-day')).status).toBe(404);
        expect(
          (await addActivity({ title: 'x' }, owner, dayId, new Types.ObjectId().toString())).status,
        ).toBe(404);
      });

      it("returns 404 for someone else's itinerary and adds nothing", async () => {
        const other = await signIn('other@example.com');

        expect((await addActivity({ title: 'x' }, other)).status).toBe(404);
        expect((await stored())!.days[0].activities).toEqual([]);
      });

      it("counts the cost in the city group's budget subtotal", async () => {
        await addActivity(GIZA);
        const res = await addActivity({ title: 'Show', cost: { amountMinor: 1500, currency: 'USD' } });

        expect(res.body.cityGroups[0].budgetSubtotals).toEqual([
          { currency: 'EGP', amountMinor: 70000 },
          { currency: 'USD', amountMinor: 1500 },
        ]);
      });
    });

    describe('PATCH /api/activities/:id', () => {
      let activityId: string;

      beforeEach(async () => {
        activityId = (await addActivity(GIZA)).body.days[0].activities[0].id;
      });

      it('requires a session', async () => {
        expect((await http().patch(`/api/activities/${activityId}`).send({ title: 'x' })).status).toBe(401);
      });

      it('changes only the supplied fields', async () => {
        const res = await editActivity(activityId, { title: 'Pyramids at sunrise', startTime: '06:00' });

        expect(res.status).toBe(200);
        expect(res.body.days[0].activities[0]).toMatchObject({
          id: activityId,
          title: 'Pyramids at sunrise',
          description: 'Guided tour',
          startTime: '06:00',
          cost: { amountMinor: 70000, currency: 'EGP' },
        });
      });

      it('changes the cost', async () => {
        const res = await editActivity(activityId, { cost: { amountMinor: 50, currency: 'USD' } });

        expect(res.body.days[0].activities[0].cost).toEqual({ amountMinor: 50, currency: 'USD' });
        expect(res.body.cityGroups[0].budgetSubtotals).toEqual([{ currency: 'USD', amountMinor: 50 }]);
      });

      it('clears description, time and cost', async () => {
        const res = await editActivity(activityId, { description: '', startTime: null, cost: null });

        expect(res.status).toBe(200);
        expect(res.body.days[0].activities[0]).toMatchObject({
          title: 'Giza Pyramids',
          description: null,
          startTime: null,
          cost: null,
        });
        expect(res.body.cityGroups[0].budgetSubtotals).toEqual([]);
      });

      it('validates the fields and rejects an empty update', async () => {
        expectFieldError(await editActivity(activityId, {}), 'body');
        expectFieldError(await editActivity(activityId, { title: '' }), 'title');
        expectFieldError(await editActivity(activityId, { title: null }), 'title');
        expectFieldError(await editActivity(activityId, { startTime: '7:5' }), 'startTime');
        expect(
          (await editActivity(activityId, { cost: { amountMinor: 1, currency: 'egp' } })).status,
        ).toBe(400);
        expectFieldError(await editActivity(activityId, { title: 'x'.repeat(101) }), 'title');
        expectFieldError(
          await editActivity(activityId, { description: 'x'.repeat(2001) }),
          'description',
        );
        expectFieldError(
          await editActivity(activityId, { cost: { amountMinor: 1, currency: 'ZZZ' } }),
          'cost.currency',
        );
      });

      it('edits the right activity when the itinerary has several', async () => {
        const res = await http()
          .post(`/api/itineraries/${id}/days/${(await stored())!.days[1]._id}/activities`)
          .set('Cookie', owner)
          .send({ title: 'Burj Khalifa' });
        const otherId = res.body.days[1].activities[0].id;

        const edited = await editActivity(otherId, { startTime: '18:00' });

        expect(edited.body.days[1].activities[0]).toMatchObject({ title: 'Burj Khalifa', startTime: '18:00' });
        expect(edited.body.days[0].activities[0]).toMatchObject({ title: 'Giza Pyramids', startTime: '09:00' });
      });

      it("returns 404 for an unknown, malformed or someone else's activity", async () => {
        const other = await signIn('other@example.com');

        expect((await editActivity(new Types.ObjectId().toString(), { title: 'x' })).status).toBe(404);
        expect((await editActivity('not-an-id', { title: 'x' })).status).toBe(404);
        const res = await editActivity(activityId, { title: 'Hijacked' }, other);
        expect(res.status).toBe(404);
        expect(res.body.message).toBe('Activity not found');
        expect((await stored())!.days[0].activities[0].title).toBe('Giza Pyramids');
      });
    });

    describe('DELETE /api/activities/:id', () => {
      let activityId: string;

      beforeEach(async () => {
        activityId = (await addActivity(GIZA)).body.days[0].activities[0].id;
        await addActivity({ title: 'Walk' });
      });

      it('requires a session', async () => {
        expect((await http().delete(`/api/activities/${activityId}`)).status).toBe(401);
      });

      it('deletes the activity and keeps the others', async () => {
        const res = await deleteActivity(activityId);

        expect(res.status).toBe(200);
        expect(res.body.days[0].activities.map((a: { title: string }) => a.title)).toEqual(['Walk']);
        expect(res.body.cityGroups[0].budgetSubtotals).toEqual([]);
        expect((await deleteActivity(activityId)).status).toBe(404);
      });

      it("returns 404 for an unknown, malformed or someone else's activity", async () => {
        const other = await signIn('other@example.com');

        expect((await deleteActivity(new Types.ObjectId().toString())).status).toBe(404);
        expect((await deleteActivity('not-an-id')).status).toBe(404);
        expect((await deleteActivity(activityId, other)).status).toBe(404);
        expect((await stored())!.days[0].activities).toHaveLength(2);
      });
    });
  });

  describe('Activity images (ITN-12, GEN-08)', () => {
    const PNG = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.alloc(32, 1),
    ]);
    const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 2)]);
    const NOT_AN_IMAGE = Buffer.from('<html><script>alert(1)</script></html>');

    let id: string;
    let activityId: string;
    const upload = (buffer: Buffer, filename = 'photo.png', cookie = owner, target = activityId) =>
      http().post(`/api/activities/${target}/images`).set('Cookie', cookie).attach('file', buffer, filename);
    const removeImage = (imageId: string, cookie = owner, target = activityId) =>
      http().delete(`/api/activities/${target}/images/${imageId}`).set('Cookie', cookie);
    const storedFiles = () => readdir(uploadDir);
    const imagesOf = (res: request.Response) => res.body.days[0].activities[0].images;

    beforeEach(async () => {
      for (const file of await storedFiles()) {
        await rm(join(uploadDir, file), { force: true });
      }
      id = (await create(VALID, owner)).body.id;
      await setDays(id, ['cairo', 'dubai']);
      const dayId = (await itineraries().findOne({ _id: new Types.ObjectId(id) }))!.days[0]._id;
      const res = await http()
        .post(`/api/itineraries/${id}/days/${dayId}/activities`)
        .set('Cookie', owner)
        .send({ title: 'Giza Pyramids' });
      activityId = res.body.days[0].activities[0].id;
    });

    describe('POST /api/activities/:id/images', () => {
      it('requires a session', async () => {
        const res = await http().post(`/api/activities/${activityId}/images`).attach('file', PNG, 'a.png');
        expect(res.status).toBe(401);
        expect(await storedFiles()).toEqual([]);
      });

      it('stores a PNG or JPG on the server and serves it by URL', async () => {
        const res = await upload(PNG);

        expect(res.status).toBe(201);
        expect(imagesOf(res)).toEqual([
          {
            id: expect.any(String),
            url: expect.stringMatching(/^\/uploads\/[0-9a-f-]+\.png$/),
            mimeType: 'image/png',
            sizeBytes: PNG.length,
            uploadedAt: expect.any(String),
          },
        ]);
        expect(JSON.stringify(res.body)).not.toContain('storageKey');

        const served = await http()
          .get(imagesOf(res)[0].url)
          .buffer(true)
          .parse((r, done) => {
            const chunks: Buffer[] = [];
            r.on('data', (chunk: Buffer) => chunks.push(chunk));
            r.on('end', () => done(null, Buffer.concat(chunks)));
          });
        expect(served.status).toBe(200);
        expect(served.body).toEqual(PNG);

        const jpeg = await upload(JPEG, 'photo.jpg');
        expect(jpeg.status).toBe(201);
        expect(imagesOf(jpeg)[1].mimeType).toBe('image/jpeg');
        expect(await storedFiles()).toHaveLength(2);
      });

      it('allows at most 5 images per activity', async () => {
        for (let n = 0; n < 5; n++) {
          expect((await upload(PNG)).status).toBe(201);
        }

        const sixth = await upload(PNG);

        expect(sixth.status).toBe(400);
        expect(sixth.body.code).toBe('IMAGE_LIMIT_REACHED');
        expect(await storedFiles()).toHaveLength(5);
      });

      it('rejects files that are not JPG or PNG, whatever their name says', async () => {
        const res = await upload(NOT_AN_IMAGE, 'fake.png');

        expectFieldError(res, 'file');
        expect(await storedFiles()).toEqual([]);
      });

      it('rejects images over 5 MB', async () => {
        const res = await upload(Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]));

        expect(res.status).toBe(413);
        expect(res.body.code).toBe('FILE_TOO_LARGE');
        expect(await storedFiles()).toEqual([]);
      });

      it('requires a file', async () => {
        const res = await http()
          .post(`/api/activities/${activityId}/images`)
          .set('Cookie', owner)
          .field('note', 'no file');

        expect(res.status).toBe(400);
        expect(await storedFiles()).toEqual([]);
      });

      it("returns 404 for an unknown, malformed or someone else's activity and stores nothing", async () => {
        const other = await signIn('other@example.com');

        expect((await upload(PNG, 'a.png', owner, new Types.ObjectId().toString())).status).toBe(404);
        expect((await upload(PNG, 'a.png', owner, 'not-an-id')).status).toBe(404);
        expect((await upload(PNG, 'a.png', other)).status).toBe(404);
        expect(await storedFiles()).toEqual([]);
      });
    });

    describe('DELETE /api/activities/:id/images/:imageId', () => {
      it('removes the image and deletes its file', async () => {
        await upload(PNG);
        const [first, second] = imagesOf(await upload(JPEG, 'b.jpg'));

        const res = await removeImage(first.id);

        expect(res.status).toBe(200);
        expect(imagesOf(res).map((image: { id: string }) => image.id)).toEqual([second.id]);
        expect(await storedFiles()).toEqual([second.url.replace('/uploads/', '')]);
        expect((await http().get(first.url)).status).toBe(404);
        expect((await removeImage(first.id)).status).toBe(404);
      });

      it('frees a slot under the 5-image limit', async () => {
        let last: request.Response | undefined;
        for (let n = 0; n < 5; n++) last = await upload(PNG);
        await removeImage(imagesOf(last!)[0].id);

        expect((await upload(PNG)).status).toBe(201);
      });

      it("returns 404 for an unknown image, another activity's image or someone else's activity", async () => {
        const imageId = imagesOf(await upload(PNG))[0].id;
        const other = await signIn('other@example.com');
        const dayId = (await itineraries().findOne({ _id: new Types.ObjectId(id) }))!.days[1]._id;
        const otherActivity = (
          await http()
            .post(`/api/itineraries/${id}/days/${dayId}/activities`)
            .set('Cookie', owner)
            .send({ title: 'Burj Khalifa' })
        ).body.days[1].activities[0].id;

        expect((await removeImage(new Types.ObjectId().toString())).status).toBe(404);
        expect((await removeImage('not-an-id')).status).toBe(404);
        expect((await removeImage(imageId, owner, otherActivity)).status).toBe(404);
        expect((await removeImage(imageId, other)).status).toBe(404);
        expect(await storedFiles()).toHaveLength(1);
      });
    });

    describe('deleting what holds images', () => {
      beforeEach(async () => {
        await upload(PNG);
        await upload(JPEG, 'b.jpg');
      });

      it("deletes an activity's image files with the activity", async () => {
        expect((await http().delete(`/api/activities/${activityId}`).set('Cookie', owner)).status).toBe(200);
        expect(await storedFiles()).toEqual([]);
      });

      it("deletes a day's image files with the day", async () => {
        const dayId = (await itineraries().findOne({ _id: new Types.ObjectId(id) }))!.days[0]._id;

        expect(
          (await http().delete(`/api/itineraries/${id}/days/${dayId}`).set('Cookie', owner)).status,
        ).toBe(200);
        expect(await storedFiles()).toEqual([]);
      });

      it("deletes an itinerary's image files with the itinerary", async () => {
        expect((await remove(id, owner)).status).toBe(204);
        expect(await storedFiles()).toEqual([]);
      });

      it('keeps the files when someone else tries to delete', async () => {
        const other = await signIn('other@example.com');

        expect((await http().delete(`/api/activities/${activityId}`).set('Cookie', other)).status).toBe(404);
        expect((await remove(id, other)).status).toBe(404);
        expect(await storedFiles()).toHaveLength(2);
      });
    });
  });

  describe('Transport costs (ITN-16)', () => {
    let id: string;
    let cairoDay: string;
    let dubaiDay: string;

    const addCost = (body: object, cookie = owner, itineraryId = id) =>
      http()
        .post(`/api/itineraries/${itineraryId}/transport-costs`)
        .set('Cookie', cookie)
        .send(body);
    const editCost = (costId: string, body: object, cookie = owner) =>
      http().patch(`/api/transport-costs/${costId}`).set('Cookie', cookie).send(body);
    const deleteCost = (costId: string, cookie = owner) =>
      http().delete(`/api/transport-costs/${costId}`).set('Cookie', cookie);
    const valid = () => ({
      fromCityId: 'cairo',
      toCityId: 'dubai',
      dayId: dubaiDay,
      mode: 'FLIGHT',
      description: '  Morning flight  ',
      amountMinor: 18000,
      currency: 'usd',
    });
    const detail = async () =>
      (await http().get(`/api/itineraries/${id}`).set('Cookie', owner)).body;

    beforeEach(async () => {
      id = (await create(VALID, owner)).body.id;
      const addDay = (cityId: string) =>
        http().post(`/api/itineraries/${id}/days`).set('Cookie', owner).send({ cityId });
      await addDay('cairo');
      await addDay('cairo');
      const res = await addDay('dubai');
      cairoDay = res.body.days[0].id;
      dubaiDay = res.body.days[2].id;
    });

    it('requires a session for every route', async () => {
      const someId = new Types.ObjectId().toString();
      expect((await http().post(`/api/itineraries/${id}/transport-costs`).send(valid())).status).toBe(401);
      expect((await http().patch(`/api/transport-costs/${someId}`).send({ amountMinor: 1 })).status).toBe(401);
      expect((await http().delete(`/api/transport-costs/${someId}`)).status).toBe(401);
    });

    it('adds a cost with mode, cities, amount, currency and day, shown on the itinerary', async () => {
      const res = await addCost(valid());

      expect(res.status).toBe(201);
      expect(res.body.transportCosts).toEqual([
        {
          id: expect.any(String),
          fromCityId: 'cairo',
          toCityId: 'dubai',
          dayId: dubaiDay,
          mode: 'FLIGHT',
          description: 'Morning flight',
          amountMinor: 18000,
          currency: 'USD',
        },
      ]);
      expect((await detail()).transportCosts).toEqual(res.body.transportCosts);
    });

    it('accepts a cost without mode or description, and a zero amount', async () => {
      const { mode: _m, description: _d, ...minimal } = valid();
      const res = await addCost({ ...minimal, amountMinor: 0 });

      expect(res.status).toBe(201);
      expect(res.body.transportCosts[0]).toMatchObject({
        mode: null,
        description: null,
        amountMinor: 0,
      });
    });

    it.each([
      ['the same city twice', { toCityId: 'cairo' }, 'toCityId'],
      ['an unknown city', { toCityId: 'atlantis' }, 'toCityId'],
      ['a city with no day in the itinerary', { toCityId: 'alexandria' }, 'toCityId'],
      ['a day of another itinerary', { dayId: new Types.ObjectId().toString() }, 'dayId'],
      ['a malformed day id', { dayId: 'day-1' }, 'dayId'],
      ['a missing day', { dayId: undefined }, 'dayId'],
      ['an unknown mode', { mode: 'ROCKET' }, 'mode'],
      ['a negative amount', { amountMinor: -1 }, 'amountMinor'],
      ['a fractional amount', { amountMinor: 1.5 }, 'amountMinor'],
      ['an amount over the maximum', { amountMinor: 1_000_000_000_001 }, 'amountMinor'],
      ['a malformed currency', { currency: 'US' }, 'currency'],
      ['an unsupported currency (GEN-12)', { currency: 'ZZZ' }, 'currency'],
      ['a description over 500 characters', { description: 'd'.repeat(501) }, 'description'],
      ['an unknown field', { seats: 2 }, 'seats'],
    ])('rejects %s and adds nothing', async (_name, change, field) => {
      expectFieldError(await addCost({ ...valid(), ...change }), field);
      expect((await detail()).transportCosts).toEqual([]);
    });

    it("returns 404 for someone else's or an unknown itinerary and adds nothing", async () => {
      const intruder = await signIn('intruder@example.com');

      expect((await addCost(valid(), intruder)).status).toBe(404);
      expect((await addCost(valid(), owner, new Types.ObjectId().toString())).status).toBe(404);
      expect((await addCost(valid(), owner, 'not-an-id')).status).toBe(404);
      expect((await detail()).transportCosts).toEqual([]);
    });

    it('edits only the fields sent; an empty description clears it', async () => {
      const costId = (await addCost(valid())).body.transportCosts[0].id;

      const res = await editCost(costId, { amountMinor: 20000, description: '', mode: 'BUS' });

      expect(res.status).toBe(200);
      expect(res.body.transportCosts[0]).toEqual({
        id: costId,
        fromCityId: 'cairo',
        toCityId: 'dubai',
        dayId: dubaiDay,
        mode: 'BUS',
        description: null,
        amountMinor: 20000,
        currency: 'USD',
      });
    });

    it('moves a cost to another day and reverses its direction', async () => {
      const costId = (await addCost(valid())).body.transportCosts[0].id;

      const res = await editCost(costId, { dayId: cairoDay, fromCityId: 'dubai', toCityId: 'cairo' });

      expect(res.status).toBe(200);
      expect(res.body.transportCosts[0]).toMatchObject({
        dayId: cairoDay,
        fromCityId: 'dubai',
        toCityId: 'cairo',
      });
    });

    it('validates the edited cost as a whole and changes nothing on error', async () => {
      const costId = (await addCost(valid())).body.transportCosts[0].id;

      expectFieldError(await editCost(costId, { toCityId: 'cairo' }), 'toCityId');
      expectFieldError(await editCost(costId, { dayId: new Types.ObjectId().toString() }), 'dayId');
      expectFieldError(await editCost(costId, { currency: 'ZZZ' }), 'currency');
      expectFieldError(await editCost(costId, { amountMinor: -5 }), 'amountMinor');
      expectFieldError(await editCost(costId, {}), 'body');
      expect((await detail()).transportCosts[0]).toMatchObject({
        toCityId: 'dubai',
        amountMinor: 18000,
        currency: 'USD',
      });
    });

    it("returns 404 when editing or deleting someone else's or an unknown cost", async () => {
      const costId = (await addCost(valid())).body.transportCosts[0].id;
      const intruder = await signIn('intruder@example.com');

      expect((await editCost(costId, { amountMinor: 1 }, intruder)).status).toBe(404);
      expect((await deleteCost(costId, intruder)).status).toBe(404);
      expect((await editCost(new Types.ObjectId().toString(), { amountMinor: 1 })).status).toBe(404);
      expect((await deleteCost('not-an-id')).status).toBe(404);
      expect((await detail()).transportCosts).toHaveLength(1);
    });

    it('deletes a cost (204); deleting it again is 404', async () => {
      const costId = (await addCost(valid())).body.transportCosts[0].id;

      expect((await deleteCost(costId)).status).toBe(204);
      expect((await detail()).transportCosts).toEqual([]);
      expect((await deleteCost(costId)).status).toBe(404);
    });

    it("removes a cost when its day is deleted, keeping the other day's costs", async () => {
      // A second Cairo -> Dubai trip on the first Cairo day; both cities keep their days.
      await addCost({ ...valid(), dayId: cairoDay, description: 'On day 1' });
      await addCost({ ...valid(), dayId: dubaiDay, description: 'On day 3' });
      const secondCairoDay = (await detail()).days[1].id;

      const res = await http()
        .delete(`/api/itineraries/${id}/days/${cairoDay}`)
        .set('Cookie', owner);

      expect(res.status).toBe(200);
      expect(res.body.days.map((d: { id: string }) => d.id)).toEqual([secondCairoDay, dubaiDay]);
      expect(res.body.transportCosts.map((c: { description: string }) => c.description)).toEqual([
        'On day 3',
      ]);
    });

    it("keeps a cost's day when days are reordered (the day id stays the same)", async () => {
      await addCost(valid());
      const days = (await detail()).days.map((d: { id: string }) => d.id);

      const res = await http()
        .patch(`/api/itineraries/${id}/days/reorder`)
        .set('Cookie', owner)
        .send({ dayIds: [...days].reverse() });

      expect(res.status).toBe(200);
      expect(res.body.transportCosts[0].dayId).toBe(dubaiDay);
    });
  });
});
