// GEN-10: "Hidden content is visible only to its author and admins." Content is hidden through
// the real admin route (PATCH /api/admin/content/:type/:id/hide); then each detail page is
// opened as a guest, another user, the author and an admin:
//   GET /api/posts/:id (and the comments on it)
//   GET /api/itineraries/public/:id
//   GET /api/hotels/:id/reviews and the reviews on GET /api/hotels/:id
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

describe('Hidden content: visible only to its author and admins (GEN-10, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let author: Types.ObjectId;
  let commenter: Types.ObjectId;
  let other: Types.ObjectId;
  let adminCookie: string;
  let authorCookie: string;
  let commenterCookie: string;
  let otherCookie: string;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const get = (path: string, cookie?: string) => {
    const req = http().get(path);
    if (cookie) req.set('Cookie', cookie);
    return req;
  };
  const hide = async (type: string, id: Types.ObjectId) => {
    const res = await http()
      .patch(`/api/admin/content/${type}/${id.toString()}/hide`)
      .set('Cookie', adminCookie)
      .send({ reason: 'rule 3' });
    expect(res.status).toBe(204);
  };

  const insertPost = async () => {
    const _id = new Types.ObjectId();
    await col('blog_posts').insertOne({
      _id,
      authorUserId: author,
      title: 'Cairo tips',
      slug: `cairo-tips-${_id.toString()}`,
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
    return _id;
  };
  const insertComment = async (
    postId: Types.ObjectId,
    authorUserId: Types.ObjectId,
    body: string,
  ) => {
    const _id = new Types.ObjectId();
    await col('comments').insertOne({
      _id,
      postId,
      authorUserId,
      body,
      moderation: visible,
      editedAt: null,
      createdAt: at,
      updatedAt: at,
    });
    await col('blog_posts').updateOne(
      { _id: postId },
      { $inc: { commentCount: 1 } },
    );
    return _id;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await col('cities').insertOne({
      _id: 'cairo' as never,
      name: 'Cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    author = await insertUser(connection, {
      email: 'author@example.com',
      password: PASSWORD,
      name: 'Author',
    });
    commenter = await insertUser(connection, {
      email: 'commenter@example.com',
      password: PASSWORD,
      name: 'Commenter',
    });
    other = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
      name: 'Other',
    });
    [adminCookie, authorCookie, commenterCookie, otherCookie] =
      await Promise.all([
        login('admin@example.com'),
        login('author@example.com'),
        login('commenter@example.com'),
        login('other@example.com'),
      ]);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('a hidden post', () => {
    it('is a 404 for guests and other users, and opens flagged for its author and admins', async () => {
      const postId = await insertPost();
      await hide('BLOG_POST', postId);
      const path = `/api/posts/${postId.toString()}`;

      expect((await get(path)).status).toBe(404);
      expect((await get(path, otherCookie)).status).toBe(404);
      for (const cookie of [authorCookie, adminCookie]) {
        const res = await get(path, cookie);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
          id: postId.toString(),
          isHidden: true,
        });
      }
    });

    it('still cannot be liked or commented, even by its author', async () => {
      const postId = await insertPost();
      await hide('BLOG_POST', postId);

      const like = await http()
        .post(`/api/posts/${postId.toString()}/like`)
        .set('Cookie', authorCookie);
      const comment = await http()
        .post(`/api/posts/${postId.toString()}/comments`)
        .set('Cookie', commenterCookie)
        .send({ body: 'hello' });
      expect(like.status).toBe(404);
      expect(comment.status).toBe(404);
    });

    it('shows a visible post as before, flagged isHidden: false', async () => {
      const postId = await insertPost();

      const res = await get(`/api/posts/${postId.toString()}`);
      expect(res.status).toBe(200);
      expect(res.body.isHidden).toBe(false);
    });
  });

  describe('a hidden comment', () => {
    it('reaches its commenter and admins only, flagged, and stays out of commentCount', async () => {
      const postId = await insertPost();
      const hiddenId = await insertComment(postId, commenter, 'rude');
      await insertComment(postId, other, 'nice');
      await hide('COMMENT', hiddenId);
      const path = `/api/posts/${postId.toString()}`;
      const bodies = (res: request.Response) =>
        res.body.comments.items.map(
          (item: { body: string; isHidden: boolean }) => [
            item.body,
            item.isHidden,
          ],
        );

      for (const cookie of [undefined, otherCookie, authorCookie]) {
        const res = await get(path, cookie);
        expect(bodies(res)).toEqual([['nice', false]]);
        expect(res.body.comments.total).toBe(1);
      }
      for (const cookie of [commenterCookie, adminCookie]) {
        const res = await get(path, cookie);
        expect(bodies(res)).toEqual([
          ['rude', true],
          ['nice', false],
        ]);
        expect(res.body.comments.total).toBe(2);
        // The count stays the visible comments, whoever reads.
        expect(res.body.commentCount).toBe(1);
      }
    });
  });

  describe('a hidden itinerary', () => {
    it('is a 404 for guests and other users, opens flagged for its owner and admins, and cannot be cloned', async () => {
      const itineraryId = new Types.ObjectId();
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
      await hide('ITINERARY', itineraryId);
      const path = `/api/itineraries/public/${itineraryId.toString()}`;

      expect((await get(path)).status).toBe(404);
      expect((await get(path, otherCookie)).status).toBe(404);
      for (const cookie of [authorCookie, adminCookie]) {
        const res = await get(path, cookie);
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ title: 'Nile trip', isHidden: true });
      }
      const clone = await http()
        .post(`/api/itineraries/${itineraryId.toString()}/clone`)
        .set('Cookie', otherCookie);
      expect(clone.status).toBe(404);
    });
  });

  describe('a hidden review', () => {
    it('reaches its reviewer and admins only, flagged, on both hotel routes; the rating ignores it', async () => {
      const hotelId = new Types.ObjectId();
      await col('hotels').insertOne({
        _id: hotelId,
        name: 'Nile Palace',
        cityId: 'cairo',
        address: '1 Corniche El Nil',
        description: 'On the river',
        starRating: 4,
        amenities: [],
        images: [],
        timeZone: 'Africa/Cairo',
        checkInTime: '14:00',
        checkOutTime: '12:00',
        avgRating: 4,
        reviewCount: 2,
        isActive: true,
        createdAt: at,
        updatedAt: at,
      });
      const hiddenId = new Types.ObjectId();
      await col('reviews').insertMany([
        {
          _id: hiddenId,
          hotelBookingId: new Types.ObjectId(),
          hotelId,
          authorUserId: author,
          rating: 5,
          text: 'great',
          moderation: visible,
          createdAt: new Date(at.getTime() + 1000),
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
      await hide('REVIEW', hiddenId);
      const texts = (items: { text: string; isHidden: boolean }[]) =>
        items.map((item) => [item.text, item.isHidden]);

      for (const cookie of [undefined, otherCookie, commenterCookie]) {
        const list = await get(
          `/api/hotels/${hotelId.toString()}/reviews`,
          cookie,
        );
        expect(list.status).toBe(200);
        expect(texts(list.body.items)).toEqual([['ok', false]]);
        expect(list.body.total).toBe(1);
        const details = await get(`/api/hotels/${hotelId.toString()}`, cookie);
        expect(texts(details.body.reviews.items)).toEqual([['ok', false]]);
      }
      for (const cookie of [authorCookie, adminCookie]) {
        const list = await get(
          `/api/hotels/${hotelId.toString()}/reviews`,
          cookie,
        );
        expect(texts(list.body.items)).toEqual([
          ['great', true],
          ['ok', false],
        ]);
        expect(list.body.total).toBe(2);
        // The stats were recomputed without the hidden review, for everyone.
        expect(list.body).toMatchObject({ avgRating: 3, reviewCount: 1 });
        const details = await get(`/api/hotels/${hotelId.toString()}`, cookie);
        expect(texts(details.body.reviews.items)).toEqual([
          ['great', true],
          ['ok', false],
        ]);
      }
    });
  });

  it('serves a public page to a reader whose session cookie is dead, as a guest', async () => {
    const postId = await insertPost();

    const res = await http()
      .get(`/api/posts/${postId.toString()}`)
      .set('Cookie', 'access_token=garbage; refresh_token=gone');
    expect(res.status).toBe(200);
    expect(res.body.isHidden).toBe(false);
  });
});
