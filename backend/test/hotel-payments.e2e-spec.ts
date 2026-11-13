// HTL-17 with its dependencies PAY-01 and PAY-02 (hotel side).
// HTL-17: "After successful payment, the system shall set the reservation (all its rooms) to
// Confirmed, generate a unique booking reference, show a confirmation page and send an in-app
// notification with the reservation details."
// PAY-01: Stripe PaymentIntents in test mode; "The booking is confirmed only after the backend
// verifies that the PaymentIntent succeeded (via Stripe webhook). On failure an error is shown
// and the user may retry until the hold expires; when the hold expires the PaymentIntent is
// cancelled."
// PAY-02: "show the provider's policies ... require an acceptance checkbox. Payment is blocked
// until accepted, and acceptance is stored with a timestamp."
//
// Stripe's API calls (create, retrieve, cancel, refund) are faked in memory: no test reaches
// Stripe. Webhook signatures are real: each delivery is signed with a test-only secret and
// verified by the Stripe SDK exactly as in production.
import { ConfigService } from '@nestjs/config';
import { Connection, Types } from 'mongoose';
import Stripe from 'stripe';
import request from 'supertest';

import { HotelCheckoutService } from '../src/modules/hotel-bookings/hotel-checkout.service';
import { StripeGateway } from '../src/modules/payments/stripe.gateway';
import type {
  CreatePaymentIntentInput,
  CreateRefundInput,
  PaymentIntentSummary,
  RefundSummary,
} from '../src/modules/payments/stripe.gateway';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const ZONE = 'Africa/Cairo';
const HOLD_MS = 10 * 60_000;
// Test-only values: never real Stripe credentials.
const STRIPE_ENV = {
  STRIPE_SECRET_KEY: 'sk_test_doomigo_e2e_fake',
  STRIPE_WEBHOOK_SECRET: 'whsec_doomigo_e2e_only',
};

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
const CHECK_IN = day(10);
const CHECK_OUT = day(12);
const STAY_NIGHTS = [CHECK_IN, day(11)];

const POLICY = {
  version: 3,
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  refundable: true,
  tiers: [
    { minHoursBefore: 168, refundPercent: 100, flatFeeMinor: 0 },
    { minHoursBefore: 48, refundPercent: 50, flatFeeMinor: 0 },
  ],
};

// Stripe's API in memory. constructEvent is NOT overridden: signatures are really verified.
class FakeStripeGateway extends StripeGateway {
  intents = new Map<string, PaymentIntentSummary>();
  created: CreatePaymentIntentInput[] = [];
  cancelled: string[] = [];
  refunds: CreateRefundInput[] = [];
  private counter = 0;

  reset(): void {
    this.intents.clear();
    this.created = [];
    this.cancelled = [];
    this.refunds = [];
  }

  // What the browser + Stripe would do: the payer's card succeeds or is declined.
  setStatus(id: string, status: PaymentIntentSummary['status'], error?: string) {
    const intent = this.intents.get(id)!;
    intent.status = status;
    intent.lastErrorMessage = error ?? null;
  }

  override async createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<PaymentIntentSummary> {
    this.created.push(input);
    this.counter += 1;
    const id = `pi_fake_${this.counter}`;
    const intent: PaymentIntentSummary = {
      id,
      status: 'requires_payment_method',
      amountMinor: input.amountMinor,
      currency: input.currency,
      clientSecret: `${id}_secret_e2e`,
      lastErrorMessage: null,
    };
    this.intents.set(id, intent);
    return { ...intent };
  }

  override async retrievePaymentIntent(
    id: string,
  ): Promise<PaymentIntentSummary> {
    const intent = this.intents.get(id);
    if (!intent) throw new Error(`No such payment_intent: ${id}`);
    return { ...intent };
  }

  override async cancelPaymentIntent(id: string): Promise<PaymentIntentSummary> {
    this.cancelled.push(id);
    const intent = this.intents.get(id)!;
    if (intent.status !== 'succeeded') intent.status = 'canceled';
    return { ...intent };
  }

  override async createRefund(input: CreateRefundInput): Promise<RefundSummary> {
    this.refunds.push(input);
    return { id: `re_fake_${this.refunds.length}`, status: 'succeeded' };
  }
}

describe('Hotel payment and confirmation (e2e, HTL-17, PAY-01, PAY-02)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerId: Types.ObjectId;
  let traveler: string;
  let other: string;
  let unverified: string;
  let moderator: string;
  let hotelId: Types.ObjectId;
  const stripe = new FakeStripeGateway({
    get: (key: keyof typeof STRIPE_ENV) => STRIPE_ENV[key],
  } as unknown as ConfigService);
  // Only used to sign test deliveries (no network).
  const signer = new Stripe(STRIPE_ENV.STRIPE_SECRET_KEY);
  let eventCounter = 0;

  const http = () => request(testApp.app.getHttpServer());
  const checkout = () => testApp.app.get(HotelCheckoutService);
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
      cancellationPolicy: POLICY,
      houseRules: 'No smoking',
      avgRating: 0,
      reviewCount: 0,
      isActive: true,
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id;
  };

  const insertRoom = async (price = 10000, hotel = hotelId) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await col('rooms').insertOne({
      _id,
      hotelId: hotel,
      roomNumber: `R-${_id.toString().slice(-6)}`,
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
    for (const localDate of STAY_NIGHTS) {
      await col('room_availabilities').insertOne({
        roomId: _id,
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
    return _id;
  };

  const hold = async (roomIds: Types.ObjectId[], cookie = traveler) => {
    const res = await http()
      .post('/api/hotel-bookings')
      .set('Cookie', cookie)
      .send({
        hotelId: hotelId.toString(),
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        rooms: roomIds.map((roomId) => ({
          roomId: roomId.toString(),
          adults: 2,
        })),
      });
    expect(res.status).toBe(201);
    return res.body as { id: string; price: { totalMinor: number } };
  };

  const accept = (id: string, cookie = traveler, body: object = { accepted: true }) =>
    http()
      .post(`/api/hotel-bookings/${id}/accept-policies`)
      .set('Cookie', cookie)
      .send(body);
  const policies = (id: string, cookie = traveler) =>
    http().get(`/api/hotel-bookings/${id}/policies`).set('Cookie', cookie);
  const pay = (bookingId: string, cookie = traveler, bookingType = 'HOTEL') =>
    http()
      .post('/api/payments')
      .set('Cookie', cookie)
      .send({ bookingType, bookingId });
  const retry = (paymentId: string, cookie = traveler) =>
    http().post(`/api/payments/${paymentId}/retry`).set('Cookie', cookie).send();
  const reservation = (id: string) =>
    col('hotel_bookings').findOne({ _id: new Types.ObjectId(id) });
  const getReservation = (id: string, cookie = traveler) =>
    http().get(`/api/hotel-bookings/${id}`).set('Cookie', cookie);
  const notificationsOf = (type: string) =>
    col('notifications').find({ userId: travelerId, type }).toArray();

  // A Stripe delivery, signed like Stripe signs it.
  const deliver = (
    intentId: string,
    type = 'payment_intent.succeeded',
    eventId = `evt_e2e_${(eventCounter += 1)}`,
  ) => {
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      type,
      data: { object: { id: intentId, object: 'payment_intent' } },
    });
    const signature = signer.webhooks.generateTestHeaderString({
      payload,
      secret: STRIPE_ENV.STRIPE_WEBHOOK_SECRET,
    });
    return http()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('stripe-signature', signature)
      .send(payload);
  };

  // Hold -> accept policies -> start paying: ready for Stripe's answer.
  const readyToPay = async (rooms = 1) => {
    const roomIds: Types.ObjectId[] = [];
    for (let i = 0; i < rooms; i += 1) roomIds.push(await insertRoom());
    const held = await hold(roomIds);
    expect((await accept(held.id)).status).toBe(200);
    const started = await pay(held.id);
    expect(started.status).toBe(201);
    return {
      id: held.id,
      roomIds,
      total: held.price.totalMinor,
      payment: started.body as {
        paymentId: string;
        clientSecret: string;
        attemptNumber: number;
      },
      intentId: [...stripe.intents.keys()].at(-1)!,
    };
  };

  beforeAll(async () => {
    testApp = await createTestApp({
      env: STRIPE_ENV,
      override: (builder) =>
        builder.overrideProvider(StripeGateway).useValue(stripe),
    });
    connection = testApp.connection;

    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'unverified@example.com',
      password: PASSWORD,
      emailVerifiedAt: null,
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
    unverified = await login('unverified@example.com');
    moderator = await login('moderator@example.com');
  });

  beforeEach(async () => {
    for (const name of [
      'hotels',
      'rooms',
      'room_availabilities',
      'hotel_bookings',
      'payments',
      'refunds',
      'stripe_events',
      'notifications',
      'audit_logs',
    ]) {
      await col(name).deleteMany({});
    }
    stripe.reset();
    hotelId = await insertHotel();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // ---------------------------------------------------------------- PAY-02

  describe('PAY-02: policies before payment', () => {
    it("shows the hotel's cancellation policy, check-in/out times and house rules, not yet accepted", async () => {
      const held = await hold([await insertRoom()]);

      const res = await policies(held.id);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        reservationId: held.id,
        hotel: { id: hotelId.toString(), name: 'Nile Palace' },
        checkInTime: '14:00',
        checkOutTime: '12:00',
        timeZone: ZONE,
        houseRules: 'No smoking',
        cancellationPolicy: {
          version: 3,
          updatedAt: POLICY.updatedAt.toISOString(),
          refundable: true,
          tiers: POLICY.tiers,
        },
        accepted: false,
        policyAcceptedAt: null,
      });
    });

    it('acceptance is stored with a timestamp and a snapshot that later policy changes do not alter', async () => {
      const held = await hold([await insertRoom()]);
      const before = Date.now();

      const res = await accept(held.id);

      expect(res.status).toBe(200);
      expect(res.body.accepted).toBe(true);
      const acceptedAt = new Date(res.body.policyAcceptedAt as string).getTime();
      expect(acceptedAt).toBeGreaterThanOrEqual(before - 1000);
      const stored = await reservation(held.id);
      expect(stored!.policyAcceptedAt).toBeInstanceOf(Date);
      expect(stored!.policySnapshot).toMatchObject({
        checkInTime: '14:00',
        checkOutTime: '12:00',
        timeZone: ZONE,
        houseRules: 'No smoking',
        cancellationPolicy: { version: 3, tiers: POLICY.tiers },
      });

      await col('hotels').updateOne(
        { _id: hotelId },
        { $set: { checkInTime: '16:00', 'cancellationPolicy.version': 4 } },
      );
      const after = await policies(held.id);
      expect(after.body.checkInTime).toBe('14:00');
      expect(after.body.cancellationPolicy.version).toBe(3);
    });

    it('accepting again keeps the first acceptance', async () => {
      const held = await hold([await insertRoom()]);
      const first = await accept(held.id);

      const second = await accept(held.id);

      expect(second.status).toBe(200);
      expect(second.body.policyAcceptedAt).toBe(first.body.policyAcceptedAt);
    });

    it.each([
      [{ accepted: false }],
      [{}],
      [{ accepted: 'true' }],
      [{ accepted: true, policyAcceptedAt: '2020-01-01' }],
    ])('the checkbox must really be ticked: %j -> 400', async (body) => {
      const held = await hold([await insertRoom()]);

      const res = await accept(held.id, traveler, body);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect((await reservation(held.id))!.policyAcceptedAt).toBeNull();
    });

    it("another user's reservation is not found (ACC-11)", async () => {
      const held = await hold([await insertRoom()]);

      expect((await accept(held.id, other)).status).toBe(404);
      expect((await policies(held.id, other)).status).toBe(404);
      expect((await reservation(held.id))!.policyAcceptedAt).toBeNull();
    });

    it('moderators cannot accept (403); unverified emails cannot accept (ACC-02)', async () => {
      const held = await hold([await insertRoom()]);

      expect((await accept(held.id, moderator)).status).toBe(403);
      const res = await accept(held.id, unverified);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
    });

    it('a hotel without a cancellation policy cannot be paid for: 409', async () => {
      await col('hotels').updateOne(
        { _id: hotelId },
        { $set: { cancellationPolicy: null } },
      );
      const held = await hold([await insertRoom()]);

      const res = await accept(held.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CONFLICT');
      expect((await reservation(held.id))!.policyAcceptedAt).toBeNull();
    });

    it('after the hold ended the reservation expires instead: 409 INVALID_STATE_TRANSITION', async () => {
      const held = await hold([await insertRoom()]);
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(held.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );

      const res = await accept(held.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
      const stored = await reservation(held.id);
      expect(stored!.status).toBe('EXPIRED');
      expect(stored!.policyAcceptedAt).toBeNull();
    });
  });

  // ---------------------------------------------------------------- PAY-01: start

  describe('PAY-01: starting a payment', () => {
    it('payment is blocked until the policies are accepted (PAY-02)', async () => {
      const held = await hold([await insertRoom()]);

      const res = await pay(held.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('POLICIES_NOT_ACCEPTED');
      expect(stripe.created).toHaveLength(0);
      expect(await col('payments').countDocuments()).toBe(0);
    });

    it("creates a PaymentIntent for the reservation's own total; only the Stripe id, amount, currency and status are stored", async () => {
      const held = await hold([await insertRoom(12000), await insertRoom(8000)]);
      await accept(held.id);

      const res = await pay(held.id);

      expect(res.status).toBe(201);
      expect(held.price.totalMinor).toBe(2 * 12000 + 2 * 8000);
      expect(res.body).toMatchObject({
        bookingType: 'HOTEL',
        bookingId: held.id,
        attemptNumber: 1,
        status: 'PENDING',
        amountMinor: 40000,
        currency: 'USD',
        clientSecret: 'pi_fake_1_secret_e2e',
      });
      expect(stripe.created).toEqual([
        expect.objectContaining({ amountMinor: 40000, currency: 'USD' }),
      ]);
      const payment = await col('payments').findOne({});
      expect(payment).toMatchObject({
        stripePaymentIntentId: 'pi_fake_1',
        amountMinor: 40000,
        currency: 'USD',
        status: 'PENDING',
      });
      expect(JSON.stringify(payment)).not.toContain('secret');
      expect(await reservation(held.id)).toMatchObject({
        status: 'PENDING_PAYMENT',
        paymentStatus: 'PENDING',
        latestPaymentId: payment!._id,
      });
    });

    it('a client-sent amount is rejected (the price comes from the server)', async () => {
      const held = await hold([await insertRoom()]);
      await accept(held.id);

      const res = await http()
        .post('/api/payments')
        .set('Cookie', traveler)
        .send({ bookingType: 'HOTEL', bookingId: held.id, amountMinor: 1 });

      expect(res.status).toBe(400);
      expect(stripe.created).toHaveLength(0);
    });

    it('a second start while one is open: 409 PAYMENT_IN_PROGRESS', async () => {
      const { id } = await readyToPay();

      const res = await pay(id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('PAYMENT_IN_PROGRESS');
      expect(await col('payments').countDocuments()).toBe(1);
    });

    it('parallel starts create exactly one attempt', async () => {
      const held = await hold([await insertRoom()]);
      await accept(held.id);

      const results = await Promise.all(
        Array.from({ length: 6 }, () => pay(held.id)),
      );

      expect(results.filter((res) => res.status === 201)).toHaveLength(1);
      expect(
        results.filter((res) => res.status !== 201).map((res) => res.status),
      ).toEqual(Array(5).fill(409));
      expect(await col('payments').countDocuments()).toBe(1);
    });

    it('after the hold ended: 409 HOLD_EXPIRED, nothing created', async () => {
      const held = await hold([await insertRoom()]);
      await accept(held.id);
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(held.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );

      const res = await pay(held.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('HOLD_EXPIRED');
      expect(stripe.created).toHaveLength(0);
    });

    it('access: other user 404, moderator 403, unverified 403, guest 401, malformed 400', async () => {
      const held = await hold([await insertRoom()]);
      await accept(held.id);

      expect((await pay(held.id, other)).status).toBe(404);
      expect((await pay(held.id, moderator)).status).toBe(403);
      const notVerified = await pay(held.id, unverified);
      expect(notVerified.status).toBe(403);
      expect(notVerified.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect((await pay(held.id, '')).status).toBe(401);
      expect((await pay('not-an-id')).status).toBe(400);
      expect((await pay(held.id, traveler, 'TRAIN')).status).toBe(400);
      expect(stripe.created).toHaveLength(0);
    });

    it('flight bookings are not payable yet (FLT-23): 501', async () => {
      const res = await pay(new Types.ObjectId().toString(), traveler, 'FLIGHT');

      expect(res.status).toBe(501);
      expect(res.body.code).toBe('NOT_IMPLEMENTED');
    });
  });

  // ---------------------------------------------------------------- HTL-17

  describe('HTL-17: confirmation after a verified payment', () => {
    it('confirms the reservation and books every night of every room, with a unique reference', async () => {
      const ready = await readyToPay(2);
      stripe.setStatus(ready.intentId, 'succeeded');

      const res = await deliver(ready.intentId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ received: true });
      const stored = await reservation(ready.id);
      expect(stored).toMatchObject({
        status: 'CONFIRMED',
        paymentStatus: 'SUCCEEDED',
        confirmedAt: expect.any(Date),
      });
      expect(stored!.bookingReference).toMatch(/^[A-Z0-9]{6}$/);
      for (const roomId of ready.roomIds) {
        const nights = await col('room_availabilities')
          .find({ roomId })
          .toArray();
        expect(nights).toHaveLength(2);
        for (const night of nights) {
          expect(night).toMatchObject({
            status: 'BOOKED',
            heldUntil: null,
            bookingId: new Types.ObjectId(ready.id),
          });
        }
      }
      const payment = await col('payments').findOne({});
      expect(payment).toMatchObject({
        status: 'SUCCEEDED',
        verifiedAt: expect.any(Date),
      });
      expect(
        (payment!.statusHistory as { status: string; source: string }[]).at(-1),
      ).toMatchObject({ status: 'SUCCEEDED', source: 'WEBHOOK' });
    });

    it('the confirmation page: GET shows the reference, confirmation time, total and accepted policies', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      await deliver(ready.intentId);

      const res = await getReservation(ready.id);

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: ready.id,
        status: 'CONFIRMED',
        bookingReference: expect.stringMatching(/^[A-Z0-9]{6}$/),
        confirmedAt: expect.any(String),
        paymentStatus: 'SUCCEEDED',
        policyAcceptedAt: expect.any(String),
        policies: {
          checkInTime: '14:00',
          checkOutTime: '12:00',
          timeZone: ZONE,
          houseRules: 'No smoking',
          cancellationPolicy: { version: 3, tiers: POLICY.tiers },
        },
        hotel: { id: hotelId.toString(), name: 'Nile Palace' },
        checkInDate: CHECK_IN,
        checkOutDate: CHECK_OUT,
        price: { currency: 'USD', totalMinor: 20000 },
      });
    });

    it('sends one in-app notification with the reservation details', async () => {
      const ready = await readyToPay(2);
      stripe.setStatus(ready.intentId, 'succeeded');
      await deliver(ready.intentId);

      const sent = await notificationsOf('BOOKING_CONFIRMED');

      expect(sent).toHaveLength(1);
      const { bookingReference } = (await reservation(ready.id))!;
      expect(sent[0]).toMatchObject({
        payload: { bookingType: 'HOTEL', bookingId: ready.id },
        readAt: null,
      });
      expect(sent[0].title).toContain(bookingReference as string);
      for (const detail of [
        'Nile Palace',
        bookingReference as string,
        CHECK_IN,
        CHECK_OUT,
        'from 14:00',
        'by 12:00',
        '2 nights',
        '4 guests',
        '400.00 USD',
      ]) {
        expect(sent[0].message).toContain(detail);
      }
      const listed = await http()
        .get('/api/notifications')
        .set('Cookie', traveler);
      expect(listed.status).toBe(200);
      expect(JSON.stringify(listed.body)).toContain(bookingReference as string);
    });

    it('is not confirmed from anything but a verified success', async () => {
      const ready = await readyToPay();

      // The event says succeeded, but Stripe (re-read) does not: nothing happens.
      const res = await deliver(ready.intentId);

      expect(res.status).toBe(200);
      expect((await reservation(ready.id))!.status).toBe('PENDING_PAYMENT');
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(0);
    });

    it.each([
      ['a wrong signature', 't=1,v1=deadbeef'],
      ['no signature', null],
    ])('%s is rejected with 400 and changes nothing', async (_label, header) => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      const payload = JSON.stringify({
        id: 'evt_forged',
        object: 'event',
        type: 'payment_intent.succeeded',
        data: { object: { id: ready.intentId, object: 'payment_intent' } },
      });

      let req = http()
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json');
      if (header) req = req.set('stripe-signature', header);
      const res = await req.send(payload);

      expect(res.status).toBe(400);
      expect((await reservation(ready.id))!.status).toBe('PENDING_PAYMENT');
      expect(await col('stripe_events').countDocuments()).toBe(0);
    });

    it('a body changed after signing is rejected', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      const signed = JSON.stringify({
        id: 'evt_x',
        object: 'event',
        type: 'ping',
        data: { object: {} },
      });
      const signature = signer.webhooks.generateTestHeaderString({
        payload: signed,
        secret: STRIPE_ENV.STRIPE_WEBHOOK_SECRET,
      });

      const res = await http()
        .post('/api/payments/webhook')
        .set('Content-Type', 'application/json')
        .set('stripe-signature', signature)
        .send(
          JSON.stringify({
            id: 'evt_x',
            object: 'event',
            type: 'payment_intent.succeeded',
            data: { object: { id: ready.intentId, object: 'payment_intent' } },
          }),
        );

      expect(res.status).toBe(400);
      expect((await reservation(ready.id))!.status).toBe('PENDING_PAYMENT');
    });

    it('a repeated delivery of the same event changes nothing', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      await deliver(ready.intentId, 'payment_intent.succeeded', 'evt_same');
      const first = await reservation(ready.id);

      const again = await deliver(
        ready.intentId,
        'payment_intent.succeeded',
        'evt_same',
      );

      expect(again.status).toBe(200);
      expect(again.body).toEqual({ received: true, duplicate: true });
      const second = await reservation(ready.id);
      expect(second!.bookingReference).toBe(first!.bookingReference);
      expect(second!.confirmedAt).toEqual(first!.confirmedAt);
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(1);
    });

    it('many different success events in parallel confirm once', async () => {
      const ready = await readyToPay(2);
      stripe.setStatus(ready.intentId, 'succeeded');

      const results = await Promise.all(
        Array.from({ length: 8 }, () => deliver(ready.intentId)),
      );

      for (const res of results) expect(res.status).toBe(200);
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(1);
      const stored = await reservation(ready.id);
      expect(stored!.status).toBe('CONFIRMED');
      expect(
        await col('room_availabilities').countDocuments({ status: 'BOOKED' }),
      ).toBe(4);
      expect(
        await col('payments').countDocuments({ status: 'SUCCEEDED' }),
      ).toBe(1);
    });

    it('references are unique across reservations', async () => {
      const references = new Set<string>();
      for (let i = 0; i < 6; i += 1) {
        const ready = await readyToPay();
        stripe.setStatus(ready.intentId, 'succeeded');
        expect((await deliver(ready.intentId)).status).toBe(200);
        references.add((await reservation(ready.id))!.bookingReference as string);
      }
      expect(references.size).toBe(6);
    });

    it('confirmed rooms are not released by the expiry sweep and block new bookings', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      await deliver(ready.intentId);

      expect(
        await checkout().sweepExpiredBookings(new Date(Date.now() + 2 * HOLD_MS)),
      ).toBe(0);
      const res = await http()
        .post('/api/hotel-bookings')
        .set('Cookie', other)
        .send({
          hotelId: hotelId.toString(),
          checkInDate: CHECK_IN,
          checkOutDate: CHECK_OUT,
          rooms: [{ roomId: ready.roomIds[0].toString(), adults: 1 }],
        });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ROOMS_UNAVAILABLE');
      expect((await reservation(ready.id))!.status).toBe('CONFIRMED');
    });

    it('a confirmed reservation cannot be paid again', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');
      await deliver(ready.intentId);

      const res = await pay(ready.id);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });
  });

  // ---------------------------------------------------------------- PAY-01: failure and retry

  describe('PAY-01: failure and retry', () => {
    it('a declined card: payment FAILED, reservation still payable, PAYMENT_FAILED notification', async () => {
      const ready = await readyToPay();
      stripe.setStatus(
        ready.intentId,
        'requires_payment_method',
        'Your card was declined.',
      );

      const res = await deliver(ready.intentId, 'payment_intent.payment_failed');

      expect(res.status).toBe(200);
      expect(await col('payments').findOne({})).toMatchObject({
        status: 'FAILED',
        failureReason: 'Your card was declined.',
      });
      expect(await reservation(ready.id)).toMatchObject({
        status: 'PENDING_PAYMENT',
        paymentStatus: 'FAILED',
      });
      const sent = await notificationsOf('PAYMENT_FAILED');
      expect(sent).toHaveLength(1);
      expect(sent[0].message).toContain('Your card was declined.');
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(0);
    });

    it('retry: the old PaymentIntent is cancelled, attempt 2 succeeds and confirms', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'requires_payment_method', 'Declined');
      await deliver(ready.intentId, 'payment_intent.payment_failed');

      const res = await retry(ready.payment.paymentId);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ attemptNumber: 2, status: 'PENDING' });
      expect(stripe.cancelled).toEqual([ready.intentId]);
      expect(await col('payments').findOne({ attemptNumber: 1 })).toMatchObject({
        status: 'CANCELED',
      });

      const second = [...stripe.intents.keys()].at(-1)!;
      stripe.setStatus(second, 'succeeded');
      await deliver(second);
      expect((await reservation(ready.id))!.status).toBe('CONFIRMED');
      expect(
        await col('payments').countDocuments({ status: 'SUCCEEDED' }),
      ).toBe(1);
    });

    it('an unfinished attempt can be retried; another user cannot retry it', async () => {
      const ready = await readyToPay();

      expect((await retry(ready.payment.paymentId, other)).status).toBe(404);
      const res = await retry(ready.payment.paymentId);

      expect(res.status).toBe(201);
      expect(res.body.attemptNumber).toBe(2);
    });

    it('only the latest attempt can be retried', async () => {
      const ready = await readyToPay();
      await retry(ready.payment.paymentId);

      const res = await retry(ready.payment.paymentId);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('retrying an attempt whose PaymentIntent already succeeded confirms instead of charging again', async () => {
      const ready = await readyToPay();
      stripe.setStatus(ready.intentId, 'succeeded');

      const res = await retry(ready.payment.paymentId);

      expect(res.status).toBe(409);
      expect(stripe.created).toHaveLength(1);
      expect((await reservation(ready.id))!.status).toBe('CONFIRMED');
    });
  });

  // ---------------------------------------------------------------- hold expiry and late payments

  describe('hold expiry and late payments (PAY-01, SCHEMA.md §7.4)', () => {
    const later = () => new Date(Date.now() + HOLD_MS + 60_000);

    it('when the hold expires the PaymentIntent is cancelled and the payment EXPIRED', async () => {
      const ready = await readyToPay();

      expect(await checkout().sweepExpiredBookings(later())).toBe(1);

      expect(stripe.cancelled).toEqual([ready.intentId]);
      expect(await col('payments').findOne({})).toMatchObject({
        status: 'EXPIRED',
      });
      expect((await reservation(ready.id))!.status).toBe('EXPIRED');
      expect(
        await col('room_availabilities').countDocuments({ status: 'AVAILABLE' }),
      ).toBe(2);
    });

    it('a success that arrives after the hold ended, before the sweep, still confirms (rooms still held)', async () => {
      const ready = await readyToPay();
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(ready.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
      );
      stripe.setStatus(ready.intentId, 'succeeded');

      await deliver(ready.intentId);

      expect((await reservation(ready.id))!.status).toBe('CONFIRMED');
      expect(await col('refunds').countDocuments()).toBe(0);
    });

    it('a success after the reservation expired: full refund, audit entry, REFUND_ISSUED, still Expired', async () => {
      const ready = await readyToPay();
      // The payer's card went through just as the hold ended: cancelling is too late.
      stripe.setStatus(ready.intentId, 'succeeded');

      await checkout().sweepExpiredBookings(later());
      // Stripe's own webhook arrives afterwards: nothing is refunded twice.
      expect((await deliver(ready.intentId)).status).toBe(200);

      expect((await reservation(ready.id))!.status).toBe('EXPIRED');
      expect(stripe.refunds).toEqual([
        expect.objectContaining({
          paymentIntentId: ready.intentId,
          amountMinor: ready.total,
        }),
      ]);
      const refunds = await col('refunds').find({}).toArray();
      expect(refunds).toHaveLength(1);
      expect(refunds[0]).toMatchObject({
        amountMinor: ready.total,
        currency: 'USD',
        reason: 'LATE_PAYMENT_NO_INVENTORY',
        status: 'SUCCEEDED',
        appliedPolicy: null,
        bookingType: 'HOTEL',
        bookingId: new Types.ObjectId(ready.id),
      });
      expect(
        await col('audit_logs').findOne({ action: 'LATE_PAYMENT_AUTO_REFUND' }),
      ).toMatchObject({
        actorRole: 'SYSTEM',
        targetType: 'PAYMENT',
        targetId: new Types.ObjectId(ready.payment.paymentId),
      });
      expect(await notificationsOf('REFUND_ISSUED')).toHaveLength(1);
      expect(await notificationsOf('BOOKING_CONFIRMED')).toHaveLength(0);
      expect(
        await col('room_availabilities').countDocuments({ status: 'AVAILABLE' }),
      ).toBe(2);
    });

    it('a late success whose rooms were taken by someone else is refunded, never double-booked', async () => {
      const ready = await readyToPay();
      // The card went through just as the hold ended; the sweep has not run yet.
      stripe.setStatus(ready.intentId, 'succeeded');
      const past = new Date(Date.now() - 1000);
      await col('hotel_bookings').updateOne(
        { _id: new Types.ObjectId(ready.id) },
        { $set: { holdExpiresAt: past } },
      );
      await col('room_availabilities').updateMany(
        { bookingId: new Types.ObjectId(ready.id) },
        { $set: { heldUntil: past } },
      );
      // Someone else books the room: the ended hold is expired first (HTL-18), which cancels
      // the PaymentIntent, finds it already succeeded and refunds it.
      const res = await http()
        .post('/api/hotel-bookings')
        .set('Cookie', other)
        .send({
          hotelId: hotelId.toString(),
          checkInDate: CHECK_IN,
          checkOutDate: CHECK_OUT,
          rooms: [{ roomId: ready.roomIds[0].toString(), adults: 1 }],
        });
      expect(res.status).toBe(201);

      // Stripe's webhook arrives afterwards: no second refund, no confirmation.
      await deliver(ready.intentId);

      expect((await reservation(ready.id))!.status).toBe('EXPIRED');
      expect(stripe.refunds).toHaveLength(1);
      expect(await col('refunds').countDocuments()).toBe(1);
      expect(
        await col('room_availabilities').countDocuments({
          bookingId: new Types.ObjectId(res.body.id as string),
          status: 'HELD',
        }),
      ).toBe(2);
    });
  });
});
