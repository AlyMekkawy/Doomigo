// GEN-07: every admin action and its audit entry commit together, on a real replica set.
// For each admin action (SCHEMA §2.3, §10.1):
//   - every AuditService.record call runs inside a MongoDB transaction, and
//   - when the action's last audit write fails, the request fails and nothing is saved:
//     not the change, and not any audit entry written before it.
// Requests go over HTTP; the database is touched to arrange fixtures and inspect results.
import { Connection, Types } from 'mongoose';
import type { ClientSession } from 'mongoose';
import request from 'supertest';

import { AuditService } from '../src/modules/administration/audit.service';
import type { AuditEntry } from '../src/modules/administration/audit.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const at = new Date(Date.UTC(2026, 9, 1));
const visible = {
  isHidden: false,
  hiddenAt: null,
  hiddenBy: null,
  reason: null,
};

interface Case {
  name: string;
  // Audit entries the action writes, in this order.
  actions: string[];
  status: number;
  run: () => request.Test;
  applied: () => Promise<void>;
  unchanged: () => Promise<void>;
}

describe('Admin actions and their audit entries are atomic (e2e, GEN-07)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let auditService: AuditService;
  let adminCookie: string;
  let travelerId: Types.ObjectId;
  let suspendedId: Types.ObjectId;
  let travelerHash: string;
  let reportId: string;
  const hotelId = new Types.ObjectId();
  const inactiveHotelId = new Types.ObjectId();
  const postId = new Types.ObjectId();
  const otherPostId = new Types.ObjectId();
  const commentId = new Types.ObjectId();

  // record() calls seen by the spy: was each inside a transaction?
  let inTransaction: boolean[] = [];
  // Call number (1-based) that fails, or 0 for none.
  let failAt = 0;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const user = (id: Types.ObjectId) => col('users').findOne({ _id: id });
  const liveSessions = (userId: Types.ObjectId) =>
    col('auth_sessions').countDocuments({ userId, revokedAt: null });
  const hotelActive = async (id: Types.ObjectId) =>
    (await col('hotels').findOne({ _id: id }))?.isActive;
  const auditActions = async () =>
    (await col('audit_logs').find({}).sort({ _id: 1 }).toArray()).map(
      (entry) => entry.action as string,
    );

  const blogPost = (_id: Types.ObjectId, slug: string) => ({
    _id,
    authorUserId: null as Types.ObjectId | null,
    title: `Post ${slug}`,
    slug,
    body: 'body',
    status: 'PUBLISHED',
    publishedAt: at,
    tags: [],
    images: [],
    likeCount: 0,
    commentCount: 0,
    moderation: visible,
    createdAt: at,
    updatedAt: at,
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    auditService = testApp.app.get(AuditService);
  });

  beforeEach(async () => {
    for (const name of [
      'users',
      'auth_sessions',
      'hotels',
      'blog_posts',
      'comments',
      'likes',
      'content_reports',
      'audit_logs',
      'notifications',
    ]) {
      await col(name).deleteMany({});
    }

    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    suspendedId = await insertUser(connection, {
      email: 'suspended@example.com',
      password: PASSWORD,
      status: 'SUSPENDED',
    });
    const authorId = await insertUser(connection, {
      email: 'author@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'reporter@example.com',
      password: PASSWORD,
    });
    adminCookie = await login('admin@example.com');
    // A live session the suspension and the password reset would revoke.
    await login('traveler@example.com');
    travelerHash = (await user(travelerId))?.passwordHash as string;

    const hotel = {
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      createdAt: at,
      updatedAt: at,
    };
    await col('hotels').insertMany([
      { _id: hotelId, name: 'Nile Palace', isActive: true, ...hotel },
      { _id: inactiveHotelId, name: 'Closed Inn', isActive: false, ...hotel },
    ]);

    await col('blog_posts').insertMany([
      { ...blogPost(postId, 'reported'), authorUserId: authorId },
      { ...blogPost(otherPostId, 'other'), authorUserId: authorId },
    ]);
    await col('comments').insertOne({
      _id: commentId,
      postId,
      authorUserId: authorId,
      body: 'a comment',
      moderation: visible,
      editedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    const reporterCookie = await login('reporter@example.com');
    const reported = await http()
      .post('/api/reports')
      .set('Cookie', reporterCookie)
      .send({
        targetType: 'BLOG_POST',
        targetId: postId.toString(),
        reason: 'SPAM',
      });
    expect(reported.status).toBe(201);
    reportId = reported.body.id as string;

    inTransaction = [];
    failAt = 0;
    // Bound before the spy replaces it, so the pass-through writes for real.
    const record = auditService.record.bind(auditService);
    jest
      .spyOn(auditService, 'record')
      .mockImplementation((entry: AuditEntry, session?: ClientSession) => {
        inTransaction.push(session?.inTransaction() === true);
        if (inTransaction.length === failAt) {
          return Promise.reject(new Error('audit insert failed'));
        }
        return record(entry, session);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  const reportStatus = async () =>
    (
      await col('content_reports').findOne({
        _id: new Types.ObjectId(reportId),
      })
    )?.status;

  const cases: Case[] = [
    {
      name: 'suspend an account (ACC-16)',
      actions: ['ACCOUNT_SUSPENDED'],
      status: 200,
      run: () =>
        http()
          .patch(`/api/admin/accounts/${travelerId.toString()}/suspend`)
          .set('Cookie', adminCookie)
          .send({ reason: 'spam' }),
      applied: async () => {
        expect((await user(travelerId))?.status).toBe('SUSPENDED');
        expect(await liveSessions(travelerId)).toBe(0);
      },
      unchanged: async () => {
        expect(await user(travelerId)).toMatchObject({
          status: 'ACTIVE',
          tokenVersion: 0,
        });
        expect(await liveSessions(travelerId)).toBe(1);
      },
    },
    {
      name: 'reactivate an account (ACC-16)',
      actions: ['ACCOUNT_REACTIVATED'],
      status: 200,
      run: () =>
        http()
          .patch(`/api/admin/accounts/${suspendedId.toString()}/reactivate`)
          .set('Cookie', adminCookie)
          .send({}),
      applied: async () => {
        expect((await user(suspendedId))?.status).toBe('ACTIVE');
      },
      unchanged: async () => {
        expect((await user(suspendedId))?.status).toBe('SUSPENDED');
      },
    },
    {
      name: 'reset a password (ACC-07a)',
      actions: ['ADMIN_PASSWORD_RESET'],
      status: 200,
      run: () =>
        http()
          .post(`/api/admin/users/${travelerId.toString()}/reset-password`)
          .set('Cookie', adminCookie),
      applied: async () => {
        const stored = await user(travelerId);
        expect(stored?.passwordHash).not.toBe(travelerHash);
        expect(stored?.mustChangePassword).toBe(true);
        expect(await liveSessions(travelerId)).toBe(0);
      },
      unchanged: async () => {
        expect(await user(travelerId)).toMatchObject({
          passwordHash: travelerHash,
          mustChangePassword: false,
        });
        expect(await liveSessions(travelerId)).toBe(1);
      },
    },
    {
      name: 'create a moderator (ACC-13)',
      actions: ['MODERATOR_CREATED'],
      status: 201,
      run: () =>
        http().post('/api/admin/moderators').set('Cookie', adminCookie).send({
          name: 'Hana Hotel',
          email: 'new.moderator@example.com',
          role: 'HOTEL_MODERATOR',
          providerId: hotelId.toString(),
          temporaryPassword: 'Temp4321x',
        }),
      applied: async () => {
        expect(
          await col('users').countDocuments({
            email: 'new.moderator@example.com',
          }),
        ).toBe(1);
      },
      unchanged: async () => {
        expect(
          await col('users').countDocuments({
            email: 'new.moderator@example.com',
          }),
        ).toBe(0);
      },
    },
    {
      name: 'deactivate a provider (ACC-15)',
      actions: ['PROVIDER_DEACTIVATED'],
      status: 200,
      run: () =>
        http()
          .patch(`/api/admin/providers/hotel/${hotelId.toString()}/deactivate`)
          .set('Cookie', adminCookie)
          .send({}),
      applied: async () => {
        expect(await hotelActive(hotelId)).toBe(false);
      },
      unchanged: async () => {
        expect(await hotelActive(hotelId)).toBe(true);
      },
    },
    {
      name: 'reactivate a provider (ACC-15)',
      actions: ['PROVIDER_REACTIVATED'],
      status: 200,
      run: () =>
        http()
          .patch(
            `/api/admin/providers/hotel/${inactiveHotelId.toString()}/reactivate`,
          )
          .set('Cookie', adminCookie)
          .send({}),
      applied: async () => {
        expect(await hotelActive(inactiveHotelId)).toBe(true);
      },
      unchanged: async () => {
        expect(await hotelActive(inactiveHotelId)).toBe(false);
      },
    },
    {
      name: 'dismiss a report (GEN-10)',
      actions: ['REPORT_RESOLVED'],
      status: 200,
      run: () =>
        http()
          .patch(`/api/admin/reports/${reportId}`)
          .set('Cookie', adminCookie)
          .send({ action: 'DISMISSED' }),
      applied: async () => {
        expect(await reportStatus()).toBe('RESOLVED');
      },
      unchanged: async () => {
        expect(await reportStatus()).toBe('OPEN');
      },
    },
    {
      name: 'resolve a report by deleting the post (GEN-10)',
      // The content delete is audited first, then the admin's own resolution.
      actions: ['CONTENT_DELETED', 'REPORT_RESOLVED'],
      status: 200,
      run: () =>
        http()
          .patch(`/api/admin/reports/${reportId}`)
          .set('Cookie', adminCookie)
          .send({ action: 'DELETED' }),
      applied: async () => {
        expect(await col('blog_posts').countDocuments({ _id: postId })).toBe(0);
        expect(await col('comments').countDocuments({ _id: commentId })).toBe(
          0,
        );
        expect(await reportStatus()).toBe('RESOLVED');
      },
      unchanged: async () => {
        expect(await col('blog_posts').countDocuments({ _id: postId })).toBe(1);
        expect(await col('comments').countDocuments({ _id: commentId })).toBe(
          1,
        );
        expect(await reportStatus()).toBe('OPEN');
      },
    },
    {
      name: 'hide a comment directly (GEN-10)',
      actions: ['CONTENT_HIDDEN'],
      status: 204,
      run: () =>
        http()
          .patch(`/api/admin/content/COMMENT/${commentId.toString()}/hide`)
          .set('Cookie', adminCookie)
          .send({ reason: 'rule 3' }),
      applied: async () => {
        expect(
          (await col('comments').findOne({ _id: commentId }))?.moderation
            .isHidden,
        ).toBe(true);
      },
      unchanged: async () => {
        expect(
          (await col('comments').findOne({ _id: commentId }))?.moderation
            .isHidden,
        ).toBe(false);
      },
    },
    {
      name: 'delete a post directly (GEN-10)',
      actions: ['CONTENT_DELETED'],
      status: 204,
      run: () =>
        http()
          .delete(`/api/admin/content/BLOG_POST/${otherPostId.toString()}`)
          .set('Cookie', adminCookie),
      applied: async () => {
        expect(
          await col('blog_posts').countDocuments({ _id: otherPostId }),
        ).toBe(0);
      },
      unchanged: async () => {
        expect(
          await col('blog_posts').countDocuments({ _id: otherPostId }),
        ).toBe(1);
      },
    },
  ];

  describe.each(cases)('$name', (c) => {
    it('writes its audit entries inside the transaction', async () => {
      const res = await c.run();

      expect(res.status).toBe(c.status);
      expect(inTransaction).toEqual(c.actions.map(() => true));
      expect(await auditActions()).toEqual(c.actions);
      await c.applied();
    });

    it('saves nothing when its last audit entry cannot be written', async () => {
      failAt = c.actions.length;

      const res = await c.run();

      expect(res.status).toBe(500);
      expect(res.body).toMatchObject({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
      });
      expect(inTransaction).toHaveLength(c.actions.length);
      expect(await col('audit_logs').countDocuments()).toBe(0);
      await c.unchanged();
    });
  });
});
