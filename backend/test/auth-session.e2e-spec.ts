// Black-box tests for sessions: logout, GET /api/auth/me, silent refresh in the
// auth guard and the 30-minute idle timeout. Requests go over HTTP only; the
// database is touched solely to arrange fixtures and to simulate the passage of time.
import { JwtService } from '@nestjs/jwt';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  cookieHeader,
  cookieValue,
  findSetCookie,
  isClearedCookie,
} from './utils/cookies';
import {
  TEST_JWT_SECRET,
  TestApp,
  createTestApp,
  insertUser,
} from './utils/test-app';

jest.setTimeout(120_000);

const EMAIL = 'user@example.com';
const PASSWORD = 'secret123';
const IDLE_MS = 30 * 60_000;
const jwt = new JwtService({ secret: TEST_JWT_SECRET });

describe('Auth sessions (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let userId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = () =>
    http().post('/api/auth/login').send({ email: EMAIL, password: PASSWORD });
  const me = (cookie?: string) => {
    const req = http().get('/api/auth/me');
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

  const part = (cookie: string, name: string) =>
    cookie.split('; ').find((c) => c.startsWith(`${name}=`))!;
  const valueOf = (cookie: string, name: string) =>
    part(cookie, name).slice(name.length + 1);

  // Same session, but the access JWT has already expired (as after 15 minutes).
  const withExpiredAccess = (cookie: string) => {
    const claims = jwt.decode(valueOf(cookie, 'access_token'));
    const expired = jwt.sign({
      sub: claims.sub,
      role: claims.role,
      tv: claims.tv,
      sid: claims.sid,
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    return `access_token=${expired}; ${part(cookie, 'refresh_token')}`;
  };

  // The browser dropped the access cookie at its Max-Age; only the refresh cookie remains.
  const refreshOnly = (cookie: string) => part(cookie, 'refresh_token');

  const sessions = () => connection.collection('auth_sessions');

  const expectCookiesCleared = (res: request.Response) => {
    const access = findSetCookie(res, 'access_token');
    const refreshCookie = findSetCookie(res, 'refresh_token');
    expect(isClearedCookie(access)).toBe(true);
    expect(isClearedCookie(refreshCookie)).toBe(true);
    expect(access).toMatch(/;\s*Path=\/(;|$)/i);
    expect(refreshCookie).toMatch(/;\s*Path=\/(;|$)/i);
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
    it('sets a short-lived access cookie and a strict refresh cookie', async () => {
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
      expect(refreshCookie).toMatch(/;\s*Path=\/(;|$)/i);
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
        emailVerified: true, // ACC-02: fixtures are verified by default
        provider: null,
      });
    });

    // ACC-13: the console needs the moderator's hotel or airline id for every provider route.
    it("returns a moderator's linked provider on login and /me", async () => {
      const hotelId = new Types.ObjectId();
      await insertUser(connection, {
        email: 'desk@hotel.test',
        password: PASSWORD,
        name: 'Front Desk',
        role: 'HOTEL_MODERATOR',
        moderatorAssignment: {
          providerType: 'HOTEL',
          providerId: hotelId,
          assignedAt: new Date(),
          assignedBy: new Types.ObjectId(),
        },
      });
      const res = await http()
        .post('/api/auth/login')
        .send({ email: 'desk@hotel.test', password: PASSWORD });
      expect(res.status).toBe(200);
      expect(res.body.provider).toEqual({ type: 'HOTEL', id: hotelId.toString() });

      const current = await me(cookieHeader(res));
      expect(current.status).toBe(200);
      expect(current.body).toMatchObject({
        role: 'HOTEL_MODERATOR',
        provider: { type: 'HOTEL', id: hotelId.toString() },
      });
    });

    it.each([
      ['no cookie', undefined],
      ['a garbage token', 'access_token=not-a-jwt'],
      [
        'a token signed with another secret',
        `access_token=${new JwtService({
          secret: 'another-secret-another-secret-123',
        }).sign({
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

    it.each([
      ['the account is suspended', { status: 'SUSPENDED' }],
      ['the token version changes', { tokenVersion: 1 }],
    ])(
      'rejects the session once %s, on both the access and the refresh path',
      async (_label, change) => {
        const cookie = await loggedIn();
        await connection
          .collection('users')
          .updateOne({ _id: userId }, { $set: change });

        expect((await me(cookie)).status).toBe(401);
        expect((await me(withExpiredAccess(cookie))).status).toBe(401);
      },
    );
  });

  describe('silent refresh', () => {
    it('renews an expired access token from a live refresh session', async () => {
      const cookie = await loggedIn();

      const res = await me(withExpiredAccess(cookie));

      expect(res.status).toBe(200);
      expect(res.body.id).toBe(userId.toString());

      const access = findSetCookie(res, 'access_token');
      expect(access).toMatch(/;\s*HttpOnly/i);
      expect(access).toMatch(/;\s*Max-Age=900/i);
      const claims = jwt.verify(cookieValue(access)!);
      expect(claims).toEqual(
        expect.objectContaining({ sub: userId.toString(), tv: 0 }),
      );

      // No rotation: the same refresh token, re-set with a fresh 30-minute lifetime.
      const refreshCookie = findSetCookie(res, 'refresh_token');
      expect(cookieValue(refreshCookie)).toBe(valueOf(cookie, 'refresh_token'));
      expect(refreshCookie).toMatch(/;\s*Max-Age=1800/i);

      // The renewed access token works on its own.
      expect((await me(`access_token=${cookieValue(access)}`)).status).toBe(
        200,
      );
    });

    it('renews when the browser has already dropped the access cookie', async () => {
      const cookie = await loggedIn();

      const res = await me(refreshOnly(cookie));

      expect(res.status).toBe(200);
      expect(findSetCookie(res, 'access_token')).toBeDefined();
    });

    it('counts as activity and slides the idle window', async () => {
      const cookie = await loggedIn();
      await sessions().updateMany(
        {},
        { $set: { expiresAt: new Date(Date.now() + 60_000) } },
      );

      const before = Date.now();
      expect((await me(withExpiredAccess(cookie))).status).toBe(200);
      const after = Date.now();

      const [session] = await sessions().find({}).toArray();
      const expiresAt = (session.expiresAt as Date).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + IDLE_MS);
      expect(expiresAt).toBeLessThanOrEqual(after + IDLE_MS);
    });

    it('serves parallel requests with the same expired access token', async () => {
      const cookie = withExpiredAccess(await loggedIn());

      const results = await Promise.all(
        Array.from({ length: 5 }, () => me(cookie)),
      );

      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
    });

    it('requires a new login when the access token expired and there is no refresh cookie', async () => {
      const cookie = withExpiredAccess(await loggedIn());
      const accessOnly = part(cookie, 'access_token');

      const res = await me(accessOnly);

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_EXPIRED');
    });

    it('does not fall back to the refresh cookie for a forged access token', async () => {
      const cookie = await loggedIn();

      const res = await me(
        `access_token=forged.token.value; ${refreshOnly(cookie)}`,
      );

      expect(res.status).toBe(401);
      expect(res.body.code).toBe('UNAUTHENTICATED');
      expect(findSetCookie(res, 'access_token')).toBeUndefined();
    });

    it('no longer exposes a separate refresh endpoint', async () => {
      const cookie = await loggedIn();
      const res = await http().post('/api/auth/refresh').set('Cookie', cookie);
      expect(res.status).toBe(404);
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

      const viaRefresh = await me(withExpiredAccess(cookie));
      expect(viaRefresh.status).toBe(401);
      expect(viaRefresh.body.code).toBe('SESSION_EXPIRED');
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

      expect((await logout(refreshOnly(cookie))).status).toBe(204);
      expect((await me(cookie)).status).toBe(401);
    });

    it('logs out only the current device', async () => {
      const deviceA = await loggedIn();
      const deviceB = await loggedIn();

      expect((await logout(deviceA)).status).toBe(204);

      expect((await me(deviceA)).status).toBe(401);
      expect((await me(deviceB)).status).toBe(200);
      const user = await connection
        .collection('users')
        .findOne({ _id: userId });
      expect(user!.tokenVersion).toBe(0);
    });
  });

  describe('30-minute idle timeout', () => {
    it('requires a new login after 30 minutes without an authenticated request', async () => {
      const cookie = await loggedIn();
      // Simulate 30 minutes of inactivity.
      await sessions().updateMany(
        {},
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      );

      const res = await me(cookie);
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('SESSION_EXPIRED');
      expectCookiesCleared(res);

      const viaRefresh = await me(withExpiredAccess(cookie));
      expect(viaRefresh.status).toBe(401);
      expect(viaRefresh.body.code).toBe('SESSION_EXPIRED');
      expectCookiesCleared(viaRefresh);

      expect((await me(await loggedIn())).status).toBe(200);
    });

    it('slides the 30-minute window on every authenticated request', async () => {
      const cookie = await loggedIn();
      // One minute left before the session would expire.
      await sessions().updateMany(
        {},
        { $set: { expiresAt: new Date(Date.now() + 60_000) } },
      );

      const before = Date.now();
      expect((await me(cookie)).status).toBe(200);
      const after = Date.now();

      const [session] = await sessions().find({}).toArray();
      const expiresAt = (session.expiresAt as Date).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + IDLE_MS);
      expect(expiresAt).toBeLessThanOrEqual(after + IDLE_MS);
    });

    it('slides the browser refresh cookie with the server session (no early logout)', async () => {
      const cookie = await loggedIn();

      const res = await me(cookie);

      expect(res.status).toBe(200);
      const refreshed = findSetCookie(res, 'refresh_token');
      expect(refreshed).toBeDefined();
      expect(cookieValue(refreshed!)).toBe(valueOf(cookie, 'refresh_token'));
      expect(refreshed).toMatch(/Max-Age=1800/);
      expect(refreshed).toMatch(/HttpOnly/);
      expect(refreshed).toMatch(/SameSite=Strict/);
    });
  });
});
