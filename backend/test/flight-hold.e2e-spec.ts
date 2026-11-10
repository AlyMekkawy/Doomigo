// Black-box tests for POST /api/flight-bookings/hold and the hold expiry sweep (FLT-22, GEN-11).
// The database is touched only to arrange fixtures and to check what was stored.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { Role } from '../src/common/enums/shared.enums';
import { FLIGHT_HOLD_MINUTES } from '../src/config/business.constants';
import { FlightBookingsService } from '../src/modules/flight-bookings/flight-bookings.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const DAY = 86_400_000;
const HOUR = 3_600_000;

interface CabinRow {
  _id: Types.ObjectId;
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

describe('POST /api/flight-bookings/hold (FLT-22, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerId: Types.ObjectId;
  let travelerCookie: string;
  let adminCookie: string;
  let airlineId: Types.ObjectId;
  let inactiveAirlineId: Types.ObjectId;

  const http = () => request(testApp.app.getHttpServer());
  // cookie null = a guest.
  const hold = (body: unknown, cookie: string | null = travelerCookie) => {
    const req = http()
      .post('/api/flight-bookings/hold')
      .send(body as object);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  // A flight with one ECONOMY cabin; returns the flight and cabin ids.
  const insertFlight = async (
    fields: {
      origin?: string;
      destination?: string;
      departInMs?: number;
      durationMs?: number;
      capacity?: number;
      status?: string;
      airline?: Types.ObjectId;
    } = {},
  ) => {
    const {
      origin = 'CAI',
      destination = 'LHR',
      departInMs = 5 * DAY,
      durationMs = 5 * HOUR,
      capacity = 10,
      status = 'SCHEDULED',
      airline = airlineId,
    } = fields;
    const _id = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departureUtc = new Date(Date.now() + departInMs);
    const arrivalUtc = new Date(departureUtc.getTime() + durationMs);
    const local = (d: Date) => d.toISOString().slice(0, 16);
    await connection.collection('flights').insertOne({
      _id,
      airlineId: airline,
      flightNumber: `MS${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: origin,
      destinationAirportId: destination,
      departureLocal: local(departureUtc),
      arrivalLocal: local(arrivalUtc),
      departureLocalDate: local(departureUtc).slice(0, 10),
      departureUtc,
      arrivalUtc,
      status,
      cabins: [
        {
          _id: cabinId,
          cabinClass: 'ECONOMY',
          capacity,
          seatsAvailable: capacity,
          heldCount: 0,
          confirmedCount: 0,
          priceMinor: 20_000,
          fares: { adultMinor: 20_000, childMinor: 20_000, infantMinor: 2_000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return { flightId: _id, cabinId };
  };

  const cabinOf = async (flightId: Types.ObjectId): Promise<CabinRow> => {
    const flight = await connection
      .collection<{ cabins: CabinRow[] }>('flights')
      .findOne({ _id: flightId });
    return flight!.cabins[0];
  };

  const expectInvariant = (cabin: CabinRow) =>
    expect(cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount).toBe(
      cabin.capacity,
    );

  const oneWay = (
    leg: { flightId: Types.ObjectId; cabinId: Types.ObjectId },
    passengerCounts = { adults: 1, children: 0, infants: 0 },
  ) => ({
    tripType: 'ONE_WAY',
    items: [
      {
        direction: 'OUTBOUND',
        flightId: leg.flightId.toString(),
        cabinId: leg.cabinId.toString(),
      },
    ],
    passengerCounts,
  });

  const roundTrip = (
    out: { flightId: Types.ObjectId; cabinId: Types.ObjectId },
    back: { flightId: Types.ObjectId; cabinId: Types.ObjectId },
    passengerCounts = { adults: 2, children: 0, infants: 0 },
  ) => ({
    tripType: 'ROUND_TRIP',
    items: [
      {
        direction: 'OUTBOUND',
        flightId: out.flightId.toString(),
        cabinId: out.cabinId.toString(),
      },
      {
        direction: 'RETURN',
        flightId: back.flightId.toString(),
        cabinId: back.cabinId.toString(),
      },
    ],
    passengerCounts,
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: Role.ADMIN,
    });
    travelerCookie = await login('traveler@example.com');
    adminCookie = await login('admin@example.com');

    airlineId = new Types.ObjectId();
    inactiveAirlineId = new Types.ObjectId();
    await connection.collection('airlines').insertMany([
      {
        _id: airlineId,
        name: 'EgyptAir',
        code: 'MS',
        isActive: true,
        logo: null,
      },
      {
        _id: inactiveAirlineId,
        name: 'Gone Air',
        code: 'GA',
        isActive: false,
        logo: null,
      },
    ]);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('holds adults + children seats for 10 minutes; infants take no seat', async () => {
    const leg = await insertFlight({ capacity: 10 });
    const before = Date.now();

    const res = await hold(oneWay(leg, { adults: 2, children: 1, infants: 2 }));

    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String),
      tripType: 'ONE_WAY',
      items: [
        {
          direction: 'OUTBOUND',
          flightId: leg.flightId.toString(),
          cabinId: leg.cabinId.toString(),
          cabinClass: 'ECONOMY',
          seatCount: 3,
        },
      ],
      passengerCounts: { adults: 2, children: 1, infants: 2 },
      status: 'ACTIVE',
      expiresAt: expect.any(String),
      createdAt: expect.any(String),
    });
    const expiresIn = Date.parse(res.body.expiresAt as string) - before;
    expect(expiresIn).toBeGreaterThanOrEqual(
      FLIGHT_HOLD_MINUTES * 60_000 - 1000,
    );
    expect(expiresIn).toBeLessThan(FLIGHT_HOLD_MINUTES * 60_000 + 10_000);

    const cabin = await cabinOf(leg.flightId);
    expect(cabin).toMatchObject({
      seatsAvailable: 7,
      heldCount: 3,
      confirmedCount: 0,
    });
    expectInvariant(cabin);

    const stored = await connection
      .collection('flight_holds')
      .findOne({ _id: new Types.ObjectId(res.body.id as string) });
    expect(stored).toMatchObject({
      userId: travelerId,
      status: 'ACTIVE',
      bookingId: null,
    });
  });

  it('holds both legs of a round trip', async () => {
    const out = await insertFlight({ capacity: 4 });
    const back = await insertFlight({
      origin: 'LHR',
      destination: 'CAI',
      departInMs: 9 * DAY,
      capacity: 4,
    });

    const res = await hold(roundTrip(out, back));

    expect(res.status).toBe(201);
    expect(
      res.body.items.map((i: { direction: string }) => i.direction),
    ).toEqual(['OUTBOUND', 'RETURN']);
    expect((await cabinOf(out.flightId)).heldCount).toBe(2);
    expect((await cabinOf(back.flightId)).heldCount).toBe(2);
  });

  it('holds nothing when the return leg lacks seats (no partial round trip)', async () => {
    const out = await insertFlight({ capacity: 5 });
    const back = await insertFlight({
      origin: 'LHR',
      destination: 'CAI',
      departInMs: 9 * DAY,
      capacity: 1,
    });

    const res = await hold(roundTrip(out, back));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
    expect(await cabinOf(out.flightId)).toMatchObject({
      seatsAvailable: 5,
      heldCount: 0,
    });
    expect(await cabinOf(back.flightId)).toMatchObject({
      seatsAvailable: 1,
      heldCount: 0,
    });
    expect(
      await connection
        .collection('flight_holds')
        .countDocuments({ 'items.flightId': out.flightId }),
    ).toBe(0);
  });

  it.each([
    [
      'does not fly back to the origin',
      { origin: 'LHR', destination: 'DXB', departInMs: 9 * DAY },
    ],
    [
      'departs before the outbound arrives',
      { origin: 'LHR', destination: 'CAI', departInMs: 5 * DAY + HOUR },
    ],
  ])('rejects a return flight that %s', async (_label, returnFields) => {
    const out = await insertFlight();
    const back = await insertFlight(returnFields);

    const res = await hold(roundTrip(out, back));

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details.items).toHaveLength(1);
    expect((await cabinOf(out.flightId)).heldCount).toBe(0);
  });

  it('rejects a request for more seats than remain', async () => {
    const leg = await insertFlight({ capacity: 2 });

    const res = await hold(oneWay(leg, { adults: 2, children: 1, infants: 0 }));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
    expect(await cabinOf(leg.flightId)).toMatchObject({
      seatsAvailable: 2,
      heldCount: 0,
    });
  });

  it.each([
    ['cancelled', { status: 'CANCELLED' }],
    ['departed', { departInMs: -HOUR }],
  ])('rejects a flight that is %s', async (_label, fields) => {
    const leg = await insertFlight(fields);

    const res = await hold(oneWay(leg));

    expect(res.status).toBe(409);
    expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
    expect((await cabinOf(leg.flightId)).heldCount).toBe(0);
  });

  it('returns 404 for an unknown flight, a cabin of another flight, or an inactive airline', async () => {
    const leg = await insertFlight();
    const other = await insertFlight();
    const inactive = await insertFlight({ airline: inactiveAirlineId });

    const unknown = await hold(
      oneWay({ flightId: new Types.ObjectId(), cabinId: leg.cabinId }),
    );
    const wrongCabin = await hold(
      oneWay({ flightId: leg.flightId, cabinId: other.cabinId }),
    );
    const inactiveRes = await hold(oneWay(inactive));

    for (const res of [unknown, wrongCabin, inactiveRes]) {
      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    }
    expect((await cabinOf(inactive.flightId)).heldCount).toBe(0);
  });

  it.each([
    [
      'an unknown field',
      (b: Record<string, unknown>) => ({ ...b, expiresAt: '2030-01-01' }),
      'expiresAt',
    ],
    [
      'ROUND_TRIP with one item',
      (b: Record<string, unknown>) => ({ ...b, tripType: 'ROUND_TRIP' }),
      'items',
    ],
    [
      'more infants than adults',
      (b: Record<string, unknown>) => ({
        ...b,
        passengerCounts: { adults: 1, children: 0, infants: 2 },
      }),
      'passengerCounts.infants',
    ],
    [
      'more than 9 passengers',
      (b: Record<string, unknown>) => ({
        ...b,
        passengerCounts: { adults: 6, children: 4, infants: 0 },
      }),
      'passengerCounts.adults',
    ],
  ])('rejects %s with 400', async (_label, mutate, field) => {
    const leg = await insertFlight();

    const res = await hold(mutate(oneWay(leg)));

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(res.body.details as object)).toContain(field);
    expect((await cabinOf(leg.flightId)).heldCount).toBe(0);
  });

  it('requires a signed-in traveler', async () => {
    const leg = await insertFlight();

    const guest = await hold(oneWay(leg), null);
    const admin = await hold(oneWay(leg), adminCookie);

    expect(guest.status).toBe(401);
    expect(admin.status).toBe(403);
    expect((await cabinOf(leg.flightId)).heldCount).toBe(0);
  });

  it('never holds more seats than available under concurrent requests', async () => {
    const capacity = 5;
    const leg = await insertFlight({ capacity });

    const results = await Promise.all(
      Array.from({ length: 12 }, () => hold(oneWay(leg))),
    );

    const statuses = results.map((res) => res.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(capacity);
    expect(statuses.filter((s) => s === 409)).toHaveLength(12 - capacity);
    const cabin = await cabinOf(leg.flightId);
    expect(cabin).toMatchObject({ seatsAvailable: 0, heldCount: capacity });
    expectInvariant(cabin);
    expect(
      await connection
        .collection('flight_holds')
        .countDocuments({ 'items.flightId': leg.flightId, status: 'ACTIVE' }),
    ).toBe(capacity);
  });

  describe('expiry sweep', () => {
    const sweep = () => testApp.app.get(FlightBookingsService).expireDueHolds();
    const backdate = (holdId: string) =>
      connection
        .collection('flight_holds')
        .updateOne(
          { _id: new Types.ObjectId(holdId) },
          { $set: { expiresAt: new Date(Date.now() - 1000) } },
        );

    it('releases the seats of an expired hold and expires its Pending Payment booking once', async () => {
      const leg = await insertFlight({ capacity: 6 });
      const res = await hold(
        oneWay(leg, { adults: 2, children: 0, infants: 0 }),
      );
      expect(res.status).toBe(201);
      const holdId = new Types.ObjectId(res.body.id as string);
      const bookingId = new Types.ObjectId();
      await connection.collection('flight_bookings').insertOne({
        _id: bookingId,
        userId: travelerId,
        holdId,
        tripType: 'ONE_WAY',
        status: 'PENDING_PAYMENT',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await connection
        .collection('flight_holds')
        .updateOne({ _id: holdId }, { $set: { bookingId } });
      // A hold that is still within its 10 minutes is left alone.
      const fresh = await hold(oneWay(leg));
      expect(fresh.status).toBe(201);
      await backdate(res.body.id as string);

      await sweep();

      const stored = await connection
        .collection('flight_holds')
        .findOne({ _id: holdId });
      expect(stored).toMatchObject({
        status: 'EXPIRED',
        releaseReason: 'EXPIRED',
        releasedAt: expect.any(Date),
      });
      const booking = await connection
        .collection('flight_bookings')
        .findOne({ _id: bookingId });
      expect(booking?.status).toBe('EXPIRED');
      const cabin = await cabinOf(leg.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 5, heldCount: 1 });
      expectInvariant(cabin);
      const freshHold = await connection
        .collection('flight_holds')
        .findOne({ _id: new Types.ObjectId(fresh.body.id as string) });
      expect(freshHold?.status).toBe('ACTIVE');
      const notifications = await connection
        .collection('notifications')
        .find({ userId: travelerId, type: 'BOOKING_EXPIRED' })
        .toArray();
      expect(notifications).toHaveLength(1);
      expect(notifications[0].payload).toEqual({
        bookingType: 'FLIGHT',
        bookingId: bookingId.toString(),
      });

      // A second sweep (or one running in parallel) changes nothing.
      await Promise.all([sweep(), sweep()]);
      expect(await cabinOf(leg.flightId)).toMatchObject({
        seatsAvailable: 5,
        heldCount: 1,
      });
      expect(
        await connection
          .collection('notifications')
          .countDocuments({ userId: travelerId, type: 'BOOKING_EXPIRED' }),
      ).toBe(1);
    });

    it('makes released seats bookable again', async () => {
      const leg = await insertFlight({ capacity: 1 });
      const first = await hold(oneWay(leg));
      expect(first.status).toBe(201);
      expect((await hold(oneWay(leg))).status).toBe(409);

      await backdate(first.body.id as string);
      await sweep();

      expect((await hold(oneWay(leg))).status).toBe(201);
    });
  });
});
