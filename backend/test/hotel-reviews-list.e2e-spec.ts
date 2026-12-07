// HTL-24: GET /api/hotels/:id/reviews. "The system shall allow a guest or registered user to view
// a hotel's average rating, number of ratings and reviews (newest first, paginated)."
// Fixtures are written to the database (the stats as HTL-23 keeps them); requests go over HTTP.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { DEFAULT_PAGE_LIMIT } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const MINUTE = 60_000;

describe('GET /api/hotels/:id/reviews (e2e, HTL-24)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let jane: Types.ObjectId;
  let omar: Types.ObjectId;
  let traveler: string;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const list = (id: unknown, query: Record<string, unknown> = {}) =>
    http()
      .get(`/api/hotels/${String(id)}/reviews`)
      .query(query);
  const ids = (res: request.Response) =>
    (res.body.items as { id: string }[]).map((item) => item.id);

  const insertHotel = async (fields: Record<string, unknown> = {}) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('hotels').insertOne({
      _id,
      name: 'Nile Palace',
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      amenities: [],
      images: [],
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  // A review written `minutesAgo` minutes ago (one per reservation, as HTL-23 allows).
  const insertReview = async (
    hotelId: Types.ObjectId,
    minutesAgo: number,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const createdAt = new Date(Date.now() - minutesAgo * MINUTE);
    await col('reviews').insertOne({
      _id,
      hotelBookingId: new Types.ObjectId(),
      hotelId,
      authorUserId: jane,
      rating: 4,
      text: 'Lovely stay',
      moderation: { isHidden: false, hiddenAt: null },
      editedAt: null,
      createdAt,
      updatedAt: createdAt,
      ...fields,
    });
    return _id.toString();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    jane = await insertUser(connection, {
      email: 'jane@example.com',
      password: PASSWORD,
      name: 'Jane Doe',
    });
    omar = await insertUser(connection, {
      email: 'omar@example.com',
      password: PASSWORD,
      name: 'Omar Said',
    });
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'jane@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    traveler = cookieHeader(res);
  });

  beforeEach(async () => {
    for (const name of ['hotels', 'reviews']) {
      await col(name).deleteMany({});
    }
    await col('users').updateOne(
      { _id: omar },
      { $set: { status: 'ACTIVE', deactivatedAt: null } },
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("shows the hotel's average rating, number of ratings and its reviews, newest first", async () => {
    const hotel = await insertHotel({ avgRating: 3.7, reviewCount: 3 });
    const oldest = await insertReview(hotel, 300, { rating: 3 });
    const newest = await insertReview(hotel, 5, {
      authorUserId: omar,
      rating: 5,
      text: 'Wonderful',
      editedAt: new Date(),
    });
    // HTL-23 "an optional review": a rating with no written text.
    const middle = await insertReview(hotel, 60, { rating: 3, text: null });

    const res = await list(hotel);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      hotelId: hotel.toString(),
      avgRating: 3.7,
      reviewCount: 3,
      items: [
        {
          id: newest,
          rating: 5,
          text: 'Wonderful',
          authorName: 'Omar Said',
          createdAt: expect.any(String),
          editedAt: expect.any(String),
          replies: [],
          isHidden: false,
        },
        {
          id: middle,
          rating: 3,
          text: null,
          authorName: 'Jane Doe',
          createdAt: expect.any(String),
          editedAt: null,
          replies: [],
          isHidden: false,
        },
        {
          id: oldest,
          rating: 3,
          text: 'Lovely stay',
          authorName: 'Jane Doe',
          createdAt: expect.any(String),
          editedAt: null,
          replies: [],
          isHidden: false,
        },
      ],
      page: 1,
      limit: DEFAULT_PAGE_LIMIT,
      total: 3,
    });
    // The author's email is never shown.
    expect(JSON.stringify(res.body)).not.toContain('@example.com');
  });

  it('is public, and the same for a signed-in user', async () => {
    const hotel = await insertHotel({ avgRating: 4, reviewCount: 1 });
    await insertReview(hotel, 10);

    const guest = await list(hotel);
    const signedIn = await list(hotel).set('Cookie', traveler);

    expect(guest.status).toBe(200);
    expect(signedIn.status).toBe(200);
    expect(signedIn.body).toEqual(guest.body);
  });

  it('pages newest first with the total; same-time reviews keep a stable order', async () => {
    const hotel = await insertHotel({ avgRating: 4, reviewCount: 5 });
    const byAge: string[] = [];
    for (const minutesAgo of [1, 2, 3, 4, 5]) {
      byAge.push(await insertReview(hotel, minutesAgo));
    }
    // Two written at the same instant: newest id first.
    const sameTime = new Date(Date.now() - 1000 * MINUTE);
    const first = await insertReview(hotel, 0, { createdAt: sameTime });
    const second = await insertReview(hotel, 0, { createdAt: sameTime });

    const pages = await Promise.all(
      [1, 2, 3, 4].map((page) => list(hotel, { page, limit: 2 })),
    );

    expect(pages.map(ids)).toEqual([
      [byAge[0], byAge[1]],
      [byAge[2], byAge[3]],
      [byAge[4], second],
      [first],
    ]);
    expect(pages.map((res) => res.body.total)).toEqual([7, 7, 7, 7]);
    expect(pages[1].body).toMatchObject({ page: 2, limit: 2 });
    // Past the end: an empty page, still with the stats.
    const beyond = await list(hotel, { page: 9, limit: 2 });
    expect(beyond.body).toMatchObject({
      items: [],
      total: 7,
      avgRating: 4,
      reviewCount: 5,
    });
  });

  it('keeps only the reviews without a reply with unanswered=true (HTL-26)', async () => {
    const hotel = await insertHotel({ avgRating: 4, reviewCount: 4 });
    const reply = {
      _id: new Types.ObjectId(),
      text: 'Thank you!',
      createdAt: new Date(),
    };
    const noField = await insertReview(hotel, 30);
    await insertReview(hotel, 20, { replies: [reply] });
    const emptyList = await insertReview(hotel, 10, { replies: [] });
    await insertReview(hotel, 5, {
      moderation: { isHidden: true, hiddenAt: new Date() },
    });

    const res = await list(hotel, { unanswered: 'true' });

    expect(res.status).toBe(200);
    expect(ids(res)).toEqual([emptyList, noField]);
    // total counts the unanswered reviews; the stats stay the hotel's.
    expect(res.body).toMatchObject({ total: 2, avgRating: 4, reviewCount: 4 });
    expect((await list(hotel, { unanswered: 'false' })).body.total).toBe(3);

    const bad = await list(hotel, { unanswered: 'yes' });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('VALIDATION_FAILED');
  });

  it("leaves out hidden reviews (GEN-10) and other hotels' reviews", async () => {
    const hotel = await insertHotel({ avgRating: 4, reviewCount: 1 });
    const other = await insertHotel({ name: 'Desert Inn' });
    const visible = await insertReview(hotel, 10);
    await insertReview(hotel, 5, {
      moderation: { isHidden: true, hiddenAt: new Date() },
    });
    await insertReview(other, 1);

    const res = await list(hotel);

    expect(ids(res)).toEqual([visible]);
    expect(res.body.total).toBe(1);
  });

  it('shows a deactivated reviewer as "Deleted user", keeping the review (ACC-12)', async () => {
    const hotel = await insertHotel({ avgRating: 5, reviewCount: 1 });
    await insertReview(hotel, 10, { authorUserId: omar, rating: 5 });
    await col('users').updateOne(
      { _id: omar },
      { $set: { status: 'DEACTIVATED', deactivatedAt: new Date() } },
    );

    const res = await list(hotel);

    expect(res.body.items).toEqual([
      expect.objectContaining({ rating: 5, authorName: 'Deleted user' }),
    ]);
  });

  it('shows 0 and no reviews for a hotel nobody has rated', async () => {
    const hotel = await insertHotel();

    const res = await list(hotel);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      hotelId: hotel.toString(),
      avgRating: 0,
      reviewCount: 0,
      items: [],
      page: 1,
      limit: DEFAULT_PAGE_LIMIT,
      total: 0,
    });
  });

  it('is a 404 for an unknown, malformed or deactivated hotel (ACC-15)', async () => {
    const inactive = await insertHotel({ isActive: false, reviewCount: 1 });
    await insertReview(inactive, 10);

    for (const id of [new Types.ObjectId(), 'not-an-id', inactive]) {
      const res = await list(id);
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
  });

  it.each([
    ['page', { page: 0 }],
    ['page', { page: 'two' }],
    ['limit', { limit: 0 }],
    ['limit', { limit: 101 }],
    ['sort', { sort: 'oldest' }],
  ])('rejects %s: %j (400)', async (field, query) => {
    const hotel = await insertHotel();

    const res = await list(hotel, query);

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field]).toBeDefined();
  });
});
