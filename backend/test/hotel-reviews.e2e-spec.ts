// HTL-23: "A Confirmed reservation becomes Completed once its check-out date has passed. The
// system shall allow the user to submit one rating (1-5) and an optional review (max 1000
// characters) per Completed reservation, regardless of the number of rooms, and later edit or
// delete it. The hotel's average rating is recalculated accordingly."
// The Confirmed -> Completed sweep is covered by booking-completion.e2e-spec.ts (GEN-11); here
// reservations are inserted directly in the status each test needs.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { MAX_REVIEW_TEXT_LENGTH } from '../src/config/business.constants';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';

describe('Hotel reviews (e2e, HTL-23)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let aliceId: Types.ObjectId;
  let bobId: Types.ObjectId;
  let alice: string;
  let bob: string;
  let moderator: string;
  let admin: string;
  const hotelId = new Types.ObjectId();
  const otherHotelId = new Types.ObjectId();
  let referenceSeq = 0;

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);

  const login = async (email: string) =>
    cookieHeader(
      await http().post('/api/auth/login').send({ email, password: PASSWORD }),
    );

  const room = (roomNumber: string) => ({
    roomId: new Types.ObjectId(),
    roomNumber,
    roomType: 'DOUBLE',
    maxOccupancy: 2,
    adults: 2,
    childAges: [],
    pricePerNightMinor: 10000,
    nights: [{ localDate: '2026-10-01', priceMinor: 10000 }],
    subtotalMinor: 10000,
  });

  const insertReservation = async (
    status = 'COMPLETED',
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    referenceSeq += 1;
    const rooms = (fields.rooms as unknown[] | undefined) ?? [room('101')];
    await col('hotel_bookings').insertOne({
      _id,
      userId: aliceId,
      hotelId,
      rooms,
      checkInDate: '2026-10-01',
      checkOutDate: '2026-10-02',
      nightCount: 1,
      guestCount: 2 * rooms.length,
      status,
      holdExpiresAt: now,
      priceSnapshot: { currency: 'USD', totalMinor: 10000 * rooms.length },
      policySnapshot: {
        cancellationPolicy: null,
        checkInTime: '14:00',
        checkOutTime: '12:00',
        timeZone: 'Africa/Cairo',
      },
      policyAcceptedAt: now,
      bookingReference:
        status === 'PENDING_PAYMENT' || status === 'EXPIRED'
          ? null
          : `RV${String(referenceSeq).padStart(4, '0')}`,
      confirmedAt: now,
      completedAt: status === 'COMPLETED' ? now : null,
      paymentStatus: 'SUCCEEDED',
      latestPaymentId: null,
      cancelledAt: status === 'CANCELLED' ? now : null,
      cancelledBy: null,
      cancellationReason: null,
      refundDueMinor: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  const submit = (
    bookingId: Types.ObjectId | string,
    body: Record<string, unknown>,
    cookie = alice,
  ) =>
    http()
      .post(`/api/hotel-bookings/${bookingId.toString()}/review`)
      .set('Cookie', cookie)
      .send(body);
  const edit = (
    reviewId: string,
    body: Record<string, unknown>,
    cookie = alice,
  ) =>
    http().patch(`/api/reviews/${reviewId}`).set('Cookie', cookie).send(body);
  const remove = (reviewId: string, cookie = alice) =>
    http().delete(`/api/reviews/${reviewId}`).set('Cookie', cookie);

  const hotelStats = async (id = hotelId) => {
    const hotel = await col('hotels').findOne({ _id: id });
    return { avgRating: hotel?.avgRating, reviewCount: hotel?.reviewCount };
  };

  // A Completed reservation of Alice's, reviewed with `rating`.
  const reviewed = async (rating: number, text?: string) => {
    const bookingId = await insertReservation();
    const res = await submit(bookingId, { rating, text });
    expect(res.status).toBe(201);
    return { bookingId, reviewId: res.body.id as string };
  };

  const insertHotel = (_id: Types.ObjectId, name: string) =>
    col('hotels').insertOne({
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
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: new Date(),
      updatedAt: new Date(),
    });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    aliceId = await insertUser(connection, {
      email: 'alice@example.com',
      password: PASSWORD,
      name: 'Alice',
    });
    bobId = await insertUser(connection, {
      email: 'bob@example.com',
      password: PASSWORD,
      name: 'Bob',
    });
    await insertUser(connection, {
      email: 'moderator@example.com',
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: { providerType: 'HOTEL', providerId: hotelId },
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    alice = await login('alice@example.com');
    bob = await login('bob@example.com');
    moderator = await login('moderator@example.com');
    admin = await login('admin@example.com');
    await insertHotel(hotelId, 'Nile Palace');
    await insertHotel(otherHotelId, 'Desert Rose');
  });

  beforeEach(async () => {
    for (const name of ['hotel_bookings', 'reviews', 'content_reports']) {
      await col(name).deleteMany({});
    }
    await col('hotels').updateMany(
      {},
      { $set: { avgRating: 0, reviewCount: 0 } },
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/hotel-bookings/:id/review', () => {
    it('rates and reviews a Completed stay and updates the hotel average', async () => {
      const bookingId = await insertReservation();

      const res = await submit(bookingId, {
        rating: 4,
        text: '  Spotless rooms  ',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        hotelBookingId: bookingId.toString(),
        hotelId: hotelId.toString(),
        rating: 4,
        text: 'Spotless rooms',
        isHidden: false,
        createdAt: expect.any(String),
        editedAt: null,
        replies: [],
      });
      expect(await hotelStats()).toEqual({ avgRating: 4, reviewCount: 1 });
      expect(
        await col('reviews').findOne({ _id: new Types.ObjectId(res.body.id) }),
      ).toMatchObject({ authorUserId: aliceId, hotelId, rating: 4 });
    });

    it('accepts a rating with no written review', async () => {
      const bookingId = await insertReservation();

      const res = await submit(bookingId, { rating: 5 });

      expect(res.status).toBe(201);
      expect(res.body.text).toBeNull();
      expect(await hotelStats()).toEqual({ avgRating: 5, reviewCount: 1 });
    });

    it('allows one review per reservation, however many rooms it has', async () => {
      const bookingId = await insertReservation('COMPLETED', {
        rooms: [room('101'), room('102'), room('103')],
      });

      const first = await submit(bookingId, { rating: 5 });
      const second = await submit(bookingId, { rating: 1 });

      expect(first.status).toBe(201);
      expect(second.status).toBe(409);
      expect(second.body.code).toBe('REVIEW_ALREADY_EXISTS');
      expect(await col('reviews').countDocuments()).toBe(1);
      expect(await hotelStats()).toEqual({ avgRating: 5, reviewCount: 1 });
    });

    it('keeps exactly one review when the same reservation is reviewed 10 times in parallel', async () => {
      const bookingId = await insertReservation();

      const results = await Promise.all(
        Array.from({ length: 10 }, (_, i) =>
          submit(bookingId, { rating: (i % 5) + 1 }),
        ),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(1);
      expect(statuses.filter((status) => status === 409)).toHaveLength(9);
      const reviews = await col('reviews').find().toArray();
      expect(reviews).toHaveLength(1);
      expect(await hotelStats()).toEqual({
        avgRating: reviews[0].rating,
        reviewCount: 1,
      });
    });

    it('averages parallel reviews of different reservations at one hotel', async () => {
      const ratings = [5, 4, 4, 3, 1, 2, 5, 5];
      const bookingIds = await Promise.all(
        ratings.map(() => insertReservation()),
      );

      const results = await Promise.all(
        bookingIds.map((id, i) => submit(id, { rating: ratings[i] })),
      );

      expect(results.every((res) => res.status === 201)).toBe(true);
      const avg = ratings.reduce((sum, r) => sum + r, 0) / ratings.length;
      expect(await hotelStats()).toEqual({
        avgRating: Math.round(avg * 10) / 10,
        reviewCount: ratings.length,
      });
    });

    it('rounds the average to one decimal', async () => {
      await reviewed(5);
      await reviewed(4);
      await reviewed(4);

      expect(await hotelStats()).toEqual({ avgRating: 4.3, reviewCount: 3 });
    });

    it.each(['PENDING_PAYMENT', 'EXPIRED', 'CONFIRMED', 'CANCELLED'])(
      'refuses a %s reservation with 409 RESERVATION_NOT_COMPLETED',
      async (status) => {
        const bookingId = await insertReservation(status);

        const res = await submit(bookingId, { rating: 5 });

        expect(res.status).toBe(409);
        expect(res.body.code).toBe('RESERVATION_NOT_COMPLETED');
        expect(await col('reviews').countDocuments()).toBe(0);
        expect(await hotelStats()).toEqual({ avgRating: 0, reviewCount: 0 });
      },
    );

    it("returns 404 for someone else's, an unknown or a malformed reservation (ACC-11)", async () => {
      const bookingId = await insertReservation();

      const theirs = await submit(bookingId, { rating: 1 }, bob);
      const unknown = await submit(new Types.ObjectId(), { rating: 1 });
      const malformed = await submit('not-an-id', { rating: 1 });

      for (const res of [theirs, unknown, malformed]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await col('reviews').countDocuments()).toBe(0);
    });

    it('takes the hotel from the reservation, never from the body', async () => {
      const bookingId = await insertReservation();

      const res = await submit(bookingId, {
        rating: 5,
        hotelId: otherHotelId.toString(),
      });

      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty('hotelId');
      expect(await hotelStats(otherHotelId)).toEqual({
        avgRating: 0,
        reviewCount: 0,
      });
    });

    it.each([
      ['a missing rating', {}],
      ['a rating of 0', { rating: 0 }],
      ['a rating of 6', { rating: 6 }],
      ['a fractional rating', { rating: 3.5 }],
      ['a rating sent as a string', { rating: '4' }],
      ['a review that is not a string', { rating: 4, text: 7 }],
      [
        `a review over ${MAX_REVIEW_TEXT_LENGTH} characters`,
        { rating: 4, text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH + 1) },
      ],
    ])('rejects %s with 400', async (_label, body) => {
      const bookingId = await insertReservation();

      const res = await submit(bookingId, body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(await col('reviews').countDocuments()).toBe(0);
    });

    it(`accepts a review of exactly ${MAX_REVIEW_TEXT_LENGTH} characters`, async () => {
      const bookingId = await insertReservation();

      const res = await submit(bookingId, {
        rating: 4,
        text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH),
      });

      expect(res.status).toBe(201);
      expect(res.body.text).toHaveLength(MAX_REVIEW_TEXT_LENGTH);
    });

    it('needs a session, and is for travelers only', async () => {
      const bookingId = await insertReservation();

      const anonymous = await http()
        .post(`/api/hotel-bookings/${bookingId.toString()}/review`)
        .send({ rating: 5 });
      const asModerator = await submit(bookingId, { rating: 5 }, moderator);
      const asAdmin = await submit(bookingId, { rating: 5 }, admin);

      expect(anonymous.status).toBe(401);
      expect(asModerator.status).toBe(403);
      expect(asAdmin.status).toBe(403);
      expect(await col('reviews').countDocuments()).toBe(0);
    });
  });

  describe('PATCH /api/reviews/:id', () => {
    it('edits the rating, sets editedAt and recomputes the average', async () => {
      const { reviewId } = await reviewed(5, 'Great');
      await reviewed(3);

      const res = await edit(reviewId, { rating: 1 });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: reviewId,
        rating: 1,
        text: 'Great',
        editedAt: expect.any(String),
      });
      expect(await hotelStats()).toEqual({ avgRating: 2, reviewCount: 2 });
    });

    it('edits the written review, and removes it with null or an empty string', async () => {
      const { reviewId } = await reviewed(4, 'Good');

      const changed = await edit(reviewId, { text: ' Very good ' });
      const cleared = await edit(reviewId, { text: '' });
      const nulled = await edit(reviewId, { text: null });

      expect(changed.body).toMatchObject({ rating: 4, text: 'Very good' });
      expect(cleared.status).toBe(200);
      expect(cleared.body).toMatchObject({ rating: 4, text: null });
      expect(nulled.status).toBe(200);
      expect(await hotelStats()).toEqual({ avgRating: 4, reviewCount: 1 });
    });

    it('rejects an empty edit, a bad rating, a long review or an unknown field', async () => {
      const { reviewId } = await reviewed(4);

      const results = await Promise.all([
        edit(reviewId, {}),
        edit(reviewId, { rating: 0 }),
        edit(reviewId, { rating: 2.5 }),
        edit(reviewId, { text: 'a'.repeat(MAX_REVIEW_TEXT_LENGTH + 1) }),
        edit(reviewId, { rating: 3, hotelId: otherHotelId.toString() }),
      ]);

      for (const res of results) {
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      expect(
        await col('reviews').findOne({ _id: new Types.ObjectId(reviewId) }),
      ).toMatchObject({ rating: 4, editedAt: null });
    });

    it("refuses someone else's review with 403 and their hidden one with 404", async () => {
      const { reviewId } = await reviewed(4);

      const visible = await edit(reviewId, { rating: 1 }, bob);
      await col('reviews').updateOne(
        { _id: new Types.ObjectId(reviewId) },
        { $set: { 'moderation.isHidden': true } },
      );
      const hidden = await edit(reviewId, { rating: 1 }, bob);

      expect(visible.status).toBe(403);
      expect(visible.body.code).toBe('FORBIDDEN');
      expect(hidden.status).toBe(404);
      expect(
        (await col('reviews').findOne({ _id: new Types.ObjectId(reviewId) }))
          ?.rating,
      ).toBe(4);
    });

    it('refuses to edit a review a moderator hid; it stays out of the average', async () => {
      const { reviewId } = await reviewed(1);
      await reviewed(5);
      // An admin hid it (GEN-10): the stats then count the visible review only.
      await col('reviews').updateOne(
        { _id: new Types.ObjectId(reviewId) },
        { $set: { 'moderation.isHidden': true } },
      );
      await col('hotels').updateOne(
        { _id: hotelId },
        { $set: { avgRating: 5, reviewCount: 1 } },
      );

      const res = await edit(reviewId, { rating: 5 });

      expect(res.status).toBe(403);
      expect(res.body.message).toMatch(/hidden by a moderator/);
      expect(await hotelStats()).toEqual({ avgRating: 5, reviewCount: 1 });
    });

    it('returns 404 for an unknown or malformed id', async () => {
      const unknown = await edit(new Types.ObjectId().toString(), {
        rating: 2,
      });
      const malformed = await edit('nope', { rating: 2 });

      expect(unknown.status).toBe(404);
      expect(malformed.status).toBe(404);
    });

    it('needs a session, and is for travelers only', async () => {
      const { reviewId } = await reviewed(4);

      const anonymous = await http()
        .patch(`/api/reviews/${reviewId}`)
        .send({ rating: 1 });
      const asAdmin = await edit(reviewId, { rating: 1 }, admin);

      expect(anonymous.status).toBe(401);
      expect(asAdmin.status).toBe(403);
    });
  });

  describe('DELETE /api/reviews/:id', () => {
    it('deletes the review and recomputes the average', async () => {
      const { reviewId } = await reviewed(1);
      await reviewed(5);

      const res = await remove(reviewId);

      expect(res.status).toBe(204);
      expect(await col('reviews').countDocuments()).toBe(1);
      expect(await hotelStats()).toEqual({ avgRating: 5, reviewCount: 1 });
    });

    it('goes back to 0 ratings when the last review is deleted, and allows reviewing again', async () => {
      const { bookingId, reviewId } = await reviewed(3);

      expect((await remove(reviewId)).status).toBe(204);
      expect(await hotelStats()).toEqual({ avgRating: 0, reviewCount: 0 });
      expect((await remove(reviewId)).status).toBe(404);

      const again = await submit(bookingId, { rating: 4 });
      expect(again.status).toBe(201);
      expect(await hotelStats()).toEqual({ avgRating: 4, reviewCount: 1 });
    });

    it('deletes a review a moderator hid', async () => {
      const { reviewId } = await reviewed(2);
      await col('reviews').updateOne(
        { _id: new Types.ObjectId(reviewId) },
        { $set: { 'moderation.isHidden': true } },
      );

      expect((await remove(reviewId)).status).toBe(204);
      expect(await col('reviews').countDocuments()).toBe(0);
    });

    it("refuses someone else's review with 403 and deletes nothing", async () => {
      const { reviewId } = await reviewed(4);

      const res = await remove(reviewId, bob);

      expect(res.status).toBe(403);
      expect(await col('reviews').countDocuments()).toBe(1);
      expect(await hotelStats()).toEqual({ avgRating: 4, reviewCount: 1 });
    });

    it('resolves the open reports on the deleted review (SCHEMA §9)', async () => {
      const { reviewId } = await reviewed(1, 'Terrible');
      const report = await http()
        .post('/api/reports')
        .set('Cookie', bob)
        .send({ targetType: 'REVIEW', targetId: reviewId, reason: 'SPAM' });
      expect(report.status).toBe(201);

      expect((await remove(reviewId)).status).toBe(204);

      expect(
        await col('content_reports').findOne({
          targetId: new Types.ObjectId(reviewId),
        }),
      ).toMatchObject({ status: 'RESOLVED', resolutionAction: 'DELETED' });
    });

    it('lets a rating-only review be reported', async () => {
      const { reviewId } = await reviewed(1);

      const report = await http()
        .post('/api/reports')
        .set('Cookie', bob)
        .send({ targetType: 'REVIEW', targetId: reviewId, reason: 'OTHER' });

      expect(report.status).toBe(201);
    });

    it('needs a session, and is for travelers only', async () => {
      const { reviewId } = await reviewed(4);

      const anonymous = await http().delete(`/api/reviews/${reviewId}`);
      const asModerator = await remove(reviewId, moderator);

      expect(anonymous.status).toBe(401);
      expect(asModerator.status).toBe(403);
      expect(await col('reviews').countDocuments()).toBe(1);
    });
  });

  describe('GET /api/hotel-bookings/:id shows the review', () => {
    it('is null before a review, then the review, and null again after deleting it', async () => {
      const bookingId = await insertReservation();
      const details = () =>
        http()
          .get(`/api/hotel-bookings/${bookingId.toString()}`)
          .set('Cookie', alice);

      expect((await details()).body.review).toBeNull();

      const created = await submit(bookingId, { rating: 4, text: 'Nice' });
      const withReview = await details();
      expect(withReview.body.review).toEqual(created.body);

      expect((await remove(created.body.id)).status).toBe(204);
      expect((await details()).body.review).toBeNull();
    });

    it('shows an admin the review too (ACC-17)', async () => {
      const { bookingId, reviewId } = await reviewed(5);

      const res = await http()
        .get(`/api/hotel-bookings/${bookingId.toString()}`)
        .set('Cookie', admin);

      expect(res.status).toBe(200);
      expect(res.body.review).toMatchObject({ id: reviewId, rating: 5 });
    });
  });

  it('shows a rating-only review on the hotel page with a null text (HTL-02)', async () => {
    await reviewed(4);

    const res = await http().get(`/api/hotels/${hotelId.toString()}`);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ avgRating: 4, reviewCount: 1 });
    expect(res.body.reviews.items).toEqual([
      expect.objectContaining({ rating: 4, text: null, authorName: 'Alice' }),
    ]);
  });

  it("keeps Bob's own reviews separate from Alice's", async () => {
    const aliceBooking = await insertReservation();
    const bobBooking = await insertReservation('COMPLETED', { userId: bobId });

    const mine = await submit(aliceBooking, { rating: 2 });
    const theirs = await submit(bobBooking, { rating: 4 }, bob);

    expect(mine.status).toBe(201);
    expect(theirs.status).toBe(201);
    expect(await hotelStats()).toEqual({ avgRating: 3, reviewCount: 2 });
  });
});
