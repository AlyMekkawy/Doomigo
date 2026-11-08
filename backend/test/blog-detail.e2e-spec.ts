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
  const get = (id: string | Types.ObjectId) => http().get(`/api/posts/${id.toString()}`);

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

  const insertComment = (postId: Types.ObjectId, fields: Record<string, unknown>) =>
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
    await insertComment(id, { body: 'first', createdAt: at(3), editedAt: at(5) });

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
      itinerary: null,
      comments: [
        {
          id: expect.any(String),
          author: { id: sam.toString(), name: 'Sam Roe' },
          body: 'first',
          createdAt: at(3).toISOString(),
          editedAt: at(5).toISOString(),
        },
        {
          id: expect.any(String),
          author: { id: sam.toString(), name: 'Sam Roe' },
          body: 'second',
          createdAt: at(4).toISOString(),
          editedAt: null,
        },
      ],
    });
    expect(JSON.stringify(res.body)).not.toContain('private-key');
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('leaves out hidden comments and comments by deactivated authors', async () => {
    const id = await insertPost({});
    await insertComment(id, { body: 'visible' });
    await insertComment(id, { body: 'hidden one', moderation: moderation(true) });
    await insertComment(id, { body: 'from gone', authorUserId: gone });

    const res = await get(id);

    expect(res.status).toBe(200);
    expect((res.body.comments as { body: string }[]).map((c) => c.body)).toEqual([
      'visible',
    ]);
  });

  it('returns an empty comments array for a post without comments', async () => {
    const res = await get(await insertPost({}));

    expect(res.body.comments).toEqual([]);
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

  describe('attached itinerary (BLG-13)', () => {
    const insertItinerary = async (visibility: string) => {
      const _id = new Types.ObjectId();
      await connection.collection('itineraries').insertOne({
        _id,
        ownerUserId: jane,
        title: 'Cairo trip',
        visibility,
        days: [],
        createdAt: at(1),
        updatedAt: at(1),
      });
      return _id;
    };

    it('shows a public itinerary as { id, title }', async () => {
      const itineraryId = await insertItinerary('PUBLIC');
      const id = await insertPost({ itineraryId });

      const res = await get(id);

      expect(res.status).toBe(200);
      expect(res.body.itinerary).toEqual({
        id: itineraryId.toString(),
        title: 'Cairo trip',
      });
    });

    it('shows null when the attached itinerary is private', async () => {
      const itineraryId = await insertItinerary('PRIVATE');
      const id = await insertPost({ itineraryId });

      const res = await get(id);

      expect(res.status).toBe(200);
      expect(res.body.itinerary).toBeNull();
    });
  });
});
