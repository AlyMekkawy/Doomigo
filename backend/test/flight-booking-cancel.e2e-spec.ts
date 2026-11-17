// FLT-26: a traveler cancels their own Confirmed flight booking after viewing the refund:
//   GET  /api/flight-bookings/:id/cancellation  (the quote)
//   POST /api/flight-bookings/:id/cancel        ({ confirm: true, expectedRefundMinor })
// Bookings are held, paid (FakeStripe) and confirmed through the real routes and webhook; the
// airlines' policies are set through FLT-09's route before the seats are held (the booking
// snapshots them), so the refunds follow the real tiers.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { STRIPE_CLIENT } from '../src/modules/payments/stripe.provider';
import { cookieHeader } from './utils/cookies';
import { FakeStripe, TEST_WEBHOOK_SECRET } from './utils/fake-stripe';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(180_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;

interface Cabin {
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

describe('FLT-26 cancel your flight booking (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let traveler: string;
  let other: string;
  let moderator: string;
  let travelerId: Types.ObjectId;
  // Nile Air: 100% from 3 days before, 50% from 1 day before. Gulf Wings: no policy.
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
    http().get(`/api/flight-bookings/${id}/cancellation`).set('Cookie', cookie);
  const cancel = (id: string, body: object, cookie = traveler) =>
    http()
      .post(`/api/flight-bookings/${id}/cancel`)
      .set('Cookie', cookie)
      .send(body);
  const booking = (id: string) =>
    col('flight_bookings').findOne({ _id: new Types.ObjectId(id) });
  const flightDoc = (flightId: string) =>
    col('flights').findOne({ _id: new Types.ObjectId(flightId) });
  const cabinOf = async (flightId: string): Promise<Cabin> =>
    ((await flightDoc(flightId))!.cabins as Cabin[])[0];
  const refundsOf = (id: string) =>
    col('refunds')
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const notificationsOf = (type: string, bookingId: string) =>
    col('notifications')
      .find({ userId: travelerId, type, 'payload.bookingId': bookingId })
      .toArray();
  const invariantHolds = (cabin: Cabin) =>
    cabin.capacity ===
    cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount;

  // A Scheduled flight with one Economy cabin of 5 seats at 100.00 a seat.
  const insertFlight = async ({
    origin = 'CAI',
    destination = 'DXB',
    hoursAhead = 48,
    airline = refundable,
  } = {}) => {
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(Date.now() + hoursAhead * HOUR);
    const arrival = new Date(departure.getTime() + 4 * HOUR);
    const zone = { CAI: 'Africa/Cairo', DXB: 'Asia/Dubai' } as const;
    const departureLocal = utcToLocalDateTime(
      departure,
      zone[origin as keyof typeof zone],
    );
    await col('flights').insertOne({
      _id: flightId,
      airlineId: airline,
      flightNumber: `NL${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: origin,
      destinationAirportId: destination,
      departureLocal,
      arrivalLocal: utcToLocalDateTime(
        arrival,
        zone[destination as keyof typeof zone],
      ),
      departureLocalDate: departureLocal.slice(0, 10),
      departureUtc: departure,
      arrivalUtc: arrival,
      status: 'SCHEDULED',
      cabins: [
        {
          _id: cabinId,
          cabinClass: 'ECONOMY',
          capacity: 5,
          seatsAvailable: 5,
          heldCount: 0,
          confirmedCount: 0,
          priceMinor: 10000,
          fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });
    return { flightId: flightId.toString(), cabinId: cabinId.toString() };
  };
  type Leg = Awaited<ReturnType<typeof insertFlight>>;

  // Holds seats (Pending Payment) with the policies accepted, as the checkout does (PAY-02).
  const hold = async (outbound: Leg, inbound?: Leg, passengers = 2) => {
    const res = await http()
      .post('/api/flight-bookings')
      .set('Cookie', traveler)
      .send({
        tripType: inbound ? 'ROUND_TRIP' : 'ONE_WAY',
        segments: [
          { direction: 'OUTBOUND', ...outbound },
          ...(inbound ? [{ direction: 'RETURN', ...inbound }] : []),
        ],
        passengers: Array.from({ length: passengers }, (_, i) => ({
          fullName: `Traveler ${i + 1}`,
          dateOfBirth: '1990-05-17',
          documentNumber: `A123456${i}`,
          passengerType: 'ADULT',
        })),
      });
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    expect(
      (
        await http()
          .post(`/api/bookings/FLIGHT/${id}/accept-policies`)
          .set('Cookie', traveler)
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
  // Holds, pays and confirms through the webhook (FLT-23).
  const confirmed = async (outbound: Leg, inbound?: Leg, passengers = 2) => {
    const id = await hold(outbound, inbound, passengers);
    const started = await http()
      .post('/api/payments')
      .set('Cookie', traveler)
      .send({ bookingType: 'FLIGHT', bookingId: id });
    expect(started.status).toBe(201);
    const intentId = (await col('payments').findOne({
      _id: new Types.ObjectId(started.body.id as string),
    }))!.stripePaymentIntentId as string;
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
    return { id, intentId };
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
    await connection.model('Airport').create([
      {
        _id: 'CAI',
        name: 'Cairo',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'DXB',
        name: 'Dubai',
        cityId: 'dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
    ]);
    await col('airlines').insertMany([
      {
        _id: refundable,
        name: 'Nile Air',
        code: 'NL',
        isActive: true,
        baggagePolicy: null,
      },
      {
        _id: nonRefundable,
        name: 'Gulf Wings',
        code: 'GW',
        isActive: true,
        baggagePolicy: null,
      },
    ]);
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
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: refundable,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    moderator = await login('ops@nile.test');
    // FLT-09: Nile Air's tiers, set through the airline's route.
    const policy = await http()
      .put(`/api/airlines/${refundable.toString()}/cancellation-policy`)
      .set('Cookie', moderator)
      .send({
        cancellationTiers: [
          { daysBeforeDeparture: 3, refundPercent: 100 },
          { daysBeforeDeparture: 1, refundPercent: 50 },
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

  it("quotes the airline's tier on the whole amount; confirming cancels, returns the seats and refunds that amount through Stripe", async () => {
    // 48 h before departure: the 1-day tier, 50% of 200.00.
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id, intentId } = await confirmed(flight);
    const seats = await http()
      .get(`/api/flight-bookings/${id}/seats`)
      .set('Cookie', traveler);
    const passengerId = (seats.body.passengers as { id: string }[])[0].id;
    expect(
      (
        await http()
          .patch(`/api/flight-bookings/${id}/seat`)
          .set('Cookie', traveler)
          .send({ passengerId, direction: 'OUTBOUND', seat: '1A' })
      ).status,
    ).toBe(200);

    const viewed = await quote(id);
    expect(viewed.status).toBe(200);
    expect(viewed.body).toMatchObject({
      bookingId: id,
      cancellable: true,
      reason: null,
      paidMinor: 20000,
      currency: 'USD',
      refundMinor: 10000,
      refundPercent: 50,
      flatFeeMinor: 0,
      policy: {
        airlineId: refundable.toString(),
        airlineName: 'Nile Air',
        refundable: true,
        tiers: [
          { daysBeforeDeparture: 3, refundPercent: 100 },
          { daysBeforeDeparture: 1, refundPercent: 50 },
        ],
      },
    });
    expect(viewed.body.hoursBeforeDeparture).toBeGreaterThan(47);
    const refundCalls = stripe.refunds.create.mock.calls.length;

    const res = await cancel(id, {
      confirm: true,
      expectedRefundMinor: 10000,
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id,
      status: 'CANCELLED',
      cancelledBy: 'USER',
      cancelledAt: expect.any(String),
      refundDueMinor: 10000,
      refund: {
        amountMinor: 10000,
        status: 'PENDING',
        reason: 'USER_CANCELLATION',
      },
    });
    // PAY-03: one refund, with the tier it came from, sent to Stripe for this payment.
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 10000,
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
        expect.objectContaining({ payment_intent: intentId, amount: 10000 }),
        { idempotencyKey: `refund-${String(refunds[0]._id)}` },
      ],
    ]);
    // "its seats return to inventory", and the seat choice is released.
    const cabin = await cabinOf(flight.flightId);
    expect(cabin).toMatchObject({ confirmedCount: 0, seatsAvailable: 5 });
    expect(invariantHolds(cabin)).toBe(true);
    expect(
      await col('flight_seat_assignments').countDocuments({
        bookingId: new Types.ObjectId(id),
      }),
    ).toBe(0);
    // GEN-01: the cancellation and the refund, each once.
    const notice = await notificationsOf('BOOKING_CANCELLED', id);
    expect(notice).toHaveLength(1);
    expect(notice[0].message).toContain('100.00 USD');
    expect(await notificationsOf('REFUND_ISSUED', id)).toHaveLength(1);
    // The details show it; the quote now says why it can't be cancelled again.
    expect(
      (await http().get(`/api/flight-bookings/${id}`).set('Cookie', traveler))
        .body,
    ).toMatchObject({ status: 'CANCELLED', cancelledBy: 'USER' });
    expect((await quote(id)).body).toMatchObject({
      cancellable: false,
      reason: 'NOT_CONFIRMED',
    });
    // A re-sent payment success never refunds more.
    await deliver(
      stripe.event('payment_intent.succeeded', intentId, `evt_again_${id}`),
    );
    expect(await refundsOf(id)).toHaveLength(1);
  });

  it('cancels a round trip as a whole: both flights get their seats back, with the outbound tier on the whole amount', async () => {
    const outbound = await insertFlight({ hoursAhead: 100 });
    const inbound = await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      hoursAhead: 200,
    });
    const { id } = await confirmed(outbound, inbound, 1);
    expect((await quote(id)).body).toMatchObject({
      paidMinor: 20000,
      refundMinor: 20000,
      refundPercent: 100,
    });

    const res = await cancel(id, { confirm: true, expectedRefundMinor: 20000 });

    expect(res.status).toBe(200);
    for (const leg of [outbound, inbound]) {
      const cabin = await cabinOf(leg.flightId);
      expect(cabin).toMatchObject({ confirmedCount: 0, seatsAvailable: 5 });
      expect(invariantHolds(cabin)).toBe(true);
    }
    expect(await refundsOf(id)).toEqual([
      expect.objectContaining({ amountMinor: 20000 }),
    ]);
  });

  it('cancels with no refund under a non-refundable airline, and still tells the traveler', async () => {
    const flight = await insertFlight({ airline: nonRefundable });
    const { id } = await confirmed(flight);
    expect((await quote(id)).body).toMatchObject({
      cancellable: true,
      refundMinor: 0,
      policy: { airlineName: 'Gulf Wings', refundable: false, tiers: [] },
    });
    const refundCalls = stripe.refunds.create.mock.calls.length;

    const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: 'CANCELLED',
      refundDueMinor: 0,
      refund: null,
    });
    expect(await refundsOf(id)).toHaveLength(0);
    expect(stripe.refunds.create.mock.calls.length).toBe(refundCalls);
    expect(await cabinOf(flight.flightId)).toMatchObject({
      confirmedCount: 0,
      seatsAvailable: 5,
    });
    const notice = await notificationsOf('BOOKING_CANCELLED', id);
    expect(notice).toHaveLength(1);
    expect(notice[0].message).toContain('no refund is due');
    expect(await notificationsOf('REFUND_ISSUED', id)).toHaveLength(0);
  });

  it('refuses an amount the traveler did not see (409 REFUND_CHANGED with the new quote) and changes nothing', async () => {
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id } = await confirmed(flight);

    const res = await cancel(id, { confirm: true, expectedRefundMinor: 20000 });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'REFUND_CHANGED',
      details: { quote: { refundMinor: 10000, cancellable: true } },
    });
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
    expect(await refundsOf(id)).toHaveLength(0);
    expect(await cabinOf(flight.flightId)).toMatchObject({
      confirmedCount: 2,
    });
  });

  it("uses the flight's current departure: a schedule change moves the tier", async () => {
    // Booked 48 h ahead (50%); the airline moves the flight to 100 h ahead (100%).
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id } = await confirmed(flight);
    await col('flights').updateOne(
      { _id: new Types.ObjectId(flight.flightId) },
      { $set: { departureUtc: new Date(Date.now() + 100 * HOUR) } },
    );

    expect((await quote(id)).body).toMatchObject({
      refundMinor: 20000,
      refundPercent: 100,
    });
    expect(
      (await cancel(id, { confirm: true, expectedRefundMinor: 20000 })).status,
    ).toBe(200);
  });

  it('blocks a cancellation after departure (409 FLIGHT_DEPARTED)', async () => {
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id } = await confirmed(flight);
    await col('flights').updateOne(
      { _id: new Types.ObjectId(flight.flightId) },
      { $set: { departureUtc: new Date(Date.now() - HOUR) } },
    );

    expect((await quote(id)).body).toMatchObject({
      cancellable: false,
      reason: 'DEPARTED',
      refundMinor: 0,
    });
    const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('FLIGHT_DEPARTED');
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
  });

  it('refuses a booking whose flight the airline cancelled: it is refunded in full by FLT-06 instead', async () => {
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id } = await confirmed(flight);
    // The airline cancelled it; the sweep has not settled the booking yet.
    await col('flights').updateOne(
      { _id: new Types.ObjectId(flight.flightId) },
      { $set: { status: 'CANCELLED', cancelledAt: new Date() } },
    );

    expect((await quote(id)).body).toMatchObject({
      cancellable: false,
      reason: 'FLIGHT_CANCELLED',
    });
    const res = await cancel(id, { confirm: true, expectedRefundMinor: 0 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('FLIGHT_CANCELLED_BY_AIRLINE');
    expect(await refundsOf(id)).toHaveLength(0);
  });

  it('only cancels a Confirmed booking: Pending Payment and an already cancelled one get 409 (GEN-11)', async () => {
    const pending = await hold(await insertFlight());
    expect((await quote(pending)).body).toMatchObject({
      cancellable: false,
      reason: 'NOT_CONFIRMED',
    });
    const res = await cancel(pending, {
      confirm: true,
      expectedRefundMinor: 0,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INVALID_STATE_TRANSITION');

    const flight = await insertFlight({ airline: nonRefundable });
    const { id } = await confirmed(flight);
    expect(
      (await cancel(id, { confirm: true, expectedRefundMinor: 0 })).status,
    ).toBe(200);
    expect(
      (await cancel(id, { confirm: true, expectedRefundMinor: 0 })).body.code,
    ).toBe('INVALID_STATE_TRANSITION');
  });

  it('of two cancels at once, one succeeds and the other gets 409; one refund, one notification', async () => {
    const flight = await insertFlight({ hoursAhead: 48 });
    const { id } = await confirmed(flight);

    const results = await Promise.all([
      cancel(id, { confirm: true, expectedRefundMinor: 10000 }),
      cancel(id, { confirm: true, expectedRefundMinor: 10000 }),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await notificationsOf('BOOKING_CANCELLED', id)).toHaveLength(1);
    expect(await cabinOf(flight.flightId)).toMatchObject({
      confirmedCount: 0,
      seatsAvailable: 5,
    });
  });

  it('needs { confirm: true, expectedRefundMinor: whole number >= 0 } (400)', async () => {
    const flight = await insertFlight({ airline: nonRefundable });
    const { id } = await confirmed(flight);

    for (const body of [
      {},
      { confirm: true },
      { confirm: false, expectedRefundMinor: 0 },
      { confirm: 'true', expectedRefundMinor: 0 },
      { confirm: true, expectedRefundMinor: -1 },
      { confirm: true, expectedRefundMinor: 1.5 },
      { confirm: true, expectedRefundMinor: '0' },
      { confirm: true, expectedRefundMinor: 0, reason: 'x' },
    ]) {
      const res = await cancel(id, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
  });

  it("is the owner's only: guest 401, a moderator 403, someone else's or an unknown booking 404 (ACC-11)", async () => {
    const flight = await insertFlight({ airline: nonRefundable });
    const { id } = await confirmed(flight);
    const body = { confirm: true, expectedRefundMinor: 0 };

    expect(
      (await http().get(`/api/flight-bookings/${id}/cancellation`)).status,
    ).toBe(401);
    expect(
      (await http().post(`/api/flight-bookings/${id}/cancel`).send(body))
        .status,
    ).toBe(401);
    expect((await quote(id, moderator)).status).toBe(403);
    expect((await cancel(id, body, moderator)).status).toBe(403);
    expect((await quote(id, other)).status).toBe(404);
    expect((await cancel(id, body, other)).status).toBe(404);
    expect((await cancel(new Types.ObjectId().toString(), body)).status).toBe(
      404,
    );
    expect((await cancel('not-an-id', body)).status).toBe(404);
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
  });
});
