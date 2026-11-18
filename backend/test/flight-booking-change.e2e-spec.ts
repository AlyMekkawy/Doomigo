// FLT-27: a traveler changes one flight of their Confirmed booking to another date or flight on
// the same route and cabin, paying a higher fare via Stripe or getting a lower fare refunded:
//   GET   /api/flight-bookings/:id/change-flight?direction=&flightId=  (the quote)
//   PATCH /api/flight-bookings/:id/change-flight                       (the change)
//   POST  /api/payments { bookingType: FLIGHT_CHANGE, bookingId }      (a higher fare)
// Bookings are held, paid (FakeStripe) and confirmed through the real routes and webhook. FLT-28:
// the replaced flight's seat choices are deleted with the change; the other flight's stay.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FlightChangeHolds } from '../src/modules/flight-bookings/flight-change-holds.service';
import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { STRIPE_CLIENT } from '../src/modules/payments/stripe.provider';
import { cookieHeader } from './utils/cookies';
import { FakeStripe, TEST_WEBHOOK_SECRET } from './utils/fake-stripe';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(240_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;

interface Cabin {
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

describe('FLT-27 change your flight booking (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let stripe: FakeStripe;
  let traveler: string;
  let other: string;
  let moderator: string;
  let travelerId: Types.ObjectId;
  // Nile Air: 100% refund from 3 days before; extra bags 20.00, at most 2. Gulf Wings: no policies.
  const nile = new Types.ObjectId();
  const gulf = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const col = (name: string) => connection.collection(name);
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const quote = (
    id: string,
    direction: string,
    flightId: string,
    cookie = traveler,
  ) =>
    http()
      .get(`/api/flight-bookings/${id}/change-flight`)
      .query({ direction, flightId })
      .set('Cookie', cookie);
  const change = (id: string, body: object, cookie = traveler) =>
    http()
      .patch(`/api/flight-bookings/${id}/change-flight`)
      .set('Cookie', cookie)
      .send(body);
  const booking = (id: string) =>
    col('flight_bookings').findOne({ _id: new Types.ObjectId(id) });
  const changesOf = (id: string) =>
    col('flight_booking_changes')
      .find({ bookingId: new Types.ObjectId(id) })
      .sort({ createdAt: 1 })
      .toArray();
  const cabinOf = async (flightId: string): Promise<Cabin> =>
    (
      (await col('flights').findOne({ _id: new Types.ObjectId(flightId) }))!
        .cabins as Cabin[]
    )[0];
  const refundsOf = (id: string) =>
    col('refunds')
      .find({ bookingId: new Types.ObjectId(id) })
      .sort({ createdAt: 1 })
      .toArray();
  const seatsOf = (id: string) =>
    col('flight_seat_assignments')
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const invariantHolds = (cabin: Cabin) =>
    cabin.capacity ===
    cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount;
  const stripeRefundedOn = (intentId: string) =>
    [...stripe.refundsById.values()]
      .filter((each) => each.payment_intent === intentId)
      .reduce((sum, each) => sum + each.amount, 0);

  // A Scheduled Economy flight of `capacity` seats at `fare` a seat.
  const insertFlight = async ({
    origin = 'CAI',
    destination = 'DXB',
    hoursAhead = 5 * 24,
    airline = nile,
    fare = 10000,
    capacity = 5,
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
          capacity,
          seatsAvailable: capacity,
          heldCount: 0,
          confirmedCount: 0,
          priceMinor: fare,
          fares: {
            adultMinor: fare,
            childMinor: fare,
            infantMinor: Math.floor(fare / 10),
          },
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

  const deliver = (delivery: { payload: string; signature: string }) =>
    http()
      .post('/api/payments/webhook')
      .set('Content-Type', 'application/json')
      .set('Stripe-Signature', delivery.signature)
      .send(delivery.payload);
  const intentOf = async (paymentId: string) =>
    (await col('payments').findOne({ _id: new Types.ObjectId(paymentId) }))!
      .stripePaymentIntentId as string;

  // Holds (policies accepted, PAY-02), pays and confirms through the webhook (FLT-23). Two adults.
  const confirmed = async (
    outbound: Leg,
    inbound?: Leg,
    extraBags: object[] = [],
  ) => {
    const held = await http()
      .post('/api/flight-bookings')
      .set('Cookie', traveler)
      .send({
        tripType: inbound ? 'ROUND_TRIP' : 'ONE_WAY',
        segments: [
          { direction: 'OUTBOUND', ...outbound },
          ...(inbound ? [{ direction: 'RETURN', ...inbound }] : []),
        ],
        passengers: [1, 2].map((i) => ({
          fullName: `Traveler ${i}`,
          dateOfBirth: '1990-05-17',
          documentNumber: `A123456${i}`,
          passengerType: 'ADULT',
          ...(i === 1 && extraBags.length > 0 && { extraBags }),
        })),
      });
    expect(held.status).toBe(201);
    const id = held.body.id as string;
    expect(
      (
        await http()
          .post(`/api/bookings/FLIGHT/${id}/accept-policies`)
          .set('Cookie', traveler)
          .send({ accepted: true })
      ).status,
    ).toBe(200);
    const started = await http()
      .post('/api/payments')
      .set('Cookie', traveler)
      .send({ bookingType: 'FLIGHT', bookingId: id });
    expect(started.status).toBe(201);
    const intentId = await intentOf(started.body.id as string);
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect(await booking(id)).toMatchObject({ status: 'CONFIRMED' });
    return { id, intentId };
  };
  const chooseSeat = async (id: string, direction: string, seat: string) => {
    const seats = await http()
      .get(`/api/flight-bookings/${id}/seats`)
      .set('Cookie', traveler);
    const passengerId = (seats.body.passengers as { id: string }[])[0].id;
    expect(
      (
        await http()
          .patch(`/api/flight-bookings/${id}/seat`)
          .set('Cookie', traveler)
          .send({ passengerId, direction, seat })
      ).status,
    ).toBe(200);
  };
  // Pays a change's difference (PAY-01 with bookingType FLIGHT_CHANGE) up to Stripe's success.
  const payChange = async (changeId: string) => {
    const started = await http()
      .post('/api/payments')
      .set('Cookie', traveler)
      .send({ bookingType: 'FLIGHT_CHANGE', bookingId: changeId });
    expect(started.status).toBe(201);
    return { payment: started.body, intentId: await intentOf(started.body.id) };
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
      { _id: nile, name: 'Nile Air', code: 'NL', isActive: true },
      { _id: gulf, name: 'Gulf Wings', code: 'GW', isActive: true },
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
        providerId: nile,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    moderator = await login('ops@nile.test');
    // FLT-08 / FLT-09: Nile Air's policies, through the airline's routes (snapshotted by bookings).
    expect(
      (
        await http()
          .put(`/api/airlines/${nile.toString()}/cancellation-policy`)
          .set('Cookie', moderator)
          .send({
            cancellationTiers: [{ daysBeforeDeparture: 3, refundPercent: 100 }],
          })
      ).status,
    ).toBe(200);
    expect(
      (
        await http()
          .put(`/api/airlines/${nile.toString()}/baggage-policy`)
          .set('Cookie', moderator)
          .send({ extraBagPriceMinor: 2000, maxExtraBagsPerPassenger: 2 })
      ).status,
    ).toBe(200);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('a lower fare is applied at once: the seats move, the old seat is freed, the difference is refunded; a later cancellation refunds the rest of the same payment', async () => {
    const old = await insertFlight({ fare: 10000 });
    const cheaper = await insertFlight({ fare: 8000, hoursAhead: 6 * 24 });
    const { id, intentId } = await confirmed(old);
    await chooseSeat(id, 'OUTBOUND', '1A');

    const viewed = await quote(id, 'OUTBOUND', cheaper.flightId);
    expect(viewed.status).toBe(200);
    expect(viewed.body).toMatchObject({
      bookingId: id,
      direction: 'OUTBOUND',
      from: { flight: { id: old.flightId }, cabin: { cabinClass: 'ECONOMY' } },
      to: {
        flight: { id: cheaper.flightId, originAirportId: 'CAI' },
        cabin: { id: cheaper.cabinId },
        seatsAvailable: 5,
      },
      oldLegMinor: 20000,
      newLegMinor: 16000,
      differenceMinor: -4000,
      newTotalMinor: 16000,
      currency: 'USD',
      airlineChanged: false,
      policies: null,
      pendingChange: null,
    });

    const res = await change(id, {
      direction: 'OUTBOUND',
      flightId: cheaper.flightId,
      expectedDifferenceMinor: -4000,
    });

    expect(res.status).toBe(200);
    expect(res.body.change).toMatchObject({
      status: 'APPLIED',
      direction: 'OUTBOUND',
      flight: { flight: { id: cheaper.flightId } },
      differenceMinor: -4000,
      amountDueMinor: 0,
      refundMinor: 4000,
      holdExpiresAt: null,
    });
    expect(res.body.booking).toMatchObject({
      id,
      status: 'CONFIRMED',
      segments: [{ flight: { id: cheaper.flightId } }],
      price: { totalMinor: 16000 },
      pendingChange: null,
      refunds: [{ amountMinor: 4000, reason: 'FLIGHT_CHANGE' }],
    });
    // Same reference and tickets: the booking is the same, only its flight changed.
    const after = await booking(id);
    expect(after!.bookingReference).toMatch(/^[A-Z0-9]{6}$/);
    expect(after!.priceSnapshot.totalMinor).toBe(16000);
    // §4.2: the old flight's seats are back on sale, the new flight's are booked.
    const oldCabin = await cabinOf(old.flightId);
    const newCabin = await cabinOf(cheaper.flightId);
    expect(oldCabin).toMatchObject({ confirmedCount: 0, seatsAvailable: 5 });
    expect(newCabin).toMatchObject({
      confirmedCount: 2,
      heldCount: 0,
      seatsAvailable: 3,
    });
    expect(invariantHolds(oldCabin) && invariantHolds(newCabin)).toBe(true);
    // FLT-28: the seat on the replaced flight is freed in the same transaction.
    expect(await seatsOf(id)).toHaveLength(0);
    // PAY-03: the lower fare, refunded from the booking's payment through Stripe.
    const refunds = await refundsOf(id);
    expect(refunds).toHaveLength(1);
    expect(refunds[0]).toMatchObject({
      amountMinor: 4000,
      reason: 'FLIGHT_CHANGE',
      bookingType: 'FLIGHT',
      changeId: (await changesOf(id))[0]._id,
    });
    expect(stripeRefundedOn(intentId)).toBe(4000);
    expect(
      await col('notifications').countDocuments({
        userId: travelerId,
        type: 'BOOKING_CHANGED',
        'payload.bookingId': id,
      }),
    ).toBe(1);

    // FLT-26 afterwards: 100% of what is left paid (160.00), from the same payment: a second
    // refund of it (no duplicate-key error), and Stripe never refunds more than it charged.
    const cancelQuote = await http()
      .get(`/api/flight-bookings/${id}/cancellation`)
      .set('Cookie', traveler);
    expect(cancelQuote.body).toMatchObject({
      paidMinor: 16000,
      refundMinor: 16000,
    });
    const cancelled = await http()
      .post(`/api/flight-bookings/${id}/cancel`)
      .set('Cookie', traveler)
      .send({ confirm: true, expectedRefundMinor: 16000 });
    expect(cancelled.status).toBe(200);
    expect(await refundsOf(id)).toHaveLength(2);
    expect(stripeRefundedOn(intentId)).toBe(20000);
    expect(cancelled.body.refunds).toHaveLength(2);
  });

  it('a higher fare holds the new seats until the difference is paid; the verified payment applies the change once; a cancellation then refunds both payments', async () => {
    const out = await insertFlight({ hoursAhead: 5 * 24 });
    const ret = await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      hoursAhead: 8 * 24,
    });
    const later = await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      hoursAhead: 9 * 24,
      fare: 13000,
    });
    const { id, intentId } = await confirmed(out, ret);
    await chooseSeat(id, 'OUTBOUND', '1A');
    await chooseSeat(id, 'RETURN', '1B');

    const res = await change(id, {
      direction: 'RETURN',
      flightId: later.flightId,
      expectedDifferenceMinor: 6000,
    });

    expect(res.status).toBe(200);
    const changeId = res.body.change.id as string;
    expect(res.body.change).toMatchObject({
      status: 'PENDING_PAYMENT',
      differenceMinor: 6000,
      amountDueMinor: 6000,
      refundMinor: 0,
      holdExpiresAt: expect.any(String),
    });
    // Nothing changed on the booking yet; the new seats are only held.
    expect(res.body.booking).toMatchObject({
      segments: [
        { flight: { id: out.flightId } },
        { flight: { id: ret.flightId } },
      ],
      price: { totalMinor: 40000 },
      pendingChange: { id: changeId, amountDueMinor: 6000 },
    });
    expect(await cabinOf(later.flightId)).toMatchObject({
      heldCount: 2,
      confirmedCount: 0,
    });
    expect(await seatsOf(id)).toHaveLength(2);

    // PAY-01: the difference, never the booking's total.
    const { payment, intentId: changeIntent } = await payChange(changeId);
    expect(payment).toMatchObject({
      bookingType: 'FLIGHT_CHANGE',
      bookingId: changeId,
      amountMinor: 6000,
    });
    stripe.succeed(changeIntent);
    const success = stripe.event('payment_intent.succeeded', changeIntent);
    expect((await deliver(success)).status).toBe(200);

    const after = await booking(id);
    expect(after!.status).toBe('CONFIRMED');
    expect(after!.segments[1].flightId.toString()).toBe(later.flightId);
    expect(after!.segments[0].flightId.toString()).toBe(out.flightId);
    expect(after!.priceSnapshot.totalMinor).toBe(46000);
    expect((await changesOf(id))[0]).toMatchObject({
      status: 'APPLIED',
      paymentStatus: 'SUCCEEDED',
    });
    expect(await cabinOf(ret.flightId)).toMatchObject({
      confirmedCount: 0,
      seatsAvailable: 5,
    });
    expect(await cabinOf(later.flightId)).toMatchObject({
      heldCount: 0,
      confirmedCount: 2,
      seatsAvailable: 3,
    });
    // FLT-28: only the replaced (return) flight's seat is freed.
    const seats = await seatsOf(id);
    expect(seats).toHaveLength(1);
    expect(seats[0].flightId.toString()).toBe(out.flightId);
    const status = await http()
      .get(`/api/payments/${payment.id as string}`)
      .set('Cookie', traveler);
    expect(status.body.booking).toMatchObject({
      status: 'CONFIRMED',
      bookingReference: after!.bookingReference,
    });

    // The same success again (webhooks repeat): applied once, nothing refunded.
    expect(
      (
        await deliver(
          stripe.event('payment_intent.succeeded', changeIntent, 'evt_again'),
        )
      ).status,
    ).toBe(200);
    expect(await cabinOf(later.flightId)).toMatchObject({ confirmedCount: 2 });
    expect(await refundsOf(id)).toHaveLength(0);

    // FLT-26: 100% of 460.00, taken from both payments: 60.00 from the change's, 400.00 from
    // the booking's.
    const cancelled = await http()
      .post(`/api/flight-bookings/${id}/cancel`)
      .set('Cookie', traveler)
      .send({ confirm: true, expectedRefundMinor: 46000 });
    expect(cancelled.status).toBe(200);
    const refunds = await refundsOf(id);
    expect(
      refunds.map((each) => each.amountMinor as number).sort((a, b) => a - b),
    ).toEqual([6000, 40000]);
    expect(stripeRefundedOn(changeIntent)).toBe(6000);
    expect(stripeRefundedOn(intentId)).toBe(40000);
    expect(await cabinOf(later.flightId)).toMatchObject({
      confirmedCount: 0,
      seatsAvailable: 5,
    });
  });

  it('an unpaid change expires with its hold: the seats are released and the booking is unchanged; a payment arriving afterwards is refunded in full', async () => {
    const old = await insertFlight();
    const dearer = await insertFlight({ fare: 12000, hoursAhead: 6 * 24 });
    const { id } = await confirmed(old);
    const res = await change(id, {
      direction: 'OUTBOUND',
      flightId: dearer.flightId,
      expectedDifferenceMinor: 4000,
    });
    const changeId = res.body.change.id as string;
    const { intentId } = await payChange(changeId);

    await col('flight_booking_changes').updateOne(
      { _id: new Types.ObjectId(changeId) },
      { $set: { holdExpiresAt: new Date(Date.now() - 1000) } },
    );
    expect(await testApp.app.get(FlightChangeHolds).expireDue()).toBe(1);

    expect((await changesOf(id))[0]).toMatchObject({ status: 'EXPIRED' });
    expect(await cabinOf(dearer.flightId)).toMatchObject({
      heldCount: 0,
      seatsAvailable: 5,
    });
    expect(await booking(id)).toMatchObject({
      status: 'CONFIRMED',
      priceSnapshot: expect.objectContaining({ totalMinor: 20000 }),
    });
    expect((await booking(id))!.segments[0].flightId.toString()).toBe(
      old.flightId,
    );
    // PAY-01: "when the hold expires the PaymentIntent is cancelled".
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(intentId);
    const view = await http()
      .get(`/api/flight-bookings/${id}`)
      .set('Cookie', traveler);
    expect(view.body.pendingChange).toBeNull();

    // A charge Stripe still reports after that is never applied; it is refunded in full.
    stripe.succeed(intentId);
    await deliver(stripe.event('payment_intent.succeeded', intentId));
    expect((await booking(id))!.segments[0].flightId.toString()).toBe(
      old.flightId,
    );
    const late = await col('refunds').findOne({
      bookingType: 'FLIGHT_CHANGE',
      bookingId: new Types.ObjectId(changeId),
    });
    expect(late).toMatchObject({
      amountMinor: 4000,
      reason: 'LATE_PAYMENT_NO_INVENTORY',
    });
    expect(
      (
        await http()
          .post('/api/payments')
          .set('Cookie', traveler)
          .send({ bookingType: 'FLIGHT_CHANGE', bookingId: changeId })
      ).body.code,
    ).toBe('HOLD_EXPIRED');
  });

  it('a new change replaces one still waiting for payment, releasing its hold', async () => {
    const old = await insertFlight();
    const first = await insertFlight({ fare: 12000, hoursAhead: 6 * 24 });
    const second = await insertFlight({ fare: 11000, hoursAhead: 7 * 24 });
    const { id } = await confirmed(old);
    await change(id, {
      direction: 'OUTBOUND',
      flightId: first.flightId,
      expectedDifferenceMinor: 4000,
    });

    const viewed = await quote(id, 'OUTBOUND', second.flightId);
    expect(viewed.body.pendingChange).toMatchObject({ amountDueMinor: 4000 });
    const res = await change(id, {
      direction: 'OUTBOUND',
      flightId: second.flightId,
      expectedDifferenceMinor: 2000,
    });

    expect(res.status).toBe(200);
    expect((await changesOf(id)).map((each) => each.status)).toEqual([
      'EXPIRED',
      'PENDING_PAYMENT',
    ]);
    expect(await cabinOf(first.flightId)).toMatchObject({ heldCount: 0 });
    expect(await cabinOf(second.flightId)).toMatchObject({ heldCount: 2 });
  });

  it('confirms the amount the traveler saw: a different one changes nothing (409 PRICE_CHANGED with the new quote)', async () => {
    const old = await insertFlight();
    const next = await insertFlight({ fare: 9000, hoursAhead: 6 * 24 });
    const { id } = await confirmed(old);

    const res = await change(id, {
      direction: 'OUTBOUND',
      flightId: next.flightId,
      expectedDifferenceMinor: 0,
    });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      code: 'PRICE_CHANGED',
      details: { quote: { differenceMinor: -2000 } },
    });
    expect(await changesOf(id)).toHaveLength(0);
    expect(await cabinOf(next.flightId)).toMatchObject({
      heldCount: 0,
      confirmedCount: 0,
    });
    expect(await refundsOf(id)).toHaveLength(0);
  });

  it("another airline on the route: its policies must be accepted, then become the booking's (FLT-26 then follows them)", async () => {
    const old = await insertFlight();
    const gulfFlight = await insertFlight({
      airline: gulf,
      fare: 10000,
      hoursAhead: 6 * 24,
    });
    const { id } = await confirmed(old);

    const viewed = await quote(id, 'OUTBOUND', gulfFlight.flightId);
    expect(viewed.body).toMatchObject({
      differenceMinor: 0,
      airlineChanged: true,
      policies: {
        airlineId: gulf.toString(),
        airlineName: 'Gulf Wings',
        cancellation: { refundable: false, tiers: [] },
        baggage: { extraBagPriceMinor: null, maxExtraBagsPerPassenger: 0 },
      },
    });
    const body = {
      direction: 'OUTBOUND',
      flightId: gulfFlight.flightId,
      expectedDifferenceMinor: 0,
    };
    const refused = await change(id, body);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('POLICIES_NOT_ACCEPTED');
    expect(await changesOf(id)).toHaveLength(0);

    const res = await change(id, { ...body, acceptPolicies: true });
    expect(res.status).toBe(200);
    expect(res.body.change).toMatchObject({
      status: 'APPLIED',
      refundMinor: 0,
    });
    const after = await booking(id);
    expect(
      (after!.policySnapshots as { airlineId: Types.ObjectId }[]).map((each) =>
        each.airlineId.toString(),
      ),
    ).toEqual([gulf.toString()]);
    expect((await changesOf(id))[0].policyAcceptedAt).toBeInstanceOf(Date);
    const cancelQuote = await http()
      .get(`/api/flight-bookings/${id}/cancellation`)
      .set('Cookie', traveler);
    expect(cancelQuote.body).toMatchObject({
      refundMinor: 0,
      policy: { airlineName: 'Gulf Wings', refundable: false },
    });
  });

  it("refuses what is not the same route, a full cabin, a broken round trip, extra bags the new airline doesn't allow, and nothing changes", async () => {
    const out = await insertFlight({ hoursAhead: 5 * 24 });
    const ret = await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      hoursAhead: 8 * 24,
    });
    const { id } = await confirmed(out, ret, [
      { direction: 'OUTBOUND', count: 1, weightKgPerBag: 20 },
    ]);
    const reverse = await insertFlight({ origin: 'DXB', destination: 'CAI' });
    const full = await insertFlight({ capacity: 1, hoursAhead: 6 * 24 });
    const afterReturn = await insertFlight({ hoursAhead: 9 * 24 });
    const gulfFlight = await insertFlight({
      airline: gulf,
      hoursAhead: 6 * 24,
    });
    const body = (flightId: string, direction = 'OUTBOUND') => ({
      direction,
      flightId,
      expectedDifferenceMinor: 0,
      acceptPolicies: true,
    });

    const wrongRoute = await change(id, body(reverse.flightId));
    expect(wrongRoute.status).toBe(400);
    expect(wrongRoute.body.details.flightId[0]).toMatch(/same route/);

    const noSeats = await quote(id, 'OUTBOUND', full.flightId);
    expect(noSeats.status).toBe(409);
    expect(noSeats.body.code).toBe('INSUFFICIENT_INVENTORY');
    const noSeatsChange = await change(id, body(full.flightId));
    expect(noSeatsChange.status).toBe(409);
    expect(noSeatsChange.body.code).toBe('INSUFFICIENT_INVENTORY');

    const outOfOrder = await change(id, body(afterReturn.flightId));
    expect(outOfOrder.status).toBe(400);
    expect(outOfOrder.body.details.flightId[0]).toMatch(/return flight/);

    const bags = await change(id, body(gulfFlight.flightId));
    expect(bags.status).toBe(400);
    expect(bags.body.details.flightId[0]).toMatch(/extra bags/);

    const sameFlight = await change(id, body(out.flightId));
    expect(sameFlight.status).toBe(400);

    expect(await changesOf(id)).toHaveLength(0);
    for (const flight of [full, afterReturn, gulfFlight]) {
      expect(await cabinOf(flight.flightId)).toMatchObject({
        heldCount: 0,
        confirmedCount: 0,
      });
    }
  });

  it("is the owner's, for a Confirmed booking whose flight has not departed; travelers only", async () => {
    const old = await insertFlight();
    const next = await insertFlight({ hoursAhead: 6 * 24 });
    const { id } = await confirmed(old);
    const body = {
      direction: 'OUTBOUND',
      flightId: next.flightId,
      expectedDifferenceMinor: 0,
    };

    expect((await change(id, body, other)).status).toBe(404);
    expect((await quote(id, 'OUTBOUND', next.flightId, other)).status).toBe(
      404,
    );
    expect((await change(id, body, moderator)).status).toBe(403);
    expect(
      (
        await http()
          .patch(`/api/flight-bookings/${id}/change-flight`)
          .send(body)
      ).status,
    ).toBe(401);
    expect((await change(id, { ...body, direction: 'RETURN' })).status).toBe(
      400,
    );
    expect(
      (await change(id, { ...body, expectedDifferenceMinor: '0' })).status,
    ).toBe(400);
    expect((await change(id, { ...body, price: 1 })).status).toBe(400);

    // Departed (FLT-30): the flight being changed can no longer be.
    await col('flights').updateOne(
      { _id: new Types.ObjectId(old.flightId) },
      { $set: { departureUtc: new Date(Date.now() - HOUR) } },
    );
    const departed = await change(id, body);
    expect(departed.status).toBe(409);
    expect(departed.body.code).toBe('FLIGHT_DEPARTED');

    // A Pending Payment booking only expires (GEN-11): it is never changed.
    const pending = await http()
      .post('/api/flight-bookings')
      .set('Cookie', traveler)
      .send({
        tripType: 'ONE_WAY',
        segments: [{ direction: 'OUTBOUND', ...(await insertFlight()) }],
        passengers: [
          {
            fullName: 'Solo',
            dateOfBirth: '1990-05-17',
            documentNumber: 'B1234567',
            passengerType: 'ADULT',
          },
        ],
      });
    const notConfirmed = await change(pending.body.id as string, body);
    expect(notConfirmed.status).toBe(409);
    expect(notConfirmed.body.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('FLT-06: the airline cancelling the new flight releases a change waiting for payment; the booking stays as it was', async () => {
    const old = await insertFlight();
    const dearer = await insertFlight({ fare: 12000, hoursAhead: 6 * 24 });
    const { id } = await confirmed(old);
    await change(id, {
      direction: 'OUTBOUND',
      flightId: dearer.flightId,
      expectedDifferenceMinor: 4000,
    });

    const res = await http()
      .post(`/api/flights/${dearer.flightId}/cancel`)
      .set('Cookie', moderator)
      .send({ confirm: true });

    expect(res.status).toBe(200);
    expect((await changesOf(id))[0]).toMatchObject({ status: 'EXPIRED' });
    expect(await cabinOf(dearer.flightId)).toMatchObject({
      heldCount: 0,
      seatsAvailable: 5,
    });
    const after = await booking(id);
    expect(after!.status).toBe('CONFIRMED');
    expect(after!.segments[0].flightId.toString()).toBe(old.flightId);
  });

  it('FLT-06 after a lower-fare change refunds 100% of what is left, from the same payment', async () => {
    const old = await insertFlight();
    const cheaper = await insertFlight({ fare: 7000, hoursAhead: 6 * 24 });
    const { id, intentId } = await confirmed(old);
    await change(id, {
      direction: 'OUTBOUND',
      flightId: cheaper.flightId,
      expectedDifferenceMinor: -6000,
    });

    const res = await http()
      .post(`/api/flights/${cheaper.flightId}/cancel`)
      .set('Cookie', moderator)
      .send({ confirm: true });

    expect(res.status).toBe(200);
    expect(res.body.cancelledBookings).toBe(1);
    expect((await refundsOf(id)).map((each) => each.amountMinor)).toEqual([
      6000, 14000,
    ]);
    expect(stripeRefundedOn(intentId)).toBe(20000);
  });

  it('two changes at once leave one change waiting and consistent seat counts', async () => {
    const old = await insertFlight();
    const a = await insertFlight({ fare: 12000, hoursAhead: 6 * 24 });
    const b = await insertFlight({ fare: 12000, hoursAhead: 7 * 24 });
    const { id } = await confirmed(old);

    const results = await Promise.all(
      [a, b].map((flight) =>
        change(id, {
          direction: 'OUTBOUND',
          flightId: flight.flightId,
          expectedDifferenceMinor: 4000,
        }),
      ),
    );

    for (const res of results) expect([200, 409]).toContain(res.status);
    expect(results.some((res) => res.status === 200)).toBe(true);
    const pending = (await changesOf(id)).filter(
      (each) => each.status === 'PENDING_PAYMENT',
    );
    expect(pending).toHaveLength(1);
    const held =
      (await cabinOf(a.flightId)).heldCount +
      (await cabinOf(b.flightId)).heldCount;
    expect(held).toBe(2);
    expect(invariantHolds(await cabinOf(a.flightId))).toBe(true);
    expect(invariantHolds(await cabinOf(b.flightId))).toBe(true);
  });
});
