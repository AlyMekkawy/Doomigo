// Black-box tests for PATCH /api/auth/change-password (ACC-08).
// Requests go over HTTP only; the database is touched solely to arrange fixtures
// and to simulate a lock set elsewhere.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader, findSetCookie } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const EMAIL = 'user@example.com';
const PASSWORD = 'secret123';
const NEW_PASSWORD = 'brandnew42';
const WRONG = 'wrong-pass1';

describe('PATCH /api/auth/change-password (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let userId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = (password: string, email = EMAIL) =>
    http().post('/api/auth/login').send({ email, password });
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const change = (body: Record<string, unknown>, cookie?: string) => {
    const req = http().patch('/api/auth/change-password').send(body);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const loggedIn = async (email = EMAIL, password = PASSWORD) => {
    const res = await login(password, email);
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const part = (cookie: string, name: string) =>
    cookie.split('; ').find((c) => c.startsWith(`${name}=`))!;

  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    userId = await insertUser(connection, { email: EMAIL, password: PASSWORD, name: 'Jane' });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('success', () => {
    it('changes the password and keeps the current session alive', async () => {
      const cookie = await loggedIn();

      const res = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, cookie);

      expect(res.status).toBe(204);
      const access = findSetCookie(res, 'access_token');
      expect(access).toMatch(/;\s*HttpOnly/i);
      expect(access).toMatch(/;\s*Secure/i);
      expect(access).toMatch(/;\s*Max-Age=900/i);

      // The browser replaces the access cookie; the refresh cookie is unchanged.
      const renewed = `${access!.split(';')[0]}; ${part(cookie, 'refresh_token')}`;
      expect((await me(renewed)).status).toBe(200);
      // The kept session still renews silently from the refresh cookie alone.
      expect((await me(part(cookie, 'refresh_token'))).status).toBe(200);

      expect((await login(NEW_PASSWORD)).status).toBe(200);
      expect((await login(PASSWORD)).status).toBe(401);
    });

    it('logs out every other device', async () => {
      const otherDevice = await loggedIn();
      const thisDevice = await loggedIn();

      expect(
        (await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, thisDevice)).status,
      ).toBe(204);

      expect((await me(otherDevice)).status).toBe(401);
      expect((await me(part(otherDevice, 'refresh_token'))).status).toBe(401);
    });

    it.each([
      ['ADMIN', {}],
      [
        'AIRLINE_MODERATOR',
        {
          moderatorAssignment: {
            providerType: 'AIRLINE',
            providerId: new Types.ObjectId(),
            assignedAt: new Date(),
            assignedBy: new Types.ObjectId(),
          },
        },
      ],
    ])('works for a %s', async (role, extra) => {
      await insertUser(connection, {
        email: 'staff@example.com',
        password: PASSWORD,
        role,
        ...extra,
      });
      const cookie = await loggedIn('staff@example.com');

      const res = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, cookie);

      expect(res.status).toBe(204);
      expect((await login(NEW_PASSWORD, 'staff@example.com')).status).toBe(200);
    });
  });

  describe('validation', () => {
    it('rejects a wrong current password and keeps the old one', async () => {
      const cookie = await loggedIn();

      const res = await change({ currentPassword: WRONG, newPassword: NEW_PASSWORD }, cookie);

      expectFieldError(res, 'currentPassword');
      expect((await me(cookie)).status).toBe(200);
      expect((await login(PASSWORD)).status).toBe(200);
    });

    it.each([
      ['newPassword', 'breaks the rules', { currentPassword: PASSWORD, newPassword: 'short1' }],
      ['newPassword', 'has no digit', { currentPassword: PASSWORD, newPassword: 'onlyletters' }],
      ['newPassword', 'is missing', { currentPassword: PASSWORD }],
      ['currentPassword', 'is missing', { newPassword: NEW_PASSWORD }],
    ])('reports %s when it %s', async (field, _label, body) => {
      const cookie = await loggedIn();

      expectFieldError(await change(body, cookie), field);
      expect((await login(PASSWORD)).status).toBe(200);
    });

    it('rejects reusing the current password', async () => {
      const cookie = await loggedIn();

      const res = await change({ currentPassword: PASSWORD, newPassword: PASSWORD }, cookie);

      expectFieldError(res, 'newPassword');
    });

    it('requires a session', async () => {
      const res = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD });
      expect(res.status).toBe(401);
    });
  });

  describe('lockout (ACC-06)', () => {
    it('locks the account on the 5th wrong current password and logs out everywhere', async () => {
      const cookie = await loggedIn();
      const other = await loggedIn();

      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) {
        statuses.push((await change({ currentPassword: WRONG, newPassword: NEW_PASSWORD }, cookie)).status);
      }

      expect(statuses).toEqual([400, 400, 400, 400, 423]);
      expect((await me(cookie)).status).toBe(401);
      expect((await me(other)).status).toBe(401);
      expect((await login(PASSWORD)).status).toBe(423);
    });

    it('shares the failure counter with login', async () => {
      const cookie = await loggedIn();
      for (let i = 0; i < 3; i++) expect((await login(WRONG)).status).toBe(401);

      const first = await change({ currentPassword: WRONG, newPassword: NEW_PASSWORD }, cookie);
      const second = await change({ currentPassword: WRONG, newPassword: NEW_PASSWORD }, cookie);

      expect(first.status).toBe(400);
      expect(second.status).toBe(423);
      expect(second.body.code).toBe('ACCOUNT_LOCKED');
    });

    it('resets the failure counter on a successful change', async () => {
      const cookie = await loggedIn();
      for (let i = 0; i < 4; i++) {
        expect((await change({ currentPassword: WRONG, newPassword: NEW_PASSWORD }, cookie)).status).toBe(400);
      }

      const ok = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, cookie);
      expect(ok.status).toBe(204);

      for (let i = 0; i < 4; i++) expect((await login(WRONG)).status).toBe(401);
      expect((await login(NEW_PASSWORD)).status).toBe(200);
    });

    it('refuses to change the password while the account is locked', async () => {
      const cookie = await loggedIn();
      await connection
        .collection('users')
        .updateOne({ _id: userId }, { $set: { lockedUntil: new Date(Date.now() + 10 * 60_000) } });

      const res = await change({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }, cookie);

      expect(res.status).toBe(423);
      await connection.collection('users').updateOne({ _id: userId }, { $set: { lockedUntil: null } });
      expect((await login(PASSWORD)).status).toBe(200);
    });
  });
});
