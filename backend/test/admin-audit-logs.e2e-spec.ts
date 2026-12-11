// Black-box tests for GEN-07: GET /api/admin/audit-logs (admin-only, read-only) and the
// append-only audit log. Requests go over HTTP; the database is touched to arrange
// fixtures (entries with fixed times) and, through the app's own AuditLog model, to check
// that entries cannot be changed or deleted.
import { getModelToken } from '@nestjs/mongoose';
import { Connection, Model, Types } from 'mongoose';
import request from 'supertest';

import {
  AuditAction,
  AuditActorRole,
} from '../src/modules/administration/administration.enums';
import { AuditLog } from '../src/modules/administration/schemas/audit-log.schema';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const ADMIN_EMAIL = 'admin@example.com';
const TRAVELER_EMAIL = 'traveler@example.com';
const MOD_EMAIL = 'hotel.mod@example.com';
const at = new Date(Date.UTC(2026, 9, 1));

describe('Admin audit log (e2e, GEN-07)', () => {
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
    for (const name of [
      'users',
      'auth_sessions',
      'blog_posts',
      'comments',
      'likes',
      'content_reports',
      'notifications',
      // Raw driver cleanup: the append-only hooks only guard the Mongoose model.
      'audit_logs',
    ]) {
      await connection.collection(name).deleteMany({});
    }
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

    it.each([
      ['post', '/api/admin/audit-logs'],
      ['put', '/api/admin/audit-logs'],
      ['patch', '/api/admin/audit-logs'],
      ['delete', '/api/admin/audit-logs'],
      ['get', '/api/admin/audit-logs/ID'],
      ['put', '/api/admin/audit-logs/ID'],
      ['patch', '/api/admin/audit-logs/ID'],
      ['delete', '/api/admin/audit-logs/ID'],
    ] as const)(
      'offers no %s %s route, not even to an admin',
      async (method, path) => {
        const _id = new Types.ObjectId();
        await connection
          .collection('audit_logs')
          .insertOne(entry({ _id, createdAt: new Date() }));

        const res = await http()
          [method](path.replace('ID', _id.toString()))
          .set('Cookie', adminCookie)
          .send({ action: 'CONTENT_DELETED' });

        expect(res.status).toBe(404);
        expect(
          await connection.collection('audit_logs').findOne({ _id }),
        ).toMatchObject({ action: 'ACCOUNT_SUSPENDED' });
      },
    );
  });

  describe('GET /api/admin/audit-logs', () => {
    it('pages 10 entries at a time, newest first, with the actor details', async () => {
      const base = Date.parse('2026-11-01T12:00:00Z');
      await connection.collection('audit_logs').insertMany(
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
        targetName: expect.any(String),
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
          action: 'REPORT_RESOLVED',
          targetType: 'CONTENT_REPORT',
          targetId: new Types.ObjectId(),
          metadata: { action: 'DELETED', cause: 'CONTENT_DELETED' },
          ip: null,
          createdAt: new Date(),
        }),
      );

      const res = await list();
      expect(res.status).toBe(200);
      expect(res.body.items[0]).toMatchObject({
        actor: { id: null, role: 'SYSTEM', name: null, email: null },
        ip: null,
      });
    });

    it('filters by action, actor, target type, target id and inclusive date range', async () => {
      const otherTarget = new Types.ObjectId();
      const otherActor = new Types.ObjectId();
      await connection.collection('audit_logs').insertMany([
        entry({
          metadata: { tag: 'suspend-oct' },
          createdAt: new Date('2026-10-31T23:59:59.999Z'),
        }),
        entry({
          metadata: { tag: 'suspend-nov1' },
          createdAt: new Date('2026-11-01T00:00:00.000Z'),
        }),
        entry({
          metadata: { tag: 'reactivate' },
          action: 'ACCOUNT_REACTIVATED',
          createdAt: new Date('2026-11-03T08:00:00.000Z'),
        }),
        entry({
          metadata: { tag: 'delete-post' },
          action: 'CONTENT_DELETED',
          targetType: 'BLOG_POST',
          targetId: otherTarget,
          createdAt: new Date('2026-11-05T23:59:59.999Z'),
        }),
        entry({
          metadata: { tag: 'other-admin' },
          actorUserId: otherActor,
          createdAt: new Date('2026-11-06T00:00:00.000Z'),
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
      // Both days are included in full: the last millisecond of 5 November counts, the
      // first of 6 November does not.
      expect(await tags({ from: '2026-11-01', to: '2026-11-05' })).toEqual([
        'delete-post',
        'reactivate',
        'suspend-nov1',
      ]);
      expect(await tags({ to: '2026-10-31' })).toEqual(['suspend-oct']);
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

    it('lists a real suspension and a real deletion with their admin', async () => {
      const suspended = await http()
        .patch(`/api/admin/accounts/${travelerId.toString()}/suspend`)
        .set('Cookie', adminCookie)
        .send({ reason: 'abusive posts' });
      expect(suspended.status).toBe(200);

      const postId = new Types.ObjectId();
      await connection.collection('blog_posts').insertOne({
        _id: postId,
        authorUserId: travelerId,
        title: 'Spam',
        slug: 'spam',
        body: 'Buy now',
        status: 'PUBLISHED',
        publishedAt: at,
        tags: [],
        images: [],
        likeCount: 0,
        commentCount: 0,
        moderation: {
          isHidden: false,
          hiddenAt: null,
          hiddenBy: null,
          reason: null,
        },
        createdAt: at,
        updatedAt: at,
      });
      const deleted = await http()
        .delete(`/api/admin/content/BLOG_POST/${postId.toString()}`)
        .set('Cookie', adminCookie);
      expect(deleted.status).toBe(204);

      const res = await list();
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(2);
      const actor = {
        id: adminId.toString(),
        role: 'ADMIN',
        name: 'Ada Admin',
        email: ADMIN_EMAIL,
      };
      expect(res.body.items).toEqual([
        expect.objectContaining({
          actor,
          action: 'CONTENT_DELETED',
          targetType: 'BLOG_POST',
          targetId: postId.toString(),
          metadata: { ownerId: travelerId.toString(), excerpt: 'Spam' },
        }),
        expect.objectContaining({
          actor,
          action: 'ACCOUNT_SUSPENDED',
          targetType: 'USER',
          targetId: travelerId.toString(),
          metadata: {
            targetRole: 'TRAVELER',
            before: 'ACTIVE',
            after: 'SUSPENDED',
            reason: 'abusive posts',
          },
        }),
      ]);
    });

    it('lists a real password reset without the temporary password', async () => {
      const reset = await http()
        .post(`/api/admin/users/${travelerId.toString()}/reset-password`)
        .set('Cookie', adminCookie);
      expect(reset.status).toBe(200);

      const res = await list({ action: 'ADMIN_PASSWORD_RESET' });
      expect(res.body.total).toBe(1);
      expect(res.body.items[0]).toMatchObject({
        actor: { id: adminId.toString(), role: 'ADMIN' },
        targetType: 'USER',
        targetId: travelerId.toString(),
        metadata: { targetRole: 'TRAVELER' },
      });
      expect(JSON.stringify(res.body)).not.toContain(
        reset.body.temporaryPassword as string,
      );
    });
  });

  describe('append-only AuditLog model', () => {
    let model: Model<AuditLog>;
    let id: Types.ObjectId;

    const rejected = /audit_logs is append-only/;
    const replacement = {
      actorRole: AuditActorRole.ADMIN,
      action: AuditAction.CONTENT_DELETED,
      targetType: 'X',
    };

    beforeEach(async () => {
      model = testApp.app.get<Model<AuditLog>>(getModelToken(AuditLog.name));
      id = new Types.ObjectId();
      await connection
        .collection('audit_logs')
        .insertOne(entry({ _id: id, createdAt: new Date() }));
    });

    const stored = () =>
      connection.collection('audit_logs').findOne({ _id: id });

    it('still inserts: create, insertMany, insert-only bulkWrite and bulkSave of a new entry', async () => {
      const fresh = {
        actorRole: AuditActorRole.SYSTEM,
        action: AuditAction.REPORT_RESOLVED,
        targetType: 'CONTENT_REPORT',
      };
      await model.create(fresh);
      await model.insertMany([fresh]);
      await model.bulkWrite([{ insertOne: { document: fresh } }]);
      await model.bulkSave([new model(fresh)]);

      expect(await connection.collection('audit_logs').countDocuments()).toBe(
        5,
      );
    });

    const blocked: [string, () => Promise<unknown>][] = [
      [
        'Model.updateOne',
        () =>
          model.updateOne({ _id: id }, { action: AuditAction.CONTENT_DELETED }),
      ],
      [
        'Model.updateMany',
        () => model.updateMany({}, { action: AuditAction.CONTENT_DELETED }),
      ],
      [
        'Model.findOneAndUpdate',
        () => model.findOneAndUpdate({ _id: id }, { targetType: 'X' }),
      ],
      [
        'Model.findByIdAndUpdate',
        () => model.findByIdAndUpdate(id, { targetType: 'X' }),
      ],
      ['Model.replaceOne', () => model.replaceOne({ _id: id }, replacement)],
      [
        'Model.findOneAndReplace',
        () => model.findOneAndReplace({ _id: id }, replacement),
      ],
      ['Model.deleteOne', () => model.deleteOne({ _id: id })],
      ['Model.deleteMany', () => model.deleteMany({})],
      ['Model.findOneAndDelete', () => model.findOneAndDelete({ _id: id })],
      ['Model.findByIdAndDelete', () => model.findByIdAndDelete(id)],
      [
        'Model.bulkWrite with a delete',
        () => model.bulkWrite([{ deleteOne: { filter: { _id: id } } }]),
      ],
      [
        'Model.bulkWrite mixing an insert and an update',
        () =>
          model.bulkWrite([
            { insertOne: { document: replacement } },
            {
              updateOne: {
                filter: { _id: id },
                update: { $set: { targetType: 'X' } },
              },
            },
          ]),
      ],
      [
        'Model.bulkSave with a changed entry',
        async () => {
          const doc = await model.findById(id).orFail();
          doc.targetType = 'X';
          return model.bulkSave([doc]);
        },
      ],
      [
        'document.save() on a stored entry',
        async () => {
          const doc = await model.findById(id).orFail();
          doc.targetType = 'X';
          return doc.save();
        },
      ],
      [
        'document.updateOne()',
        async () =>
          (await model.findById(id).orFail()).updateOne({ targetType: 'X' }),
      ],
      [
        'document.deleteOne()',
        async () => (await model.findById(id).orFail()).deleteOne(),
      ],
    ];

    it.each(blocked)(
      'rejects %s and leaves the entry as it was',
      async (_name, run) => {
        await expect(run()).rejects.toThrow(rejected);

        expect(await connection.collection('audit_logs').countDocuments()).toBe(
          1,
        );
        expect(await stored()).toMatchObject({
          action: 'ACCOUNT_SUSPENDED',
          targetType: 'USER',
        });
      },
    );
  });
});
