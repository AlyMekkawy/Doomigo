// Black-box tests for GET /api/authors/:id (BLG-12). The database is touched only to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('GET /api/authors/:id (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let other: Types.ObjectId;
  let gone: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const get = (id: string, query: Record<string, string | number> = {}) =>
    http().get(`/api/authors/${id}`).query(query);

  const insertPost = (fields: Record<string, unknown>) =>
    connection.collection('blog_posts').insertOne({
      authorUserId: jane,
      slug: `slug-${new Types.ObjectId().toHexString()}`,
      body: 'body',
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

  const insertItinerary = (fields: Record<string, unknown>) =>
    connection.collection('itineraries').insertOne({
      ownerUserId: jane,
      visibility: 'PUBLIC',
      publishedAt: at(1),
      countryIds: ['EG'],
      startDate: '2026-11-01',
      days: [],
      moderation: { isHidden: false },
      createdAt: at(1),
      updatedAt: at(1),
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
    other = await insertUser(connection, {
      email: 'other@example.com',
      password: 'secret123',
      name: 'Other Person',
    });
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: 'secret123',
      name: 'Gone User',
      status: 'DEACTIVATED',
    });

    await insertPost({ title: 'Old post', publishedAt: at(1) });
    await insertPost({ title: 'New post', publishedAt: at(3) });
    await insertPost({ title: 'Draft', status: 'DRAFT', publishedAt: null });
    await insertPost({
      title: 'Hidden',
      moderation: {
        isHidden: true,
        hiddenAt: at(4),
        hiddenBy: jane,
        reason: 'spam',
      },
    });
    await insertPost({ title: 'Not Jane', authorUserId: other });

    await insertItinerary({ title: 'Public trip' });
    await insertItinerary({
      title: 'Private trip',
      visibility: 'PRIVATE',
      publishedAt: null,
    });
    await insertItinerary({ title: 'Not Jane trip', ownerUserId: other });
    await insertPost({ title: 'By deactivated', authorUserId: gone });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('shows name, join date, published posts and public itineraries to a guest', async () => {
    const res = await get(jane.toHexString());

    expect(res.status).toBe(200);
    expect(res.body.id).toBe(jane.toHexString());
    expect(res.body.name).toBe('Jane Doe');
    expect(typeof res.body.joinedAt).toBe('string');
    expect(res.body.posts.items.map((p: { title: string }) => p.title)).toEqual(
      ['New post', 'Old post'],
    );
    expect(res.body.posts.total).toBe(2);
    expect(
      res.body.itineraries.items.map((i: { title: string }) => i.title),
    ).toEqual(['Public trip']);
    expect(res.body.itineraries.total).toBe(1);
    expect(JSON.stringify(res.body)).not.toContain('jane@example.com');
  });

  it('paginates the lists', async () => {
    const res = await get(jane.toHexString(), { page: 2, limit: 1 });

    expect(res.status).toBe(200);
    expect(res.body.posts.items.map((p: { title: string }) => p.title)).toEqual(
      ['Old post'],
    );
    expect(res.body.posts.page).toBe(2);
    expect(res.body.posts.total).toBe(2);
  });

  it('rejects an invalid page size', async () => {
    expect((await get(jane.toHexString(), { limit: 1000 })).status).toBe(400);
  });

  it('returns 404 for a deactivated, unknown or malformed id', async () => {
    expect((await get(gone.toHexString())).status).toBe(404);
    expect((await get(new Types.ObjectId().toHexString())).status).toBe(404);
    expect((await get('not-an-id')).status).toBe(404);
  });
});
