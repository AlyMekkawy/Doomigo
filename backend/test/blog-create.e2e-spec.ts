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
  const create = (body: object, withCookie: string | undefined = cookie) => {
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
      { title: 'T', body: 'B', tags: Array.from({ length: 6 }, (_, i) => `t${i}`) },
      'tags',
    ],
    ['tag over 30 chars', { title: 'T', body: 'B', tags: ['a'.repeat(31)] }, 'tags'],
    [
      'images (attached afterwards via POST /api/posts/:id/images, BLG-10)',
      { title: 'T', body: 'B', images: [] },
      'images',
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

  // Search itself is BLG-09; BLG-01 only has to store the published state and date.
  it('creates a published post with publishedAt set', async () => {
    const res = await create({
      title: 'Pyramids guide',
      body: 'Visit early',
      status: 'PUBLISHED',
    });

    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PUBLISHED');
    expect(res.body.publishedAt).not.toBeNull();
    expect(res.body.images).toEqual([]);

    const stored = await connection.collection('blog_posts').findOne({});
    expect(stored).toMatchObject({ status: 'PUBLISHED' });
    expect(stored?.publishedAt).toBeInstanceOf(Date);
  });

  it('stores tags trimmed, lowercased and de-duplicated (BLG-08)', async () => {
    const res = await create({
      title: 'T',
      body: 'B',
      tags: [' Cairo ', 'cairo', 'CAIRO', 'Food'],
    });

    expect(res.status).toBe(201);
    expect(res.body.tags).toEqual(['cairo', 'food']);
  });

  it('counts distinct tags toward the 5-tag limit (BLG-08)', async () => {
    const five = ['a', 'b', 'c', 'd', 'e'];

    const withDuplicates = await create({
      title: 'T',
      body: 'B',
      tags: [...five, 'A', ' b '],
    });
    expect(withDuplicates.status).toBe(201);
    expect(withDuplicates.body.tags).toEqual(five);

    const sixDistinct = await create({ title: 'T', body: 'B', tags: [...five, 'f'] });
    expect(sixDistinct.status).toBe(400);
    expect(sixDistinct.body.details.tags.length).toBeGreaterThan(0);
  });
});
