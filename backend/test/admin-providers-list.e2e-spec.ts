// GET /api/admin/providers: every hotel and airline for the admin console (ACC-15, GEN-05).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('Admin providers list (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let admin: string;
  let traveler: string;
  const nileAir = new Types.ObjectId();
  const deltaSky = new Types.ObjectId();
  const nileView = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const list = (cookie?: string, query: Record<string, string | number> = {}) => {
    const req = http().get('/api/admin/providers').query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const names = (res: request.Response) =>
    res.body.items.map((p: { name: string }) => p.name);

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    const createdAt = new Date('2026-01-01T00:00:00Z');

    await connection.collection('airlines').insertMany([
      { _id: nileAir, name: 'Nile Air', code: 'NL', isActive: true, createdAt },
      { _id: deltaSky, name: 'Delta Sky', code: 'DS', isActive: false, createdAt },
    ]);
    await connection.collection('hotels').insertMany([
      { _id: nileView, name: 'Nile View Hotel', isActive: true, createdAt },
      { _id: new Types.ObjectId(), name: 'Aswan Lodge', isActive: true, createdAt },
    ]);
    await insertUser(connection, { email: 'admin@doomigo.test', password: PASSWORD, role: 'ADMIN' });
    await insertUser(connection, { email: 'jane@example.com', password: PASSWORD });
    admin = await login('admin@doomigo.test');
    traveler = await login('jane@example.com');
  });

  afterAll(async () => {
    await testApp.close();
  });

  it('lists hotels and airlines together, sorted by name, active or not', async () => {
    const res = await list(admin);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 4 });
    expect(names(res)).toEqual(['Aswan Lodge', 'Delta Sky', 'Nile Air', 'Nile View Hotel']);
    expect(res.body.items[1]).toEqual({
      id: deltaSky.toString(),
      type: 'airline',
      name: 'Delta Sky',
      isActive: false,
      createdAt: '2026-01-01T00:00:00.000Z',
    });
  });

  it('filters by type, status and name', async () => {
    expect(names(await list(admin, { type: 'hotel' }))).toEqual(['Aswan Lodge', 'Nile View Hotel']);
    expect(names(await list(admin, { status: 'INACTIVE' }))).toEqual(['Delta Sky']);
    expect(names(await list(admin, { q: 'NILE', type: 'airline' }))).toEqual(['Nile Air']);
  });

  it('pages the list (GEN-05)', async () => {
    const res = await list(admin, { page: 2, limit: 3 });
    expect(res.body).toMatchObject({ page: 2, limit: 3, total: 4 });
    expect(names(res)).toEqual(['Nile View Hotel']);
  });

  it('is admin only and validates its filters', async () => {
    expect((await list()).status).toBe(401);
    expect((await list(traveler)).status).toBe(403);
    const bad = await list(admin, { type: 'ship' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
  });
});
