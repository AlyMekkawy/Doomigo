// HTL-21: a guest cancels their own Confirmed hotel reservation after viewing the refund:
//   GET  /api/hotel-bookings/:id/cancellation  (the quote)
//   POST /api/hotel-bookings/:id/cancel        ({ confirm: true, expectedRefundMinor })
// "cancel their own Confirmed reservation as a whole before the check-in date, after viewing the
// refund computed from the hotel's tiers (HTL-10) on the full total. The reservation becomes
// Cancelled, all its rooms are released for those dates and a refund is created (PAY-03).
// Partial cancellation is not supported."
// Reservations are held, paid (FakeStripe) and confirmed through the real routes and webhook;
// the hotel's tiers are set through HTL-10's route before the rooms are held (the reservation
// snapshots them), so the refunds follow the real tiers.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { STRIPE_CLIENT } from '../src/modules/payments/stripe.provider';
import { cookieHeader } from './utils/cookies';
import { FakeStripe, TEST_WEBHOOK_SECRET } from './utils/fake-stripe';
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
const day = (offset: number) => {
  const date = new Date(`${localToday(ZONE)}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const nightsOf = (checkIn: number, checkOut: number) =>
  Array.from({ length: checkOut - checkIn }, (_, i) => day(checkIn + i));

describe('HTL-21 cancel your hotel reservation (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let traveler: string;
  let other: string;
  let moderator: string;
  let travelerId: Types.ObjectId;
  // Nile Palace: 100% from 3 days before check-in, 50% from 1 day before. Desert Inn: no policy.
  const refundable = new Types.ObjectId();
  const nonRefundable = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const quote = (id: string, cookie = traveler) =>
    http().get(`/api/hotel-bookings/${id}/cancellation`).set('Cookie', cookie);
  const cancel = (id: string, body: object, cookie = traveler) =>
    http()
      .post(`/api/hotel-bookings/${id}/cancel`)
      .set('Cookie', cookie)
      .send(body);
  const reservation = (id: string) =>
    col('hotel_bookings').findOne({ _id: new Types.ObjectId(id) });
  const nightsBookedBy = (id: string) =>
    col('room_availabilities')
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const refundsOf = (id: string) =>
    col('refunds')
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const notificationsOf = (type: string, bookingId: string) =>
    col('notifications')
      .find({ userId: travelerId, type, 'payload.bookingId': bookingId })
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
      timeZone: ZONE,
      checkInTime: '14:00',
      checkOutTime: '12:00',
      cancellationPolicy: null,
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });
  };

  // Rooms of the hotel, one per price, each AVAILABLE on `nights`.
  const insertRooms = async (
    hotelId: Types.ObjectId,
    prices: number[],
    nights: string[],
  ) => {
    const ids: Types.ObjectId[] = [];
    const now = new Date();
    for (const [i, price] of prices.entries()) {
      const roomId = new Types.ObjectId();
      ids.push(roomId);
      await col('rooms').insertOne({
        _id: roomId,
        hotelId,
        roomNumber: `${100 + i}-${roomId.toString().slice(-4)}`,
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
      await col('room_availabilities').insertMany(
        nights.map((localDate) => ({
          roomId,
          hotelId,
          localDate,
          status: 'AVAILABLE',
          priceMinor: price,
          currency: 'USD',
          bookingId: null,
          heldUntil: null,
          blockedReason: null,
          createdAt: now,
          updatedAt: now,
        })),
      );
    }
    return ids;
  };

  // Holds the rooms (Pending Payment) with the policies accepted, as the checkout does (PAY-02).
  const hold = async (
    hotelId: Types.ObjectId,
    roomIds: Types.ObjectId[],
    checkIn: number,
    checkOut: number,
    cookie = traveler,
  ) => {
    const res = await http()
      .post('/api/hotel-bookings')
      .set('Cookie', cookie)
      .send({
        hotelId: hotelId.toString(),
        checkInDate: day(checkIn),
        checkOutDate: day(checkOut),
        rooms: roomIds.map((roomId) => ({
          roomId: roomId.toString(),
          adults: 2,
        })),
      });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    expect(
      (
        await http()
          .post(`/api/bookings/HOTEL/${id}/accept-policies`)
          .set('Cookie', cookie)
          .send({ accepted: true })
      ).status,
    ).toBe(200);
    return id;
  };
  const deliver = (delivery: { payload: string; signature: string }) =>
    http()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', delivery.signature)
      .send(delivery.payload);
  // New rooms, held, paid and confirmed through the webhook (HTL-17).
  const confirmed = async ({
    hotelId = refundable,
    prices = [15000],
    checkIn = 10,
    checkOut = 12,
  } = {}) => {
    const roomIds = await insertRooms(
      hotelId,
      prices,
      nightsOf(checkIn, checkOut),
    );
    const id = await hold(hotelId, roomIds, checkIn, checkOut);
    const started = await http()
      .post('/api/payments')
      .set('Cookie', traveler)
      .send({ bookingType: 'HOTEL', bookingId: id });
    expect(started.status).toBe(201);
    const intentId = (await col('payments').findOne({
      _id: new Types.ObjectId(started.body.id as string),
    }))!.stripePaymentIntentId as string;
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect(await reservation(id)).toMatchObject({ status: 'CONFIRMED' });
    return { id, intentId, roomIds };
  };

  beforeAll(async () => {
    stripe = new FakeStripe();
    testApp = await createTestApp({
      env: {
        STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
        STRIPE_PUBLISHABLE_KEY: 'pk_test_doomigo',
      },
      override: (builder) =>
        builder.overrideProvider(STRIPE_CLIENT).useValue(stripe),
    });
    connection = testApp.connection;
    await insertHotel(refundable, 'Nile Palace');
    await insertHotel(nonRefundable, 'Desert Inn');
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'ops@nile.test',
      password: PASSWORD,
      role: 'HOTEL_MODERATOR',
      moderatorAssignment: {
        providerType: 'HOTEL',
        providerId: refundable,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    moderator = await login('ops@nile.test');
    // HTL-10: Nile Palace's tiers, set through the hotel's route.
    const policy = await http()
      .put(`/api/hotels/${refundable.toString()}/policies`)
      .set('Cookie', moderator)
      .send({
        cancellationTiers: [
          { daysBeforeCheckIn: 3, refundPercent: 100 },
          { daysBeforeCheckIn: 1, refundPercent: 50 },
        ],
      });
    expect(policy.status).toBe(200);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  beforeEach(async () => {
    await col('notifications').deleteMany({});
  });

  it("quotes the hotel's tier on the full total; confirming cancels as a whole, releases every room and refunds that amount through Stripe", async () => {
    // Check-in in 2 days at 14:00 (38-62 hours away): the 1-day tier, 50% of the full total
    // of two rooms over two nights: (150.00 + 90.00) x 2 = 480.00.
    const { id, intentId, roomIds } = await confirmed({
      prices: [15000, 9000],
      checkIn: 2,
      checkOut: 4,
    });
    expect(await nightsBookedBy(id)).toHaveLength(4);

    const viewed = await quote(id);
    expect(viewed.status).toBe(200);
    expect(viewed.body).toMatchObject({
      bookingId: id,
      cancellable: true,
      reason: null,
      paidMinor: 48000,
      currency: 'USD',
      refundMinor: 24000,
      refundPercent: 50,
      flatFeeMinor: 0,
      policy: {
        hotelId: refundable.toString(),
        hotelName: 'Nile Palace',
        refundable: true,
        tiers: [
          { daysBeforeCheckIn: 3, refundPercent: 100 },
          { daysBeforeCheckIn: 1, refundPercent: 50 },
        ],
      },
    });
    expect(viewed.body.hoursBeforeCheckIn).toBeGreaterThan(24);
    expect(viewed.body.hoursBeforeCheckIn).toBeLessThan(72);
    const refundCalls = stripe.refunds.create.mock.calls.length;

    const res = await cancel(id, { confirm: true, expectedRefundMinor: 24000 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id,
      status: 'CANCELLED',
      cancelledBy: 'USER',
      cancelledAt: expect.any(String),
      cancellationReason: null,
      refundDueMinor: 24000,
      refund: {
        amountMinor: 24000,
        status: 'PENDING',
        reason: 'USER_CANCELLATION',
      },
    });
    // PAY-03: one refund, with the tier it came from, sent to Stripe for this payment.
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 24000,
      currency: 'USD',
      reason: 'USER_CANCELLATION',
      stripeRefundId: expect.stringMatching(/^re_fake_/),
      appliedPolicy: {
        policyVersion: 1,
        matchedTierMinHours: 24,
        refundPercent: 50,
        flatFeeMinor: 0,
        hoursBefore: expect.any(Number),
      },
    });
    expect(stripe.refunds.create.mock.calls.slice(refundCalls)).toEqual([
      [
        expect.objectContaining({ payment_intent: intentId, amount: 24000 }),
        { idempotencyKey: `refund-${String(refunds[0]._id)}` },
      ],
    ]);
    // "all its rooms are released for those dates": every night of both rooms.
    expect(await nightsBookedBy(id)).toHaveLength(0);
    const nights = await col('room_availabilities')
      .find({ roomId: { $in: roomIds } })
      .toArray();
    expect(nights).toHaveLength(4);
    expect(
      nights.every((n) => n.status === 'AVAILABLE' && n.heldUntil === null),
    ).toBe(true);
    // The hotel page lists them as free again, and someone else can book them.
    const details = await http().get(
      `/api/hotels/${refundable.toString()}?checkInDate=${day(2)}&checkOutDate=${day(4)}`,
    );
    expect(
      (details.body.availableRooms.items as { id: string }[])
        .map((room) => room.id)
        .sort(),
    ).toEqual(roomIds.map(String).sort());
    await hold(refundable, roomIds, 2, 4, other);
    // GEN-01: the cancellation and the refund, each once.
    const notice = await notificationsOf('BOOKING_CANCELLED', id);
    expect(notice).toHaveLength(1);
    expect(notice[0].message).toContain('240.00 USD');
    expect(notice[0].message).toContain('Nile Palace');
    expect(await notificationsOf('REFUND_ISSUED', id)).toHaveLength(1);
    // The details and the list show it; the quote now says why it can't be cancelled again.
    expect(
      (await http().get(`/api/hotel-bookings/${id}`).set('Cookie', traveler))
        .body,
    ).toMatchObject({ status: 'CANCELLED', cancelledBy: 'USER' });
    const listed = await http()
      .get('/api/hotel-bookings?group=CANCELLED')
      .set('Cookie', traveler);
    expect((listed.body.items as { id: string }[]).map((r) => r.id)).toContain(
      id,
    );
    expect((await quote(id)).body).toMatchObject({
      cancellable: false,
      reason: 'NOT_CONFIRMED',
      refundMinor: 0,
    });
    // A re-sent payment success never refunds more.
    await deliver(
      stripe.event('payment_intent.succeeded', intentId, `evt_again_${id}`),
    );
    expect(await refundsOf(id)).toHaveLength(1);
  });

  it('refunds the full total under the 3-day tier', async () => {
    const { id } = await confirmed({ prices: [15000], checkIn: 10 });

    expect((await quote(id)).body).toMatchObject({
      refundMinor: 30000,
      refundPercent: 100,
    });
    const res = await cancel(id, { confirm: true, expectedRefundMinor: 30000 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      refundDueMinor: 30000,
      refund: { amountMinor: 30000 },
    });
  });

  it('cancels with no refund at a hotel without a policy, and still tells the guest', async () => {
    const { id } = await confirmed({ hotelId: nonRefundable, checkIn: 10 });
    const refundCalls = stripe.refunds.create.mock.calls.length;

    expect((await quote(id)).body).toMatchObject({
      cancellable: true,
      refundMinor: 0,
      policy: { hotelName: 'Desert Inn', refundable: false, tiers: [] },
    });
    const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'CANCELLED',
      refundDueMinor: 0,
      refund: null,
    });
    expect(await refundsOf(id)).toHaveLength(0);
    expect(stripe.refunds.create.mock.calls.length).toBe(refundCalls);
    expect(await nightsBookedBy(id)).toHaveLength(0);
    const notice = await notificationsOf('BOOKING_CANCELLED', id);
    expect(notice).toHaveLength(1);
    expect(notice[0].message).toContain('no refund is due');
    expect(await notificationsOf('REFUND_ISSUED', id)).toHaveLength(0);
  });

  it('refuses an amount the guest did not see (409 REFUND_CHANGED with the new quote) and changes nothing', async () => {
    const { id } = await confirmed({ checkIn: 10 });

    const res = await cancel(id, { confirm: true, expectedRefundMinor: 15000 });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('REFUND_CHANGED');
    expect(res.body.details.quote).toMatchObject({
      bookingId: id,
      refundMinor: 30000,
    });
    expect(await reservation(id)).toMatchObject({
      status: 'CONFIRMED',
      cancelledAt: null,
    });
    expect(await nightsBookedBy(id)).toHaveLength(2);
    expect(await refundsOf(id)).toHaveLength(0);
    expect(await notificationsOf('BOOKING_CANCELLED', id)).toHaveLength(0);
  });

  it("blocks a cancellation on the check-in date in the hotel's zone (409 CHECK_IN_REACHED)", async () => {
    const { id } = await confirmed({ checkIn: 2, checkOut: 4 });
    // The check-in date has come (moved in the database; nothing else changes).
    await col('hotel_bookings').updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { checkInDate: localToday(ZONE) } },
    );

    expect((await quote(id)).body).toMatchObject({
      cancellable: false,
      reason: 'CHECK_IN_REACHED',
      refundMinor: 0,
    });
    const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('CHECK_IN_REACHED');
    expect(await reservation(id)).toMatchObject({ status: 'CONFIRMED' });
    expect(await nightsBookedBy(id)).toHaveLength(2);
  });

  it('only cancels a Confirmed reservation: Pending Payment, Completed and an already cancelled one get 409 (GEN-11)', async () => {
    const roomIds = await insertRooms(refundable, [15000], nightsOf(10, 12));
    const pending = await hold(refundable, roomIds, 10, 12);
    const completed = await confirmed({ checkIn: 10 });
    await col('hotel_bookings').updateOne(
      { _id: new Types.ObjectId(completed.id) },
      { $set: { status: 'COMPLETED', completedAt: new Date() } },
    );
    const cancelledTwice = await confirmed({ checkIn: 10 });
    expect(
      (
        await cancel(cancelledTwice.id, {
          confirm: true,
          expectedRefundMinor: 30000,
        })
      ).status,
    ).toBe(200);

    for (const id of [pending, completed.id, cancelledTwice.id]) {
      expect((await quote(id)).body).toMatchObject({
        cancellable: false,
        reason: 'NOT_CONFIRMED',
      });
      const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    }
    // The pending hold is untouched; the second cancel refunded nothing more.
    expect(await reservation(pending)).toMatchObject({
      status: 'PENDING_PAYMENT',
    });
    expect(
      (await nightsBookedBy(pending)).every((n) => n.status === 'HELD'),
    ).toBe(true);
    expect(await refundsOf(cancelledTwice.id)).toHaveLength(1);
  });

  it('of two cancels at once, one succeeds and the other gets 409; one refund, one notification', async () => {
    const { id } = await confirmed({ prices: [15000, 9000], checkIn: 10 });
    const body = { confirm: true, expectedRefundMinor: 48000 };

    const results = await Promise.all([cancel(id, body), cancel(id, body)]);

    expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await notificationsOf('BOOKING_CANCELLED', id)).toHaveLength(1);
    expect(await nightsBookedBy(id)).toHaveLength(0);
  });

  it('needs { confirm: true, expectedRefundMinor: whole number >= 0 } (400)', async () => {
    const { id } = await confirmed({ checkIn: 10 });

    for (const [body, field] of [
      [{ expectedRefundMinor: 30000 }, 'confirm'],
      [{ confirm: false, expectedRefundMinor: 30000 }, 'confirm'],
      [{ confirm: true }, 'expectedRefundMinor'],
      [{ confirm: true, expectedRefundMinor: -1 }, 'expectedRefundMinor'],
      [{ confirm: true, expectedRefundMinor: 1.5 }, 'expectedRefundMinor'],
      [
        { confirm: true, expectedRefundMinor: 30000, roomIds: ['x'] },
        'roomIds',
      ],
    ] as const) {
      const res = await cancel(id, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field]).toBeDefined();
    }
    expect(await reservation(id)).toMatchObject({ status: 'CONFIRMED' });
  });

  it("is the owner's only: guest 401, a moderator 403, someone else's or an unknown reservation 404 (ACC-11)", async () => {
    const { id } = await confirmed({ checkIn: 10 });
    const body = { confirm: true, expectedRefundMinor: 30000 };

    expect(
      (await http().get(`/api/hotel-bookings/${id}/cancellation`)).status,
    ).toBe(401);
    expect(
      (await http().post(`/api/hotel-bookings/${id}/cancel`).send(body)).status,
    ).toBe(401);
    expect((await quote(id, moderator)).status).toBe(403);
    expect((await cancel(id, body, moderator)).status).toBe(403);
    for (const target of [id, new Types.ObjectId().toString(), 'not-an-id']) {
      const cookie = target === id ? other : traveler;
      const viewed = await quote(target, cookie);
      const cancelled = await cancel(target, body, cookie);
      expect([viewed.status, cancelled.status]).toEqual([404, 404]);
      expect(cancelled.body.code).toBe('NOT_FOUND');
    }
    expect(await reservation(id)).toMatchObject({ status: 'CONFIRMED' });
  });
});
