// Black-box tests for GET /api/posts/:id (public post page with comments).
// The database is touched only to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const at = (day: number) => new Date(Date.UTC(2026, 9, day));
const moderation = (isHidden = false) => ({
  isHidden,
  hiddenAt: null,
  hiddenBy: null,
  reason: null,
});

describe('GET /api/posts/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let sam: Types.ObjectId;
  let gone: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const get = (
    id: string | Types.ObjectId,
    query: Record<string, number> = {},
  ) => http().get(`/api/posts/${id.toString()}`).query(query);

  const insertPost = async (fields: Record<string, unknown>) => {
    const _id = new Types.ObjectId();
    await connection.collection('blog_posts').insertOne({
      _id,
      authorUserId: jane,
      title: 'A post',
      slug: `slug-${_id.toHexString()}`,
      body: 'full body text',
      status: 'PUBLISHED',
      publishedAt: at(1),
      tags: ['cairo'],
      images: [],
      likeCount: 0,
      commentCount: 0,
      moderation: moderation(),
      createdAt: at(1),
      updatedAt: at(1),
      ...fields,
    });
    return _id;
  };

  const insertComment = (
    postId: Types.ObjectId,
    fields: Record<string, unknown>,
  ) =>
    connection.collection('comments').insertOne({
      postId,
      authorUserId: sam,
      body: 'a comment',
      moderation: moderation(),
      editedAt: null,
      createdAt: at(2),
      updatedAt: at(2),
      ...fields,
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: 'secret123',
      name: 'Jane Doe',
    });
    sam = await insertUser(connection, {
      email: 'sam@example.com',
      password: 'secret123',
      name: 'Sam Roe',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: 'secret123',
      name: 'Gone User',
      status: 'DEACTIVATED',
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lets a guest open a published post with body, tags, images, likes and comments', async () => {
    const id = await insertPost({
      title: 'Cairo guide',
      tags: ['cairo', 'food'],
      likeCount: 3,
      commentCount: 2,
      images: [
        {
          _id: new Types.ObjectId(),
          url: 'https://cdn/a.jpg',
          storageKey: 'private-key',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          uploadedAt: at(1),
        },
      ],
    });
    await insertComment(id, { body: 'second', createdAt: at(4) });
    await insertComment(id, {
      body: 'first',
      createdAt: at(3),
      editedAt: at(5),
    });

    const res = await get(id);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: id.toString(),
      slug: expect.any(String),
      title: 'Cairo guide',
      body: 'full body text',
      author: { id: jane.toString(), name: 'Jane Doe' },
      publishedAt: at(1).toISOString(),
      tags: ['cairo', 'food'],
      images: [{ url: 'https://cdn/a.jpg' }],
      likeCount: 3,
      commentCount: 2,
      isHidden: false,
      itinerary: null,
      likedByMe: false,
      comments: {
        items: [
          {
            id: expect.any(String),
            author: { id: sam.toString(), name: 'Sam Roe' },
            body: 'first',
            createdAt: at(3).toISOString(),
            editedAt: at(5).toISOString(),
            isHidden: false,
          },
          {
            id: expect.any(String),
            author: { id: sam.toString(), name: 'Sam Roe' },
            body: 'second',
            createdAt: at(4).toISOString(),
            editedAt: null,
            isHidden: false,
          },
        ],
        page: 1,
        limit: 10,
        total: 2,
      },
    });
    expect(JSON.stringify(res.body)).not.toContain('private-key');
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('leaves out hidden comments and shows a deactivated commenter as "Deleted user" (ACC-12)', async () => {
    const id = await insertPost({});
    await insertComment(id, { body: 'visible', createdAt: at(2) });
    await insertComment(id, {
      body: 'hidden one',
      createdAt: at(3),
      moderation: moderation(true),
    });
    await insertComment(id, {
      body: 'from gone',
      authorUserId: gone,
      createdAt: at(4),
    });

    const res = await get(id);

    expect(res.status).toBe(200);
    const items = res.body.comments.items as {
      body: string;
      author: unknown;
    }[];
    expect(items.map((c) => c.body)).toEqual(['visible', 'from gone']);
    expect(items[1].author).toEqual({ id: null, name: 'Deleted user' });
    expect(res.body.comments.total).toBe(2);
    expect(JSON.stringify(res.body)).not.toContain(gone.toString());
    expect(JSON.stringify(res.body)).not.toContain('Gone User');
  });

  it('returns an empty comments page for a post without comments', async () => {
    const res = await get(await insertPost({}));

    expect(res.body.comments).toEqual({
      items: [],
      page: 1,
      limit: 10,
      total: 0,
    });
  });

  it('paginates comments, 10 per page by default, oldest first (GEN-05)', async () => {
    const id = await insertPost({});
    for (let day = 1; day <= 12; day++) {
      await insertComment(id, { body: `c${day}`, createdAt: at(day) });
    }

    const first = await get(id);
    const second = await get(id, { page: 2 });

    expect(first.body.comments).toMatchObject({
      page: 1,
      limit: 10,
      total: 12,
    });
    expect(
      (first.body.comments.items as { body: string }[]).map((c) => c.body),
    ).toEqual(['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8', 'c9', 'c10']);
    expect(
      (second.body.comments.items as { body: string }[]).map((c) => c.body),
    ).toEqual(['c11', 'c12']);
  });

  it('rejects an invalid comment page size', async () => {
    const res = await get(await insertPost({}), { limit: 101 });

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['a draft', { status: 'DRAFT', publishedAt: null }],
    ['a hidden post', { moderation: moderation(true) }],
    ['a post by a deactivated author', { __gone: true }],
  ])('returns 404 for %s', async (_name, fields) => {
    const { __gone, ...rest } = fields as Record<string, unknown>;
    const id = await insertPost(__gone ? { authorUserId: gone } : rest);

    const res = await get(id);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });

  it.each([
    ['an unknown id', new Types.ObjectId().toString()],
    ['a malformed id', 'not-an-id'],
  ])('returns 404 for %s', async (_name, id) => {
    const res = await get(id);

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
  });
});
