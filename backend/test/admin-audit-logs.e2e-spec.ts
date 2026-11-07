// Black-box tests for GEN-07: GET /api/admin/audit-logs (admin-only, read-only).
// Requests go over HTTP only; the database is touched solely to arrange fixtures
// (audit entries with fixed times) and to check that nothing can change them.
import { getModelToken } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import request from 'supertest';

import { AuditLog } from '../src/modules/administration/schemas/audit-log.schema';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const MOD_EMAIL = 'hotel.mod@example.com';

describe('Admin audit log (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminId: Types.ObjectId;
  let travelerId: Types.ObjectId;
  let adminCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const list = (
    query: Record<string, string> = {},
    cookie: string | null = adminCookie,
  ) => {
    const req = http().get('/api/admin/audit-logs').query(query);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  // Fixture entry written straight to the collection so createdAt can be fixed.
  const entry = (fields: Record<string, unknown>) => ({
    _id: new Types.ObjectId(),
    actorUserId: adminId,
    actorRole: 'ADMIN',
    action: 'ACCOUNT_SUSPENDED',
    targetType: 'USER',
    targetId: travelerId,
    metadata: { before: 'ACTIVE', after: 'SUSPENDED' },
    ip: '10.0.0.1',
    ...fields,
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
    // Raw driver cleanup: the append-only hooks only guard the Mongoose model.
    await connection.collection('audit_logs').deleteMany({});
    adminId = await insertUser(connection, {
      email: ADMIN_EMAIL,
      password: PASSWORD,
      role: 'ADMIN',
      name: 'Ada Admin',
    });
    travelerId = await insertUser(connection, {
      email: TRAVELER_EMAIL,
      password: PASSWORD,
    });
    adminCookie = await loggedIn(ADMIN_EMAIL);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('access', () => {
    it('requires a session', async () => {
      const res = await list({}, null);
      expect(res.status).toBe(401);
    });

    it.each([
      ['a traveler', TRAVELER_EMAIL, {}],
      [
        'a moderator',
        MOD_EMAIL,
        {
          role: 'HOTEL_MODERATOR',
          moderatorAssignment: {
            providerType: 'HOTEL',
            providerId: new Types.ObjectId(),
            assignedAt: new Date(),
            assignedBy: new Types.ObjectId(),
          },
        },
      ],
    ])('is forbidden for %s', async (_who, email, fields) => {
      if (email !== TRAVELER_EMAIL) {
        await insertUser(connection, { email, password: PASSWORD, ...fields });
      }
      const res = await list({}, await loggedIn(email));
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    });

    it.each(['put', 'patch', 'delete'] as const)(
      'offers no %s route',
      async (method) => {
        const res = await http()
          [method]('/api/admin/audit-logs')
          .set('Cookie', adminCookie);
        expect(res.status).toBe(404);
      },
    );
  });

  describe('GET /api/admin/audit-logs', () => {
    it('pages 10 entries at a time, newest first, with the actor details', async () => {
      const base = Date.parse('2026-11-01T12:00:00Z');
      await connection
        .collection('audit_logs')
        .insertMany(
          Array.from({ length: 12 }, (_, i) =>
            entry({
              createdAt: new Date(base + i * 60_000),
              metadata: { n: i },
            }),
          ),
        );

      const first = await list();
      expect(first.status).toBe(200);
      expect(first.body).toMatchObject({ page: 1, limit: 10, total: 12 });
      expect(first.body.items).toHaveLength(10);
      expect(
        first.body.items.map((i: { metadata: { n: number } }) => i.metadata.n),
      ).toEqual([11, 10, 9, 8, 7, 6, 5, 4, 3, 2]);
      expect(first.body.items[0]).toEqual({
        id: expect.any(String),
        actor: {
          id: adminId.toString(),
          role: 'ADMIN',
          name: 'Ada Admin',
          email: ADMIN_EMAIL,
        },
        action: 'ACCOUNT_SUSPENDED',
        targetType: 'USER',
        targetId: travelerId.toString(),
        metadata: { n: 11 },
        ip: '10.0.0.1',
        createdAt: '2026-11-01T12:11:00.000Z',
      });

      const second = await list({ page: '2' });
      expect(second.body).toMatchObject({ page: 2, limit: 10, total: 12 });
      expect(
        second.body.items.map((i: { metadata: { n: number } }) => i.metadata.n),
      ).toEqual([1, 0]);
    });

    it('shows SYSTEM entries without an actor id, name or email', async () => {
      await connection.collection('audit_logs').insertOne(
        entry({
          actorUserId: null,
          actorRole: 'SYSTEM',
          action: 'LATE_PAYMENT_AUTO_REFUND',
          targetType: 'BOOKING',
          targetId: null,
          ip: null,
          createdAt: new Date(),
        }),
      );

      const res = await list();
      expect(res.body.items[0].actor).toEqual({
        id: null,
        role: 'SYSTEM',
        name: null,
        email: null,
      });
    });

    it('filters by action, actor, target type, target id and date range', async () => {
      const otherTarget = new Types.ObjectId();
      const otherActor = new Types.ObjectId();
      await connection.collection('audit_logs').insertMany([
        entry({
          metadata: { tag: 'suspend-oct' },
          createdAt: new Date('2026-10-31T23:59:59Z'),
        }),
        entry({
          metadata: { tag: 'suspend-nov1' },
          createdAt: new Date('2026-11-01T00:00:00Z'),
        }),
        entry({
          metadata: { tag: 'reactivate' },
          action: 'ACCOUNT_REACTIVATED',
          createdAt: new Date('2026-11-03T08:00:00Z'),
        }),
        entry({
          metadata: { tag: 'delete-post' },
          action: 'CONTENT_DELETED',
          targetType: 'BLOG_POST',
          targetId: otherTarget,
          createdAt: new Date('2026-11-05T23:59:59Z'),
        }),
        entry({
          metadata: { tag: 'other-admin' },
          actorUserId: otherActor,
          createdAt: new Date('2026-11-06T00:00:00Z'),
        }),
      ]);

      const tags = async (query: Record<string, string>) => {
        const res = await list(query);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(res.body.items.length);
        return res.body.items.map(
          (i: { metadata: { tag: string } }) => i.metadata.tag,
        );
      };

      expect(await tags({ action: 'ACCOUNT_REACTIVATED' })).toEqual([
        'reactivate',
      ]);
      expect(await tags({ actorUserId: otherActor.toString() })).toEqual([
        'other-admin',
      ]);
      expect(await tags({ targetType: 'BLOG_POST' })).toEqual(['delete-post']);
      expect(await tags({ targetId: otherTarget.toString() })).toEqual([
        'delete-post',
      ]);
      expect(await tags({ from: '2026-11-01', to: '2026-11-05' })).toEqual([
        'delete-post',
        'reactivate',
        'suspend-nov1',
      ]);
      expect(
        await tags({ action: 'ACCOUNT_SUSPENDED', from: '2026-11-01' }),
      ).toEqual(['other-admin', 'suspend-nov1']);
    });

    it('rejects invalid filters with field-level details', async () => {
      const res = await list({
        action: 'NUKE',
        targetId: 'abc',
        from: '2026-11-05',
        to: '2026-11-01',
      });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
      });
      expect(Object.keys(res.body.details).sort()).toEqual([
        'action',
        'targetId',
        'to',
      ]);
    });

    it('lists the entry written by a real admin password reset, without the temporary password', async () => {
      const reset = await http()
        .post(`/api/admin/users/${travelerId.toString()}/reset-password`)
        .set('Cookie', adminCookie);
      expect(reset.status).toBe(200);

      const res = await list({ action: 'ADMIN_PASSWORD_RESET' });
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        actor: { id: adminId.toString(), role: 'ADMIN', email: ADMIN_EMAIL },
        targetType: 'USER',
        targetId: travelerId.toString(),
        metadata: { targetRole: 'TRAVELER' },
      });
      expect(JSON.stringify(res.body)).not.toContain(
        reset.body.temporaryPassword,
      );
    });
  });

  describe('append-only', () => {
    it('rejects updates and deletes made through the AuditLog model', async () => {
      const _id = new Types.ObjectId();
      await connection
        .collection('audit_logs')
        .insertOne(entry({ _id, createdAt: new Date() }));
      const model = testApp.app.get<Model<AuditLog>>(
        getModelToken(AuditLog.name),
      );

      await expect(
        model.updateOne({ _id }, { action: 'CONTENT_DELETED' }),
      ).rejects.toThrow(/append-only/);
      await expect(model.deleteMany({})).rejects.toThrow(/append-only/);

      const res = await list();
      expect(res.body.total).toBe(1);
      expect(res.body.items[0].action).toBe('ACCOUNT_SUSPENDED');
    });
  });
});
