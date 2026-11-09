// Black-box tests for POST /api/posts/:id/comments (BLG-05).
// The database is touched only to arrange fixtures and to check what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('POST /api/posts/:id/comments (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId; // post author
  let sam: Types.ObjectId; // commenter
  let max: Types.ObjectId; // second commenter
  let gone: Types.ObjectId; // deactivated author
  let janeCookie: string;
  let samCookie: string;
  let maxCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const comment = (
    postId: string | Types.ObjectId,
    body: unknown,
    cookie: string | undefined,
  ) => {
    const req = http()
      .post(`/api/posts/${postId.toString()}/comments`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const insertPost = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    await connection.collection('blog_posts').insertOne({
      _id,
      authorUserId: jane,
      title: 'A post',
      slug: `slug-${_id.toHexString()}`,
      body: 'full body text',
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
    return _id;
  };

  const commentCount = async (postId: Types.ObjectId) =>
    (await connection.collection('blog_posts').findOne({ _id: postId }))
      ?.commentCount as number;
  const storedComments = (postId: Types.ObjectId) =>
    connection
      .collection('comments')
      .find({ postId })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    sam = await insertUser(connection, {
      email: 'sam@example.com',
      password: PASSWORD,
      name: 'Sam Roe',
    });
    max = await insertUser(connection, {
      email: 'max@example.com',
      password: PASSWORD,
      name: 'Max Poe',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: PASSWORD,
      name: 'Gone User',
      status: 'DEACTIVATED',
    });
    janeCookie = await login('jane@example.com');
    samCookie = await login('sam@example.com');
    maxCookie = await login('max@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('rejects a guest with 401 and stores nothing', async () => {
    const postId = await insertPost();

    const res = await comment(postId, { body: 'hi' }, undefined);

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
    expect(await storedComments(postId)).toHaveLength(0);
    expect(await commentCount(postId)).toBe(0);
  });

  it('rejects a forged session cookie with 401', async () => {
    const postId = await insertPost();

    const res = await comment(postId, { body: 'hi' }, 'access_token=forged');

    expect(res.status).toBe(401);
    expect(await commentCount(postId)).toBe(0);
  });

  it('adds a trimmed comment, returns it and increments commentCount', async () => {
    const postId = await insertPost();

    const res = await comment(postId, { body: '  Lovely trip!  ' }, samCookie);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      author: { id: sam.toString(), name: 'Sam Roe' },
      body: 'Lovely trip!',
      createdAt: expect.any(String),
      editedAt: null,
    });
    expect(Number.isNaN(Date.parse(res.body.createdAt))).toBe(false);

    const stored = await storedComments(postId);
    expect(stored).toHaveLength(1);
    expect(stored[0]._id.toString()).toBe(res.body.id);
    expect(stored[0].authorUserId.toString()).toBe(sam.toString());
    expect(stored[0].body).toBe('Lovely trip!');
    expect(stored[0].moderation.isHidden).toBe(false);
    expect(await commentCount(postId)).toBe(1);
  });

  it('accepts exactly 500 characters', async () => {
    const postId = await insertPost();

    const res = await comment(postId, { body: 'a'.repeat(500) }, samCookie);

    expect(res.status).toBe(201);
    expect(res.body.body).toHaveLength(500);
    expect(await commentCount(postId)).toBe(1);
  });

  it.each([
    ['missing body', {}],
    ['empty body', { body: '' }],
    ['whitespace-only body', { body: '   \n\t  ' }],
    ['501 characters', { body: 'a'.repeat(501) }],
    ['a number', { body: 42 }],
    ['an array', { body: ['hi'] }],
    [
      'a client-supplied author',
      { body: 'hi', authorUserId: new Types.ObjectId().toString() },
    ],
    [
      'a client-supplied post id',
      { body: 'hi', postId: new Types.ObjectId().toString() },
    ],
  ])('rejects %s with 400 and stores nothing', async (_label, body) => {
    const postId = await insertPost();

    const res = await comment(postId, body, samCookie);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(await storedComments(postId)).toHaveLength(0);
    expect(await commentCount(postId)).toBe(0);
  });

  it('returns 404 for a malformed post id', async () => {
    const res = await comment('not-an-id', { body: 'hi' }, samCookie);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it('returns 404 for an unknown post id', async () => {
    const unknown = new Types.ObjectId();

    const res = await comment(unknown, { body: 'hi' }, samCookie);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(await storedComments(unknown)).toHaveLength(0);
  });

  it.each([
    ['a draft', () => ({ status: 'DRAFT', publishedAt: null })],
    [
      'a hidden post',
      () => ({
        moderation: {
          isHidden: true,
          hiddenAt: at(2),
          hiddenBy: null,
          reason: 'spam',
        },
      }),
    ],
    ['a post by a deactivated author (ACC-12)', () => ({ authorUserId: gone })],
  ])(
    'returns 404 for %s and leaves the post untouched',
    async (_label, fields) => {
      const postId = await insertPost(fields());

      const res = await comment(postId, { body: 'hi' }, samCookie);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(await storedComments(postId)).toHaveLength(0);
      expect(await commentCount(postId)).toBe(0);
    },
  );

  it('returns 404 even to the author of their own draft', async () => {
    const postId = await insertPost({ status: 'DRAFT', publishedAt: null });

    const res = await comment(postId, { body: 'hi' }, janeCookie);

    expect(res.status).toBe(404);
    expect(await commentCount(postId)).toBe(0);
  });

  it('lets the author comment on their own published post', async () => {
    const postId = await insertPost();

    const res = await comment(
      postId,
      { body: 'Thanks for reading!' },
      janeCookie,
    );

    expect(res.status).toBe(201);
    expect(res.body.author).toEqual({ id: jane.toString(), name: 'Jane Doe' });
    expect(await commentCount(postId)).toBe(1);
  });

  it('works on a post created through POST /api/posts (BLG-01)', async () => {
    const created = await http()
      .post('/api/posts')
      .set('Cookie', janeCookie)
      .send({ title: 'Fresh post', body: 'Body', status: 'PUBLISHED' });
    expect(created.status).toBe(201);

    const res = await comment(created.body.id, { body: 'First!' }, samCookie);

    expect(res.status).toBe(201);
    const page = await http().get(`/api/posts/${created.body.id}`);
    expect(page.body.commentCount).toBe(1);
    expect(
      page.body.comments.items.map((c: { body: string }) => c.body),
    ).toEqual(['First!']);
  });

  it('shows comments on the post page in chronological order, across pages', async () => {
    const postId = await insertPost();
    const posted: { body: string; cookie: string; author: Types.ObjectId }[] = [
      { body: 'one', cookie: samCookie, author: sam },
      { body: 'two', cookie: maxCookie, author: max },
      { body: 'three', cookie: janeCookie, author: jane },
    ];
    for (const item of posted) {
      const res = await comment(postId, { body: item.body }, item.cookie);
      expect(res.status).toBe(201);
    }

    const first = await http()
      .get(`/api/posts/${postId.toString()}`)
      .query({ limit: 2 });
    const second = await http()
      .get(`/api/posts/${postId.toString()}`)
      .query({ limit: 2, page: 2 });

    expect(first.status).toBe(200);
    expect(first.body.commentCount).toBe(3);
    expect(first.body.comments.total).toBe(3);
    const items = [...first.body.comments.items, ...second.body.comments.items];
    expect(items.map((c: { body: string }) => c.body)).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(items.map((c: { author: { id: string } }) => c.author.id)).toEqual(
      posted.map((p) => p.author.toString()),
    );
    const times = items.map((c: { createdAt: string }) =>
      Date.parse(c.createdAt),
    );
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it('keeps commentCount in sync under parallel comments', async () => {
    const postId = await insertPost();
    const cookies = [samCookie, maxCookie, janeCookie];

    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        comment(postId, { body: `parallel ${i}` }, cookies[i % cookies.length]),
      ),
    );

    expect(results.map((r) => r.status)).toEqual(Array(10).fill(201));
    expect(await storedComments(postId)).toHaveLength(10);
    expect(await commentCount(postId)).toBe(10);
  });
});
