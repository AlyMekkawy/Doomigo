// HTL-23: "A Confirmed reservation becomes Completed once its check-out date has passed. The
// system shall allow the user to submit one rating (1-5) and an optional review (max 1000
// characters) per Completed reservation, regardless of the number of rooms, and later edit or
// delete it. The hotel's average rating is recalculated accordingly."
// Also the HTL-12 chain: ratings written here are what the search rating filter and sort use.
//
// Confirmed reservations are inserted directly: on develop nothing confirms one yet (HTL-17
// adds payment confirmation). The completion sweep is called with an explicit `now`.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { HotelBookingsService } from '../src/modules/hotel-bookings/hotel-bookings.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const ZONE = 'Africa/Cairo';

const localToday = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

const shift = (date: string, days: number) => {
  const shifted = new Date(`${date}T00:00:00.000Z`);
  shifted.setUTCDate(shifted.getUTCDate() + days);
  return shifted.toISOString().slice(0, 10);
};

const day = (offset: number) => shift(localToday(ZONE), offset);

describe('Hotel stay completion and reviews (e2e, HTL-23, HTL-12)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerId: Types.ObjectId;
  let otherId: Types.ObjectId;
  let traveler: string;
  let other: string;
  let moderator: string;
  let hotelId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  const bookings = () => testApp.app.get(HotelBookingsService);
  const col = (name: string) => connection.collection(name);

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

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
      timeZone: ZONE,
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

  // A reservation as HTL-17 leaves it once paid (CONFIRMED), `rooms` rooms, ending checkOutDate.
  const insertReservation = async (
    fields: Record<string, unknown> = {},
    rooms = 1,
  ) => {
    const _id = new Types.ObjectId();
    const checkOutDate = (fields.checkOutDate as string | undefined) ?? day(-1);
    const checkInDate = shift(checkOutDate, -2);
    const now = new Date();
    await col('hotel_bookings').insertOne({
      _id,
      userId: travelerId,
      hotelId: (fields.hotelId as Types.ObjectId | undefined) ?? hotelId,
      rooms: Array.from({ length: rooms }, (_, index) => ({
        roomId: new Types.ObjectId(),
        roomNumber: `10${index}`,
        roomType: 'DOUBLE',
        maxOccupancy: 2,
        adults: 1,
        childAges: [],
        pricePerNightMinor: 9000,
        nights: [
          { localDate: checkInDate, priceMinor: 9000 },
          { localDate: shift(checkInDate, 1), priceMinor: 9000 },
        ],
        subtotalMinor: 18000,
      })),
      checkInDate,
      checkOutDate,
      nightCount: 2,
      guestCount: rooms,
      status: 'CONFIRMED',
      holdExpiresAt: now,
      priceSnapshot: { currency: 'USD', totalMinor: 18000 * rooms },
      policySnapshot: null,
      policyAcceptedAt: null,
      bookingReference: `R${_id.toString().slice(-5).toUpperCase()}`,
      confirmedAt: now,
      completedAt: null,
      paymentStatus: 'SUCCEEDED',
      latestPaymentId: null,
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      refundDueMinor: null,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toString();
  };

  const review = (id: string, cookie = traveler) => ({
    get: () => http().get(`/api/hotel-bookings/${id}/review`).set('Cookie', cookie),
    create: (body: object) =>
      http().post(`/api/hotel-bookings/${id}/review`).set('Cookie', cookie).send(body),
    update: (body: object) =>
      http().patch(`/api/hotel-bookings/${id}/review`).set('Cookie', cookie).send(body),
    remove: () =>
      http().delete(`/api/hotel-bookings/${id}/review`).set('Cookie', cookie),
  });
  const reservation = (id: string) =>
    col('hotel_bookings').findOne({ _id: new Types.ObjectId(id) });
  const hotel = (id = hotelId) => col('hotels').findOne({ _id: id });
  const eligibleNotifications = () =>
    col('notifications').find({ type: 'REVIEW_ELIGIBLE' }).toArray();

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    otherId = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'moderator@example.com',
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: {
        providerType: 'HOTEL',
        providerId: new Types.ObjectId(),
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    moderator = await login('moderator@example.com');
  });

  beforeEach(async () => {
    for (const name of [
      'hotels',
      'rooms',
      'room_availabilities',
      'hotel_bookings',
      'reviews',
      'notifications',
      'cities',
      'countries',
    ]) {
      await col(name).deleteMany({});
    }
    hotelId = await insertHotel();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // ---------------------------------------------------------------- completion

  describe('Confirmed -> Completed', () => {
    it("completes at the check-out time on the check-out date, in the hotel's time zone, once", async () => {
      const checkOutDate = '2030-06-10';
      const id = await insertReservation({ checkOutDate });

      // 12:00 in Cairo (UTC+3 in June) is 09:00 UTC.
      expect(
        await bookings().completeEndedStays(new Date('2030-06-10T08:59:59Z')),
      ).toBe(0);
      expect((await reservation(id))!.status).toBe('CONFIRMED');

      expect(
        await bookings().completeEndedStays(new Date('2030-06-10T09:00:00Z')),
      ).toBe(1);
      expect(await reservation(id)).toMatchObject({
        status: 'COMPLETED',
        completedAt: new Date('2030-06-10T09:00:00Z'),
      });
      expect(
        await bookings().completeEndedStays(new Date('2030-06-11T00:00:00Z')),
      ).toBe(0);

      const sent = await eligibleNotifications();
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        userId: travelerId,
        payload: { bookingType: 'HOTEL', bookingId: id },
      });
      expect(sent[0].message).toContain('Nile Palace');
    });

    it('uses the check-out time the guest accepted (PAY-02 snapshot)', async () => {
      const id = await insertReservation({
        checkOutDate: '2030-06-10',
        policySnapshot: {
          cancellationPolicy: {
            version: 1,
            updatedAt: new Date(),
            refundable: false,
            tiers: [],
          },
          checkInTime: '15:00',
          checkOutTime: '08:00',
          timeZone: ZONE,
        },
      });

      // 08:00 Cairo = 05:00 UTC; the hotel's current 12:00 has not passed yet.
      await bookings().completeEndedStays(new Date('2030-06-10T05:00:00Z'));

      expect((await reservation(id))!.status).toBe('COMPLETED');
    });

    it('a hotel far ahead of UTC is completed by its own clock', async () => {
      const tokyo = await insertHotel({
        name: 'Tokyo Tower Inn',
        timeZone: 'Asia/Tokyo',
        checkOutTime: '10:00',
      });
      const id = await insertReservation({
        checkOutDate: '2030-06-10',
        hotelId: tokyo,
      });

      // 10:00 Tokyo = 01:00 UTC the same day.
      await bookings().completeEndedStays(new Date('2030-06-10T00:59:00Z'));
      expect((await reservation(id))!.status).toBe('CONFIRMED');
      await bookings().completeEndedStays(new Date('2030-06-10T01:00:00Z'));
      expect((await reservation(id))!.status).toBe('COMPLETED');
    });

    it('only Confirmed reservations are completed', async () => {
      const ids = await Promise.all(
        ['PENDING_PAYMENT', 'EXPIRED', 'CANCELLED'].map((status) =>
          insertReservation({ checkOutDate: '2030-06-10', status }),
        ),
      );

      expect(
        await bookings().completeEndedStays(new Date('2030-07-01T00:00:00Z')),
      ).toBe(0);
      for (const id of ids) {
        expect((await reservation(id))!.status).not.toBe('COMPLETED');
      }
      expect(await eligibleNotifications()).toHaveLength(0);
    });

    it('parallel sweeps complete each reservation once and notify once', async () => {
      const ids = await Promise.all(
        [1, 2, 3].map(() => insertReservation({ checkOutDate: '2030-06-10' })),
      );
      const now = new Date('2030-06-11T00:00:00Z');

      const counts = await Promise.all(
        Array.from({ length: 6 }, () => bookings().completeEndedStays(now)),
      );

      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(3);
      for (const id of ids) {
        expect((await reservation(id))!.status).toBe('COMPLETED');
      }
      expect(await eligibleNotifications()).toHaveLength(3);
    });
  });

  // ---------------------------------------------------------------- reviews

  describe('one rating and optional review per Completed reservation', () => {
    it('a stay whose check-out has passed can be rated at once (completed on the spot)', async () => {
      const id = await insertReservation({ checkOutDate: day(-1) });

      const res = await review(id).create({
        rating: 4,
        text: '  Lovely view of the Nile.  ',
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.any(String),
        reservationId: id,
        hotelId: hotelId.toString(),
        rating: 4,
        text: 'Lovely view of the Nile.',
        createdAt: expect.any(String),
        editedAt: null,
      });
      expect((await reservation(id))!.status).toBe('COMPLETED');
      expect(await hotel()).toMatchObject({ avgRating: 4, reviewCount: 1 });
      expect((await review(id).get()).body).toEqual(res.body);
    });

    it('the review is shown on the hotel page (HTL-02)', async () => {
      const id = await insertReservation();
      await review(id).create({ rating: 5, text: 'Perfect' });

      const page = await http().get(`/api/hotels/${hotelId.toString()}`);

      expect(page.status).toBe(200);
      expect(page.body).toMatchObject({ avgRating: 5, reviewCount: 1 });
      expect(page.body.reviews.items).toEqual([
        expect.objectContaining({ rating: 5, text: 'Perfect' }),
      ]);
    });

    it('the written review is optional', async () => {
      const id = await insertReservation();

      const res = await review(id).create({ rating: 3 });
      const blank = await review(await insertReservation()).create({
        rating: 5,
        text: '   ',
      });

      expect(res.status).toBe(201);
      expect(res.body.text).toBeNull();
      expect(blank.body.text).toBeNull();
      expect(await hotel()).toMatchObject({ avgRating: 4, reviewCount: 2 });
    });

    it('the review may be 1000 characters, not 1001', async () => {
      const ok = await review(await insertReservation()).create({
        rating: 4,
        text: 'x'.repeat(1000),
      });
      const tooLong = await review(await insertReservation()).create({
        rating: 4,
        text: 'x'.repeat(1001),
      });

      expect(ok.status).toBe(201);
      expect(tooLong.status).toBe(400);
      expect(Object.keys(tooLong.body.details)).toEqual(['text']);
    });

    it.each([
      [{}],
      [{ rating: 0 }],
      [{ rating: 6 }],
      [{ rating: 3.5 }],
      [{ rating: '4' }],
      [{ rating: 4, hotelId: 'x' }],
    ])('rejects %j', async (body) => {
      const id = await insertReservation();

      const res = await review(id).create(body);

      expect(res.status).toBe(400);
      expect(await col('reviews').countDocuments()).toBe(0);
    });

    it('a stay that has not ended, or was not completed, cannot be reviewed', async () => {
      const upcoming = await insertReservation({ checkOutDate: day(2) });
      const cancelled = await insertReservation({ status: 'CANCELLED' });
      const pending = await insertReservation({ status: 'PENDING_PAYMENT' });

      for (const id of [upcoming, cancelled, pending]) {
        const res = await review(id).create({ rating: 5 });
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('NOT_ELIGIBLE_FOR_REVIEW');
      }
      expect((await reservation(upcoming))!.status).toBe('CONFIRMED');
      expect(await col('reviews').countDocuments()).toBe(0);
    });

    it('one review per reservation, however many rooms it had', async () => {
      const id = await insertReservation({}, 3);
      await review(id).create({ rating: 5 });

      const again = await review(id).create({ rating: 1 });

      expect(again.status).toBe(409);
      expect(again.body.code).toBe('ALREADY_REVIEWED');
      expect(await hotel()).toMatchObject({ avgRating: 5, reviewCount: 1 });
    });

    it('parallel submissions create exactly one review', async () => {
      const id = await insertReservation();

      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) =>
          review(id).create({ rating: (i % 5) + 1 }),
        ),
      );

      expect(results.filter((res) => res.status === 201)).toHaveLength(1);
      expect(
        results.filter((res) => res.status !== 201).map((res) => res.body.code),
      ).toEqual(Array(5).fill('ALREADY_REVIEWED'));
      expect(await col('reviews').countDocuments()).toBe(1);
      expect((await hotel())!.reviewCount).toBe(1);
    });

    it('each reservation of the same guest at the same hotel gets its own review', async () => {
      await review(await insertReservation()).create({ rating: 5 });
      await review(await insertReservation()).create({ rating: 4 });

      expect(await hotel()).toMatchObject({ avgRating: 4.5, reviewCount: 2 });
    });
  });

  describe('edit and delete, with the rating recalculated', () => {
    it('editing the rating recalculates the average (one decimal) and stamps editedAt', async () => {
      const a = await insertReservation();
      const b = await insertReservation();
      const c = await insertReservation();
      await review(a).create({ rating: 5, text: 'Great' });
      await review(b).create({ rating: 4 });
      await review(c).create({ rating: 4 });
      expect((await hotel())!.avgRating).toBe(4.3);

      const res = await review(a).update({ rating: 2 });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ rating: 2, text: 'Great' });
      expect(res.body.editedAt).toEqual(expect.any(String));
      expect(await hotel()).toMatchObject({ avgRating: 3.3, reviewCount: 3 });
    });

    it('editing the text keeps the rating; null removes the text', async () => {
      const id = await insertReservation();
      await review(id).create({ rating: 4, text: 'Fine' });

      const changed = await review(id).update({ text: 'Better than expected' });
      const cleared = await review(id).update({ text: null });

      expect(changed.body).toMatchObject({ rating: 4, text: 'Better than expected' });
      expect(cleared.body).toMatchObject({ rating: 4, text: null });
      expect(await hotel()).toMatchObject({ avgRating: 4, reviewCount: 1 });
    });

    it('an empty edit or a bad value is a 400 and changes nothing', async () => {
      const id = await insertReservation();
      await review(id).create({ rating: 4 });

      expect((await review(id).update({})).status).toBe(400);
      expect((await review(id).update({ rating: 9 })).status).toBe(400);
      expect(
        (await review(id).update({ text: 'x'.repeat(1001) })).status,
      ).toBe(400);
      expect((await review(id).get()).body).toMatchObject({
        rating: 4,
        editedAt: null,
      });
    });

    it('deleting recalculates the rating, and the stay can be reviewed again', async () => {
      const a = await insertReservation();
      const b = await insertReservation();
      await review(a).create({ rating: 5 });
      await review(b).create({ rating: 2 });

      const res = await review(a).remove();

      expect(res.status).toBe(204);
      expect(await hotel()).toMatchObject({ avgRating: 2, reviewCount: 1 });
      expect((await review(a).get()).status).toBe(404);
      await review(b).remove();
      expect(await hotel()).toMatchObject({ avgRating: 0, reviewCount: 0 });
      expect((await review(a).create({ rating: 3 })).status).toBe(201);
    });

    it('editing or deleting a review that does not exist: 404', async () => {
      const id = await insertReservation();

      expect((await review(id).update({ rating: 3 })).status).toBe(404);
      expect((await review(id).remove()).status).toBe(404);
    });

    it('hidden reviews (moderation) stay out of the average', async () => {
      const a = await insertReservation();
      const b = await insertReservation();
      await review(a).create({ rating: 1 });
      await col('reviews').updateOne({}, { $set: { 'moderation.isHidden': true } });

      await review(b).create({ rating: 5 });

      expect(await hotel()).toMatchObject({ avgRating: 5, reviewCount: 1 });
    });
  });

  describe('access', () => {
    it("someone else's reservation looks missing (ACC-11)", async () => {
      const id = await insertReservation();
      await review(id).create({ rating: 4 });

      expect((await review(id, other).get()).status).toBe(404);
      expect((await review(id, other).create({ rating: 1 })).status).toBe(404);
      expect((await review(id, other).update({ rating: 1 })).status).toBe(404);
      expect((await review(id, other).remove()).status).toBe(404);
      expect((await review(id).get()).body.rating).toBe(4);
      expect(otherId).toBeDefined();
    });

    it('moderators 403, guests 401, malformed ids 404', async () => {
      const id = await insertReservation();

      expect((await review(id, moderator).create({ rating: 5 })).status).toBe(403);
      expect((await review(id, '').create({ rating: 5 })).status).toBe(401);
      expect((await review('not-an-id').create({ rating: 5 })).status).toBe(404);
      expect(await col('reviews').countDocuments()).toBe(0);
    });
  });

  // ---------------------------------------------------------------- HTL-12 chain

  describe('HTL-12: the ratings drive the search filter and sort', () => {
    it('rated hotels are filtered and sorted by the averages these reviews produce', async () => {
      await col('countries').insertOne({ _id: 'EG', name: 'Egypt', currency: 'EGP' } as never);
      await col('cities').insertOne({
        _id: 'cairo',
        name: 'Cairo',
        countryCode: 'EG',
        timeZone: ZONE,
      } as never);
      const stay = [day(10), day(11)];
      const withRoom = async (hotel: Types.ObjectId, price: number) => {
        const roomId = new Types.ObjectId();
        const now = new Date();
        await col('rooms').insertOne({
          _id: roomId,
          hotelId: hotel,
          roomNumber: '1',
          roomType: 'DOUBLE',
          maxOccupancy: 2,
          amenities: [],
          images: [],
          basePriceMinor: price,
          currency: 'USD',
          status: 'ACTIVE',
          deletedAt: null,
          createdAt: now,
          updatedAt: now,
        });
        for (const localDate of stay) {
          await col('room_availabilities').insertOne({
            roomId,
            hotelId: hotel,
            localDate,
            status: 'AVAILABLE',
            priceMinor: price,
            currency: 'USD',
            bookingId: null,
            heldUntil: null,
            blockedReason: null,
            createdAt: now,
            updatedAt: now,
          });
        }
      };
      const nile = hotelId;
      const pyramid = await insertHotel({ name: 'Pyramid View' });
      const unrated = await insertHotel({ name: 'Unrated Inn' });
      await withRoom(nile, 9000);
      await withRoom(pyramid, 7000);
      await withRoom(unrated, 5000);

      await review(await insertReservation({ hotelId: nile })).create({ rating: 5 });
      await review(await insertReservation({ hotelId: nile })).create({ rating: 4 });
      await review(await insertReservation({ hotelId: pyramid })).create({ rating: 3 });

      const search = (query: Record<string, unknown>) =>
        http()
          .get('/api/hotels/search')
          .query({
            cityId: 'cairo',
            checkInDate: stay[0],
            checkOutDate: day(12),
            guests: 2,
            ...query,
          });
      const names = (res: request.Response) =>
        (res.body.items as { name: string }[]).map((item) => item.name);

      const four = await search({ minRating: 4 });
      const byRating = await search({ sortBy: 'RATING', sortOrder: 'DESC' });
      const cheapRated = await search({ minRating: 1, maxPriceMinor: 8000 });

      expect(names(four)).toEqual(['Nile Palace']);
      expect(four.body.items[0]).toMatchObject({ avgRating: 4.5, reviewCount: 2 });
      expect(names(byRating)).toEqual(['Nile Palace', 'Pyramid View', 'Unrated Inn']);
      expect(names(cheapRated)).toEqual(['Pyramid View']);
    });
  });
});
