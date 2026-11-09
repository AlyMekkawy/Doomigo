// Black-box tests for GET /api/posts/mine (own posts incl. drafts).
// The database is touched only to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('GET /api/posts/mine (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let other: Types.ObjectId;
  let cookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const mine = (query: Record<string, string | number> = {}, c = cookie) => {
    const req = http().get('/api/posts/mine').query(query);
    return c ? req.set('Cookie', c) : req;
  };
  const titles = (res: request.Response) =>
    (res.body.items as { title: string }[]).map((i) => i.title);

  const insertPost = (fields: Record<string, unknown>) =>
    connection.collection('blog_posts').insertOne({
      authorUserId: jane,
      slug: `slug-${new Types.ObjectId().toHexString()}`,
      body: 'secret body text',
      status: 'PUBLISHED',
      publishedAt: at(1),
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: {
        isHidden: false,
        hiddenAt: null,
        hiddenBy: null,
        reason: null,
      },
      createdAt: at(1),
      updatedAt: at(1),
      ...fields,
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    other = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'jane@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    cookie = cookieHeader(res);

    await insertPost({
      title: 'Old published',
      createdAt: at(1),
      likeCount: 3,
      commentCount: 1,
    });
    await insertPost({
      title: 'Draft',
      status: 'DRAFT',
      publishedAt: null,
      createdAt: at(2),
    });
    await insertPost({
      title: 'Hidden',
      createdAt: at(3),
      moderation: {
        isHidden: true,
        hiddenAt: at(3),
        hiddenBy: other,
        reason: 'x',
      },
    });
    await insertPost({
      title: 'Not mine',
      authorUserId: other,
      createdAt: at(4),
    });
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await mine({}, '');
    expect(res.status).toBe(401);
  });

  it('lists only own posts incl. drafts and hidden, newest first, without body', async () => {
    const res = await mine();

    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(['Hidden', 'Draft', 'Old published']);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 3 });
    const draft = res.body.items[1];
    expect(draft).toMatchObject({
      status: 'DRAFT',
      publishedAt: null,
      likeCount: 0,
      commentCount: 0,
    });
    expect(draft.createdAt).toBeDefined();
    expect(draft.body).toBeUndefined();
    expect(res.body.items[2]).toMatchObject({
      status: 'PUBLISHED',
      likeCount: 3,
      commentCount: 1,
      isHidden: false,
    });
    // GEN-10: the author can see why a post isn't public.
    expect(res.body.items[0]).toMatchObject({ title: 'Hidden', isHidden: true });
  });

  describe('GET /api/posts/mine/:id (BLG-04)', () => {
    const idOf = async (title: string) =>
      (await connection.collection('blog_posts').findOne({ title }))!._id.toString();
    const one = (id: string, c = cookie) => {
      const req = http().get(`/api/posts/mine/${id}`);
      return c ? req.set('Cookie', c) : req;
    };

    it('opens your own draft with its full body, so it can be edited', async () => {
      const res = await one(await idOf('Draft'));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Draft',
        body: 'secret body text',
        status: 'DRAFT',
        publishedAt: null,
        isHidden: false,
        authorUserId: jane.toString(),
      });
      // The public post page still doesn't show it.
      expect((await http().get(`/api/posts/${await idOf('Draft')}`)).status).toBe(404);
    });

    it('opens your own post hidden by moderation, flagged as hidden (GEN-10)', async () => {
      const res = await one(await idOf('Hidden'));

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ title: 'Hidden', isHidden: true });
    });

    it("returns 403 for someone else's post", async () => {
      const res = await one(await idOf('Not mine'));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(JSON.stringify(res.body)).not.toContain('secret body text');
    });

    it.each([
      ['an unknown id', new Types.ObjectId().toString()],
      ['a malformed id', 'not-an-id'],
    ])('returns 404 for %s', async (_name, id) => {
      const res = await one(id);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('requires a session', async () => {
      expect((await one(await idOf('Draft'), '')).status).toBe(401);
    });
  });

  it('paginates', async () => {
    const res = await mine({ page: 2, limit: 2 });
    expect(res.status).toBe(200);
    expect(titles(res)).toEqual(['Old published']);
    expect(res.body.total).toBe(3);
  });

  it('rejects an invalid limit with 400', async () => {
    const res = await mine({ limit: 0 });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });
});
