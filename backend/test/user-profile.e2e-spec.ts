// ACC-11 / ACC-09: GET /api/users/me, the signed-in account's own profile (Project Description
// §8.1). Always the session user; any role.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('GET /api/users/me (e2e, ACC-11)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const getMe = (cookie?: string) => {
    const req = http().get('/api/users/me');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection
      .collection('countries')
      .insertOne({ _id: 'EG', name: 'Egypt', currency: 'EGP' } as never);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('returns the profile, including what PATCH /api/users/me saved', async () => {
    const id = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Traveler',
    });
    const cookie = await login('jane@example.com');

    const before = await getMe(cookie);
    expect(before.status).toBe(200);
    expect(before.body).toEqual({
      id: id.toString(),
      name: 'Jane Traveler',
      email: 'jane@example.com',
      role: 'TRAVELER',
      phone: null,
      displayCurrency: null,
    });

    const patched = await http()
      .patch('/api/users/me')
      .set('Cookie', cookie)
      .send({ phone: '+201001234567', displayCurrency: 'EGP' });
    expect(patched.status).toBe(200);

    const after = await getMe(cookie);
    expect(after.body).toEqual(patched.body);
    expect(after.body).toMatchObject({
      phone: '+201001234567',
      displayCurrency: 'EGP',
    });
    // Never the password hash or any internal field.
    expect(Object.keys(after.body).sort()).toEqual(
      ['displayCurrency', 'email', 'id', 'name', 'phone', 'role'].sort(),
    );
  });

  it('is always the session user, for every role', async () => {
    const adminId = await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    const moderatorId = await insertUser(connection, {
      email: 'ops@airline.test',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: new Types.ObjectId(),
        assignedAt: new Date(),
        assignedBy: adminId,
      },
    });

    const admin = await getMe(await login('admin@example.com'));
    expect(admin.body).toMatchObject({ id: adminId.toString(), role: 'ADMIN' });
    const moderator = await getMe(await login('ops@airline.test'));
    expect(moderator.body).toMatchObject({
      id: moderatorId.toString(),
      role: 'AIRLINE_MODERATOR',
    });
  });

  it('needs a valid session (401), and ends with the account', async () => {
    expect((await getMe()).status).toBe(401);

    const id = await insertUser(connection, {
      email: 'gone@example.com',
      password: PASSWORD,
    });
    const cookie = await login('gone@example.com');
    await connection
      .collection('users')
      .updateOne({ _id: id }, { $set: { status: 'SUSPENDED' } });

    expect((await getMe(cookie)).status).toBe(401);
  });
});
