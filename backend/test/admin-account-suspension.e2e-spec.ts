// Black-box tests for ACC-16 (travelers) and the moderator half of ACC-15:
//   PATCH /api/admin/accounts/:id/suspend
//   PATCH /api/admin/accounts/:id/reactivate
// Requests go over HTTP only; the database is touched solely to arrange fixtures and
// to inspect sessions, audit entries, notifications and bookings.
import { JwtService } from '@nestjs/jwt';
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MailService } from '../src/common/mail/mail.service';
import { cookieHeader } from './utils/cookies';
import {
  TEST_JWT_SECRET,
  TestApp,
  createTestApp,
  insertUser,
} from './utils/test-app';

jest.setTimeout(120_000);

const jwt = new JwtService({ secret: TEST_JWT_SECRET });

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const OTHER_ADMIN_EMAIL = 'admin2@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const AIRLINE_MOD_EMAIL = 'airline.mod@example.com';
const HOTEL_MOD_EMAIL = 'hotel.mod@example.com';

const assignment = (providerType: 'AIRLINE' | 'HOTEL') => ({
  providerType,
  providerId: new Types.ObjectId(),
  assignedAt: new Date(),
  assignedBy: new Types.ObjectId(),
});

type Key = 'admin' | 'otherAdmin' | 'traveler' | 'airlineMod' | 'hotelMod';

describe('Admin account suspension (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let ids: Record<Key, Types.ObjectId>;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const login = (email: string) =>
    http().post('/api/auth/login').send({ email, password: PASSWORD });
  const loggedIn = async (email: string) => {
    const res = await login(email);
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const me = (cookie: string) =>
    http().get('/api/auth/me').set('Cookie', cookie);
  const change = (
    action: 'suspend' | 'reactivate',
    id: string,
    body?: object,
    cookie: string | null = adminCookie,
  ) => {
    const req = http().patch(`/api/admin/accounts/${id}/${action}`);
    if (cookie) req.set('Cookie', cookie);
    return body ? req.send(body) : req;
  };
  const suspend = (id: Types.ObjectId | string, body?: object) =>
    change('suspend', id.toString(), body);
  const reactivate = (id: Types.ObjectId | string, body?: object) =>
    change('reactivate', id.toString(), body);

  // Same session, but the access JWT has expired: forces the silent-refresh path.
  const withExpiredAccess = (cookie: string) => {
    const part = (name: string) =>
      cookie.split('; ').find((p) => p.startsWith(`${name}=`)) ?? '';
    const claims = jwt.decode(
      part('access_token').slice('access_token='.length),
    );
    const expired = jwt.sign({
      sub: claims.sub,
      role: claims.role,
      tv: claims.tv,
      sid: claims.sid,
      exp: Math.floor(Date.now() / 1000) - 10,
    });
    return `access_token=${expired}; ${part('refresh_token')}`;
  };

  const statusOf = async (id: Types.ObjectId) =>
    (await connection.collection('users').findOne({ _id: id }))?.status;
  const auditEntries = () =>
    connection.collection('audit_logs').find({}).toArray();
  const notificationsOf = (id: Types.ObjectId) =>
    connection.collection('notifications').find({ userId: id }).toArray();

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    for (const name of [
      'users',
      'auth_sessions',
      'audit_logs',
      'notifications',
      'hotel_bookings',
    ]) {
      await connection.collection(name).deleteMany({});
    }
    ids = {
      admin: await insertUser(connection, {
        email: ADMIN_EMAIL,
        password: PASSWORD,
        role: 'ADMIN',
      }),
      otherAdmin: await insertUser(connection, {
        email: OTHER_ADMIN_EMAIL,
        password: PASSWORD,
        role: 'ADMIN',
      }),
      traveler: await insertUser(connection, {
        email: TRAVELER_EMAIL,
        password: PASSWORD,
      }),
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

  describe('access', () => {
    it.each(['suspend', 'reactivate'] as const)(
      '%s requires a session',
      async (action) => {
        const res = await change(
          action,
          ids.traveler.toString(),
          undefined,
          null,
        );
        expect(res.status).toBe(401);
      },
    );

    it.each([
      ['a traveler', TRAVELER_EMAIL],
      ['a moderator', HOTEL_MOD_EMAIL],
    ])('is forbidden for %s', async (_who, email) => {
      const cookie = await loggedIn(email);
      for (const action of ['suspend', 'reactivate'] as const) {
        const res = await change(
          action,
          ids.airlineMod.toString(),
          undefined,
          cookie,
        );
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
      }
      expect(await statusOf(ids.airlineMod)).toBe('ACTIVE');
    });
  });

  describe('PATCH /api/admin/accounts/:id/suspend', () => {
    it.each([
      ['traveler', TRAVELER_EMAIL],
      ['airlineMod', AIRLINE_MOD_EMAIL],
      ['hotelMod', HOTEL_MOD_EMAIL],
    ] as const)('suspends a %s, who then cannot log in', async (key, email) => {
      const res = await suspend(ids[key]);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: ids[key].toString(),
        status: 'SUSPENDED',
      });
      expect(await statusOf(ids[key])).toBe('SUSPENDED');

      const attempt = await login(email);
      expect(attempt.status).toBe(403);
      expect(attempt.body).toMatchObject({
        code: 'ACCOUNT_SUSPENDED',
        message: 'Account suspended',
      });
    });

    it('ends existing sessions immediately, on both the access and the refresh path', async () => {
      const cookie = await loggedIn(TRAVELER_EMAIL);
      expect((await me(cookie)).status).toBe(200);

      expect((await suspend(ids.traveler)).status).toBe(200);

      expect((await me(cookie)).status).toBe(401);
      expect((await me(withExpiredAccess(cookie))).status).toBe(401);
      const live = await connection
        .collection('auth_sessions')
        .countDocuments({ userId: ids.traveler, revokedAt: null });
      expect(live).toBe(0);
    });

    it('writes one audit entry with the trimmed reason and one notification without it', async () => {
      const res = await suspend(ids.traveler, {
        reason: '  Repeated abusive comments  ',
      });
      expect(res.status).toBe(200);

      const entries = await auditEntries();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        actorUserId: ids.admin,
        actorRole: 'ADMIN',
        action: 'ACCOUNT_SUSPENDED',
        targetType: 'USER',
        targetId: ids.traveler,
        metadata: {
          targetRole: 'TRAVELER',
          before: 'ACTIVE',
          after: 'SUSPENDED',
          reason: 'Repeated abusive comments',
        },
      });

      const notes = await notificationsOf(ids.traveler);
      expect(notes).toHaveLength(1);
      expect(notes[0]).toMatchObject({
        type: 'ACCOUNT_SUSPENDED',
        readAt: null,
      });
      expect(JSON.stringify(notes)).not.toContain('abusive');
    });

    it('stores no reason when none (or a blank one) is given', async () => {
      expect((await suspend(ids.traveler, { reason: '   ' })).status).toBe(200);
      const [entry] = await auditEntries();
      expect(entry.metadata).toEqual({
        targetRole: 'TRAVELER',
        before: 'ACTIVE',
        after: 'SUSPENDED',
      });
    });

    it('keeps the user’s existing bookings unchanged', async () => {
      const bookingId = new Types.ObjectId();
      await connection.collection('hotel_bookings').insertOne({
        _id: bookingId,
        userId: ids.traveler,
        status: 'CONFIRMED',
      });

      expect((await suspend(ids.traveler)).status).toBe(200);

      const booking = await connection
        .collection('hotel_bookings')
        .findOne({ _id: bookingId });
      expect(booking).toMatchObject({
        userId: ids.traveler,
        status: 'CONFIRMED',
      });
    });

    it('returns 409 for an already suspended account, with no audit or notification', async () => {
      expect((await suspend(ids.traveler)).status).toBe(200);

      const res = await suspend(ids.traveler);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Account is already suspended',
      });
      expect(await auditEntries()).toHaveLength(1);
      expect(await notificationsOf(ids.traveler)).toHaveLength(1);
    });

    it.each([
      ['yourself', 'admin'],
      ['another admin', 'otherAdmin'],
    ] as const)('refuses to suspend %s', async (_who, key) => {
      const res = await suspend(ids[key]);

      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
      expect(await statusOf(ids[key])).toBe('ACTIVE');
      expect(await auditEntries()).toHaveLength(0);
      expect((await me(adminCookie)).status).toBe(200);
    });

    it.each([
      [
        'a deactivated user',
        async () => {
          const id = await insertUser(connection, {
            email: 'gone@example.com',
            password: PASSWORD,
            status: 'DEACTIVATED',
            deactivatedAt: new Date(),
          });
          return id.toString();
        },
      ],
      ['an unknown id', async () => new Types.ObjectId().toString()],
      ['a malformed id', async () => 'not-an-id'],
    ])('returns 404 for %s', async (_what, target) => {
      const id = await target();
      for (const action of ['suspend', 'reactivate'] as const) {
        const res = await change(action, id);
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
      }
      expect(await auditEntries()).toHaveLength(0);
    });

    it.each([
      [{ reason: 'x'.repeat(501) }],
      [{ reason: 42 }],
      [{ status: 'ACTIVE' }],
    ])(
      'rejects an invalid body %j with VALIDATION_FAILED and changes nothing',
      async (body) => {
        const res = await suspend(ids.traveler, body);

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(await statusOf(ids.traveler)).toBe('ACTIVE');
      },
    );
  });

  describe('PATCH /api/admin/accounts/:id/reactivate', () => {
    it('lets the user log in again, while cookies from before the suspension stay dead', async () => {
      const oldCookie = await loggedIn(TRAVELER_EMAIL);
      expect((await suspend(ids.traveler)).status).toBe(200);

      const res = await reactivate(ids.traveler, { reason: 'Appeal accepted' });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: ids.traveler.toString(),
        status: 'ACTIVE',
      });
      // Old access token and old refresh session both stay rejected.
      expect((await me(oldCookie)).status).toBe(401);
      expect((await me(withExpiredAccess(oldCookie))).status).toBe(401);
      // A fresh login works.
      const fresh = await loggedIn(TRAVELER_EMAIL);
      expect((await me(fresh)).status).toBe(200);
    });

    it('writes an ACCOUNT_REACTIVATED audit entry and notification; both notifications are visible after login', async () => {
      expect((await suspend(ids.hotelMod)).status).toBe(200);
      expect(
        (await reactivate(ids.hotelMod, { reason: 'Appeal accepted' })).status,
      ).toBe(200);

      const entries = await auditEntries();
      expect(
        entries
          .map((e) => e.action as string)
          .sort((a, b) => a.localeCompare(b)),
      ).toEqual(['ACCOUNT_REACTIVATED', 'ACCOUNT_SUSPENDED']);
      expect(
        entries.find((e) => e.action === 'ACCOUNT_REACTIVATED'),
      ).toMatchObject({
        targetId: ids.hotelMod,
        metadata: {
          targetRole: 'HOTEL_MODERATOR',
          before: 'SUSPENDED',
          after: 'ACTIVE',
          reason: 'Appeal accepted',
        },
      });

      const cookie = await loggedIn(HOTEL_MOD_EMAIL);
      const list = await http().get('/api/notifications').set('Cookie', cookie);
      expect(list.status).toBe(200);
      expect(
        list.body.items.map((n: { type: string }) => n.type).sort(),
      ).toEqual(['ACCOUNT_REACTIVATED', 'ACCOUNT_SUSPENDED']);
      expect(JSON.stringify(list.body)).not.toContain('Appeal');
    });

    it('returns 409 for an account that is not suspended, with no audit or notification', async () => {
      const res = await reactivate(ids.traveler);

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Account is not suspended',
      });
      expect(await auditEntries()).toHaveLength(0);
      expect(await notificationsOf(ids.traveler)).toHaveLength(0);
    });

    it('refuses to reactivate an admin', async () => {
      await connection
        .collection('users')
        .updateOne({ _id: ids.otherAdmin }, { $set: { status: 'SUSPENDED' } });

      const res = await reactivate(ids.otherAdmin);

      expect(res.status).toBe(403);
      expect(await statusOf(ids.otherAdmin)).toBe('SUSPENDED');
    });
  });

  // GEN-01-b: the GEN-01 notification for an account suspension is also emailed.
  describe('email (GEN-01-b)', () => {
    let send: jest.SpyInstance;

    beforeEach(() => {
      send = jest
        .spyOn(testApp.app.get(MailService), 'send')
        .mockResolvedValue(undefined);
    });

    afterEach(() => send.mockRestore());

    it('emails the suspended user at their address, without the reason', async () => {
      expect(
        (await suspend(ids.traveler, { reason: 'Abusive comments' })).status,
      ).toBe(200);

      expect(send).toHaveBeenCalledTimes(1);
      const mail = send.mock.calls[0][0] as {
        to: string;
        subject: string;
        text: string;
        html: string;
      };
      expect(mail).toMatchObject({
        to: TRAVELER_EMAIL,
        subject: 'Account suspended',
      });
      expect(mail.text).toContain('suspended by an administrator');
      expect(mail.text).toContain('/notifications');
      expect(JSON.stringify(mail)).not.toContain('Abusive');
    });

    it('sends no email for a reactivation (not a GEN-01 notification)', async () => {
      await suspend(ids.airlineMod);
      send.mockClear();

      expect((await reactivate(ids.airlineMod)).status).toBe(200);

      expect(send).not.toHaveBeenCalled();
      expect(await notificationsOf(ids.airlineMod)).toHaveLength(2);
    });

    it('sends nothing when the suspension is refused', async () => {
      await suspend(ids.traveler);
      send.mockClear();

      expect((await suspend(ids.traveler)).status).toBe(409);
      expect(send).not.toHaveBeenCalled();
    });

    it('still suspends and notifies in-app when the email cannot be sent', async () => {
      send.mockRejectedValue(new Error('SMTP down'));

      const res = await suspend(ids.hotelMod);

      expect(res.status).toBe(200);
      expect(await statusOf(ids.hotelMod)).toBe('SUSPENDED');
      expect(await notificationsOf(ids.hotelMod)).toHaveLength(1);
    });
  });
});
