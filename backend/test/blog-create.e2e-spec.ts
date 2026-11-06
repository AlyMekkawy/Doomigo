// Black-box tests for POST /api/posts (BLG-01).
import { Connection } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('POST /api/posts (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let cookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const create = (body: unknown, withCookie: string | undefined = cookie) => {
    const req = http().post('/api/posts').send(body);
    return withCookie ? req.set('Cookie', withCookie) : req;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await connection.collection('blog_posts').deleteMany({});
    await insertUser(connection, {
      email: 'user@example.com',
      password: PASSWORD,
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'user@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    cookie = cookieHeader(res);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('rejects unauthenticated requests', async () => {
    const res = await create({ title: 'T', body: 'B' }, '');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['missing title', { body: 'B' }, 'title'],
    ['missing body', { title: 'T' }, 'body'],
    [
      'too many tags',
      { title: 'T', body: 'B', tags: Array.from({ length: 11 }, (_, i) => `t${i}`) },
      'tags',
    ],
    [
      'bad image type',
      {
        title: 'T',
        body: 'B',
        images: [
          { url: 'u', storageKey: 'k', mimeType: 'image/gif', sizeBytes: 10 },
        ],
      },
      'images.0.mimeType',
    ],
    ['bad status', { title: 'T', body: 'B', status: 'ARCHIVED' }, 'status'],
    [
      'forbidden extra field',
      { title: 'T', body: 'B', authorUserId: 'x' },
      'authorUserId',
    ],
  ])('returns 400 for %s and persists nothing', async (_name, body, field) => {
    const res = await create(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
    expect(await connection.collection('blog_posts').countDocuments()).toBe(0);
  });

  it('creates a draft by default', async () => {
    const res = await create({ title: 'My Trip', body: 'Body', tags: ['Cairo'] });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('DRAFT');
    expect(res.body.publishedAt).toBeNull();
    expect(res.body.tags).toEqual(['cairo']);
    expect(res.body.slug).toMatch(/^my-trip-/);
  });

  it('creates a published post that text search finds', async () => {
    const res = await create({
      title: 'Pyramids guide',
      body: 'Visit early',
      status: 'PUBLISHED',
      images: [
        { url: 'https://x/a.jpg', storageKey: 'a', mimeType: 'image/jpeg', sizeBytes: 100 },
      ],
    });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PUBLISHED');
    expect(res.body.publishedAt).not.toBeNull();
    expect(res.body.images).toHaveLength(1);

    const found = await connection
      .collection('blog_posts')
      .find({ $text: { $search: 'pyramids' }, status: 'PUBLISHED' })
      .toArray();
    expect(found).toHaveLength(1);
  });
});
