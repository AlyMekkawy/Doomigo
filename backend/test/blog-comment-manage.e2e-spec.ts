// Black-box tests for PATCH and DELETE /api/comments/:id (BLG-07).
// The database is touched only to arrange fixtures and to check what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = (day: number) => new Date(Date.UTC(2026, 9, day));
const moderation = (isHidden = false) => ({
  isHidden,
  hiddenAt: null,
  hiddenBy: null,
  reason: null,
});

describe('PATCH and DELETE /api/comments/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId; // post author
  let sam: Types.ObjectId; // commenter
  let gone: Types.ObjectId; // deactivated post author
  let samCookie: string;
  let maxCookie: string; // another user

  const http = () => request(testApp.app.getHttpServer());
  const patch = (
    id: string | Types.ObjectId,
    body: unknown,
    cookie: string | undefined,
  ) => {
    const req = http()
      .patch(`/api/comments/${id.toString()}`)
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const del = (id: string | Types.ObjectId, cookie: string | undefined) => {
    const req = http().delete(`/api/comments/${id.toString()}`);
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
      commentCount: 1,
      moderation: moderation(),
      createdAt: at(1),
      updatedAt: at(1),
      ...fields,
    });
    return _id;
  };

  const insertComment = async (
    postId: Types.ObjectId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('comments').insertOne({
      _id,
      postId,
      authorUserId: sam,
      body: 'original',
      moderation: moderation(),
      editedAt: null,
      createdAt: at(2),
      updatedAt: at(2),
      ...fields,
    });
    return _id;
  };

  const stored = (id: Types.ObjectId) =>
    connection.collection('comments').findOne({ _id: id });
  const commentCount = async (postId: Types.ObjectId) =>
    (await connection.collection('blog_posts').findOne({ _id: postId }))
      ?.commentCount as number;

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
    await insertUser(connection, {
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
    samCookie = await login('sam@example.com');
    maxCookie = await login('max@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('PATCH', () => {
    it('lets the author edit: trims the body, sets editedAt, shows on the post page', async () => {
      const postId = await insertPost();
      const id = await insertComment(postId);

      const res = await patch(id, { body: '  Edited text  ' }, samCookie);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: id.toString(),
        author: { id: sam.toString(), name: 'Sam Roe' },
        body: 'Edited text',
        createdAt: at(2).toISOString(),
        editedAt: expect.any(String),
      });
      expect((await stored(id))?.body).toBe('Edited text');
      expect((await stored(id))?.editedAt).toBeInstanceOf(Date);

      const page = await http().get(`/api/posts/${postId.toString()}`);
      expect(page.body.comments.items[0]).toMatchObject({
        body: 'Edited text',
        editedAt: expect.any(String),
      });
    });

    it('rejects a guest with 401', async () => {
      const id = await insertComment(await insertPost());

      const res = await patch(id, { body: 'x' }, undefined);

      expect(res.status).toBe(401);
      expect((await stored(id))?.body).toBe('original');
    });

    it("rejects editing someone else's comment with 403", async () => {
      const id = await insertComment(await insertPost());

      const res = await patch(id, { body: 'hijack' }, maxCookie);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect((await stored(id))?.body).toBe('original');
    });

    it.each([
      ['missing', {}],
      ['empty', { body: '' }],
      ['whitespace only', { body: '   ' }],
      ['over 500 characters', { body: 'a'.repeat(501) }],
      ['an unknown field', { body: 'ok', extra: 1 }],
    ])('rejects a body that is %s with 400', async (_label, body) => {
      const id = await insertComment(await insertPost());

      const res = await patch(id, body, samCookie);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect((await stored(id))?.body).toBe('original');
    });

    it.each([
      ['an unknown id', () => new Types.ObjectId().toString()],
      ['a malformed id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, makeId) => {
      const res = await patch(makeId(), { body: 'x' }, samCookie);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 for a hidden comment', async () => {
      const id = await insertComment(await insertPost(), {
        moderation: moderation(true),
      });

      expect((await patch(id, { body: 'x' }, samCookie)).status).toBe(404);
    });

    it.each([
      ['a draft', { status: 'DRAFT', publishedAt: null }],
      ['a hidden post', { moderation: moderation(true) }],
      ['a post by a deactivated author', { __gone: true }],
    ])('returns 404 when the post is %s', async (_label, fields) => {
      const { __gone, ...rest } = fields as Record<string, unknown>;
      const postId = await insertPost(__gone ? { authorUserId: gone } : rest);
      const id = await insertComment(postId);

      const res = await patch(id, { body: 'x' }, samCookie);

      expect(res.status).toBe(404);
      expect((await stored(id))?.body).toBe('original');
    });
  });

  describe('DELETE', () => {
    it('lets the author delete: 204, comment gone, commentCount decremented', async () => {
      const postId = await insertPost({ commentCount: 2 });
      const id = await insertComment(postId);
      await insertComment(postId, { body: 'other' });

      const res = await del(id, samCookie);

      expect(res.status).toBe(204);
      expect(await stored(id)).toBeNull();
      expect(await commentCount(postId)).toBe(1);

      const page = await http().get(`/api/posts/${postId.toString()}`);
      expect(page.body.comments.total).toBe(1);
      expect(page.body.commentCount).toBe(1);
    });

    it('returns 404 when deleting the same comment again and keeps the count', async () => {
      const postId = await insertPost({ commentCount: 1 });
      const id = await insertComment(postId);
      await del(id, samCookie);

      const res = await del(id, samCookie);

      expect(res.status).toBe(404);
      expect(await commentCount(postId)).toBe(0);
    });

    it('rejects a guest with 401', async () => {
      const postId = await insertPost();
      const id = await insertComment(postId);

      expect((await del(id, undefined)).status).toBe(401);
      expect(await stored(id)).not.toBeNull();
      expect(await commentCount(postId)).toBe(1);
    });

    it("rejects deleting someone else's comment with 403", async () => {
      const postId = await insertPost();
      const id = await insertComment(postId);

      const res = await del(id, maxCookie);

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
      expect(await stored(id)).not.toBeNull();
      expect(await commentCount(postId)).toBe(1);
    });

    it.each([
      ['an unknown id', () => new Types.ObjectId().toString()],
      ['a malformed id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, makeId) => {
      const res = await del(makeId(), samCookie);

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 and keeps everything when the post is a draft', async () => {
      const postId = await insertPost({ status: 'DRAFT', publishedAt: null });
      const id = await insertComment(postId);

      expect((await del(id, samCookie)).status).toBe(404);
      expect(await stored(id)).not.toBeNull();
      expect(await commentCount(postId)).toBe(1);
    });
  });
});
