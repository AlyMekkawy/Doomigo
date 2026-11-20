// Black-box tests for the public itinerary view, cloning and search filters (ITN-21).
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MAX_BUDGET_ENTRIES_PER_DAY } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const VALID = {
  title: 'Cairo trip',
  countryIds: ['EG'],
  startDate: '2026-12-01',
};
const IMAGE_KEY = '123e4567-e89b-42d3-a456-426614174000.png';
const IMAGE_BYTES = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]);

interface Signed {
  userId: Types.ObjectId;
  cookie: string;
}

describe('Public itineraries ITN-21 (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let uploadDir: string;

  const http = () => request(testApp.app.getHttpServer());
  const itineraries = () => connection.collection('itineraries');
  const stored = (id: string) =>
    itineraries().findOne({ _id: new Types.ObjectId(id) });

  const signIn = async (email: string, name: string): Promise<Signed> => {
    const userId = await insertUser(connection, {
      email,
      password: PASSWORD,
      name,
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return { userId, cookie: cookieHeader(res) };
  };

  const create = async (cookie: string, body: object = VALID) => {
    const res = await http()
      .post('/api/itineraries')
      .set('Cookie', cookie)
      .send(body);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const publish = async (id: string, cookie: string) => {
    const res = await http()
      .patch(`/api/itineraries/${id}`)
      .set('Cookie', cookie)
      .send({ visibility: 'PUBLIC' });
    expect(res.status).toBe(200);
  };
  const view = (id: string) => http().get(`/api/itineraries/public/${id}`);
  const clone = (id: string, cookie?: string) => {
    const req = http().post(`/api/itineraries/${id}/clone`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const search = (query: string) =>
    http().get(`/api/itineraries/public/search${query}`);
  const titles = (res: request.Response) =>
    res.body.items.map((item: { title: string }) => item.title);

  // Activities and budget entries have no routes yet (ITN-07..12), so they are
  // written straight to the database: two days, one activity with an image, one
  // budget entry and a transport cost between the two cities.
  const fillDays = async (id: string) => {
    await itineraries().updateOne(
      { _id: new Types.ObjectId(id) },
      {
        $set: {
          description: 'Museums and the Nile',
          days: [
            {
              _id: new Types.ObjectId(),
              cityId: 'cairo',
              notes: 'Museum day',
              activities: [
                {
                  _id: new Types.ObjectId(),
                  title: 'Egyptian Museum',
                  description: 'Morning visit',
                  attractionId: null,
                  startTime: '09:00',
                  images: [
                    {
                      _id: new Types.ObjectId(),
                      url: `/uploads/${IMAGE_KEY}`,
                      storageKey: IMAGE_KEY,
                      mimeType: 'image/png',
                      sizeBytes: IMAGE_BYTES.length,
                      uploadedAt: new Date('2026-10-01T00:00:00.000Z'),
                    },
                  ],
                },
              ],
              budgetEntries: [
                {
                  _id: new Types.ObjectId(),
                  category: 'FOOD',
                  description: 'Lunch',
                  amountMinor: 50000,
                  currency: 'EGP',
                },
              ],
            },
            {
              _id: new Types.ObjectId(),
              cityId: 'alexandria',
              notes: null,
              activities: [],
              budgetEntries: [],
            },
          ],
          transportCosts: [
            {
              _id: new Types.ObjectId(),
              fromCityId: 'cairo',
              toCityId: 'alexandria',
              mode: 'TRAIN',
              description: null,
              amountMinor: 20000,
              currency: 'EGP',
            },
          ],
        },
      },
    );
    await writeFile(join(uploadDir, IMAGE_KEY), IMAGE_BYTES);
  };

  // Every _id inside days and transportCosts, for checking the clone shares none.
  const subdocumentIds = (doc: Record<string, any>): string[] => [
    ...doc.days.flatMap((day: any) => [
      day._id.toString(),
      ...day.activities.flatMap((activity: any) => [
        activity._id.toString(),
        ...activity.images.map((image: any) => image._id.toString()),
      ]),
      ...day.budgetEntries.map((entry: any) => entry._id.toString()),
    ]),
    ...doc.transportCosts.map((cost: any) => cost._id.toString()),
  ];

  let author: Signed;
  let reader: Signed;

  beforeAll(async () => {
    uploadDir = await mkdtemp(join(tmpdir(), 'doomigo-itn21-'));
    process.env.UPLOAD_DIR = uploadDir;
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await itineraries().deleteMany({});
    for (const file of await readdir(uploadDir))
      await rm(join(uploadDir, file));
    await connection.collection('countries').deleteMany({});
    await connection
      .collection<{ _id: string; name: string; currency: string }>('countries')
      .insertMany([
        { _id: 'EG', name: 'Egypt', currency: 'EGP' },
        { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      ]);
    await connection.collection('cities').deleteMany({});
    await connection
      .collection<{
        _id: string;
        name: string;
        countryCode: string;
        timeZone: string;
      }>('cities')
      .insertMany([
        {
          _id: 'cairo',
          name: 'Cairo',
          countryCode: 'EG',
          timeZone: 'Africa/Cairo',
        },
        {
          _id: 'alexandria',
          name: 'Alexandria',
          countryCode: 'EG',
          timeZone: 'Africa/Cairo',
        },
        {
          _id: 'dubai',
          name: 'Dubai',
          countryCode: 'AE',
          timeZone: 'Asia/Dubai',
        },
      ]);
    author = await signIn('author@example.com', 'Mona Author');
    reader = await signIn('reader@example.com', 'Reader');
  });

  afterAll(async () => {
    await testApp?.close();
    delete process.env.UPLOAD_DIR;
    await rm(uploadDir, { recursive: true, force: true });
  });

  describe('GET /api/itineraries/public/:id', () => {
    it('shows a public itinerary to a guest with author, days, activities and budget', async () => {
      const id = await create(author.cookie);
      await fillDays(id);
      await publish(id, author.cookie);

      const res = await view(id);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id,
        title: 'Cairo trip',
        description: 'Museums and the Nile',
        visibility: 'PUBLIC',
        author: { id: author.userId.toString(), name: 'Mona Author' },
        cityGroups: [
          { cityId: 'cairo', fromDay: 1, toDay: 1 },
          { cityId: 'alexandria', fromDay: 2, toDay: 2 },
        ],
        transportCosts: [
          { fromCityId: 'cairo', toCityId: 'alexandria', amountMinor: 20000 },
        ],
      });
      expect(res.body.days[0]).toMatchObject({
        dayNumber: 1,
        date: '2026-12-01',
        notes: 'Museum day',
        activities: [
          {
            title: 'Egyptian Museum',
            images: [{ url: `/uploads/${IMAGE_KEY}` }],
          },
        ],
        budgetEntries: [
          { category: 'FOOD', amountMinor: 50000, currency: 'EGP' },
        ],
      });
      expect(res.body.days[1]).toMatchObject({
        dayNumber: 2,
        date: '2026-12-02',
      });
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('author@example.com');
      expect(body).not.toContain('ownerUserId');
      expect(body).not.toContain('storageKey');
    });

    it('is also readable by a signed-in user who is not the owner', async () => {
      const id = await create(author.cookie);
      await publish(id, author.cookie);

      const res = await http()
        .get(`/api/itineraries/public/${id}`)
        .set('Cookie', reader.cookie);

      expect(res.status).toBe(200);
    });

    it('returns 404 for a private, unknown or malformed itinerary', async () => {
      const id = await create(author.cookie);

      for (const target of [id, new Types.ObjectId().toString(), 'not-an-id']) {
        const res = await view(target);
        expect(res.status).toBe(404);
        expect(res.body).toEqual({
          statusCode: 404,
          code: 'NOT_FOUND',
          message: 'Itinerary not found',
        });
      }
    });

    it('returns 404 once the owner sets it back to PRIVATE', async () => {
      const id = await create(author.cookie);
      await publish(id, author.cookie);
      expect((await view(id)).status).toBe(200);

      await http()
        .patch(`/api/itineraries/${id}`)
        .set('Cookie', author.cookie)
        .send({ visibility: 'PRIVATE' });

      expect((await view(id)).status).toBe(404);
    });

    it('returns 404 when the author is deactivated', async () => {
      const id = await create(author.cookie);
      await publish(id, author.cookie);
      await connection
        .collection('users')
        .updateOne({ _id: author.userId }, { $set: { status: 'DEACTIVATED' } });

      expect((await view(id)).status).toBe(404);
    });
  });

  describe('POST /api/itineraries/:id/clone', () => {
    let sourceId: string;

    beforeEach(async () => {
      sourceId = await create(author.cookie);
      await fillDays(sourceId);
      await publish(sourceId, author.cookie);
    });

    it('clones a day with the maximum number of budget entries', async () => {
      await itineraries().updateOne(
        { _id: new Types.ObjectId(sourceId) },
        {
          $set: {
            'days.0.budgetEntries': Array.from(
              { length: MAX_BUDGET_ENTRIES_PER_DAY },
              () => ({
                _id: new Types.ObjectId(),
                category: 'FOOD',
                amountMinor: 100,
                currency: 'EGP',
              }),
            ),
          },
        },
      );

      const res = await clone(sourceId, reader.cookie);

      expect(res.status).toBe(201);
      expect(res.body.days[0].budgetEntries).toHaveLength(MAX_BUDGET_ENTRIES_PER_DAY);
    });

    it('requires a session (401 for guests) and creates nothing', async () => {
      const res = await clone(sourceId);

      expect(res.status).toBe(401);
      expect(await itineraries().countDocuments()).toBe(1);
    });

    it('refuses to clone your own itinerary with 403', async () => {
      const res = await clone(sourceId, author.cookie);

      expect(res.status).toBe(403);
      expect(res.body).toEqual({
        statusCode: 403,
        code: 'FORBIDDEN',
        message: 'You cannot clone your own itinerary',
      });
      expect(await itineraries().countDocuments()).toBe(1);
    });

    it('returns 404 for a private, unknown or malformed itinerary', async () => {
      const privateId = await create(author.cookie);

      for (const target of [
        privateId,
        new Types.ObjectId().toString(),
        'not-an-id',
      ]) {
        const res = await clone(target, reader.cookie);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await itineraries().countDocuments()).toBe(2);
    });

    it('returns 404 when the author is deactivated', async () => {
      await connection
        .collection('users')
        .updateOne({ _id: author.userId }, { $set: { status: 'DEACTIVATED' } });

      expect((await clone(sourceId, reader.cookie)).status).toBe(404);
      expect(await itineraries().countDocuments()).toBe(1);
    });

    it('creates a private copy owned by the caller that credits the author (201)', async () => {
      const res = await clone(sourceId, reader.cookie);

      expect(res.status).toBe(201);
      expect(res.body.id).not.toBe(sourceId);
      expect(res.body).toMatchObject({
        title: 'Cairo trip',
        description: 'Museums and the Nile',
        countryIds: ['EG'],
        startDate: '2026-12-01',
        visibility: 'PRIVATE',
        publishedAt: null,
        clonedFrom: {
          itineraryId: sourceId,
          authorUserId: author.userId.toString(),
          authorName: 'Mona Author',
          title: 'Cairo trip',
          clonedAt: expect.any(String),
        },
      });
      expect(res.body.days).toHaveLength(2);
      expect(res.body.days[0]).toMatchObject({
        notes: 'Museum day',
        activities: [{ title: 'Egyptian Museum', startTime: '09:00' }],
        budgetEntries: [{ category: 'FOOD', amountMinor: 50000 }],
      });
      expect(res.body.transportCosts).toHaveLength(1);

      const copy = await stored(res.body.id);
      expect(copy?.ownerUserId.toString()).toBe(reader.userId.toString());

      // The reader now sees it among their own itineraries; it is not in the public search.
      const mine = await http()
        .get('/api/itineraries')
        .set('Cookie', reader.cookie);
      expect(mine.body.items.map((item: { id: string }) => item.id)).toEqual([
        res.body.id,
      ]);
      expect((await search('')).body.total).toBe(1);
    });

    it('gives every copied subdocument a new id', async () => {
      const res = await clone(sourceId, reader.cookie);

      const source = await stored(sourceId);
      const copy = await stored(res.body.id);
      const sourceIds = subdocumentIds(source!);
      const copyIds = subdocumentIds(copy!);
      expect(copyIds).toHaveLength(sourceIds.length);
      expect(copyIds.filter((id) => sourceIds.includes(id))).toEqual([]);
    });

    it('copies the image file under a new key', async () => {
      const res = await clone(sourceId, reader.cookie);

      const image = res.body.days[0].activities[0].images[0];
      expect(image.url).not.toBe(`/uploads/${IMAGE_KEY}`);
      const copyKey = (await stored(res.body.id))?.days[0].activities[0]
        .images[0].storageKey;
      expect(copyKey).not.toBe(IMAGE_KEY);
      expect(image.url).toBe(`/uploads/${copyKey}`);
      expect(await readFile(join(uploadDir, copyKey))).toEqual(IMAGE_BYTES);
    });

    it('stays unchanged when the original is edited', async () => {
      const res = await clone(sourceId, reader.cookie);

      await http()
        .patch(`/api/itineraries/${sourceId}`)
        .set('Cookie', author.cookie)
        .send({ title: 'Renamed original', startDate: '2027-01-01' });
      await http()
        .patch(
          `/api/itineraries/${sourceId}/days/${(await stored(sourceId))?.days[0]._id}`,
        )
        .set('Cookie', author.cookie)
        .send({ notes: 'Changed notes' });

      const copy = await http()
        .get(`/api/itineraries/${res.body.id}`)
        .set('Cookie', reader.cookie);
      expect(copy.body).toMatchObject({
        title: 'Cairo trip',
        startDate: '2026-12-01',
        clonedFrom: { title: 'Cairo trip' },
      });
      expect(copy.body.days[0].notes).toBe('Museum day');
    });

    it('stays intact, credit and image included, when the original is deleted', async () => {
      const res = await clone(sourceId, reader.cookie);
      const copyKey = (await stored(res.body.id))?.days[0].activities[0]
        .images[0].storageKey;

      const deleted = await http()
        .delete(`/api/itineraries/${sourceId}`)
        .set('Cookie', author.cookie);
      expect(deleted.status).toBe(204);
      // Deleting the itinerary removes its image files (SCHEMA.md); the clone has its own copy.
      expect(existsSync(join(uploadDir, IMAGE_KEY))).toBe(false);

      const copy = await http()
        .get(`/api/itineraries/${res.body.id}`)
        .set('Cookie', reader.cookie);
      expect(copy.status).toBe(200);
      expect(copy.body.days).toHaveLength(2);
      expect(copy.body.clonedFrom).toMatchObject({
        itineraryId: sourceId,
        authorName: 'Mona Author',
      });
      expect(existsSync(join(uploadDir, copyKey))).toBe(true);
    });

    it('lets the clone be edited without touching the original', async () => {
      const res = await clone(sourceId, reader.cookie);

      const edited = await http()
        .patch(`/api/itineraries/${res.body.id}`)
        .set('Cookie', reader.cookie)
        .send({ title: 'My version' });

      expect(edited.status).toBe(200);
      expect((await stored(sourceId))?.title).toBe('Cairo trip');
    });
  });

  describe('GET /api/itineraries/public/search filters', () => {
    // Publishes an itinerary with the given title, country and day cities.
    const publishWith = async (
      title: string,
      countryIds: string[],
      cities: string[],
    ) => {
      const id = await create(author.cookie, { ...VALID, title, countryIds });
      await itineraries().updateOne(
        { _id: new Types.ObjectId(id) },
        {
          $set: {
            days: cities.map((cityId) => ({
              _id: new Types.ObjectId(),
              cityId,
              activities: [],
              budgetEntries: [],
            })),
          },
        },
      );
      await publish(id, author.cookie);
      return id;
    };

    beforeEach(async () => {
      await publishWith('One day in Cairo', ['EG'], ['cairo']);
      await publishWith(
        'Egypt classic',
        ['EG'],
        ['cairo', 'alexandria', 'alexandria'],
      );
      await publishWith('Dubai weekend', ['AE'], ['dubai', 'dubai']);
      await publishWith(
        'Grand tour',
        ['EG', 'AE'],
        ['cairo', 'cairo', 'dubai', 'dubai', 'dubai'],
      );
      await create(author.cookie, { ...VALID, title: 'Private Cairo notes' });
    });

    it('filters by minimum and maximum number of days, inclusive', async () => {
      expect(titles(await search('?minDays=3')).sort()).toEqual([
        'Egypt classic',
        'Grand tour',
      ]);
      expect(titles(await search('?maxDays=2')).sort()).toEqual([
        'Dubai weekend',
        'One day in Cairo',
      ]);
      expect(titles(await search('?minDays=2&maxDays=3')).sort()).toEqual([
        'Dubai weekend',
        'Egypt classic',
      ]);
      expect((await search('?minDays=5&maxDays=5')).body).toMatchObject({
        total: 1,
      });
    });

    it('filters by country (case-insensitive code)', async () => {
      expect(titles(await search('?countryId=ae')).sort()).toEqual([
        'Dubai weekend',
        'Grand tour',
      ]);
      expect((await search('?countryId=FR')).body).toMatchObject({
        items: [],
        total: 0,
      });
    });

    it('filters by a city visited on any day', async () => {
      expect(titles(await search('?cityId=alexandria'))).toEqual([
        'Egypt classic',
      ]);
      expect(titles(await search('?cityId=dubai')).sort()).toEqual([
        'Dubai weekend',
        'Grand tour',
      ]);
    });

    it('matches the keyword in the title, case-insensitive and partial', async () => {
      expect(titles(await search('?q=  tour  '))).toEqual(['Grand tour']);
      expect(titles(await search('?q=WEEKEND'))).toEqual(['Dubai weekend']);
    });

    it('matches the keyword in a country name', async () => {
      expect(titles(await search('?q=emirates')).sort()).toEqual([
        'Dubai weekend',
        'Grand tour',
      ]);
    });

    it('matches the keyword in the name of a city visited on any day, never a private one', async () => {
      expect(titles(await search('?q=ALEXAN'))).toEqual(['Egypt classic']);
      // "Private Cairo notes" also has Cairo in its title but is never listed.
      expect(titles(await search('?q=cairo')).sort()).toEqual([
        'Egypt classic',
        'Grand tour',
        'One day in Cairo',
      ]);
    });

    it('lists an itinerary once when the keyword matches its title, country and city', async () => {
      const res = await search('?q=dubai');

      expect(titles(res).sort()).toEqual(['Dubai weekend', 'Grand tour']);
      expect(res.body.total).toBe(2);
    });

    it('combines filters with AND, in the page and the total', async () => {
      const res = await search('?countryId=EG&minDays=2&cityId=cairo&limit=1');

      expect(titles(res)).toHaveLength(1);
      expect(res.body.total).toBe(2);
    });

    it.each(['(a+)+$', '.*', '[a-z]', 'a|b', '\\d'])(
      'matches %j literally, not as a regex pattern',
      async (keyword) => {
        const before = await search(`?q=${encodeURIComponent(keyword)}`);
        expect(before.status).toBe(200);
        expect(before.body.total).toBe(0);

        const id = await publishWith(`Notes ${keyword} end`, ['EG'], ['cairo']);

        const after = await search(`?q=${encodeURIComponent(keyword)}`);
        expect(after.body.items.map((item: { id: string }) => item.id)).toEqual(
          [id],
        );
      },
    );

    it('rejects invalid filters with 400', async () => {
      for (const query of [
        `?q=${'a'.repeat(101)}`,
        '?minDays=0',
        '?maxDays=61',
        '?minDays=4&maxDays=3',
        '?countryId=EGY',
        '?minDays=two',
      ]) {
        const res = await search(query);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      expect((await search(`?q=${'a'.repeat(100)}`)).status).toBe(200);
    });
  });

  // PR #166 review: clone() dropped activity costs (so budget subtotals came out lower)
  // and the ITN-16 dayId of transport costs.
  describe('clone keeps activity costs and transport-cost days (PR #166 review)', () => {
    type Detail = {
      days: {
        id: string;
        cityId: string;
        activities: { title: string; cost: unknown }[];
      }[];
      cityGroups: { cityId: string; budgetSubtotals: unknown[] }[];
      transportCosts: { amountMinor: number; dayId: string | null }[];
    };
    const ownerView = async (id: string, cookie: string): Promise<Detail> => {
      const res = await http()
        .get(`/api/itineraries/${id}`)
        .set('Cookie', cookie);
      expect(res.status).toBe(200);
      return res.body as Detail;
    };
    const addActivity = async (id: string, dayId: string, body: object) => {
      const res = await http()
        .post(`/api/itineraries/${id}/days/${dayId}/activities`)
        .set('Cookie', author.cookie)
        .send(body);
      expect(res.status).toBe(201);
    };
    const activityCosts = (detail: Detail) =>
      detail.days.map((day) =>
        day.activities.map((activity) => ({
          title: activity.title,
          cost: activity.cost,
        })),
      );
    const subtotals = (detail: Detail) =>
      detail.cityGroups.map((group) => ({
        cityId: group.cityId,
        budgetSubtotals: group.budgetSubtotals,
      }));

    it('copies every activity cost, so the budget subtotals equal the original', async () => {
      // fillDays: Cairo with a 500.00 EGP budget entry and a cost-less activity, then
      // Alexandria. One activity with a cost is added to each city through ITN-10.
      const id = await create(author.cookie);
      await fillDays(id);
      const days = (await ownerView(id, author.cookie)).days;
      await addActivity(id, days[0].id, {
        title: 'Nile cruise',
        cost: { amountMinor: 70000, currency: 'EGP' },
      });
      await addActivity(id, days[1].id, {
        title: 'Library',
        cost: { amountMinor: 1500, currency: 'USD' },
      });
      await publish(id, author.cookie);

      const res = await clone(id, reader.cookie);
      expect(res.status).toBe(201);
      const original = await ownerView(id, author.cookie);
      const copy = await ownerView(res.body.id as string, reader.cookie);

      // Each activity's cost equals the original's.
      expect(activityCosts(original)).toEqual([
        [
          { title: 'Egyptian Museum', cost: null },
          {
            title: 'Nile cruise',
            cost: { amountMinor: 70000, currency: 'EGP' },
          },
        ],
        [{ title: 'Library', cost: { amountMinor: 1500, currency: 'USD' } }],
      ]);
      expect(activityCosts(copy)).toEqual(activityCosts(original));

      // The budget subtotals the app shows (cityGroups) equal the original's.
      expect(subtotals(original)).toEqual([
        {
          cityId: 'cairo',
          budgetSubtotals: [{ currency: 'EGP', amountMinor: 120000 }],
        },
        {
          cityId: 'alexandria',
          budgetSubtotals: [{ currency: 'USD', amountMinor: 1500 }],
        },
      ]);
      expect(subtotals(copy)).toEqual(subtotals(original));
      expect(subtotals(res.body as Detail)).toEqual(subtotals(original));
    });

    it("points a cloned transport cost at the clone's matching day, not the original's", async () => {
      const id = await create(author.cookie);
      await fillDays(id);
      const originalDays = (await ownerView(id, author.cookie)).days;
      const added = await http()
        .post(`/api/itineraries/${id}/transport-costs`)
        .set('Cookie', author.cookie)
        .send({
          fromCityId: 'cairo',
          toCityId: 'alexandria',
          dayId: originalDays[1].id,
          mode: 'TRAIN',
          amountMinor: 9000,
          currency: 'EGP',
        });
      expect(added.status).toBe(201);
      await publish(id, author.cookie);

      const res = await clone(id, reader.cookie);
      expect(res.status).toBe(201);
      const copy = await ownerView(res.body.id as string, reader.cookie);

      const onDay = copy.transportCosts.find(
        (cost) => cost.amountMinor === 9000,
      );
      // The clone's day at the same position, in the same city.
      expect(copy.days[1].cityId).toBe(originalDays[1].cityId);
      expect(onDay?.dayId).toBe(copy.days[1].id);
      expect(onDay?.dayId).not.toBe(originalDays[1].id);
      // fillDays' cost has no day (as older documents); it stays without one.
      const withoutDay = copy.transportCosts.find(
        (cost) => cost.amountMinor === 20000,
      );
      expect(withoutDay?.dayId).toBeNull();
    });
  });
});
