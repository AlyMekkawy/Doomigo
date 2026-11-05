// Black-box tests for sessions: logout, refresh-token rotation, GET /api/auth/me
// and the 30-minute idle timeout. Requests go over HTTP only; the database is
// touched solely to arrange fixtures and to simulate the passage of time.
import { JwtService } from '@nestjs/jwt';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  cookieHeader,
  cookieValue,
  findSetCookie,
  isClearedCookie,
} from './utils/cookies';
import { TEST_JWT_SECRET, TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const EMAIL = 'user@example.com';
const PASSWORD = 'secret123';
const IDLE_MS = 30 * 60_000;

describe('Auth sessions (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let userId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = () => http().post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
  const me = (cookie?: string) => {
    const req = http().get('/api/auth/me');
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const refresh = (cookie?: string) => {
    const req = http().post('/api/auth/refresh');
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const logout = (cookie?: string) => {
    const req = http().post('/api/auth/logout');
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const loggedIn = async () => {
    const res = await login();
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  const sessions = () => connection.collection('auth_sessions');

  const expectCookiesCleared = (res: request.Response) => {
    const access = findSetCookie(res, 'access_token');
    const refreshCookie = findSetCookie(res, 'refresh_token');
    expect(isClearedCookie(access)).toBe(true);
    expect(isClearedCookie(refreshCookie)).toBe(true);
    expect(access).toMatch(/;\s*Path=\/(;|$)/i);
    expect(refreshCookie).toMatch(/;\s*Path=\/api\/auth/i);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await sessions().deleteMany({});
    userId = await insertUser(connection, {
      email: EMAIL,
      password: PASSWORD,
      name: 'Jane',
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('login cookies', () => {
    it('sets a short-lived access cookie and a refresh cookie scoped to /api/auth', async () => {
      const res = await login();

      const access = findSetCookie(res, 'access_token');
      expect(access).toMatch(/;\s*HttpOnly/i);
      expect(access).toMatch(/;\s*Secure/i);
      expect(access).toMatch(/;\s*SameSite=Lax/i);
      expect(access).toMatch(/;\s*Path=\/(;|$)/i);
      expect(access).toMatch(/;\s*Max-Age=900/i);

      const refreshCookie = findSetCookie(res, 'refresh_token');
      expect(refreshCookie).toMatch(/;\s*HttpOnly/i);
      expect(refreshCookie).toMatch(/;\s*Secure/i);
      expect(refreshCookie).toMatch(/;\s*SameSite=Strict/i);
      expect(refreshCookie).toMatch(/;\s*Path=\/api\/auth/i);
      expect(refreshCookie).toMatch(/;\s*Max-Age=1800/i);

      const body = JSON.stringify(res.body);
      expect(body).not.toContain(cookieValue(access)!);
      expect(body).not.toContain(cookieValue(refreshCookie)!);
    });

    it('never stores the raw refresh token on the server', async () => {
      const res = await login();
      const raw = cookieValue(findSetCookie(res, 'refresh_token'))!;

      const docs = await sessions().find({}).toArray();
      expect(docs).toHaveLength(1);
      expect(JSON.stringify(docs)).not.toContain(raw);
    });
  });

  describe('GET /api/auth/me', () => {
    it('returns the current user for a valid session', async () => {
      const res = await me(await loggedIn());

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: userId.toString(),
        name: 'Jane',
        email: EMAIL,
        role: 'TRAVELER',
      });
    });

    it.each([
      ['no cookie', undefined],
      ['a garbage token', 'access_token=not-a-jwt'],
      [
        'a token signed with another secret',
        `access_token=${new JwtService({ secret: 'another-secret-another-secret-123' }).sign({
          sub: new Types.ObjectId().toString(),
          role: 'ADMIN',
          tv: 0,
          sid: new Types.ObjectId().toString(),
        })}`,
      ],
    ])('rejects %s with 401', async (_label, cookie) => {
      const res = await me(cookie);
      expect(res.status).toBe(401);
    });

    it('rejects an expired access token with ACCESS_TOKEN_EXPIRED', async () => {
      const cookie = await loggedIn();
      const token = cookie.split('; ')[0].slice('access_token='.length);
      const claims = new JwtService({ secret: TEST_JWT_SECRET }).decode(token);
      const expired = new JwtService({ secret: TEST_JWT_SECRET }).sign({
        sub: claims.sub,
        role: claims.role,
        tv: claims.tv,
        sid: claims.sid,
        exp: Math.floor(Date.now() / 1000) - 10,
      });

      const res = await me(`access_token=${expired}`);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('ACCESS_TOKEN_EXPIRED');
    });

    it.each([
      ['the account is suspended', { status: 'SUSPENDED' }],
      ['the token version changes', { tokenVersion: 1 }],
    ])('rejects the session once %s', async (_label, change) => {
      const cookie = await loggedIn();
      await connection.collection('users').updateOne({ _id: userId }, { $set: change });

      expect((await me(cookie)).status).toBe(401);
      expect((await refresh(cookie)).status).toBe(401);
    });
  });

  describe('POST /api/auth/logout', () => {
    it('returns 204 and clears both cookies', async () => {
      const res = await logout(await loggedIn());

      expect(res.status).toBe(204);
      expectCookiesCleared(res);
    });

    it('revokes the session server-side so the old cookies stop working', async () => {
      const cookie = await loggedIn();
      expect((await logout(cookie)).status).toBe(204);

      // The access JWT itself has not expired; only server-side revocation can reject it.
      expect((await me(cookie)).status).toBe(401);
      expect((await refresh(cookie)).status).toBe(401);
    });

    it('is idempotent and works without cookies', async () => {
      const cookie = await loggedIn();

      expect((await logout(cookie)).status).toBe(204);
      expect((await logout(cookie)).status).toBe(204);

      const anonymous = await logout();
      expect(anonymous.status).toBe(204);
      expectCookiesCleared(anonymous);
    });

    it('revokes the session even when only the refresh cookie is sent', async () => {
      const cookie = await loggedIn();
      const refreshOnly = cookie.split('; ').find((c) => c.startsWith('refresh_token='))!;

      expect((await logout(refreshOnly)).status).toBe(204);
      expect((await me(cookie)).status).toBe(401);
    });

    it('logs out only the current device', async () => {
      const deviceA = await loggedIn();
      const deviceB = await loggedIn();

      expect((await logout(deviceA)).status).toBe(204);

      expect((await me(deviceA)).status).toBe(401);
      expect((await me(deviceB)).status).toBe(200);
      const user = await connection.collection('users').findOne({ _id: userId });
      expect(user!.tokenVersion).toBe(0);
    });
  });

  describe('30-minute idle timeout', () => {
    it('requires a new login after 30 minutes without an authenticated request', async () => {
      const cookie = await loggedIn();
      // Simulate 30 minutes of inactivity.
      await sessions().updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });

      const res = await me(cookie);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_EXPIRED');
      expectCookiesCleared(res);

      const refreshed = await refresh(cookie);
      expect(refreshed.status).toBe(401);
      expect(refreshed.body.code).toBe('SESSION_EXPIRED');

      expect((await me(await loggedIn())).status).toBe(200);
    });

    it('slides the 30-minute window on every authenticated request', async () => {
      const cookie = await loggedIn();
      // One minute left before the session would expire.
      await sessions().updateMany({}, { $set: { expiresAt: new Date(Date.now() + 60_000) } });

      const before = Date.now();
      expect((await me(cookie)).status).toBe(200);
      const after = Date.now();

      const [session] = await sessions().find({}).toArray();
      const expiresAt = (session.expiresAt as Date).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + IDLE_MS);
      expect(expiresAt).toBeLessThanOrEqual(after + IDLE_MS);
    });
  });

  describe('POST /api/auth/refresh', () => {
    it('rotates the refresh token and issues a working access token', async () => {
      const original = await loggedIn();

      const res = await refresh(original);
      expect(res.status).toBe(200);
      expect(res.body).toEqual(expect.objectContaining({ id: userId.toString(), role: 'TRAVELER' }));

      const rotated = cookieHeader(res);
      expect(cookieValue(findSetCookie(res, 'refresh_token'))).not.toBe(
        original.split('; ').find((c) => c.startsWith('refresh_token='))!.split('=')[1],
      );
      expect(findSetCookie(res, 'refresh_token')).toMatch(/;\s*Max-Age=1800/i);
      expect((await me(rotated)).status).toBe(200);

      // The old refresh token was rotated away and cannot be reused.
      expect((await refresh(original)).status).toBe(401);
    });

    it('rejects a missing refresh token', async () => {
      const res = await refresh();
      expect(res.status).toBe(401);
    });
  });
});
