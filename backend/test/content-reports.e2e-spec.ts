// Black-box tests for GEN-09 and GEN-10:
//   POST   /api/reports
//   GET    /api/admin/reports
//   PATCH  /api/admin/reports/:id
//   PATCH  /api/admin/content/:type/:id/hide
//   DELETE /api/admin/content/:type/:id
// Requests go over HTTP only; the database is touched to arrange fixtures and to inspect
// stored content, audit entries and notifications.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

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

describe('Content reports and moderation (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let admin: Types.ObjectId;
  let author: Types.ObjectId;
  let reporter: Types.ObjectId;
  let other: Types.ObjectId;
  let adminCookie: string;
  let authorCookie: string;
  let reporterCookie: string;
  let otherCookie: string;
  let postId: Types.ObjectId;
  let commentId: Types.ObjectId;
  let reviewId: Types.ObjectId;
  let hotelId: Types.ObjectId;
  let itineraryId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const report = (
    cookie: string | null,
    targetType: string,
    targetId: Types.ObjectId | string,
    reason = 'SPAM',
  ) => {
    const req = http().post('/api/reports');
    if (cookie) req.set('Cookie', cookie);
    return req.send({ targetType, targetId: targetId.toString(), reason });
  };
  const adminGet = (path: string, cookie = adminCookie) =>
    http().get(path).set('Cookie', cookie);
  const resolve = (id: string, body: object, cookie = adminCookie) =>
    http().patch(`/api/admin/reports/${id}`).set('Cookie', cookie).send(body);
  const hide = (type: string, id: Types.ObjectId, cookie = adminCookie) =>
    http()
      .patch(`/api/admin/content/${type}/${id.toString()}/hide`)
      .set('Cookie', cookie)
      .send({ reason: 'rule 3' });
  const del = (
    type: string,
    id: Types.ObjectId | string,
    cookie = adminCookie,
  ) =>
    http()
      .delete(`/api/admin/content/${type}/${id.toString()}`)
      .set('Cookie', cookie);

  const col = (name: string) => connection.collection(name);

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
      'reviews',
      'hotels',
      'itineraries',
      'content_reports',
      'audit_logs',
      'notifications',
    ]) {
      await col(name).deleteMany({});
    }
    admin = await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    author = await insertUser(connection, {
      email: 'author@example.com',
      password: PASSWORD,
      name: 'Author',
    });
    reporter = await insertUser(connection, {
      email: 'reporter@example.com',
      password: PASSWORD,
      name: 'Reporter',
    });
    other = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    [adminCookie, authorCookie, reporterCookie, otherCookie] =
      await Promise.all([
        login('admin@example.com'),
        login('author@example.com'),
        login('reporter@example.com'),
        login('other@example.com'),
      ]);

    postId = new Types.ObjectId();
    await col('blog_posts').insertOne({
      _id: postId,
      authorUserId: author,
      title: 'Cairo tips',
      slug: 'cairo-tips',
      body: 'body',
      status: 'PUBLISHED',
      publishedAt: at,
      tags: [],
      images: [],
      likeCount: 0,
      commentCount: 1,
      moderation: visible,
      createdAt: at,
      updatedAt: at,
    });
    commentId = new Types.ObjectId();
    await col('comments').insertOne({
      _id: commentId,
      postId,
      authorUserId: author,
      body: 'a comment',
      moderation: visible,
      editedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    hotelId = new Types.ObjectId();
    await col('hotels').insertOne({
      _id: hotelId,
      name: 'Nile Hotel',
      avgRating: 4,
      reviewCount: 2,
      isActive: true,
      createdAt: at,
      updatedAt: at,
    });
    reviewId = new Types.ObjectId();
    await col('reviews').insertMany([
      {
        _id: reviewId,
        hotelBookingId: new Types.ObjectId(),
        hotelId,
        authorUserId: author,
        rating: 5,
        text: 'great',
        moderation: visible,
        createdAt: at,
        updatedAt: at,
      },
      {
        _id: new Types.ObjectId(),
        hotelBookingId: new Types.ObjectId(),
        hotelId,
        authorUserId: other,
        rating: 3,
        text: 'ok',
        moderation: visible,
        createdAt: at,
        updatedAt: at,
      },
    ]);
    itineraryId = new Types.ObjectId();
    await col('itineraries').insertOne({
      _id: itineraryId,
      ownerUserId: author,
      title: 'Nile trip',
      countryIds: ['EG'],
      startDate: '2026-12-01',
      visibility: 'PUBLIC',
      publishedAt: at,
      displayCurrency: 'USD',
      days: [],
      transportCosts: [],
      clonedFrom: null,
      moderation: visible,
      createdAt: at,
      updatedAt: at,
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/reports', () => {
    it('requires a session', async () => {
      expect((await report(null, 'BLOG_POST', postId)).status).toBe(401);
    });

    it.each([
      ['BLOG_POST', () => postId],
      ['COMMENT', () => commentId],
      ['REVIEW', () => reviewId],
      ['ITINERARY', () => itineraryId],
    ])('reports a %s', async (type, target) => {
      const res = await report(reporterCookie, type, target());

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        targetType: type,
        targetId: target().toString(),
        targetOwnerId: author.toString(),
        reason: 'SPAM',
        status: 'OPEN',
        reporterUserId: reporter.toString(),
      });
    });

    it('rejects a second open report by the same user, but not by another', async () => {
      expect((await report(reporterCookie, 'BLOG_POST', postId)).status).toBe(
        201,
      );

      const again = await report(reporterCookie, 'BLOG_POST', postId, 'HATE');
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_REPORTED');

      expect((await report(otherCookie, 'BLOG_POST', postId)).status).toBe(201);
    });

    it('rejects reporting your own content', async () => {
      const res = await report(authorCookie, 'COMMENT', commentId);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CANNOT_REPORT_OWN_CONTENT');
    });

    it('treats unknown, hidden, draft and private items as not found', async () => {
      await col('blog_posts').updateOne(
        { _id: postId },
        { $set: { 'moderation.isHidden': true } },
      );
      await col('itineraries').updateOne(
        { _id: itineraryId },
        { $set: { visibility: 'PRIVATE' } },
      );
      for (const [type, id] of [
        ['BLOG_POST', postId],
        ['ITINERARY', itineraryId],
        ['REVIEW', new Types.ObjectId()],
      ] as const) {
        const res = await report(reporterCookie, type, id);
        expect(res.status).toBe(404);
      }
    });

    it('validates the body', async () => {
      const res = await http()
        .post('/api/reports')
        .set('Cookie', reporterCookie)
        .send({ targetType: 'USER', targetId: 'nope', reason: 'BORED' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('GET /api/admin/reports', () => {
    it('is admin only', async () => {
      expect(
        (await adminGet('/api/admin/reports', reporterCookie)).status,
      ).toBe(403);
      expect((await http().get('/api/admin/reports')).status).toBe(401);
    });

    it('lists open reports newest first and filters by type and status', async () => {
      await report(reporterCookie, 'BLOG_POST', postId);
      await report(reporterCookie, 'COMMENT', commentId);

      const all = await adminGet('/api/admin/reports');
      expect(all.status).toBe(200);
      expect(all.body).toMatchObject({ page: 1, total: 2 });
      expect(
        all.body.items.map((r: { targetType: string }) => r.targetType),
      ).toEqual(['COMMENT', 'BLOG_POST']);

      const posts = await adminGet('/api/admin/reports?targetType=BLOG_POST');
      expect(posts.body.total).toBe(1);

      const resolved = await adminGet('/api/admin/reports?status=RESOLVED');
      expect(resolved.body.total).toBe(0);
    });
  });

  describe('PATCH /api/admin/reports/:id', () => {
    it('dismisses a report and leaves the content alone', async () => {
      const { body } = await report(reporterCookie, 'BLOG_POST', postId);

      const res = await resolve(body.id, { action: 'DISMISSED', note: 'fine' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'RESOLVED',
        resolutionAction: 'DISMISSED',
        resolutionNote: 'fine',
        reviewedBy: admin.toString(),
      });
      const post = await col('blog_posts').findOne({ _id: postId });
      expect(post?.moderation.isHidden).toBe(false);
      expect(
        await col('audit_logs').countDocuments({ action: 'REPORT_RESOLVED' }),
      ).toBe(1);
      expect(
        await col('notifications').countDocuments({ userId: author }),
      ).toBe(0);
    });

    it('hides the content, resolves the other open reports on it and notifies the owner', async () => {
      const first = await report(reporterCookie, 'BLOG_POST', postId);
      await report(otherCookie, 'BLOG_POST', postId);

      const res = await resolve(first.body.id, { action: 'HIDDEN' });

      expect(res.status).toBe(200);
      const post = await col('blog_posts').findOne({ _id: postId });
      expect(post?.moderation).toMatchObject({
        isHidden: true,
        hiddenBy: admin,
      });
      const open = await adminGet('/api/admin/reports');
      expect(open.body.total).toBe(0);
      const resolved = await adminGet('/api/admin/reports?status=RESOLVED');
      expect(
        resolved.body.items.map(
          (r: { resolutionAction: string }) => r.resolutionAction,
        ),
      ).toEqual(['HIDDEN', 'HIDDEN']);
      expect(
        await col('audit_logs').countDocuments({ action: 'CONTENT_HIDDEN' }),
      ).toBe(1);
      // SCHEMA §2.2: one REPORT_RESOLVED entry per resolved report, not only the one acted on.
      const resolvedAudits = await col('audit_logs')
        .find({ action: 'REPORT_RESOLVED' })
        .toArray();
      expect(resolvedAudits).toHaveLength(2);
      expect(new Set(resolvedAudits.map((a) => a.targetId.toString()))).toEqual(
        new Set(resolved.body.items.map((r: { id: string }) => r.id)),
      );
      const notes = await col('notifications')
        .find({ userId: author })
        .toArray();
      expect(notes).toHaveLength(1);
      expect(notes[0].type).toBe('CONTENT_MODERATED');
      expect(notes[0].message).toContain('Other users can no longer see it');

      // Hidden: gone from the public list and page, still open for the author.
      expect((await http().get(`/api/posts/${postId.toString()}`)).status).toBe(
        404,
      );
      const mine = await http()
        .get(`/api/posts/mine/${postId.toString()}`)
        .set('Cookie', authorCookie);
      expect(mine.status).toBe(200);
      expect(mine.body.isHidden).toBe(true);
    });

    it('deletes a post with its comments and likes', async () => {
      const { body } = await report(reporterCookie, 'BLOG_POST', postId);

      const res = await resolve(body.id, { action: 'DELETED' });

      expect(res.status).toBe(200);
      expect(await col('blog_posts').countDocuments({ _id: postId })).toBe(0);
      expect(await col('comments').countDocuments({ postId })).toBe(0);
      expect(
        await col('audit_logs').countDocuments({ action: 'CONTENT_DELETED' }),
      ).toBe(1);
    });

    it('deletes a comment and lowers the post comment count', async () => {
      const { body } = await report(reporterCookie, 'COMMENT', commentId);

      expect((await resolve(body.id, { action: 'DELETED' })).status).toBe(200);

      expect(await col('comments').countDocuments({ _id: commentId })).toBe(0);
      expect(
        (await col('blog_posts').findOne({ _id: postId }))?.commentCount,
      ).toBe(0);
    });

    it('hiding a review takes it out of the hotel rating', async () => {
      const { body } = await report(reporterCookie, 'REVIEW', reviewId);

      expect((await resolve(body.id, { action: 'HIDDEN' })).status).toBe(200);

      const hotel = await col('hotels').findOne({ _id: hotelId });
      expect(hotel).toMatchObject({ reviewCount: 1, avgRating: 3 });
    });

    it('hides and deletes an itinerary', async () => {
      const a = await report(reporterCookie, 'ITINERARY', itineraryId);
      expect((await resolve(a.body.id, { action: 'HIDDEN' })).status).toBe(200);
      expect(
        (await http().get(`/api/itineraries/public/${itineraryId.toString()}`))
          .status,
      ).toBe(404);
      const search = await http().get('/api/itineraries/public/search');
      expect(search.body.total).toBe(0);
      const owner = await http()
        .get(`/api/itineraries/${itineraryId.toString()}`)
        .set('Cookie', authorCookie);
      expect(owner.status).toBe(200);

      expect((await del('ITINERARY', itineraryId)).status).toBe(204);
      expect(await col('itineraries').countDocuments({})).toBe(0);
    });

    it('cannot resolve twice, and unknown reports are 404', async () => {
      const { body } = await report(reporterCookie, 'BLOG_POST', postId);
      await resolve(body.id, { action: 'DISMISSED' });

      const again = await resolve(body.id, { action: 'HIDDEN' });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('INVALID_STATE_TRANSITION');

      expect(
        (await resolve(new Types.ObjectId().toString(), { action: 'HIDDEN' }))
          .status,
      ).toBe(404);
      expect((await resolve('nope', { action: 'HIDDEN' })).status).toBe(404);
    });

    it('is admin only and validates the action', async () => {
      const { body } = await report(reporterCookie, 'BLOG_POST', postId);
      expect(
        (await resolve(body.id, { action: 'HIDDEN' }, reporterCookie)).status,
      ).toBe(403);
      expect((await resolve(body.id, { action: 'BAN' })).status).toBe(400);
    });

    it('does not allow a second report after the earlier one was resolved (GEN-09: at most once)', async () => {
      const { body } = await report(reporterCookie, 'BLOG_POST', postId);
      await resolve(body.id, { action: 'DISMISSED' });

      const again = await report(reporterCookie, 'BLOG_POST', postId);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_REPORTED');
      expect(
        await col('content_reports').countDocuments({ targetId: postId }),
      ).toBe(1);
    });
  });

  describe('direct moderation', () => {
    it('hides content without a report, once', async () => {
      const res = await hide('COMMENT', commentId);
      expect(res.status).toBe(204);
      expect(
        (await col('comments').findOne({ _id: commentId }))?.moderation,
      ).toMatchObject({ isHidden: true, reason: 'rule 3' });

      const again = await hide('COMMENT', commentId);
      expect(again.status).toBe(409);
    });

    it('deletes content and resolves its open reports as DELETED', async () => {
      await report(reporterCookie, 'REVIEW', reviewId);

      const res = await del('REVIEW', reviewId);

      expect(res.status).toBe(204);
      expect(await col('reviews').countDocuments({ _id: reviewId })).toBe(0);
      expect(
        (await adminGet('/api/admin/reports?status=RESOLVED')).body.items[0],
      ).toMatchObject({ resolutionAction: 'DELETED' });
      expect(await col('hotels').findOne({ _id: hotelId })).toMatchObject({
        reviewCount: 1,
        avgRating: 3,
      });
    });

    it('is admin only, rejects unknown types and 404s on missing items', async () => {
      expect((await del('BLOG_POST', postId, authorCookie)).status).toBe(403);
      expect((await del('USER', postId)).status).toBe(400);
      expect((await del('BLOG_POST', new Types.ObjectId())).status).toBe(404);
      expect(await col('blog_posts').countDocuments({ _id: postId })).toBe(1);
    });

    it('writes REPORT_RESOLVED for every report a direct hide closes', async () => {
      await report(reporterCookie, 'COMMENT', commentId);
      await report(otherCookie, 'COMMENT', commentId);

      expect((await hide('COMMENT', commentId)).status).toBe(204);

      expect(
        await col('content_reports').countDocuments({ status: 'OPEN' }),
      ).toBe(0);
      const audits = await col('audit_logs')
        .find({ action: 'REPORT_RESOLVED' })
        .toArray();
      expect(audits).toHaveLength(2);
      expect(audits.every((a) => a.actorRole === 'ADMIN')).toBe(true);
    });

    it("closes the reports on a deleted post's comments too", async () => {
      await report(reporterCookie, 'COMMENT', commentId);

      expect((await del('BLOG_POST', postId)).status).toBe(204);

      expect(
        await col('content_reports').findOne({ targetId: commentId }),
      ).toMatchObject({ status: 'RESOLVED', resolutionAction: 'DELETED' });
    });
  });

  // SCHEMA §9: "Deleting a post (by the author or an admin) … resolves its open reports."
  describe('content deleted by its author', () => {
    const closedAsDeleted = async (targetId: Types.ObjectId) => {
      const stored = await col('content_reports').findOne({ targetId });
      expect(stored).toMatchObject({
        status: 'RESOLVED',
        resolutionAction: 'DELETED',
        reviewedBy: null,
      });
      const audit = await col('audit_logs').findOne({
        action: 'REPORT_RESOLVED',
        targetId: stored?._id,
      });
      expect(audit).toMatchObject({ actorRole: 'SYSTEM', actorUserId: null });
    };

    it("resolves the post's reports and its comments' reports when the author deletes the post", async () => {
      await report(reporterCookie, 'BLOG_POST', postId);
      await report(reporterCookie, 'COMMENT', commentId);

      const res = await http()
        .delete(`/api/posts/${postId.toString()}`)
        .set('Cookie', authorCookie);

      expect(res.status).toBe(204);
      expect((await adminGet('/api/admin/reports')).body.total).toBe(0);
      await closedAsDeleted(postId);
      await closedAsDeleted(commentId);
    });

    it("resolves a comment's reports when its author deletes it", async () => {
      await report(reporterCookie, 'COMMENT', commentId);

      const res = await http()
        .delete(`/api/comments/${commentId.toString()}`)
        .set('Cookie', authorCookie);

      expect(res.status).toBe(204);
      await closedAsDeleted(commentId);
    });

    it("resolves an itinerary's reports when its owner deletes it", async () => {
      await report(reporterCookie, 'ITINERARY', itineraryId);

      const res = await http()
        .delete(`/api/itineraries/${itineraryId.toString()}`)
        .set('Cookie', authorCookie);

      expect(res.status).toBe(204);
      await closedAsDeleted(itineraryId);
    });

    it("leaves other items' reports open", async () => {
      await report(reporterCookie, 'ITINERARY', itineraryId);

      await http()
        .delete(`/api/comments/${commentId.toString()}`)
        .set('Cookie', authorCookie);

      expect(
        await col('content_reports').findOne({ targetId: itineraryId }),
      ).toMatchObject({ status: 'OPEN' });
    });
  });

  describe('what can be reported', () => {
    it('rejects a comment on a post readers cannot open, with 404', async () => {
      await col('blog_posts').updateOne(
        { _id: postId },
        { $set: { status: 'DRAFT', publishedAt: null } },
      );
      expect((await report(reporterCookie, 'COMMENT', commentId)).status).toBe(
        404,
      );

      await col('blog_posts').updateOne(
        { _id: postId },
        {
          $set: {
            status: 'PUBLISHED',
            publishedAt: at,
            'moderation.isHidden': true,
          },
        },
      );
      expect((await report(reporterCookie, 'COMMENT', commentId)).status).toBe(
        404,
      );
      expect(await col('content_reports').countDocuments({})).toBe(0);
    });

    it('rejects posts, itineraries and comments of a deactivated author whose content is hidden (ACC-12)', async () => {
      await col('users').updateOne(
        { _id: author },
        { $set: { status: 'DEACTIVATED' } },
      );

      expect((await report(reporterCookie, 'BLOG_POST', postId)).status).toBe(
        404,
      );
      expect(
        (await report(reporterCookie, 'ITINERARY', itineraryId)).status,
      ).toBe(404);
      // The comment sits on that author's post, which readers cannot open either.
      expect((await report(reporterCookie, 'COMMENT', commentId)).status).toBe(
        404,
      );
      // Reviews stay visible as "Deleted user" (ACC-12), so they can still be reported.
      expect((await report(reporterCookie, 'REVIEW', reviewId)).status).toBe(
        201,
      );
    });
  });

  describe('comment counts (GEN-10)', () => {
    const commentCount = async () =>
      (await col('blog_posts').findOne({ _id: postId }))?.commentCount;

    it('takes a hidden comment out of the public commentCount, once', async () => {
      expect((await hide('COMMENT', commentId)).status).toBe(204);
      expect(await commentCount()).toBe(0);

      // Deleting it afterwards does not count it out again.
      expect((await del('COMMENT', commentId)).status).toBe(204);
      expect(await commentCount()).toBe(0);
    });

    it('matches the comments readers see on the post page', async () => {
      const second = new Types.ObjectId();
      await col('comments').insertOne({
        _id: second,
        postId,
        authorUserId: other,
        body: 'second',
        moderation: visible,
        editedAt: null,
        createdAt: at,
        updatedAt: at,
      });
      await col('blog_posts').updateOne(
        { _id: postId },
        { $set: { commentCount: 2 } },
      );

      await hide('COMMENT', second);

      const page = await http().get(`/api/posts/${postId.toString()}`);
      expect(page.body.commentCount).toBe(page.body.comments.total);
      expect(page.body.commentCount).toBe(1);
    });
  });
});
