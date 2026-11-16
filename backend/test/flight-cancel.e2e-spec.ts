// FLT-06: POST /api/flights/:id/cancel. The airline's moderator cancels a Scheduled flight: it
// leaves search, its Confirmed bookings are cancelled with a 100% refund through Stripe (PAY-03),
// its Pending Payment bookings expire with their holds released, and passengers are notified.
// Bookings are made and paid through the real routes and the Stripe webhook; Stripe is the
// in-memory FakeStripe.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FlightCheckoutService } from '../src/modules/flight-bookings/flight-checkout.service';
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

describe('POST /api/flights/:id/cancel (e2e, FLT-06)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let traveler: string;
  let travelerId: Types.ObjectId;
  let moderator: string;
  let otherModerator: string;
  const airlineId = new Types.ObjectId();
  const otherAirlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const cancel = (
    id: string,
    body: object = { confirm: true },
    cookie = moderator,
  ) =>
    http().post(`/api/flights/${id}/cancel`).set('Cookie', cookie).send(body);
  const booking = (id: string) =>
    col('flight_bookings').findOne({ _id: new Types.ObjectId(id) });
  const cabinOf = async (flightId: string): Promise<Cabin> =>
    (
      (await col('flights').findOne({ _id: new Types.ObjectId(flightId) }))!
        .cabins as Cabin[]
    )[0];
  const notificationsOf = (type: string, bookingId: string) =>
    col('notifications')
      .find({ userId: travelerId, type, 'payload.bookingId': bookingId })
      .toArray();

  // A Scheduled flight of `airline` with one Economy cabin of 5 seats.
  const insertFlight = async ({
    origin = 'CAI',
    destination = 'DXB',
    hoursAhead = 48,
    airline = airlineId,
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
    return {
      flightId: flightId.toString(),
      cabinId: cabinId.toString(),
      departureDate: departureLocal.slice(0, 10),
    };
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
          {
            direction: 'OUTBOUND',
            flightId: outbound.flightId,
            cabinId: outbound.cabinId,
          },
          ...(inbound
            ? [
                {
                  direction: 'RETURN',
                  flightId: inbound.flightId,
                  cabinId: inbound.cabinId,
                },
              ]
            : []),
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
  // Starts the payment; returns its PaymentIntent (not charged yet).
  const startPayment = async (id: string) => {
    const started = await http()
      .post('/api/payments')
      .set('Cookie', traveler)
      .send({ bookingType: 'FLIGHT', bookingId: id });
    expect(started.status).toBe(201);
    return (await col('payments').findOne({
      _id: new Types.ObjectId(started.body.id as string),
    }))!.stripePaymentIntentId as string;
  };
  // Holds, pays and confirms through the webhook (FLT-23).
  const confirmed = async (outbound: Leg, inbound?: Leg, passengers = 2) => {
    const id = await hold(outbound, inbound, passengers);
    const intentId = await startPayment(id);
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
    return { id, intentId };
  };
  const refundsOf = (id: string) =>
    col('refunds')
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const invariantHolds = (cabin: Cabin) =>
    cabin.capacity ===
    cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount;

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
        _id: airlineId,
        name: 'Nile Air',
        code: 'NL',
        isActive: true,
        baggagePolicy: null,
      },
      {
        _id: otherAirlineId,
        name: 'Gulf Wings',
        code: 'GW',
        isActive: true,
        baggagePolicy: null,
      },
    ]);
    const assignment = (providerId: Types.ObjectId) => ({
      providerType: 'AIRLINE',
      providerId,
      assignedAt: new Date(),
      assignedBy: new Types.ObjectId(),
    });
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'ops@nile.test',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: assignment(airlineId),
    });
    await insertUser(connection, {
      email: 'ops@gulf.test',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: assignment(otherAirlineId),
    });
    traveler = await login('traveler@example.com');
    moderator = await login('ops@nile.test');
    otherModerator = await login('ops@gulf.test');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('cancels the flight: hidden from search, unbookable, shown as CANCELLED with the reason stored', async () => {
    const flight = await insertFlight();
    const search = () =>
      http().get('/api/flights/search').query({
        originAirportId: 'CAI',
        destinationAirportId: 'DXB',
        departureDate: flight.departureDate,
        adults: 1,
      });
    const listed = (res: request.Response) =>
      (res.body.items as { id: string }[]).map((item) => item.id);
    expect(listed(await search())).toContain(flight.flightId);

    const res = await cancel(flight.flightId, {
      confirm: true,
      reason: '  Aircraft unavailable  ',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      flight: { id: flight.flightId, status: 'CANCELLED' },
      cancelledBookings: 0,
      expiredBookings: 0,
    });
    expect(
      await col('flights').findOne({
        _id: new Types.ObjectId(flight.flightId),
      }),
    ).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Aircraft unavailable',
      cancelledAt: expect.any(Date),
    });
    expect(listed(await search())).not.toContain(flight.flightId);
    expect(
      (await http().get(`/api/flights/${flight.flightId}`)).body.status,
    ).toBe('CANCELLED');
    const book = await http()
      .post('/api/flight-bookings')
      .set('Cookie', traveler)
      .send({
        tripType: 'ONE_WAY',
        segments: [
          { direction: 'OUTBOUND', ...flight, departureDate: undefined },
        ],
        passengers: [
          {
            fullName: 'Late Comer',
            dateOfBirth: '1990-05-17',
            documentNumber: 'B1234567',
            passengerType: 'ADULT',
          },
        ],
      });
    expect(book.status).toBe(409);
  });

  it('cancels a Confirmed booking with a 100% refund sent to Stripe, frees its seats and seat choices, and notifies the passenger', async () => {
    const flight = await insertFlight();
    const { id, intentId } = await confirmed(flight);
    const view = await http()
      .get(`/api/flight-bookings/${id}/seats`)
      .set('Cookie', traveler);
    const passengerId = (view.body.passengers as { id: string }[])[0].id;
    expect(
      (
        await http()
          .patch(`/api/flight-bookings/${id}/seat`)
          .set('Cookie', traveler)
          .send({ passengerId, direction: 'OUTBOUND', seat: '1A' })
      ).status,
    ).toBe(200);
    const refundCalls = stripe.refunds.create.mock.calls.length;

    const res = await cancel(flight.flightId, {
      confirm: true,
      reason: 'Crew shortage',
    });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      cancelledBookings: 1,
      expiredBookings: 0,
    });
    expect(await booking(id)).toMatchObject({
      status: 'CANCELLED',
      cancelledBy: 'AIRLINE',
      cancellationReason: 'Crew shortage',
      refundDueMinor: 20000,
      cancelledAt: expect.any(Date),
    });
    // PAY-03: one refund of everything paid, sent to Stripe for this payment.
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 20000,
      currency: 'USD',
      reason: 'PROVIDER_CANCELLATION',
      appliedPolicy: null,
      status: 'PENDING',
      stripeRefundId: expect.stringMatching(/^re_fake_/),
    });
    expect(stripe.refunds.create.mock.calls.slice(refundCalls)).toEqual([
      [
        expect.objectContaining({ payment_intent: intentId, amount: 20000 }),
        { idempotencyKey: `refund-${String(refunds[0]._id)}` },
      ],
    ]);
    // The seats go back (capacity = available + held + confirmed), and the seat choice is gone.
    const cabin = await cabinOf(flight.flightId);
    expect(cabin).toMatchObject({
      confirmedCount: 0,
      heldCount: 0,
      seatsAvailable: 5,
    });
    expect(invariantHolds(cabin)).toBe(true);
    expect(
      await col('flight_seat_assignments').countDocuments({
        bookingId: new Types.ObjectId(id),
      }),
    ).toBe(0);
    // GEN-01: the cancellation (with the reason) and the refund.
    const cancelledNotice = await notificationsOf('FLIGHT_CANCELLED', id);
    expect(cancelledNotice).toHaveLength(1);
    expect(cancelledNotice[0]).toMatchObject({
      title: 'Flight cancelled',
      message: expect.stringContaining('Crew shortage'),
      payload: {
        bookingType: 'FLIGHT',
        bookingId: id,
        flightId: flight.flightId,
      },
    });
    expect(cancelledNotice[0].message).toContain('200.00 USD');
    expect(await notificationsOf('REFUND_ISSUED', id)).toHaveLength(1);
    // PAY-03: the booking details show the refund and its status.
    const details = await http()
      .get(`/api/flight-bookings/${id}`)
      .set('Cookie', traveler);
    expect(details.body).toMatchObject({
      status: 'CANCELLED',
      refund: {
        amountMinor: 20000,
        status: 'PENDING',
        reason: 'PROVIDER_CANCELLATION',
      },
    });

    // A re-sent success for the cancelled booking refunds nothing more.
    await deliver(
      stripe.event('payment_intent.succeeded', intentId, `evt_again_${id}`),
    );
    expect(await refundsOf(id)).toHaveLength(1);
  });

  it('expires a Pending Payment booking (GEN-11), releases its holds, cancels its PaymentIntent and notifies; a later charge is refunded in full', async () => {
    const flight = await insertFlight();
    const id = await hold(flight);
    const intentId = await startPayment(id);
    expect(await cabinOf(flight.flightId)).toMatchObject({ heldCount: 2 });

    const res = await cancel(flight.flightId);

    expect(res.body).toMatchObject({
      cancelledBookings: 0,
      expiredBookings: 1,
    });
    expect(await booking(id)).toMatchObject({ status: 'EXPIRED' });
    const cabin = await cabinOf(flight.flightId);
    expect(cabin).toMatchObject({ heldCount: 0, seatsAvailable: 5 });
    expect(invariantHolds(cabin)).toBe(true);
    expect(stripe.intents.get(intentId)!.status).toBe('canceled');
    const notice = await notificationsOf('FLIGHT_CANCELLED', id);
    expect(notice).toHaveLength(1);
    expect(notice[0].message).toContain('unpaid booking was released');
    expect(await notificationsOf('BOOKING_EXPIRED', id)).toHaveLength(0);
    expect(await refundsOf(id)).toHaveLength(0);

    // Stripe had charged it anyway (just before the cancel landed): never confirmed, refunded.
    stripe.intents.get(intentId)!.status = 'requires_payment_method';
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect(await booking(id)).toMatchObject({ status: 'EXPIRED' });
    expect(await refundsOf(id)).toEqual([
      expect.objectContaining({
        amountMinor: 20000,
        reason: 'LATE_PAYMENT_NO_INVENTORY',
      }),
    ]);
  });

  it('cancels a round trip as a whole: the other flight gets its seats back and stays Scheduled', async () => {
    const outbound = await insertFlight();
    const inbound = await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      hoursAhead: 96,
    });
    const { id } = await confirmed(outbound, inbound, 1);
    expect(await cabinOf(inbound.flightId)).toMatchObject({
      confirmedCount: 1,
      seatsAvailable: 4,
    });

    const res = await cancel(outbound.flightId);

    expect(res.body).toMatchObject({ cancelledBookings: 1 });
    expect(await booking(id)).toMatchObject({
      status: 'CANCELLED',
      refundDueMinor: 20000,
    });
    for (const leg of [outbound, inbound]) {
      const cabin = await cabinOf(leg.flightId);
      expect(cabin).toMatchObject({ confirmedCount: 0, seatsAvailable: 5 });
      expect(invariantHolds(cabin)).toBe(true);
    }
    expect(
      await col('flights').findOne({
        _id: new Types.ObjectId(inbound.flightId),
      }),
    ).toMatchObject({ status: 'SCHEDULED' });
    expect(await refundsOf(id)).toEqual([
      expect.objectContaining({ amountMinor: 20000 }),
    ]);
  });

  it('settles every booking on the flight, and only those', async () => {
    const flight = await insertFlight();
    const elsewhere = await insertFlight();
    const first = await confirmed(flight, undefined, 1);
    const second = await confirmed(flight, undefined, 1);
    const pending = await hold(flight, undefined, 1);
    const untouched = await confirmed(elsewhere, undefined, 1);

    const res = await cancel(flight.flightId);

    expect(res.body).toMatchObject({
      cancelledBookings: 2,
      expiredBookings: 1,
    });
    for (const id of [first.id, second.id]) {
      expect(await booking(id)).toMatchObject({ status: 'CANCELLED' });
      expect(await refundsOf(id)).toHaveLength(1);
    }
    expect(await booking(pending)).toMatchObject({ status: 'EXPIRED' });
    expect(await booking(untouched.id)).toMatchObject({ status: 'CONFIRMED' });
    expect(await refundsOf(untouched.id)).toHaveLength(0);
  });

  it('of two cancels at once, one succeeds and the other gets 409; each booking is refunded once', async () => {
    const flight = await insertFlight();
    const { id } = await confirmed(flight);

    const results = await Promise.all([
      cancel(flight.flightId),
      cancel(flight.flightId),
    ]);

    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 409,
    ]);
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await notificationsOf('FLIGHT_CANCELLED', id)).toHaveLength(1);
  });

  it('finishes an interrupted cancellation on the sweep', async () => {
    const flight = await insertFlight();
    const { id } = await confirmed(flight);
    const pending = await hold(flight, undefined, 1);
    // The flight was cancelled, but the process stopped before any booking was settled.
    await col('flights').updateOne(
      { _id: new Types.ObjectId(flight.flightId) },
      {
        $set: {
          status: 'CANCELLED',
          cancelledAt: new Date(),
          cancellationReason: 'Weather',
        },
      },
    );

    await testApp.app.get(FlightCheckoutService).runScheduledSweep();

    expect(await booking(id)).toMatchObject({
      status: 'CANCELLED',
      cancellationReason: 'Weather',
    });
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await booking(pending)).toMatchObject({ status: 'EXPIRED' });
    // Running it again changes nothing.
    await testApp.app.get(FlightCheckoutService).runScheduledSweep();
    expect(await refundsOf(id)).toHaveLength(1);
    expect(await notificationsOf('FLIGHT_CANCELLED', id)).toHaveLength(1);
  });

  it('only cancels a Scheduled flight that has not departed (409)', async () => {
    const flight = await insertFlight();
    expect((await cancel(flight.flightId)).status).toBe(200);
    const again = await cancel(flight.flightId);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('INVALID_STATE_TRANSITION');

    const departed = await insertFlight();
    await col('flights').updateOne(
      { _id: new Types.ObjectId(departed.flightId) },
      { $set: { departureUtc: new Date(Date.now() - HOUR) } },
    );
    const late = await cancel(departed.flightId);
    expect(late.status).toBe(409);
    expect(late.body.message).toMatch(/departed/);
    expect(
      await col('flights').findOne({
        _id: new Types.ObjectId(departed.flightId),
      }),
    ).toMatchObject({ status: 'DEPARTED' });
  });

  it('needs { confirm: true } and a reason of at most 500 characters; unknown fields are rejected (400)', async () => {
    const flight = await insertFlight();
    for (const body of [
      {},
      { confirm: false },
      { confirm: 'true' },
      { confirm: true, reason: 'x'.repeat(501) },
      { confirm: true, reason: 42 },
      { confirm: true, flightNumber: 'NL1' },
    ]) {
      const res = await cancel(flight.flightId, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
    expect(
      await col('flights').findOne({
        _id: new Types.ObjectId(flight.flightId),
      }),
    ).toMatchObject({ status: 'SCHEDULED' });
  });

  it("is only for the flight's own airline moderator: guest 401, traveler or another airline 403, unknown 404", async () => {
    const flight = await insertFlight();

    expect(
      (
        await http()
          .post(`/api/flights/${flight.flightId}/cancel`)
          .send({ confirm: true })
      ).status,
    ).toBe(401);
    expect(
      (await cancel(flight.flightId, { confirm: true }, traveler)).status,
    ).toBe(403);
    expect(
      (await cancel(flight.flightId, { confirm: true }, otherModerator)).status,
    ).toBe(403);
    expect((await cancel(new Types.ObjectId().toString())).status).toBe(404);
    expect((await cancel('not-an-id')).status).toBe(404);
    expect(
      await col('flights').findOne({
        _id: new Types.ObjectId(flight.flightId),
      }),
    ).toMatchObject({ status: 'SCHEDULED' });
  });
});
