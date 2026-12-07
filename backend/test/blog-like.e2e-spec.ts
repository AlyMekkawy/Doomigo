// Black-box tests for POST / DELETE /api/posts/:id/like (BLG-06).
// The database is touched only to arrange fixtures and to check what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const moderation = (isHidden = false) => ({
  isHidden,
  hiddenAt: null,
  hiddenBy: null,
  reason: null,
});

describe('POST / DELETE /api/posts/:id/like (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let author: Types.ObjectId;
  let gone: Types.ObjectId;
  let jane: string;
  let sam: string;
  let janeId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const like = (id: string | Types.ObjectId, cookie?: string) => {
    const req = http().post(`/api/posts/${id.toString()}/like`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const unlike = (id: string | Types.ObjectId, cookie?: string) => {
    const req = http().delete(`/api/posts/${id.toString()}/like`);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const newUser = async (email: string) => {
    const id = await insertUser(connection, { email, password: PASSWORD });
    return { id, cookie: await login(email) };
  };

  const insertPost = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('blog_posts').insertOne({
      _id,
      authorUserId: author,
      title: 'A post',
      slug: `slug-${_id.toHexString()}`,
      body: 'body',
      status: 'PUBLISHED',
      publishedAt: now,
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: moderation(),
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  const storedLikeCount = async (id: Types.ObjectId) =>
    (await connection.collection('blog_posts').findOne({ _id: id }))
      ?.likeCount as number;
  const storedLikes = (postId: Types.ObjectId, userId?: Types.ObjectId) =>
    connection
      .collection('likes')
      .countDocuments(userId ? { postId, userId } : { postId });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    author = await insertUser(connection, {
      email: 'author@example.com',
      password: PASSWORD,
      name: 'Author',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: PASSWORD,
      status: 'DEACTIVATED',
    });
    janeId = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
    });
    jane = await login('jane@example.com');
    await insertUser(connection, {
      email: 'sam@example.com',
      password: PASSWORD,
    });
    sam = await login('sam@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('rejects unauthenticated like and unlike requests', async () => {
    const id = await insertPost();

    for (const res of [await like(id), await unlike(id)]) {
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
    }
    expect(await storedLikes(id)).toBe(0);
    expect(await storedLikeCount(id)).toBe(0);
  });

  it('likes a post and returns the new like count', async () => {
    const id = await insertPost();

    const res = await like(id, jane);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      postId: id.toString(),
      liked: true,
      likeCount: 1,
    });
    expect(await storedLikes(id, janeId)).toBe(1);
    expect(await storedLikeCount(id)).toBe(1);
  });

  it('lets a user like a post only once (idempotent repeat)', async () => {
    const id = await insertPost();

    await like(id, jane);
    const again = await like(id, jane);

    expect(again.status).toBe(200);
    expect(again.body).toEqual({
      postId: id.toString(),
      liked: true,
      likeCount: 1,
    });
    expect(await storedLikes(id)).toBe(1);
    expect(await storedLikeCount(id)).toBe(1);
  });

  it('counts likes from different users and shows the count on the post page', async () => {
    const id = await insertPost();

    await like(id, jane);
    const res = await like(id, sam);

    expect(res.body.likeCount).toBe(2);
    const page = await http().get(`/api/posts/${id.toString()}`);
    expect(page.status).toBe(200);
    expect(page.body.likeCount).toBe(2);
    const list = await http().get('/api/posts');
    expect(
      list.body.items.find((p: { id: string }) => p.id === id.toString())
        ?.likeCount,
    ).toBe(2);
  });

  it('tells each viewer on the post page whether they liked it (likedByMe)', async () => {
    const id = await insertPost();
    const page = (cookie?: string) => {
      const req = http().get(`/api/posts/${id.toString()}`);
      return cookie ? req.set('Cookie', cookie) : req;
    };

    expect((await page()).body.likedByMe).toBe(false);
    expect((await page(jane)).body.likedByMe).toBe(false);

    await like(id, jane);
    expect((await page(jane)).body.likedByMe).toBe(true);
    expect((await page(sam)).body.likedByMe).toBe(false);
    expect((await page()).body.likedByMe).toBe(false);

    await unlike(id, jane);
    expect((await page(jane)).body.likedByMe).toBe(false);
  });

  it('lets the author like their own post', async () => {
    const id = await insertPost();
    const res = await like(id, await login('author@example.com'));

    expect(res.status).toBe(200);
    expect(res.body.likeCount).toBe(1);
  });

  it('removes a like and decrements the count', async () => {
    const id = await insertPost();
    await like(id, jane);
    await like(id, sam);

    const res = await unlike(id, jane);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      postId: id.toString(),
      liked: false,
      likeCount: 1,
    });
    expect(await storedLikes(id, janeId)).toBe(0);
    expect(await storedLikes(id)).toBe(1);
    expect(await storedLikeCount(id)).toBe(1);
  });

  it('does not change the count when removing a like that does not exist', async () => {
    const id = await insertPost({ likeCount: 0 });
    await like(id, sam);

    const never = await unlike(id, jane);
    expect(never.status).toBe(200);
    expect(never.body).toEqual({
      postId: id.toString(),
      liked: false,
      likeCount: 1,
    });

    await unlike(id, sam);
    const twice = await unlike(id, sam);
    expect(twice.status).toBe(200);
    expect(twice.body.likeCount).toBe(0);
    expect(await storedLikeCount(id)).toBe(0);
  });

  it('allows liking again after removing the like', async () => {
    const id = await insertPost();

    await like(id, jane);
    await unlike(id, jane);
    const res = await like(id, jane);

    expect(res.body).toEqual({
      postId: id.toString(),
      liked: true,
      likeCount: 1,
    });
    expect(await storedLikes(id)).toBe(1);
  });

  it('stores one like when the same user likes in parallel', async () => {
    const id = await insertPost();

    const responses = await Promise.all(
      Array.from({ length: 10 }, () => like(id, jane)),
    );

    for (const res of responses) {
      expect(res.status).toBe(200);
      expect(res.body.liked).toBe(true);
    }
    expect(await storedLikes(id)).toBe(1);
    expect(await storedLikeCount(id)).toBe(1);
  });

  it('keeps the count exact when many users like in parallel', async () => {
    const id = await insertPost();
    // Every like increments the same post's likeCount, so these hit write conflicts that
    // must be retried, not returned as 500 (SCHEMA §10.1).
    const users = await Promise.all(
      Array.from({ length: 20 }, (_, i) => newUser(`fan${i}@example.com`)),
    );

    const responses = await Promise.all(users.map((u) => like(id, u.cookie)));

    expect(responses.map((r) => r.status)).toEqual(users.map(() => 200));
    expect(await storedLikes(id)).toBe(users.length);
    expect(await storedLikeCount(id)).toBe(users.length);

    await Promise.all(users.map((u) => unlike(id, u.cookie)));
    expect(await storedLikes(id)).toBe(0);
    expect(await storedLikeCount(id)).toBe(0);
  });

  it('never lets parallel unlikes push the count below the number of likes', async () => {
    const id = await insertPost();
    await like(id, jane);

    await Promise.all(Array.from({ length: 6 }, () => unlike(id, jane)));

    expect(await storedLikes(id)).toBe(0);
    expect(await storedLikeCount(id)).toBe(0);
  });

  describe('removing a like from a post that is no longer public (BLG-06)', () => {
    const posts = () => connection.collection('blog_posts');

    it.each([
      [
        'hidden by moderation',
        (id: Types.ObjectId) =>
          posts().updateOne(
            { _id: id },
            { $set: { moderation: moderation(true) } },
          ),
      ],
      [
        'moved back to draft',
        (id: Types.ObjectId) =>
          posts().updateOne({ _id: id }, { $set: { status: 'DRAFT' } }),
      ],
      [
        'by an author who was deactivated',
        async (id: Types.ObjectId) => {
          const post = await posts().findOne({ _id: id });
          await connection
            .collection('users')
            .updateOne(
              { _id: post?.authorUserId },
              { $set: { status: 'DEACTIVATED' } },
            );
        },
      ],
    ])('removes the like from a post %s', async (_name, makePrivate) => {
      const owner = await newUser(
        `owner-${new Types.ObjectId().toHexString()}@example.com`,
      );
      const id = await insertPost({ authorUserId: owner.id });
      expect((await like(id, jane)).status).toBe(200);
      expect((await like(id, sam)).status).toBe(200);
      await makePrivate(id);

      const res = await unlike(id, jane);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        postId: id.toString(),
        liked: false,
        likeCount: 1,
      });
      expect(await storedLikes(id, janeId)).toBe(0);
      expect(await storedLikeCount(id)).toBe(1);

      // Liking it again is not allowed while it is not public, and a second unlike
      // (no like left) does not reveal the post either.
      for (const again of [await like(id, jane), await unlike(id, jane)]) {
        expect(again.status).toBe(404);
        expect(again.body.code).toBe('NOT_FOUND');
      }
      expect(await storedLikeCount(id)).toBe(1);
    });
  });

  describe('returns 404 NOT_FOUND and stores nothing', () => {
    it.each([
      ['a draft', { status: 'DRAFT', publishedAt: null }],
      ['a hidden post', { moderation: moderation(true) }],
      [
        'a post by a deactivated author (ACC-12)',
        () => ({ authorUserId: gone }),
      ],
    ])('for %s (like, or unlike with no like)', async (_name, fields) => {
      const id = await insertPost(
        typeof fields === 'function' ? fields() : fields,
      );

      for (const res of [await like(id, jane), await unlike(id, jane)]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await storedLikes(id)).toBe(0);
      expect(await storedLikeCount(id)).toBe(0);
    });

    it.each([
      ['a malformed id', 'not-an-id'],
      ['an unknown id', new Types.ObjectId().toString()],
    ])('for %s', async (_name, id) => {
      for (const res of [await like(id, jane), await unlike(id, jane)]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
    });
  });
});
