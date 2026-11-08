// Black-box tests for PATCH / DELETE /api/posts/:id (author edits and deletes own posts).
// The database is touched only to arrange fixtures and to check cascades.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('PATCH / DELETE /api/posts/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let janeCookie: string;
  let otherCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const insertPost = async (fields: Record<string, unknown> = {}) => {
    const { insertedId } = await connection.collection('blog_posts').insertOne({
      authorUserId: jane,
      title: 'Original',
      slug: `slug-${new Types.ObjectId().toHexString()}`,
      body: 'original body',
      status: 'PUBLISHED',
      publishedAt: at(1),
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: { isHidden: false, hiddenAt: null, hiddenBy: null, reason: null },
      createdAt: at(1),
      updatedAt: at(1),
      ...fields,
    });
    return insertedId;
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
    janeCookie = await login('jane@example.com');
    otherCookie = await login('other@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('PATCH', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const id = await insertPost();
      const res = await http().patch(`/api/posts/${id.toHexString()}`).send({ title: 'X' });
      expect(res.status).toBe(401);
    });

    it('lets the author edit; the change is public and the slug is kept', async () => {
      const id = await insertPost({ slug: 'keep-me' });

      const res = await http()
        .patch(`/api/posts/${id.toHexString()}`)
        .set('Cookie', janeCookie)
        .send({ title: 'Edited', tags: [' Cairo ', 'cairo'] });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        title: 'Edited',
        slug: 'keep-me',
        body: 'original body',
        tags: ['cairo'],
      });

      const page = await http().get(`/api/posts/${id.toHexString()}`);
      expect(page.status).toBe(200);
      expect(page.body.title).toBe('Edited');
    });

    it('sets publishedAt on the first publish of a draft', async () => {
      const id = await insertPost({ status: 'DRAFT', publishedAt: null });

      const res = await http()
        .patch(`/api/posts/${id.toHexString()}`)
        .set('Cookie', janeCookie)
        .send({ status: 'PUBLISHED' });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('PUBLISHED');
      expect(res.body.publishedAt).not.toBeNull();
    });

    it("reports another user's post as 404 and leaves it unchanged", async () => {
      const id = await insertPost();

      const res = await http()
        .patch(`/api/posts/${id.toHexString()}`)
        .set('Cookie', otherCookie)
        .send({ title: 'Hijacked' });

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      const doc = await connection.collection('blog_posts').findOne({ _id: id });
      expect(doc?.title).toBe('Original');
    });

    it('returns 404 for a malformed or unknown id', async () => {
      const bad = await http()
        .patch('/api/posts/nope')
        .set('Cookie', janeCookie)
        .send({ title: 'X' });
      const unknown = await http()
        .patch(`/api/posts/${new Types.ObjectId().toHexString()}`)
        .set('Cookie', janeCookie)
        .send({ title: 'X' });

      expect(bad.status).toBe(404);
      expect(unknown.status).toBe(404);
    });

    it('rejects an empty body, bad fields and images with 400', async () => {
      const id = await insertPost();
      const patch = (body: Record<string, unknown>) =>
        http().patch(`/api/posts/${id.toHexString()}`).set('Cookie', janeCookie).send(body);

      for (const body of [{}, { title: '' }, { status: 'X' }, { images: [] }]) {
        const res = await patch(body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('DELETE', () => {
    it('rejects unauthenticated requests with 401', async () => {
      const id = await insertPost();
      const res = await http().delete(`/api/posts/${id.toHexString()}`);
      expect(res.status).toBe(401);
    });

    it("reports another user's post as 404 and keeps it", async () => {
      const id = await insertPost();

      const res = await http()
        .delete(`/api/posts/${id.toHexString()}`)
        .set('Cookie', otherCookie);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
      expect(
        await connection.collection('blog_posts').countDocuments({ _id: id }),
      ).toBe(1);
    });

    it('lets the author delete the post with its comments and likes', async () => {
      const id = await insertPost();
      await connection.collection('comments').insertOne({
        postId: id,
        authorUserId: jane,
        body: 'hi',
        createdAt: at(2),
      });
      await connection.collection('likes').insertOne({
        postId: id,
        userId: jane,
        createdAt: at(2),
      });

      const res = await http()
        .delete(`/api/posts/${id.toHexString()}`)
        .set('Cookie', janeCookie);

      expect(res.status).toBe(204);
      expect((await http().get(`/api/posts/${id.toHexString()}`)).status).toBe(404);
      expect(
        await connection.collection('comments').countDocuments({ postId: id }),
      ).toBe(0);
      expect(
        await connection.collection('likes').countDocuments({ postId: id }),
      ).toBe(0);

      const again = await http()
        .delete(`/api/posts/${id.toHexString()}`)
        .set('Cookie', janeCookie);
      expect(again.status).toBe(404);
    });
  });
});
