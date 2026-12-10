// Black-box tests for POST /api/auth/login (ACC-05 login, ACC-06 lockout).
// Requests go over HTTP only; the database is touched solely to arrange fixtures
// (roles the API cannot create) and to simulate the passage of time.
import { JwtService } from '@nestjs/jwt';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { findSetCookie } from './utils/cookies';
import {
  TEST_JWT_SECRET,
  TestApp,
  createTestApp,
  insertUser,
} from './utils/test-app';

jest.setTimeout(120_000);

const URL = '/api/auth/login';
const PASSWORD = 'secret123';
const WRONG = 'wrong-pass1';
const GENERIC = 'Invalid email or password';

describe('POST /api/auth/login (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const login = (body: Record<string, unknown>) =>
    request(testApp.app.getHttpServer()).post(URL).send(body);

  const authCookie = (res: request.Response) =>
    findSetCookie(res, 'access_token') ?? findSetCookie(res, 'refresh_token');

  const expectGeneric401 = (res: request.Response) => {
    expect(res.status).toBe(401);
    expect(res.body.message).toBe(GENERIC);
    expect(authCookie(res)).toBeUndefined();
  };

  const expectLocked = (res: request.Response) => {
    expect(res.status).toBe(423);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
    expect(res.body.message).toMatch(/15 minutes/);
    expect(authCookie(res)).toBeUndefined();
  };

  const fail = async (email: string, times: number) => {
    const statuses: number[] = [];
    for (let i = 0; i < times; i++) {
      statuses.push((await login({ email, password: WRONG })).status);
    }
    return statuses;
  };

  const userDoc = (id: Types.ObjectId) =>
    connection.collection('users').findOne({ _id: id });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('successful login', () => {
    it.each([
      ['TRAVELER', {}],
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
      [
        'HOTEL_MODERATOR',
        {
          moderatorAssignment: {
            providerType: 'HOTEL',
            providerId: new Types.ObjectId(),
            assignedAt: new Date(),
            assignedBy: new Types.ObjectId(),
          },
        },
      ],
    ])('logs in a %s and returns their role', async (role, extra) => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        name: 'Some User',
        role,
        ...extra,
      });

      const res = await login({
        email: 'user@example.com',
        password: PASSWORD,
      });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: id.toString(),
        name: 'Some User',
        email: 'user@example.com',
        role,
        emailVerified: true, // ACC-02: fixtures are verified by default
        // ACC-13: moderators get their linked hotel or airline; everyone else null.
        provider:
          'moderatorAssignment' in extra
            ? {
                type: extra.moderatorAssignment.providerType,
                id: extra.moderatorAssignment.providerId.toString(),
              }
            : null,
      });
      const body = JSON.stringify(res.body);
      expect(body).not.toContain('passwordHash');
      expect(body).not.toContain(PASSWORD);
      expect(body).not.toMatch(/token/i);
    });

    it('sets the session only in secure httpOnly cookies, the access JWT carrying { sub, role, tv, sid }', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        tokenVersion: 3,
      });

      const res = await login({
        email: 'user@example.com',
        password: PASSWORD,
      });

      expect(res.status).toBe(200);
      const cookie = findSetCookie(res, 'access_token');
      expect(cookie).toBeDefined();
      expect(findSetCookie(res, 'refresh_token')).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*HttpOnly/i);
      expect(cookie).toMatch(/;\s*Secure/i);
      expect(cookie).toMatch(/;\s*SameSite=Lax/i);
      expect(cookie).toMatch(/;\s*Path=\//i);
      expect(cookie).toMatch(/;\s*Max-Age=900/i);

      const token = cookie!.split(';')[0].slice('access_token='.length);
      const claims = new JwtService({ secret: TEST_JWT_SECRET }).verify(token);
      expect(claims).toEqual(
        expect.objectContaining({
          sub: id.toString(),
          role: 'TRAVELER',
          tv: 3,
          sid: expect.any(String),
        }),
      );
    });

    it('matches the email case- and whitespace-insensitively', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      const res = await login({
        email: '  USER@Example.com ',
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
    });

    it('logs in an account created through /api/auth/register', async () => {
      const reg = await request(testApp.app.getHttpServer())
        .post('/api/auth/register')
        .send({
          name: 'Jane',
          email: 'jane@example.com',
          password: PASSWORD,
          acceptedTerms: true,
        });
      expect(reg.status).toBe(201);

      const res = await login({
        email: 'jane@example.com',
        password: PASSWORD,
      });
      expect(res.status).toBe(200);
      expect(res.body.role).toBe('TRAVELER');
    });
  });

  describe('generic failures', () => {
    it('returns the same generic 401 for a wrong password, unknown email and malformed email', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      const wrongPassword = await login({
        email: 'user@example.com',
        password: WRONG,
      });
      const unknownEmail = await login({
        email: 'nobody@example.com',
        password: PASSWORD,
      });
      const malformed = await login({
        email: 'not-an-email',
        password: PASSWORD,
      });

      for (const res of [wrongPassword, unknownEmail, malformed]) {
        expectGeneric401(res);
      }
      expect(unknownEmail.body).toEqual(wrongPassword.body);
      expect(malformed.body).toEqual(wrongPassword.body);
    });

    it.each([
      ['email', { password: PASSWORD }],
      ['password', { email: 'user@example.com' }],
    ])('rejects a missing %s with 400', async (field, body) => {
      const res = await login(body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
    });
  });

  describe('account status', () => {
    it('tells a suspended user their account is suspended when the credentials are correct', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        status: 'SUSPENDED',
      });

      const res = await login({
        email: 'user@example.com',
        password: PASSWORD,
      });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
      expect(res.body.message).toBe('Account suspended');
      expect(authCookie(res)).toBeUndefined();
    });

    it('does not reveal a suspension when the password is wrong', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        status: 'SUSPENDED',
      });

      expectGeneric401(
        await login({ email: 'user@example.com', password: WRONG }),
      );
    });

    it('treats a deactivated account as invalid credentials', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        status: 'DEACTIVATED',
        deactivatedAt: new Date(),
      });

      expectGeneric401(
        await login({ email: 'user@example.com', password: PASSWORD }),
      );
    });
  });

  describe('lockout', () => {
    it('resets the failure counter after a successful login', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      expect(await fail('user@example.com', 4)).toEqual([401, 401, 401, 401]);
      expect(
        (await login({ email: 'user@example.com', password: PASSWORD })).status,
      ).toBe(200);

      // Without the reset, the next failure would be the 5th and lock the account.
      expect(await fail('user@example.com', 4)).toEqual([401, 401, 401, 401]);
      expect(
        (await login({ email: 'user@example.com', password: PASSWORD })).status,
      ).toBe(200);
    });

    it('locks the account on the 5th consecutive failure and shows a lockout message', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      expect(await fail('user@example.com', 4)).toEqual([401, 401, 401, 401]);
      expectLocked(await login({ email: 'user@example.com', password: WRONG }));
    });

    it('rejects even the correct password while locked', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });
      await fail('user@example.com', 5);

      expectLocked(
        await login({ email: 'user@example.com', password: PASSWORD }),
      );
    });

    it('locks for 15 minutes', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });
      const before = Date.now();
      await fail('user@example.com', 5);
      const after = Date.now();

      const doc = await userDoc(id);
      const lockedUntil = (doc!.lockedUntil as Date).getTime();
      expect(lockedUntil).toBeGreaterThanOrEqual(before + 15 * 60_000);
      expect(lockedUntil).toBeLessThanOrEqual(after + 15 * 60_000);
    });

    it('allows login again once the lock has expired', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });
      await fail('user@example.com', 5);

      // Simulate 15 minutes passing.
      await connection
        .collection('users')
        .updateOne(
          { _id: id },
          { $set: { lockedUntil: new Date(Date.now() - 1000) } },
        );

      expect(
        (await login({ email: 'user@example.com', password: PASSWORD })).status,
      ).toBe(200);
    });

    it('locks exactly once under parallel failed attempts', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          login({ email: 'user@example.com', password: WRONG }),
        ),
      );
      const statuses = results.map((r) => r.status);
      expect(statuses.filter((s) => s === 401)).toHaveLength(4);
      expect(statuses.filter((s) => s === 423)).toHaveLength(6);

      expectLocked(
        await login({ email: 'user@example.com', password: PASSWORD }),
      );
      const doc = await userDoc(id);
      expect(doc!.failedLoginAttempts).toBe(0);
      expect(doc!.lockedUntil).toBeInstanceOf(Date);
    });

    it('checks at most 5 passwords when a burst of guesses includes the correct one', async () => {
      await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });

      const guesses = [
        ...Array.from({ length: 12 }, () => WRONG),
        PASSWORD,
        ...Array.from({ length: 12 }, () => WRONG),
      ];
      const statuses = (
        await Promise.all(
          guesses.map((password) =>
            login({ email: 'user@example.com', password }),
          ),
        )
      ).map((r) => r.status);

      // Every answer other than 423 comes from a password that was actually checked.
      const checked = statuses.filter((s) => s !== 423);
      expect(checked.length).toBeLessThanOrEqual(5);
      expect(statuses.filter((s) => s === 423).length).toBeGreaterThanOrEqual(
        20,
      );
      // Afterwards the account is locked, even for the correct password.
      expectLocked(
        await login({ email: 'user@example.com', password: PASSWORD }),
      );
    });

    it('locks instead of checking the password once every attempt is taken', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
      });
      // Five checks counted but not yet resolved (e.g. still running in parallel).
      await connection
        .collection('users')
        .updateOne({ _id: id }, { $set: { failedLoginAttempts: 5 } });

      expectLocked(
        await login({ email: 'user@example.com', password: PASSWORD }),
      );
      const doc = await userDoc(id);
      expect(doc!.lockedUntil).toBeInstanceOf(Date);
      expect(doc!.failedLoginAttempts).toBe(0);
    });

    it('does not mark a login for a suspended account with the correct password', async () => {
      const id = await insertUser(connection, {
        email: 'user@example.com',
        password: PASSWORD,
        status: 'SUSPENDED',
      });

      expect(
        (await login({ email: 'user@example.com', password: PASSWORD })).status,
      ).toBe(403);
      const doc = await userDoc(id);
      expect(doc!.lastLoginAt ?? null).toBeNull();
      expect(doc!.failedLoginAttempts).toBe(0);
    });
  });
});
