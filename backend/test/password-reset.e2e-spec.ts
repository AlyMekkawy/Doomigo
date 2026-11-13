// Black-box tests for ACC-07: POST /api/auth/forgot-password and POST /api/auth/password-reset.
// No SMTP server is configured in tests, so MailService only logs; the tests capture the
// outgoing mail with a spy. The database is a throwaway in-memory MongoDB, touched only to
// arrange fixtures, inspect what is stored and simulate the passage of time.
import { createHash } from 'node:crypto';
import { Connection } from 'mongoose';
import request from 'supertest';

import { MailService, OutgoingMail } from '../src/common/mail/mail.service';
import { cookieHeader, findSetCookie, isClearedCookie } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const EMAIL = 'jane@example.com';
const PASSWORD = 'secret123';
const NEW_PASSWORD = 'brandnew42';
const GENERIC = {
  message:
    'If an account exists for that email, a password reset link has been sent.',
};
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('Forgotten-password reset link (ACC-07, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let sendSpy: jest.SpyInstance<Promise<void>, [OutgoingMail]>;

  const http = () => request(testApp.app.getHttpServer());
  const users = () => connection.collection('users');

  const forgot = (email: unknown) =>
    http().post('/api/auth/forgot-password').send({ email });
  const reset = (token: unknown, newPassword: unknown = NEW_PASSWORD) =>
    http().post('/api/auth/password-reset').send({ token, newPassword });
  const login = (password: string, email = EMAIL) =>
    http().post('/api/auth/login').send({ email, password });
  const loggedIn = async (email = EMAIL, password = PASSWORD) => {
    const res = await login(password, email);
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);

  // The token from the link of the n-th captured mail (0-based).
  const tokenFromMail = (n = 0) => {
    const mail = sendSpy.mock.calls[n][0];
    const match = /\/reset-password\?token=([A-Za-z0-9_-]+)/.exec(mail.text);
    expect(match).not.toBeNull();
    return match![1];
  };
  const requestToken = async (email = EMAIL) => {
    const before = sendSpy.mock.calls.length;
    expect((await forgot(email)).status).toBe(202);
    expect(sendSpy.mock.calls.length).toBe(before + 1);
    return tokenFromMail(before);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    sendSpy = jest.spyOn(testApp.app.get(MailService), 'send');
  });

  beforeEach(async () => {
    await users().deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    sendSpy.mockReset();
    sendSpy.mockResolvedValue(undefined);
    await insertUser(connection, {
      email: EMAIL,
      password: PASSWORD,
      name: 'Jane',
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/auth/forgot-password', () => {
    it('emails a 30-minute link to the account and stores only its hash', async () => {
      const before = Date.now();
      const res = await forgot(EMAIL);

      expect(res.status).toBe(202);
      expect(res.body).toEqual(GENERIC);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const mail = sendSpy.mock.calls[0][0];
      expect(mail.to).toBe(EMAIL);
      expect(mail.text).toContain(
        'http://localhost:3001/reset-password?token=',
      );
      expect(mail.text).toContain('30 minutes');

      const token = tokenFromMail();
      const stored = await users().findOne({ email: EMAIL });
      expect(stored?.passwordReset?.tokenHash).toBe(sha256(token));
      expect(JSON.stringify(stored)).not.toContain(token);
      const expiresAt = (stored!.passwordReset!.expiresAt as Date).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(before + 30 * 60_000);
      expect(expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 60_000);
    });

    it('matches the email case-insensitively and ignores surrounding spaces', async () => {
      const res = await forgot('  JANE@Example.COM ');

      expect(res.status).toBe(202);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect(sendSpy.mock.calls[0][0].to).toBe(EMAIL);
    });

    it('gives the identical answer for unknown, suspended and deactivated emails, and emails nobody', async () => {
      await insertUser(connection, {
        email: 'sus@example.com',
        password: PASSWORD,
        status: 'SUSPENDED',
      });
      await insertUser(connection, {
        email: 'gone@example.com',
        password: PASSWORD,
        status: 'DEACTIVATED',
        deactivatedAt: new Date(),
      });
      const known = await forgot(EMAIL);
      sendSpy.mockClear();

      for (const email of [
        'nobody@example.com',
        'sus@example.com',
        'gone@example.com',
      ]) {
        const res = await forgot(email);
        expect(res.status).toBe(known.status);
        expect(res.body).toEqual(known.body);
        expect(res.headers['content-length']).toBe(
          known.headers['content-length'],
        );
      }
      expect(sendSpy).not.toHaveBeenCalled();
      expect(
        await users().countDocuments({ passwordReset: { $type: 'object' } }),
      ).toBe(1);
    });

    it('still answers the same when the mail cannot be sent', async () => {
      sendSpy.mockRejectedValueOnce(new Error('SMTP down'));

      const res = await forgot(EMAIL);

      expect(res.status).toBe(202);
      expect(res.body).toEqual(GENERIC);
    });

    it('rejects a missing or malformed email with VALIDATION_FAILED', async () => {
      for (const email of [undefined, '', 'not-an-email', 42]) {
        const res = await forgot(email);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.email).toBeDefined();
      }
      expect(sendSpy).not.toHaveBeenCalled();
    });
  });

  describe('POST /api/auth/password-reset', () => {
    it('sets the new password: the new one logs in, the old one no longer does', async () => {
      const token = await requestToken();

      const res = await reset(token);

      expect(res.status).toBe(200);
      expect(res.body.message).toMatch(/log in/i);
      expect((await login(PASSWORD)).status).toBe(401);
      expect((await login(NEW_PASSWORD)).status).toBe(200);
      const stored = await users().findOne({ email: EMAIL });
      expect(stored?.passwordReset).toBeNull();
      expect(stored?.passwordChangedAt).toBeInstanceOf(Date);
    });

    it('starts no session and clears any auth cookies', async () => {
      const token = await requestToken();

      const res = await reset(token);

      expect(isClearedCookie(findSetCookie(res, 'access_token'))).toBe(true);
      expect(isClearedCookie(findSetCookie(res, 'refresh_token'))).toBe(true);
    });

    it('is single-use', async () => {
      const token = await requestToken();
      expect((await reset(token)).status).toBe(200);

      const again = await reset(token, 'another99');

      expect(again.status).toBe(400);
      expect(again.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');
      expect((await login(NEW_PASSWORD)).status).toBe(200);
    });

    it('lets only one of two concurrent uses succeed', async () => {
      const token = await requestToken();

      const results = await Promise.all([
        reset(token, 'first111'),
        reset(token, 'second22'),
      ]);

      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 400]);
    });

    it('expires after 30 minutes', async () => {
      const token = await requestToken();
      await users().updateOne(
        { email: EMAIL },
        { $set: { 'passwordReset.expiresAt': new Date(Date.now() - 1000) } },
      );

      const res = await reset(token);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');
      expect((await login(PASSWORD)).status).toBe(200);
    });

    it('is invalidated by a newer request; the newest link works', async () => {
      const first = await requestToken();
      const second = await requestToken();
      expect(first).not.toBe(second);

      const stale = await reset(first);
      expect(stale.status).toBe(400);
      expect(stale.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');

      expect((await reset(second)).status).toBe(200);
    });

    it('rejects an unknown token with the same error', async () => {
      const res = await reset('A'.repeat(43));

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');
    });

    it('rejects a missing or malformed token with VALIDATION_FAILED', async () => {
      for (const token of [undefined, '', 'has spaces!', 'x'.repeat(129), 7]) {
        const res = await reset(token);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.token).toBeDefined();
      }
    });

    it('enforces the password rules and keeps the link usable after a rejected password', async () => {
      const token = await requestToken();

      for (const newPassword of [
        '',
        null,
        'short1',
        'lettersonly',
        '12345678',
        `a1${'x'.repeat(80)}`,
      ]) {
        const res = await reset(token, newPassword);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(res.body.details.newPassword).toBeDefined();
      }

      expect((await reset(token)).status).toBe(200);
    });

    it('logs the account out on every device', async () => {
      const deviceA = await loggedIn();
      const deviceB = await loggedIn();
      const token = await requestToken();

      expect((await reset(token)).status).toBe(200);

      // Revoked by the reset itself, before any device comes back.
      const sessions = await connection
        .collection('auth_sessions')
        .find({})
        .toArray();
      expect(sessions.length).toBe(2);
      expect(sessions.every((s) => s.revokedAt instanceof Date)).toBe(true);

      for (const cookie of [deviceA, deviceB]) {
        expect((await me(cookie)).status).toBe(401);
        // The refresh token alone cannot renew the session either.
        const refreshOnly = cookie
          .split('; ')
          .filter((c) => c.startsWith('refresh_token='))
          .join('; ');
        expect((await me(refreshOnly)).status).toBe(401);
      }
    });

    it('lifts a login lockout (ACC-05)', async () => {
      await users().updateOne(
        { email: EMAIL },
        {
          $set: {
            failedLoginAttempts: 5,
            lockedUntil: new Date(Date.now() + 15 * 60_000),
          },
        },
      );
      expect((await login(PASSWORD)).body.code).toBe('ACCOUNT_LOCKED');
      const token = await requestToken();

      expect((await reset(token)).status).toBe(200);

      expect((await login(NEW_PASSWORD)).status).toBe(200);
    });

    it('does not work once the account has been suspended', async () => {
      const token = await requestToken();
      await users().updateOne(
        { email: EMAIL },
        { $set: { status: 'SUSPENDED' } },
      );

      const res = await reset(token);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');
    });

    it('is invalidated when the password is changed another way (ACC-08)', async () => {
      const token = await requestToken();
      const cookie = await loggedIn();
      const changed = await http()
        .patch('/api/auth/change-password')
        .set('Cookie', cookie)
        .send({ currentPassword: PASSWORD, newPassword: 'changed99' });
      expect(changed.status).toBe(204);

      const res = await reset(token);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_PASSWORD_RESET_TOKEN');
      expect((await login('changed99')).status).toBe(200);
    });
  });
});
