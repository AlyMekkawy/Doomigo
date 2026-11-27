// Black-box tests for ACC-07a:
//   POST /api/admin/users/:id/reset-password  (admin issues a temporary password)
//   POST /api/auth/reset-password             (user replaces it before getting a session)
// Requests go over HTTP only; the database is touched solely to arrange fixtures,
// simulate time passing and inspect the audit log.
import { JwtService } from '@nestjs/jwt';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { PASSWORD_RULE } from '../src/config/business.constants';
import {
  cookieHeader,
  cookieValue,
  findSetCookie,
  isClearedCookie,
} from './utils/cookies';
import { TEST_JWT_SECRET, TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const NEW_PASSWORD = 'brandnew42';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const AIRLINE_MOD_EMAIL = 'airline.mod@example.com';
const HOTEL_MOD_EMAIL = 'hotel.mod@example.com';

const assignment = (providerType: 'AIRLINE' | 'HOTEL') => ({
  providerType,
  providerId: new Types.ObjectId(),
  assignedAt: new Date(),
  assignedBy: new Types.ObjectId(),
});

describe('Admin password reset (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let ids: Record<'admin' | 'traveler' | 'airlineMod' | 'hotelMod', Types.ObjectId>;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const login = (email: string, password: string) =>
    http().post('/api/auth/login').send({ email, password });
  const me = (cookie: string) => http().get('/api/auth/me').set('Cookie', cookie);
  const adminReset = (id: string, cookie?: string) => {
    const req = http().post(`/api/admin/users/${id}/reset-password`);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const completeReset = (newPassword: unknown, changeCookie?: string) => {
    const req = http().post('/api/auth/reset-password').send({ newPassword });
    return changeCookie ? req.set('Cookie', changeCookie) : req;
  };

  const loggedIn = async (email: string) => {
    const res = await login(email, PASSWORD);
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  // Admin resets the user; returns the temporary password.
  const resetBy = async (id: Types.ObjectId) => {
    const res = await adminReset(id.toString(), adminCookie);
    expect(res.status).toBe(200);
    return res.body.temporaryPassword as string;
  };

  // Logs in with the temporary password; returns the change-token Cookie header.
  const changeCookieFor = async (email: string, temporaryPassword: string) => {
    const res = await login(email, temporaryPassword);
    expect(res.status).toBe(403);
    const value = cookieValue(findSetCookie(res, 'password_change_token'));
    expect(value).toBeTruthy();
    return `password_change_token=${value}`;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    await connection.collection('audit_logs').deleteMany({});
    ids = {
      admin: await insertUser(connection, { email: ADMIN_EMAIL, password: PASSWORD, role: 'ADMIN' }),
      traveler: await insertUser(connection, { email: TRAVELER_EMAIL, password: PASSWORD }),
      airlineMod: await insertUser(connection, {
        email: AIRLINE_MOD_EMAIL,
        password: PASSWORD,
        role: 'AIRLINE_MODERATOR',
        moderatorAssignment: assignment('AIRLINE'),
      }),
      hotelMod: await insertUser(connection, {
        email: HOTEL_MOD_EMAIL,
        password: PASSWORD,
        role: 'HOTEL_MODERATOR',
        moderatorAssignment: assignment('HOTEL'),
      }),
    };
    adminCookie = await loggedIn(ADMIN_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/admin/users/:id/reset-password', () => {
    it.each([
      ['traveler', TRAVELER_EMAIL],
      ['airlineMod', AIRLINE_MOD_EMAIL],
      ['hotelMod', HOTEL_MOD_EMAIL],
    ] as const)('resets a %s to a temporary password that meets the rules', async (key, email) => {
      const res = await adminReset(ids[key].toString(), adminCookie);

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toMatch(/no-store/);
      expect(res.body).toEqual({
        userId: ids[key].toString(),
        temporaryPassword: expect.any(String),
        mustChangePassword: true,
      });
      expect(res.body.temporaryPassword).toMatch(PASSWORD_RULE);

      // The old password stops working; the temporary one is accepted but gives no session.
      expect((await login(email, PASSWORD)).status).toBe(401);
      const temp = await login(email, res.body.temporaryPassword);
      expect(temp.status).toBe(403);
      expect(temp.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
      expect(findSetCookie(temp, 'access_token')).toBeUndefined();
      expect(findSetCookie(temp, 'refresh_token')).toBeUndefined();

      const change = findSetCookie(temp, 'password_change_token');
      expect(change).toMatch(/;\s*HttpOnly/i);
      expect(change).toMatch(/;\s*Secure/i);
      expect(change).toMatch(/;\s*SameSite=Strict/i);
      expect(change).toMatch(/;\s*Path=\/api\/auth\/reset-password/i);
      expect(change).toMatch(/;\s*Max-Age=600/i);
    });

    it('logs the user out of every existing session', async () => {
      const deviceA = await loggedIn(TRAVELER_EMAIL);
      const deviceB = await loggedIn(TRAVELER_EMAIL);

      await resetBy(ids.traveler);

      expect((await me(deviceA)).status).toBe(401);
      expect((await me(deviceB)).status).toBe(401);
    });

    it('lifts a failed-login lockout so the temporary password can be used', async () => {
      for (let i = 0; i < 5; i++) await login(TRAVELER_EMAIL, 'wrong-pass1');
      expect((await login(TRAVELER_EMAIL, PASSWORD)).status).toBe(423);

      const temp = await resetBy(ids.traveler);

      const res = await login(TRAVELER_EMAIL, temp);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PASSWORD_CHANGE_REQUIRED');
    });

    it('keeps a suspension in force after a reset', async () => {
      await connection.collection('users').updateOne({ _id: ids.traveler }, { $set: { status: 'SUSPENDED' } });

      const temp = await resetBy(ids.traveler);

      const res = await login(TRAVELER_EMAIL, temp);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('ACCOUNT_SUSPENDED');
    });

    it('requires an authenticated session', async () => {
      expect((await adminReset(ids.traveler.toString())).status).toBe(401);
    });

    it.each([
      ['a traveler', TRAVELER_EMAIL],
      ['an airline moderator', AIRLINE_MOD_EMAIL],
      ['a hotel moderator', HOTEL_MOD_EMAIL],
    ])('forbids %s from resetting passwords', async (_label, email) => {
      const cookie = await loggedIn(email);

      const res = await adminReset(ids.traveler.toString(), cookie);

      expect(res.status).toBe(403);
      expect((await login(TRAVELER_EMAIL, PASSWORD)).status).toBe(200);
    });

    it('refuses to reset an administrator password', async () => {
      const other = await insertUser(connection, {
        email: 'other.admin@example.com',
        password: PASSWORD,
        role: 'ADMIN',
      });

      expect((await adminReset(other.toString(), adminCookie)).status).toBe(403);
      expect((await adminReset(ids.admin.toString(), adminCookie)).status).toBe(403);
    });

    it.each([
      ['an unknown id', () => new Types.ObjectId().toString()],
      ['a malformed id', () => 'not-an-id'],
    ])('returns 404 for %s', async (_label, id) => {
      expect((await adminReset(id(), adminCookie)).status).toBe(404);
    });

    it('returns 404 for a deactivated account', async () => {
      await connection.collection('users').updateOne(
        { _id: ids.traveler },
        { $set: { status: 'DEACTIVATED', deactivatedAt: new Date() } },
      );

      expect((await adminReset(ids.traveler.toString(), adminCookie)).status).toBe(404);
    });

    it('writes an audit entry that never contains the temporary password', async () => {
      const temp = await resetBy(ids.traveler);

      const entries = await connection.collection('audit_logs').find({}).toArray();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toEqual(
        expect.objectContaining({
          action: 'ADMIN_PASSWORD_RESET',
          actorUserId: ids.admin,
          actorRole: 'ADMIN',
          targetType: 'USER',
          targetId: ids.traveler,
          ip: expect.any(String),
        }),
      );
      expect(JSON.stringify(entries)).not.toContain(temp);
    });

    it('issues a new password on every reset and invalidates the previous one', async () => {
      const first = await resetBy(ids.traveler);
      const second = await resetBy(ids.traveler);

      expect(second).not.toBe(first);
      expect((await login(TRAVELER_EMAIL, first)).status).toBe(401);
      expect((await login(TRAVELER_EMAIL, second)).status).toBe(403);
    });
  });

  describe('POST /api/auth/reset-password', () => {
    it('sets the new password and starts a normal session', async () => {
      const temp = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, temp);

      const res = await completeReset(NEW_PASSWORD, change);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: ids.traveler.toString(),
        name: 'Fixture User',
        email: TRAVELER_EMAIL,
        role: 'TRAVELER',
        emailVerified: true, // ACC-02: fixtures are verified by default
        provider: null,
      });
      expect(findSetCookie(res, 'access_token')).toMatch(/;\s*HttpOnly/i);
      expect(findSetCookie(res, 'refresh_token')).toMatch(/;\s*HttpOnly/i);
      const cleared = findSetCookie(res, 'password_change_token');
      expect(isClearedCookie(cleared)).toBe(true);
      expect(cleared).toMatch(/;\s*Path=\/api\/auth\/reset-password/i);

      expect((await me(cookieHeader(res))).status).toBe(200);
      expect((await login(TRAVELER_EMAIL, NEW_PASSWORD)).status).toBe(200);
      expect((await login(TRAVELER_EMAIL, temp)).status).toBe(401);
    });

    it.each([
      ['breaks the password rules', 'short1'],
      ['has no digit', 'onlyletters'],
      ['is missing', undefined],
    ])('rejects a new password that %s and keeps the reset pending', async (_label, newPassword) => {
      const temp = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, temp);

      const res = await completeReset(newPassword, change);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.newPassword.length).toBeGreaterThan(0);
      expect((await login(TRAVELER_EMAIL, temp)).status).toBe(403);
    });

    it('rejects reusing the temporary password as the new password', async () => {
      const temp = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, temp);

      const res = await completeReset(temp, change);

      expect(res.status).toBe(400);
      expect(res.body.details.newPassword.length).toBeGreaterThan(0);
      expect((await login(TRAVELER_EMAIL, temp)).status).toBe(403);
    });

    it('rejects a request without a valid change token', async () => {
      const temp = await resetBy(ids.traveler);
      await changeCookieFor(TRAVELER_EMAIL, temp);

      expect((await completeReset(NEW_PASSWORD)).status).toBe(401);
      expect((await completeReset(NEW_PASSWORD, 'password_change_token=garbage')).status).toBe(401);

      // An access token is not a change token.
      const access = cookieValue(findSetCookie(await login(ADMIN_EMAIL, PASSWORD), 'access_token'));
      expect((await completeReset(NEW_PASSWORD, `password_change_token=${access}`)).status).toBe(401);

      expect((await login(TRAVELER_EMAIL, temp)).status).toBe(403);
    });

    it('rejects an expired change token', async () => {
      const temp = await resetBy(ids.traveler);
      await changeCookieFor(TRAVELER_EMAIL, temp);
      const user = await connection.collection('users').findOne({ _id: ids.traveler });

      const expired = new JwtService({ secret: TEST_JWT_SECRET }).sign(
        { sub: ids.traveler.toString(), tv: user!.tokenVersion, exp: Math.floor(Date.now() / 1000) - 10 },
        { audience: 'password-change' },
      );

      const res = await completeReset(NEW_PASSWORD, `password_change_token=${expired}`);
      expect(res.status).toBe(401);
    });

    it('accepts a change token only once', async () => {
      const temp = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, temp);

      expect((await completeReset(NEW_PASSWORD, change)).status).toBe(200);
      expect((await completeReset('another99', change)).status).toBe(401);
      expect((await login(TRAVELER_EMAIL, NEW_PASSWORD)).status).toBe(200);
    });

    it('invalidates a pending change token when the admin resets again', async () => {
      const first = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, first);
      await resetBy(ids.traveler);

      expect((await completeReset(NEW_PASSWORD, change)).status).toBe(401);
    });

    it('does not let a change token act as a session', async () => {
      const temp = await resetBy(ids.traveler);
      const change = await changeCookieFor(TRAVELER_EMAIL, temp);
      const token = change.slice('password_change_token='.length);

      expect((await me(`access_token=${token}`)).status).toBe(401);
    });
  });
});
