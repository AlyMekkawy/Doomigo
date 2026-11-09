// Black-box tests for PATCH and DELETE /api/posts/:id (BLG-04: edit and delete your own posts).
// Posts are created through POST /api/posts (BLG-01); the database is touched only to
// arrange comments and likes and to check the delete cascade.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('PATCH / DELETE /api/posts/:id (e2e, BLG-04)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let janeCookie: string;
  let otherCookie: string;
  let other: Types.ObjectId;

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
      .send({ title: 'Original title', body: 'Original body', ...body });
    expect(res.status).toBe(201);
    return res.body as {
      id: string;
      slug: string;
      publishedAt: string | null;
    };
  };
  const patch = (id: string, body: unknown, cookie = janeCookie) => {
    const req = http().patch(`/api/posts/${id}`);
    return (cookie ? req.set('Cookie', cookie) : req).send(body as object);
  };
  const del = (id: string, cookie = janeCookie) => {
    const req = http().delete(`/api/posts/${id}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const storedPost = (id: string) =>
    connection
      .collection('blog_posts')
      .findOne({ _id: new Types.ObjectId(id) });
  const publicIds = async () => {
    const res = await http().get('/api/posts').query({ limit: 100 });
    expect(res.status).toBe(200);
    return (res.body.items as { id: string }[]).map((item) => item.id);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    other = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    janeCookie = await login('jane@example.com');
    otherCookie = await login('other@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('PATCH /api/posts/:id', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const post = await createPost();

      const res = await patch(post.id, { title: 'X' }, '');

      expect(res.status).toBe(401);
    });

    it('edits title, body and tags; only the fields sent change and the slug is kept', async () => {
      const post = await createPost({ tags: ['old'] });

      const res = await patch(post.id, {
        title: '  New title  ',
        tags: [' Cairo ', 'cairo', 'Food'],
      });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: post.id,
        title: 'New title',
        body: 'Original body',
        tags: ['cairo', 'food'],
        slug: post.slug,
        status: 'DRAFT',
        publishedAt: null,
      });

      const body = await patch(post.id, { body: 'New body', tags: [] });
      expect(body.status).toBe(200);
      expect(body.body).toMatchObject({
        title: 'New title',
        body: 'New body',
        tags: [],
      });
      expect(await storedPost(post.id)).toMatchObject({
        title: 'New title',
        body: 'New body',
        tags: [],
      });
    });

    it('publishes a draft, then unpublishing and republishing keep the first publish date', async () => {
      const post = await createPost();
      expect(await publicIds()).not.toContain(post.id);

      const published = await patch(post.id, { status: 'PUBLISHED' });
      expect(published.status).toBe(200);
      expect(published.body.status).toBe('PUBLISHED');
      const firstPublish = published.body.publishedAt as string;
      expect(firstPublish).toEqual(expect.any(String));
      expect(await publicIds()).toContain(post.id);
      expect((await http().get(`/api/posts/${post.id}`)).status).toBe(200);

      const unpublished = await patch(post.id, { status: 'DRAFT' });
      expect(unpublished.status).toBe(200);
      expect(unpublished.body).toMatchObject({
        status: 'DRAFT',
        publishedAt: firstPublish,
      });
      expect(await publicIds()).not.toContain(post.id);
      expect((await http().get(`/api/posts/${post.id}`)).status).toBe(404);

      const republished = await patch(post.id, { status: 'PUBLISHED' });
      expect(republished.body).toMatchObject({
        status: 'PUBLISHED',
        publishedAt: firstPublish,
      });
    });

    it('lets the author edit a post that was hidden by moderation, and keeps it hidden', async () => {
      const post = await createPost({ status: 'PUBLISHED' });
      await connection
        .collection('blog_posts')
        .updateOne(
          { _id: new Types.ObjectId(post.id) },
          { $set: { 'moderation.isHidden': true } },
        );

      const res = await patch(post.id, { title: 'Edited while hidden' });

      expect(res.status).toBe(200);
      expect(res.body.isHidden).toBe(true);
      expect((await storedPost(post.id))?.moderation).toMatchObject({
        isHidden: true,
      });
      expect(await publicIds()).not.toContain(post.id);
    });

    it("returns 403 for someone else's hidden post and changes nothing", async () => {
      const post = await createPost({ status: 'PUBLISHED' });
      await connection
        .collection('blog_posts')
        .updateOne(
          { _id: new Types.ObjectId(post.id) },
          { $set: { 'moderation.isHidden': true } },
        );

      const edit = await patch(post.id, { status: 'DRAFT' }, otherCookie);
      const remove = await del(post.id, otherCookie);

      expect(edit.status).toBe(403);
      expect(remove.status).toBe(403);
      expect(await storedPost(post.id)).toMatchObject({
        title: 'Original title',
        status: 'PUBLISHED',
      });
    });

    it.each([
      ['an empty body', {}, 'body'],
      ['a blank title', { title: '   ' }, 'title'],
      ['a null body', { body: null }, 'body'],
      ['a title over 200 characters', { title: 'a'.repeat(201) }, 'title'],
      ['more than 5 distinct tags', { tags: ['a', 'b', 'c', 'd', 'e', 'f'] }, 'tags'],
      ['an unknown status', { status: 'ARCHIVED' }, 'status'],
      ['a slug', { slug: 'my-slug' }, 'slug'],
      ['images (BLG-10)', { images: [] }, 'images'],
      ['an author change', { authorUserId: '507f1f77bcf86cd799439011' }, 'authorUserId'],
    ])('rejects %s with 400 and changes nothing', async (_label, body, field) => {
      const post = await createPost();

      const res = await patch(post.id, body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(JSON.stringify(res.body.details ?? res.body)).toContain(field);
      expect(await storedPost(post.id)).toMatchObject({
        title: 'Original title',
        body: 'Original body',
        slug: post.slug,
        status: 'DRAFT',
      });
    });

    it("returns 403 for another user's post and leaves it unchanged", async () => {
      const post = await createPost({ status: 'PUBLISHED' });

      const res = await patch(
        post.id,
        { title: 'Hijacked', status: 'DRAFT' },
        otherCookie,
      );

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedPost(post.id)).toMatchObject({
        title: 'Original title',
        status: 'PUBLISHED',
      });
    });

    it("returns 403 for another user's draft too", async () => {
      const post = await createPost({}, otherCookie);

      const res = await patch(post.id, { title: 'X' });

      expect(res.status).toBe(403);
    });

    it('returns 404 for an unknown or malformed id', async () => {
      const unknown = await patch(new Types.ObjectId().toHexString(), {
        title: 'X',
      });
      expect(unknown.status).toBe(404);
      expect(unknown.body.code).toBe('NOT_FOUND');

      expect((await patch('not-an-id', { title: 'X' })).status).toBe(404);
    });
  });

  describe('DELETE /api/posts/:id', () => {
    const insertComment = (postId: string, authorUserId = other) =>
      connection.collection('comments').insertOne({
        postId: new Types.ObjectId(postId),
        authorUserId,
        body: 'Nice post',
        moderation: {
          isHidden: false,
          hiddenAt: null,
          hiddenBy: null,
          reason: null,
        },
        editedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    const insertLike = (postId: string, userId = other) =>
      connection.collection('likes').insertOne({
        postId: new Types.ObjectId(postId),
        userId,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    const countFor = (collection: string, postId: string) =>
      connection
        .collection(collection)
        .countDocuments({ postId: new Types.ObjectId(postId) });

    it('rejects unauthenticated requests with 401 and keeps the post', async () => {
      const post = await createPost();

      expect((await del(post.id, '')).status).toBe(401);
      expect(await storedPost(post.id)).not.toBeNull();
    });

    it("returns 403 for another user's post and deletes nothing", async () => {
      const post = await createPost({ status: 'PUBLISHED' });
      await insertComment(post.id);
      await insertLike(post.id);

      const res = await del(post.id, otherCookie);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await storedPost(post.id)).not.toBeNull();
      expect(await countFor('comments', post.id)).toBe(1);
      expect(await countFor('likes', post.id)).toBe(1);
    });

    it("deletes the author's post with its comments and likes, leaving other posts alone", async () => {
      const post = await createPost({ status: 'PUBLISHED' });
      const kept = await createPost({ status: 'PUBLISHED', title: 'Kept' });
      await insertComment(post.id);
      await insertComment(post.id);
      await insertLike(post.id);
      await insertComment(kept.id);
      await insertLike(kept.id);

      const res = await del(post.id);

      expect(res.status).toBe(204);
      expect(res.body).toEqual({});
      expect(await storedPost(post.id)).toBeNull();
      expect(await countFor('comments', post.id)).toBe(0);
      expect(await countFor('likes', post.id)).toBe(0);
      expect(await countFor('comments', kept.id)).toBe(1);
      expect(await countFor('likes', kept.id)).toBe(1);

      expect((await http().get(`/api/posts/${post.id}`)).status).toBe(404);
      expect(await publicIds()).not.toContain(post.id);
      expect(await publicIds()).toContain(kept.id);
      const mine = await http()
        .get('/api/posts/mine')
        .query({ limit: 100 })
        .set('Cookie', janeCookie);
      const mineIds = (mine.body.items as { id: string }[]).map((i) => i.id);
      expect(mineIds).not.toContain(post.id);
      expect(mineIds).toContain(kept.id);
    });

    it('deletes a draft', async () => {
      const post = await createPost();

      expect((await del(post.id)).status).toBe(204);
      expect(await storedPost(post.id)).toBeNull();
    });

    it('returns 404 when deleting the same post twice, and for unknown or malformed ids', async () => {
      const post = await createPost();
      expect((await del(post.id)).status).toBe(204);

      const again = await del(post.id);
      expect(again.status).toBe(404);
      expect(again.body.code).toBe('NOT_FOUND');
      expect((await patch(post.id, { title: 'X' })).status).toBe(404);

      expect((await del(new Types.ObjectId().toHexString())).status).toBe(404);
      expect((await del('not-an-id')).status).toBe(404);
    });
  });
});
