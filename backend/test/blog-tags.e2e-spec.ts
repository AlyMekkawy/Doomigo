// Black-box tests for BLG-08: add up to 5 tags (max 30 characters each) to a post, edit them
// later (through the BLG-04 PATCH /api/posts/:id), and list the posts with a tag
// (GET /api/tags/:tag/posts, an alias of GET /api/posts?tag=).
// Posts are created through the API; the database is touched only to arrange posts the
// API cannot produce (hidden, deactivated author) and to check what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('Post tags (e2e, BLG-08)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let janeCookie: string;
  let otherCookie: string;
  let jane: Types.ObjectId;
  let gone: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const createPost = async (
    body: Record<string, unknown> = {},
    cookie = janeCookie,
  ) => {
    const res = await http()
      .post('/api/posts')
      .set('Cookie', cookie)
      .send({ title: 'A trip', body: 'Body', status: 'PUBLISHED', ...body });
    expect(res.status).toBe(201);
    return res.body as { id: string; tags: string[] };
  };
  const patch = (
    id: string,
    body: unknown,
    cookie: string | null = janeCookie,
  ) => {
    const req = http().patch(`/api/posts/${id}`);
    return (cookie ? req.set('Cookie', cookie) : req).send(body as object);
  };
  const byTag = (tag: string, query: Record<string, string | number> = {}) =>
    http()
      .get(`/api/tags/${encodeURIComponent(tag)}/posts`)
      .query(query);
  const idsForTag = async (tag: string) => {
    const res = await byTag(tag, { limit: 100 });
    expect(res.status).toBe(200);
    return (res.body.items as { id: string }[]).map((item) => item.id);
  };
  const storedTags = async (id: string) =>
    (
      await connection
        .collection('blog_posts')
        .findOne({ _id: new Types.ObjectId(id) })
    )?.tags as string[];
  const insertPost = async (fields: Record<string, unknown>) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('blog_posts').insertOne({
      _id,
      authorUserId: jane,
      title: 'Fixture',
      slug: `slug-${_id.toHexString()}`,
      body: 'Body',
      status: 'PUBLISHED',
      publishedAt: now,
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
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toHexString();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: PASSWORD,
      name: 'Gone',
      status: 'DEACTIVATED',
    });
    janeCookie = await login('jane@example.com');
    otherCookie = await login('other@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('adding and editing tags', () => {
    it('adds tags on create, then replaces and clears them with PATCH; the tag pages follow', async () => {
      const post = await createPost({ tags: ['Cairo', ' Nile '] });
      expect(post.tags).toEqual(['cairo', 'nile']);
      expect(await idsForTag('cairo')).toContain(post.id);

      const edited = await patch(post.id, {
        tags: ['Luxor', 'luxor', ' NILE '],
      });
      expect(edited.status).toBe(200);
      expect(edited.body.tags).toEqual(['luxor', 'nile']);
      expect(await storedTags(post.id)).toEqual(['luxor', 'nile']);
      expect(await idsForTag('cairo')).not.toContain(post.id);
      expect(await idsForTag('luxor')).toContain(post.id);

      const cleared = await patch(post.id, { tags: [] });
      expect(cleared.status).toBe(200);
      expect(cleared.body.tags).toEqual([]);
      expect(await idsForTag('luxor')).not.toContain(post.id);
      expect(await idsForTag('nile')).not.toContain(post.id);
    });

    it('adds tags to a post that had none, keeping the other fields', async () => {
      const post = await createPost({ title: 'Untagged' });
      expect(post.tags).toEqual([]);

      const res = await patch(post.id, { tags: ['beach'] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Untagged',
        body: 'Body',
        tags: ['beach'],
      });
    });

    it('accepts exactly 5 tags and a tag of exactly 30 characters', async () => {
      const post = await createPost();
      const five = ['a', 'b', 'c', 'd', 'e'.repeat(30)];

      const res = await patch(post.id, { tags: five });
      expect(res.status).toBe(200);
      expect(res.body.tags).toEqual(five);
    });

    it('counts duplicates (after trimming and lowercasing) once toward the limit', async () => {
      const post = await createPost();

      const res = await patch(post.id, {
        tags: ['A', 'a', ' a ', 'b', 'c', 'd', 'e', 'E'],
      });
      expect(res.status).toBe(200);
      expect(res.body.tags).toEqual(['a', 'b', 'c', 'd', 'e']);
    });

    it.each([
      ['more than 5 distinct tags', ['a', 'b', 'c', 'd', 'e', 'f']],
      ['a tag over 30 characters', ['f'.repeat(31)]],
      ['a blank tag', ['ok', '   ']],
      ['a non-string tag', [42]],
      ['tags that are not an array', 'cairo'],
      ['null tags', null],
    ])(
      'rejects %s with 400 and leaves the tags unchanged',
      async (_case, tags) => {
        const post = await createPost({ tags: ['keep'] });

        const res = await patch(post.id, { tags });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.tags).toBeDefined();
        expect(await storedTags(post.id)).toEqual(['keep']);
      },
    );

    it('rejects too many tags on create too (BLG-01)', async () => {
      const res = await http()
        .post('/api/posts')
        .set('Cookie', janeCookie)
        .send({ title: 'T', body: 'B', tags: ['a', 'b', 'c', 'd', 'e', 'f'] });
      expect(res.status).toBe(400);
      expect(res.body.details.tags).toBeDefined();
    });

    it("returns 403 when editing the tags of another user's post and leaves them unchanged", async () => {
      const post = await createPost({ tags: ['mine'] });

      const res = await patch(post.id, { tags: ['stolen'] }, otherCookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedTags(post.id)).toEqual(['mine']);
    });

    it('returns 401 without a session and leaves the tags unchanged', async () => {
      const post = await createPost({ tags: ['mine'] });

      const res = await patch(post.id, { tags: ['anon'] }, null);
      expect(res.status).toBe(401);
      expect(await storedTags(post.id)).toEqual(['mine']);
    });

    it('returns 404 for an unknown or malformed post id', async () => {
      expect(
        (await patch(new Types.ObjectId().toHexString(), { tags: ['x'] }))
          .status,
      ).toBe(404);
      expect((await patch('not-an-id', { tags: ['x'] })).status).toBe(404);
    });

    it('edits tags together with other fields in one PATCH (BLG-04)', async () => {
      const post = await createPost({ tags: ['old'] });

      const res = await patch(post.id, { tags: ['New'], title: 'Renamed' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Renamed',
        tags: ['new'],
        isHidden: false,
      });
      expect(await storedTags(post.id)).toEqual(['new']);
    });

    it("edits a draft's tags and keeps it a draft", async () => {
      const post = await createPost({ status: 'DRAFT', tags: ['draft'] });

      const res = await patch(post.id, { tags: ['ready'] });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'DRAFT',
        publishedAt: null,
        tags: ['ready'],
      });
      expect(await idsForTag('ready')).not.toContain(post.id);
    });
  });

  describe('GET /api/tags/:tag/posts', () => {
    const at = (day: number) => new Date(Date.UTC(2026, 9, day));
    let oldest: string;
    let middle: string;
    let newest: string;

    beforeAll(async () => {
      oldest = await insertPost({
        title: 'Oldest',
        tags: ['desert'],
        publishedAt: at(1),
      });
      middle = await insertPost({
        title: 'Middle',
        tags: ['oasis', 'desert'],
        publishedAt: at(2),
        likeCount: 3,
        commentCount: 1,
      });
      newest = await insertPost({
        title: 'Newest',
        tags: ['desert'],
        publishedAt: at(3),
      });
      await insertPost({
        title: 'Draft',
        tags: ['desert'],
        status: 'DRAFT',
        publishedAt: null,
      });
      await insertPost({
        title: 'Hidden',
        tags: ['desert'],
        publishedAt: at(4),
        moderation: {
          isHidden: true,
          hiddenAt: at(4),
          hiddenBy: jane,
          reason: 'spam',
        },
      });
      await insertPost({
        title: 'Gone',
        tags: ['desert'],
        authorUserId: gone,
        publishedAt: at(5),
      });
      await insertPost({
        title: 'Other tag',
        tags: ['sea'],
        publishedAt: at(6),
      });
    });

    it('is public and lists only visible posts with the tag, newest first, as post cards', async () => {
      const res = await byTag('desert');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 3 });
      expect((res.body.items as { id: string }[]).map((i) => i.id)).toEqual([
        newest,
        middle,
        oldest,
      ]);
      expect(res.body.items[1]).toEqual({
        id: middle,
        slug: `slug-${middle}`,
        title: 'Middle',
        author: { id: jane.toHexString(), name: 'Jane Doe' },
        publishedAt: at(2).toISOString(),
        tags: ['oasis', 'desert'],
        thumbnail: null,
        likeCount: 3,
        commentCount: 1,
        excerpt: 'Body',
      });
    });

    it('matches the tag case-insensitively and ignores surrounding spaces', async () => {
      const res = await byTag('  DeSeRt ');
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(3);
    });

    it('matches tags that contain spaces (URL-encoded)', async () => {
      const post = await createPost({ tags: ['Food Tour'] });

      const res = await http().get('/api/tags/food%20tour/posts');
      expect(res.status).toBe(200);
      expect((res.body.items as { id: string }[]).map((i) => i.id)).toEqual([
        post.id,
      ]);
    });

    it('paginates (GEN-05)', async () => {
      const res = await byTag('desert', { page: 2, limit: 2 });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect((res.body.items as { id: string }[]).map((i) => i.id)).toEqual([
        oldest,
      ]);
    });

    it('returns an empty page for a tag no visible post uses', async () => {
      const res = await byTag('nowhere');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ items: [], page: 1, limit: 10, total: 0 });
    });

    it('rejects a tag over 30 characters', async () => {
      const res = await byTag('t'.repeat(31));
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.tag).toBeDefined();
    });

    it('accepts a tag of exactly 30 characters', async () => {
      const post = await createPost({ tags: ['t'.repeat(30)] });
      expect(await idsForTag('t'.repeat(30))).toEqual([post.id]);
    });

    it('returns the same page as GET /api/posts?tag=', async () => {
      const alias = await byTag('Desert', { page: 1, limit: 2 });
      const filter = await http()
        .get('/api/posts')
        .query({ tag: 'Desert', page: 1, limit: 2 });

      expect(alias.status).toBe(200);
      expect(alias.body).toEqual(filter.body);
    });

    it('lists all published posts for a blank tag, like GET /api/posts?tag=', async () => {
      const alias = await http()
        .get('/api/tags/%20%20/posts')
        .query({ limit: 100 });
      const all = await http()
        .get('/api/posts')
        .query({ tag: '  ', limit: 100 });

      expect(alias.status).toBe(200);
      expect(alias.body).toEqual(all.body);
      expect(alias.body.total).toBeGreaterThan(3);
    });

    it.each([
      [{ limit: 0 }, 'limit'],
      [{ limit: 101 }, 'limit'],
      [{ page: 0 }, 'page'],
      [{ page: 'x' }, 'page'],
    ])('rejects invalid paging %o', async (query, field) => {
      const res = await byTag('desert', query);
      expect(res.status).toBe(400);
      expect(res.body.details[field]).toBeDefined();
    });

    it('rejects unknown query parameters', async () => {
      const res = await byTag('desert', { sort: 'asc' });
      expect(res.status).toBe(400);
    });
  });
});
