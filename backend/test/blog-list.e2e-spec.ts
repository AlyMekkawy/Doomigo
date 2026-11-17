// Black-box tests for GET /api/posts (public paginated list, tag filter).
// The database is touched only to arrange fixtures.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const at = (day: number) => new Date(Date.UTC(2026, 9, day));

describe('GET /api/posts (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let gone: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const list = (query: Record<string, string | number> = {}) =>
    http().get('/api/posts').query(query);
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
      moderation: { isHidden: false, hiddenAt: null, hiddenBy: null, reason: null },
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
    gone = await insertUser(connection, {
      email: 'gone@example.com',
      password: 'secret123',
      name: 'Gone User',
      status: 'DEACTIVATED',
    });

    await insertPost({ title: 'Oldest', publishedAt: at(1), tags: ['cairo'] });
    await insertPost({
      title: 'Middle',
      publishedAt: at(2),
      tags: ['dubai', 'cairo'],
      likeCount: 3,
      commentCount: 4,
      images: [
        {
          _id: new Types.ObjectId(),
          url: 'https://cdn/a.jpg',
          storageKey: 'private-key',
          mimeType: 'image/jpeg',
          sizeBytes: 10,
          uploadedAt: at(2),
        },
      ],
    });
    await insertPost({ title: 'Newest', publishedAt: at(3), tags: ['dubai'] });
    await insertPost({ title: 'Draft', status: 'DRAFT', publishedAt: null });
    await insertPost({
      title: 'Hidden',
      publishedAt: at(4),
      moderation: { isHidden: true, hiddenAt: at(4), hiddenBy: jane, reason: 'spam' },
    });
    await insertPost({ title: 'By deactivated', authorUserId: gone, publishedAt: at(5) });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lets a guest list published posts newest first, without drafts, hidden or deactivated-author posts', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 3 });
    expect(titles(res)).toEqual(['Newest', 'Middle', 'Oldest']);
  });

  it('returns the list fields only, with a thumbnail and the author name', async () => {
    const res = await list({ tag: 'cairo', limit: 1 });
    const item = res.body.items[0];

    expect(item).toEqual({
      id: expect.any(String),
      slug: expect.any(String),
      title: 'Middle',
      author: { id: jane.toString(), name: 'Jane Doe' },
      publishedAt: at(2).toISOString(),
      tags: ['dubai', 'cairo'],
      thumbnail: 'https://cdn/a.jpg',
      likeCount: 3,
      commentCount: 4,
      // BLG-09: the start of the body; the full body (no `body` field) stays on the post page.
      excerpt: 'secret body text',
    });
    expect(JSON.stringify(res.body)).not.toContain('private-key');
    expect(JSON.stringify(res.body)).not.toContain('jane@example.com');
  });

  it('filters by tag, case-insensitively', async () => {
    const res = await list({ tag: ' CAIRO ' });

    expect(res.body.total).toBe(2);
    expect(titles(res)).toEqual(['Middle', 'Oldest']);
    expect((await list({ tag: 'nope' })).body).toMatchObject({ items: [], total: 0 });
  });

  it('paginates', async () => {
    const first = await list({ limit: 2 });
    const second = await list({ limit: 2, page: 2 });

    expect(first.body).toMatchObject({ page: 1, limit: 2, total: 3 });
    expect(titles(first)).toEqual(['Newest', 'Middle']);
    expect(titles(second)).toEqual(['Oldest']);
  });

  it('hides posts by a deactivated author instead of renaming them', async () => {
    const res = await list();

    expect(titles(res)).not.toContain('By deactivated');
    expect(JSON.stringify(res.body)).not.toContain('Deleted user');
    expect(JSON.stringify(res.body)).not.toContain('Gone User');
  });

  it("keeps a suspended author's posts visible under their name (ACC-16)", async () => {
    const suspended = await insertUser(connection, {
      email: 'suspended@example.com',
      password: 'secret123',
      name: 'Sus Pended',
      status: 'SUSPENDED',
    });
    const { insertedId } = await insertPost({
      title: 'By suspended',
      authorUserId: suspended,
      publishedAt: at(6),
    });
    try {
      const res = await list();

      expect(titles(res)[0]).toBe('By suspended');
      expect(res.body.items[0].author).toEqual({
        id: suspended.toString(),
        name: 'Sus Pended',
      });
    } finally {
      await connection.collection('blog_posts').deleteOne({ _id: insertedId });
    }
  });

  it.each([
    ['limit above 100', { limit: 101 }, 'limit'],
    ['page 0', { page: 0 }, 'page'],
    ['unknown param', { sort: 'x' }, 'sort'],
    ['a tag over 30 characters (BLG-08)', { tag: 'x'.repeat(31) }, 'tag'],
  ])('returns 400 for %s', async (_name, query, field) => {
    const res = await list(query);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  });
});
