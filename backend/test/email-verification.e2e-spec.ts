// Black-box tests for ACC-02: the verification link emailed after registration,
// POST /api/auth/verify-email and POST /api/auth/verify-email/resend.
// No SMTP server is configured in tests, so MailService only logs; the tests capture the
// outgoing mail with a spy. The database is a throwaway in-memory MongoDB, never Atlas,
// and is touched only to inspect what is stored and to simulate the passage of time.
import { createHash } from 'node:crypto';
import { Connection } from 'mongoose';
import request from 'supertest';

import { MailService, OutgoingMail } from '../src/common/mail/mail.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

describe('Email verification (ACC-02, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let sendSpy: jest.SpyInstance<Promise<void>, [OutgoingMail]>;

  const http = () => request(testApp.app.getHttpServer());
  const users = () => connection.collection('users');

  const register = (email = 'jane@example.com') =>
    http()
      .post('/api/auth/register')
      .send({ name: 'Jane', email, password: PASSWORD, acceptedTerms: true });
  const login = async (email = 'jane@example.com') => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const verify = (token: unknown) =>
    http().post('/api/auth/verify-email').send({ token });
  const resend = (cookie?: string) => {
    const req = http().post('/api/auth/verify-email/resend');
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);

  // The token from the link of the n-th captured mail (0-based).
  const tokenFromMail = (n = 0) => {
    const mail = sendSpy.mock.calls[n][0];
    const match = /\/verify-email\?token=([A-Za-z0-9_-]+)/.exec(mail.text);
    expect(match).not.toBeNull();
    return match![1];
  };
  // Simulates time passing for the stored link (expiry, resend cooldown).
  const shiftLink = (
    email: string,
    fields: Partial<Record<'expiresAt' | 'sentAt', Date>>,
  ) =>
    users().updateOne(
      { email },
      {
        $set: Object.fromEntries(
          Object.entries(fields).map(([key, value]) => [
            `emailVerification.${key}`,
            value,
          ]),
        ),
      },
    );

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    sendSpy = jest.spyOn(testApp.app.get(MailService), 'send');
  });

  beforeEach(async () => {
    await users().deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    sendSpy.mockClear();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('after registration', () => {
    it('emails a verification link and starts the account unverified', async () => {
      const res = await register();

      expect(res.status).toBe(201);
      expect(res.body.emailVerified).toBe(false);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      const mail = sendSpy.mock.calls[0][0];
      expect(mail.to).toBe('jane@example.com');
      expect(mail.text).toContain('http://localhost:3001/verify-email?token=');

      const cookie = await login();
      const profile = await me(cookie);
      expect(profile.body.emailVerified).toBe(false);
    });

    it('stores only the hash of the emailed token', async () => {
      await register();
      const token = tokenFromMail();

      const stored = await users().findOne({ email: 'jane@example.com' });
      expect(stored?.emailVerifiedAt).toBeNull();
      expect(stored?.emailVerification?.tokenHash).toBe(sha256(token));
      expect(JSON.stringify(stored)).not.toContain(token);
    });

    it('does not email anyone when the registration is rejected', async () => {
      await register();
      sendSpy.mockClear();

      const res = await register();

      expect(res.status).toBe(409);
      expect(sendSpy).not.toHaveBeenCalled();
    });

    it('still creates the account when the mail cannot be sent', async () => {
      sendSpy.mockRejectedValueOnce(new Error('SMTP down'));

      const res = await register();

      expect(res.status).toBe(201);
      expect(await users().countDocuments({ email: 'jane@example.com' })).toBe(
        1,
      );
    });
  });

  describe('POST /api/auth/verify-email', () => {
    it('verifies the email once; /me and the next login report it', async () => {
      await register();
      const cookie = await login();

      const res = await verify(tokenFromMail());

      expect(res.status).toBe(204);
      // The existing session sees the change at once (the guard reloads the account).
      expect((await me(cookie)).body.emailVerified).toBe(true);
      const loginRes = await http()
        .post('/api/auth/login')
        .send({ email: 'jane@example.com', password: PASSWORD });
      expect(loginRes.body.emailVerified).toBe(true);
      const stored = await users().findOne({ email: 'jane@example.com' });
      expect(stored?.emailVerifiedAt).toBeInstanceOf(Date);
      expect(stored?.emailVerification).toBeNull();
    });

    it('rejects a link that was already used', async () => {
      await register();
      const token = tokenFromMail();
      expect((await verify(token)).status).toBe(204);

      const res = await verify(token);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
    });

    it('rejects an expired link and leaves the account unverified', async () => {
      await register();
      await shiftLink('jane@example.com', {
        expiresAt: new Date(Date.now() - 1000),
      });

      const res = await verify(tokenFromMail());

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
      const stored = await users().findOne({ email: 'jane@example.com' });
      expect(stored?.emailVerifiedAt).toBeNull();
    });

    it('rejects an unknown token', async () => {
      await register();

      const res = await verify('A'.repeat(43));

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
    });

    it.each([
      ['missing', undefined],
      ['empty', ''],
      ['not URL-safe', 'abc$def'],
      ['too long', 'a'.repeat(129)],
      ['not a string', 12345],
    ])('rejects a %s token as a field error', async (_label, token) => {
      const res = await verify(token);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.token.length).toBeGreaterThan(0);
    });

    it('does not verify a suspended account', async () => {
      await register();
      await users().updateOne(
        { email: 'jane@example.com' },
        { $set: { status: 'SUSPENDED' } },
      );

      const res = await verify(tokenFromMail());

      expect(res.status).toBe(400);
      const stored = await users().findOne({ email: 'jane@example.com' });
      expect(stored?.emailVerifiedAt).toBeNull();
    });
  });

  // Project Description §8.1: GET /api/auth/verify-email, the same operation as the POST.
  describe('GET /api/auth/verify-email', () => {
    const verifyByLink = (query: Record<string, string>) =>
      http().get('/api/auth/verify-email').query(query);

    it('verifies the email with the token in the query string, once', async () => {
      await register();
      const cookie = await login();
      const token = tokenFromMail();

      const res = await verifyByLink({ token });

      expect(res.status).toBe(204);
      expect((await me(cookie)).body.emailVerified).toBe(true);
      // The same link is used up, on either route.
      const again = await verifyByLink({ token });
      expect(again.status).toBe(400);
      expect(again.body.code).toBe('INVALID_VERIFICATION_TOKEN');
      expect((await verify(token)).body.code).toBe('INVALID_VERIFICATION_TOKEN');
    });

    it('rejects an unknown token', async () => {
      await register();

      const res = await verifyByLink({ token: 'A'.repeat(43) });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('INVALID_VERIFICATION_TOKEN');
    });

    it.each([
      ['missing', {}],
      ['empty', { token: '' }],
      ['not URL-safe', { token: 'abc$def' }],
      ['too long', { token: 'a'.repeat(129) }],
    ])('rejects a %s token as a field error', async (_label, query) => {
      const res = await verifyByLink(query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.token.length).toBeGreaterThan(0);
    });

    it('rejects an unknown query parameter', async () => {
      await register();

      const res = await verifyByLink({ token: tokenFromMail(), extra: '1' });

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('POST /api/auth/verify-email/resend', () => {
    const resendTo = (email: string) => resend().send({ email });
    // The signed-out path answers before the mail goes out.
    const settle = () => new Promise((done) => setTimeout(done, 300));

    it('without a session, requires an email', async () => {
      const res = await resend();

      expect(res.status).toBe(400);
      expect(res.body.details.email).toBeDefined();
      expect(sendSpy).not.toHaveBeenCalled();
    });

    it('without a session, sends a new link to the email given', async () => {
      await register();
      await shiftLink('jane@example.com', {
        sentAt: new Date(Date.now() - 61_000),
      });

      const res = await resendTo(' Jane@Example.com ');
      await settle();

      expect(res.status).toBe(204);
      expect(sendSpy).toHaveBeenCalledTimes(2);
      expect((await verify(tokenFromMail(1))).status).toBe(204);
    });

    it('without a session, answers the same for unknown, cooling-down and verified emails, sending nothing', async () => {
      await register(); // cooling down
      expect((await resendTo('jane@example.com')).status).toBe(204);
      expect((await resendTo('nobody@example.com')).status).toBe(204);
      await verify(tokenFromMail());
      expect((await resendTo('jane@example.com')).status).toBe(204);
      await settle();

      expect(sendSpy).toHaveBeenCalledTimes(1); // only the registration mail
    });

    it('refuses a second link within the cooldown, with the wait time', async () => {
      await register();
      const cookie = await login();

      const res = await resend(cookie);

      expect(res.status).toBe(429);
      expect(res.body.code).toBe('VERIFICATION_RECENTLY_SENT');
      expect(res.body.details.retryAfterSeconds).toBeGreaterThan(0);
      expect(res.body.details.retryAfterSeconds).toBeLessThanOrEqual(60);
      expect(sendSpy).toHaveBeenCalledTimes(1); // only the registration mail
    });

    it('after the cooldown, sends a new link that replaces the old one', async () => {
      await register();
      const oldToken = tokenFromMail(0);
      const cookie = await login();
      await shiftLink('jane@example.com', {
        sentAt: new Date(Date.now() - 61_000),
      });

      const res = await resend(cookie);

      expect(res.status).toBe(204);
      expect(sendSpy).toHaveBeenCalledTimes(2);
      const newToken = tokenFromMail(1);
      expect(newToken).not.toBe(oldToken);
      expect((await verify(oldToken)).status).toBe(400);
      expect((await verify(newToken)).status).toBe(204);
    });

    it('answers 409 once the email is verified', async () => {
      await register();
      await verify(tokenFromMail());
      const cookie = await login();

      const res = await resend(cookie);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('EMAIL_ALREADY_VERIFIED');
    });

    it('lets an account created before ACC-02 (no verification fields) get a link', async () => {
      await insertUser(connection, {
        email: 'legacy@example.com',
        password: PASSWORD,
        emailVerifiedAt: undefined,
      });
      await users().updateOne(
        { email: 'legacy@example.com' },
        { $unset: { emailVerifiedAt: '', emailVerification: '' } },
      );
      const cookie = await login('legacy@example.com');
      expect((await me(cookie)).body.emailVerified).toBe(false);

      const res = await resend(cookie);

      expect(res.status).toBe(204);
      expect(sendSpy.mock.calls[0][0].to).toBe('legacy@example.com');
      expect((await verify(tokenFromMail())).status).toBe(204);
      expect((await me(cookie)).body.emailVerified).toBe(true);
    });
  });
});
