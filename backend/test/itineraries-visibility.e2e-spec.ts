// Black-box tests for itinerary visibility and the public search (ITN-20).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const VALID = {
  title: 'Cairo trip',
  countryIds: ['EG'],
  startDate: '2026-12-01',
};
const SEARCH = '/api/itineraries/public/search';

describe('Itinerary visibility ITN-20 (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const itineraries = () => connection.collection('itineraries');
  const stored = (id: string) =>
    itineraries().findOne({ _id: new Types.ObjectId(id) });

  const signIn = async (email: string, name: string) => {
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

  const create = async (
    cookie: string,
    body: Record<string, unknown> = VALID,
  ) => {
    const res = await http()
      .post('/api/itineraries')
      .set('Cookie', cookie)
      .send(body);
    expect(res.status).toBe(201);
    return res.body.id as string;
  };
  const patch = (id: string, body: object, cookie: string) =>
    http().patch(`/api/itineraries/${id}`).set('Cookie', cookie).send(body);
  const search = (query = '') => http().get(`${SEARCH}${query}`);

  let owner: { userId: Types.ObjectId; cookie: string };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await itineraries().deleteMany({});
    await connection.collection('countries').deleteMany({});
    await connection
      .collection<{ _id: string; name: string; currency: string }>('countries')
      .insertOne({ _id: 'EG', name: 'Egypt', currency: 'EGP' });
    owner = await signIn('owner@example.com', 'Mona Owner');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('PATCH /api/itineraries/:id with visibility', () => {
    let id: string;

    beforeEach(async () => {
      id = await create(owner.cookie);
    });

    it('lets the owner publish, unpublish and publish again; publishedAt is set only once', async () => {
      const published = await patch(id, { visibility: 'PUBLIC' }, owner.cookie);
      expect(published.status).toBe(200);
      expect(published.body.visibility).toBe('PUBLIC');
      expect(published.body.title).toBe('Cairo trip');
      const firstPublishedAt = (await stored(id))?.publishedAt as Date;
      expect(firstPublishedAt).toBeInstanceOf(Date);

      const unpublished = await patch(
        id,
        { visibility: 'PRIVATE' },
        owner.cookie,
      );
      expect(unpublished.status).toBe(200);
      expect(unpublished.body.visibility).toBe('PRIVATE');
      expect((await stored(id))?.publishedAt).toEqual(firstPublishedAt);

      expect(
        (await patch(id, { visibility: 'PUBLIC' }, owner.cookie)).status,
      ).toBe(200);
      const after = await stored(id);
      expect(after?.visibility).toBe('PUBLIC');
      expect(after?.publishedAt).toEqual(firstPublishedAt);
    });

    it('can change visibility together with other fields', async () => {
      const res = await patch(
        id,
        { title: 'Renamed', visibility: 'PUBLIC' },
        owner.cookie,
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Renamed',
        visibility: 'PUBLIC',
      });
    });

    it('still rejects an empty update', async () => {
      const res = await patch(id, {}, owner.cookie);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.body.length).toBeGreaterThan(0);
    });

    it.each([null, 'public', 'SHARED', 1])(
      'rejects visibility %p and changes nothing',
      async (value) => {
        const res = await patch(id, { visibility: value }, owner.cookie);

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.visibility.length).toBeGreaterThan(0);
        const after = await stored(id);
        expect(after?.visibility).toBe('PRIVATE');
        expect(after?.publishedAt).toBeNull();
      },
    );

    it('returns 404 when another user changes the visibility, even of a public itinerary', async () => {
      const other = await signIn('other@example.com', 'Other');

      const onPrivate = await patch(id, { visibility: 'PUBLIC' }, other.cookie);
      expect(onPrivate.status).toBe(404);
      expect(onPrivate.body).toEqual({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Itinerary not found',
      });
      expect((await stored(id))?.visibility).toBe('PRIVATE');

      await patch(id, { visibility: 'PUBLIC' }, owner.cookie);
      expect(
        (await patch(id, { visibility: 'PRIVATE' }, other.cookie)).status,
      ).toBe(404);
      expect(
        (await patch(id, { title: 'Hijacked' }, other.cookie)).status,
      ).toBe(404);
      const after = await stored(id);
      expect(after?.visibility).toBe('PUBLIC');
      expect(after?.title).toBe('Cairo trip');
    });

    it('requires a session', async () => {
      expect(
        (
          await http()
            .patch(`/api/itineraries/${id}`)
            .send({ visibility: 'PUBLIC' })
        ).status,
      ).toBe(401);
    });
  });

  describe('GET /api/itineraries/public/search', () => {
    it('works for guests (no session) and for signed-in users', async () => {
      const id = await create(owner.cookie);
      await patch(id, { visibility: 'PUBLIC' }, owner.cookie);

      const guest = await search();
      expect(guest.status).toBe(200);
      expect(guest.body.items.map((item: { id: string }) => item.id)).toEqual([
        id,
      ]);

      const signedIn = await http().get(SEARCH).set('Cookie', owner.cookie);
      expect(signedIn.status).toBe(200);
      expect(signedIn.body.total).toBe(1);
    });

    it('returns only the public summary: no email, owner id, days or budgets', async () => {
      const id = await create(owner.cookie);
      await patch(id, { visibility: 'PUBLIC' }, owner.cookie);

      const res = await search();

      expect(res.body).toEqual({
        items: [
          {
            id,
            title: 'Cairo trip',
            countryIds: ['EG'],
            startDate: '2026-12-01',
            dayCount: 0,
            publishedAt: expect.any(String),
            author: { id: owner.userId.toString(), name: 'Mona Owner' },
          },
        ],
        page: 1,
        limit: 10,
        total: 1,
      });
      expect(JSON.stringify(res.body)).not.toContain('owner@example.com');
    });

    it('never lists private itineraries', async () => {
      await create(owner.cookie);
      const other = await signIn('other@example.com', 'Other');
      await create(other.cookie);

      const res = await search();

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('removes an itinerary immediately when it is set back to PRIVATE', async () => {
      const id = await create(owner.cookie);
      await patch(id, { visibility: 'PUBLIC' }, owner.cookie);
      expect((await search()).body.total).toBe(1);

      expect(
        (await patch(id, { visibility: 'PRIVATE' }, owner.cookie)).status,
      ).toBe(200);

      const res = await search();
      expect(res.body.items).toEqual([]);
      expect(res.body.total).toBe(0);
    });

    it('orders by most recently published first and paginates', async () => {
      const ids: string[] = [];
      for (const day of ['2026-10-01', '2026-10-03', '2026-10-02']) {
        const id = await create(owner.cookie, {
          ...VALID,
          title: `Trip ${day}`,
        });
        await patch(id, { visibility: 'PUBLIC' }, owner.cookie);
        await itineraries().updateOne(
          { _id: new Types.ObjectId(id) },
          { $set: { publishedAt: new Date(`${day}T00:00:00.000Z`) } },
        );
        ids.push(id);
      }

      const first = await search('?page=1&limit=2');
      expect(
        first.body.items.map((item: { title: string }) => item.title),
      ).toEqual(['Trip 2026-10-03', 'Trip 2026-10-02']);
      expect(first.body).toMatchObject({ page: 1, limit: 2, total: 3 });

      const second = await search('?page=2&limit=2');
      expect(
        second.body.items.map((item: { title: string }) => item.title),
      ).toEqual(['Trip 2026-10-01']);
    });

    it('leaves out itineraries of deactivated users, in the page and the total', async () => {
      const other = await signIn('other@example.com', 'Other');
      const visible = await create(owner.cookie);
      const gone = await create(other.cookie);
      await patch(visible, { visibility: 'PUBLIC' }, owner.cookie);
      await patch(gone, { visibility: 'PUBLIC' }, other.cookie);
      expect((await search()).body.total).toBe(2);

      await connection
        .collection('users')
        .updateOne(
          { _id: other.userId },
          { $set: { status: 'DEACTIVATED', deactivatedAt: new Date() } },
        );

      const res = await search();
      expect(res.body.items.map((item: { id: string }) => item.id)).toEqual([
        visible,
      ]);
      expect(res.body.total).toBe(1);
    });

    it('rejects out-of-range paging', async () => {
      expect((await search('?page=0')).status).toBe(400);
      expect((await search('?limit=101')).status).toBe(400);
      expect((await search('?keyword=cairo')).status).toBe(400);
    });
  });
});
