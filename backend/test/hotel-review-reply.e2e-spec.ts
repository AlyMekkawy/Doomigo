// HTL-26: POST /api/reviews/:id/reply. "The system shall allow a hotel moderator to reply to a
// review." Each call adds one reply to the review's thread (oldest first), shown under the
// review as the hotel's; the reviewer is notified in-app. Fixtures are written to the database;
// requests go over HTTP.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  MAX_REPLIES_PER_REVIEW,
  MAX_REVIEW_REPLY_LENGTH,
} from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('POST /api/reviews/:id/reply (e2e, HTL-26)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let authorId: Types.ObjectId;
  let moderatorId: Types.ObjectId;
  let author: string;
  let moderator: string;
  let otherModerator: string;
  let admin: string;
  const hotelId = new Types.ObjectId();
  const otherHotelId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const reply = (id: unknown, body: object, cookie?: string) => {
    const req = http()
      .post(`/api/reviews/${String(id)}/reply`)
      .send(body);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const stored = (id: string) =>
    col('reviews').findOne({ _id: new Types.ObjectId(id) });
  const notifications = () =>
    col('notifications')
      .find({ userId: authorId, type: 'REVIEW_REPLIED' })
      .toArray();

  const insertHotel = (_id: Types.ObjectId, name: string) => {
    const now = new Date();
    return col('hotels').insertOne({
      _id,
      name,
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 4,
      reviewCount: 1,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  };

  const insertReview = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('reviews').insertOne({
      _id,
      hotelBookingId: new Types.ObjectId(),
      hotelId,
      authorUserId: authorId,
      rating: 4,
      text: 'Lovely stay',
      moderation: { isHidden: false, hiddenAt: null },
      editedAt: null,
      replies: [],
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toString();
  };

  const moderatorOf = (email: string, providerId: Types.ObjectId) =>
    insertUser(connection, {
      email,
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: {
        providerType: 'HOTEL',
        providerId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    authorId = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    moderatorId = await moderatorOf('ops@nile.test', hotelId);
    await moderatorOf('ops@desert.test', otherHotelId);
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    author = await login('jane@example.com');
    moderator = await login('ops@nile.test');
    otherModerator = await login('ops@desert.test');
    admin = await login('admin@example.com');
  });

  beforeEach(async () => {
    for (const name of ['hotels', 'reviews', 'notifications']) {
      await col(name).deleteMany({});
    }
    await insertHotel(hotelId, 'Nile Palace');
    await insertHotel(otherHotelId, 'Desert Inn');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("lets the hotel's moderator reply; the reply shows under the review as the hotel's, and the reviewer is told", async () => {
    const id = await insertReview();

    const res = await reply(id, { text: '  Thank you, Jane!  ' }, moderator);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      reviewId: id,
      hotelId: hotelId.toString(),
      text: 'Thank you, Jane!',
      createdAt: expect.any(String),
    });
    // Stored with the moderator who wrote it.
    expect((await stored(id))!.replies).toEqual([
      {
        _id: new Types.ObjectId(res.body.id as string),
        moderatorUserId: moderatorId,
        text: 'Thank you, Jane!',
        createdAt: expect.any(Date),
      },
    ]);
    // On the hotel page, as the hotel's: the moderator is not named.
    const page = await http().get(`/api/hotels/${hotelId.toString()}`);
    expect(page.status).toBe(200);
    expect(page.body.reviews.items[0].replies).toEqual([
      {
        id: res.body.id,
        text: 'Thank you, Jane!',
        createdAt: res.body.createdAt,
      },
    ]);
    expect(JSON.stringify(page.body.reviews)).not.toContain(
      moderatorId.toString(),
    );
    // A reply is not a rating.
    expect(page.body).toMatchObject({ avgRating: 4, reviewCount: 1 });
    // The reviewer is notified in-app, pointing at the hotel.
    const notified = await notifications();
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({
      title: 'Nile Palace replied to your review',
      payload: { providerType: 'HOTEL', providerId: hotelId.toString() },
    });
  });

  it('builds a thread: each reply is added after the previous ones, and the author still sees them after editing', async () => {
    const id = await insertReview();
    const texts = ['First reply', 'Second reply', 'Third reply'];
    for (const text of texts) {
      expect((await reply(id, { text }, moderator)).status).toBe(201);
    }

    const page = await http().get(`/api/hotels/${hotelId.toString()}`);
    expect(
      (page.body.reviews.items[0].replies as { text: string }[]).map(
        (r) => r.text,
      ),
    ).toEqual(texts);
    expect(await notifications()).toHaveLength(3);

    // HTL-23: the author's own view of the review carries the thread, and editing keeps it.
    const edited = await http()
      .patch(`/api/reviews/${id}`)
      .set('Cookie', author)
      .send({ rating: 5 });
    expect(edited.status).toBe(200);
    expect(
      (edited.body.replies as { text: string }[]).map((r) => r.text),
    ).toEqual(texts);
  });

  it("is a hotel moderator's only, for their own hotel: guest 401, traveler or admin 403, another hotel's moderator 403", async () => {
    const id = await insertReview();
    const body = { text: 'Thank you' };

    expect((await reply(id, body)).status).toBe(401);
    for (const cookie of [author, admin, otherModerator]) {
      const res = await reply(id, body, cookie);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('FORBIDDEN');
    }
    expect((await stored(id))!.replies).toEqual([]);
    expect(await notifications()).toHaveLength(0);
  });

  it("is a 404 for an unknown, malformed or hidden review, and when the moderator's hotel is deactivated", async () => {
    const hidden = await insertReview({
      moderation: { isHidden: true, hiddenAt: new Date() },
    });
    const visible = await insertReview();

    for (const id of [new Types.ObjectId(), 'not-an-id', hidden]) {
      const res = await reply(id, { text: 'Thanks' }, moderator);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    // ACC-15: a deactivated hotel can't be managed.
    await col('hotels').updateOne(
      { _id: hotelId },
      { $set: { isActive: false } },
    );
    expect((await reply(visible, { text: 'Thanks' }, moderator)).status).toBe(
      404,
    );
    expect((await stored(hidden))!.replies).toEqual([]);
    expect((await stored(visible))!.replies).toEqual([]);
  });

  it.each([
    [{}, 'text'],
    [{ text: '   ' }, 'text'],
    [{ text: 7 }, 'text'],
    [{ text: 'x'.repeat(MAX_REVIEW_REPLY_LENGTH + 1) }, 'text'],
    [{ text: 'Thanks', rating: 5 }, 'rating'],
  ])('rejects %j (400 on %s)', async (body, field) => {
    const id = await insertReview();

    const res = await reply(id, body, moderator);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field]).toBeDefined();
    expect((await stored(id))!.replies).toEqual([]);
  });

  it(`caps a thread at ${MAX_REPLIES_PER_REVIEW} replies, also against parallel replies (409 REPLY_LIMIT_REACHED)`, async () => {
    const id = await insertReview({
      replies: Array.from({ length: MAX_REPLIES_PER_REVIEW - 1 }, (_, i) => ({
        _id: new Types.ObjectId(),
        moderatorUserId: moderatorId,
        text: `Reply ${i + 1}`,
        createdAt: new Date(),
      })),
    });

    const results = await Promise.all([
      reply(id, { text: 'Last one' }, moderator),
      reply(id, { text: 'One too many' }, moderator),
    ]);

    expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
      201, 409,
    ]);
    expect(results.find((res) => res.status === 409)!.body.code).toBe(
      'REPLY_LIMIT_REACHED',
    );
    expect((await stored(id))!.replies).toHaveLength(MAX_REPLIES_PER_REVIEW);
    const again = await reply(id, { text: 'Still too many' }, moderator);
    expect(again.status).toBe(409);
    expect(await notifications()).toHaveLength(1);
  });
});
