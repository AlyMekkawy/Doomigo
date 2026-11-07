// Black-box tests for ACC-14: GET /api/admin/accounts
// (paginated account list with search by name/email and filters by role and status).
// The database is touched only to arrange fixtures.
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

const assignment = (providerType: 'AIRLINE' | 'HOTEL') => ({
  providerType,
  providerId: new Types.ObjectId(),
  assignedAt: new Date(),
  assignedBy: new Types.ObjectId(),
});

// Registration dates one day apart, oldest first, so the expected order is fixed.
const at = (day: number) => new Date(Date.UTC(2026, 9, day));

const FIXTURES = [
  { email: 'admin@example.com', name: 'Root Admin', role: 'ADMIN', createdAt: at(1) },
  { email: 'jane.doe@example.com', name: 'Jane Doe', createdAt: at(2) },
  { email: 'sky@airline.test', name: 'Sky Ops', role: 'AIRLINE_MODERATOR', moderatorAssignment: assignment('AIRLINE'), createdAt: at(3) },
  { email: 'front.desk@hotel.test', name: 'Front Desk', role: 'HOTEL_MODERATOR', moderatorAssignment: assignment('HOTEL'), createdAt: at(4) },
  { email: 'bob@example.com', name: 'Bob Janeway', status: 'SUSPENDED', createdAt: at(5) },
  { email: 'gone@example.com', name: 'Gone User', status: 'DEACTIVATED', deactivatedAt: at(7), createdAt: at(6) },
  { email: 'a.b+c@example.com', name: 'Regex (Tester)', createdAt: at(7) },
];

describe('GET /api/admin/accounts (ACC-14, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const list = (query: Record<string, string | number> = {}, cookie = adminCookie) =>
    http().get('/api/admin/accounts').query(query).set('Cookie', cookie);
  const emails = (res: request.Response) =>
    (res.body.items as { email: string }[]).map((i) => i.email);
  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    for (const fixture of FIXTURES) {
      await insertUser(connection, { ...fixture, password: PASSWORD });
    }
    adminCookie = await loggedIn('admin@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lists every account, newest registration first, with the required columns only', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: FIXTURES.length });
    expect(emails(res)).toEqual([...FIXTURES].reverse().map((f) => f.email));
    expect(res.body.items[1]).toEqual({
      id: expect.any(String),
      name: 'Gone User',
      email: 'gone@example.com',
      role: 'TRAVELER',
      status: 'DEACTIVATED',
      registeredAt: at(6).toISOString(),
    });
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|tokenVersion|failedLoginAttempts/);
  });

  it('paginates with page and limit and reports the full total', async () => {
    const first = await list({ page: 1, limit: 3 });
    const third = await list({ page: 3, limit: 3 });
    const beyond = await list({ page: 9, limit: 3 });

    expect(first.body).toMatchObject({ page: 1, limit: 3, total: 7 });
    expect(emails(first)).toEqual(['a.b+c@example.com', 'gone@example.com', 'bob@example.com']);
    expect(emails(third)).toEqual(['admin@example.com']);
    expect(beyond.status).toBe(200);
    expect(beyond.body).toMatchObject({ items: [], total: 7 });
  });

  it('searches name or email, case-insensitively and by partial match', async () => {
    const byName = await list({ search: 'JANE' });
    const byEmail = await list({ search: 'hotel.test' });

    expect(emails(byName)).toEqual(['bob@example.com', 'jane.doe@example.com']);
    expect(byName.body.total).toBe(2);
    expect(emails(byEmail)).toEqual(['front.desk@hotel.test']);
  });

  it('treats regex characters in the search literally', async () => {
    expect(emails(await list({ search: 'a.b+c' }))).toEqual(['a.b+c@example.com']);
    expect(emails(await list({ search: '(Tester)' }))).toEqual(['a.b+c@example.com']);
    expect((await list({ search: '.*' })).body.total).toBe(0);
  });

  it('filters by role and by status', async () => {
    expect(emails(await list({ role: 'AIRLINE_MODERATOR' }))).toEqual(['sky@airline.test']);
    expect(emails(await list({ status: 'SUSPENDED' }))).toEqual(['bob@example.com']);
    expect((await list({ role: 'TRAVELER' })).body.total).toBe(4);
  });

  it('combines search, role and status filters', async () => {
    const res = await list({ search: 'jane', role: 'TRAVELER', status: 'ACTIVE' });

    expect(emails(res)).toEqual(['jane.doe@example.com']);
    expect(res.body.total).toBe(1);
  });

  it.each([
    [{ page: 0 }, 'page'],
    [{ limit: 101 }, 'limit'],
    [{ role: 'SUPERUSER' }, 'role'],
    [{ status: 'BANNED' }, 'status'],
    [{ search: 'x'.repeat(101) }, 'search'],
    [{ sort: 'email' }, 'sort'],
  ])('rejects invalid query %j with 400 VALIDATION_FAILED', async (query, field) => {
    const res = await list(query);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details).toHaveProperty(field);
  });

  it('requires a session', async () => {
    const res = await http().get('/api/admin/accounts');

    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it('does not expose the replaced GET /api/admin/users route', async () => {
    const res = await http().get('/api/admin/users').set('Cookie', adminCookie);

    expect(res.status).toBe(404);
  });

  it('publishes only the renamed account-list path in Swagger', () => {
    const document = SwaggerModule.createDocument(
      testApp.app,
      new DocumentBuilder().build(),
    );

    expect(document.paths['/api/admin/accounts']?.get).toBeDefined();
    expect(document.paths['/api/admin/users']?.get).toBeUndefined();
    expect(
      document.paths['/api/admin/users/{id}/reset-password']?.post,
    ).toBeDefined();
  });

  it.each(['jane.doe@example.com', 'sky@airline.test', 'front.desk@hotel.test'])(
    'forbids non-admin %s',
    async (email) => {
      const res = await list({}, await loggedIn(email));

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    },
  );
});
