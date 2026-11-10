// Black-box tests for FLT-22: POST /api/flight-bookings/hold and the hold expiry sweep.
// Airlines, flights and a pending booking are inserted directly (their own routes are other
// tickets); the sweep is called directly, so no test waits for the clock.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FLIGHT_HOLD_MINUTES } from '../src/config/business.constants';
import { FlightHoldsService } from '../src/modules/flight-bookings/flight-holds.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

interface Cabin {
  _id: Types.ObjectId;
  cabinClass: string;
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

describe('POST /api/flight-bookings/hold (e2e, FLT-22)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerCookie: string;
  let unverifiedCookie: string;
  let moderatorCookie: string;
  let travelerId: Types.ObjectId;
  const airlineId = new Types.ObjectId();
  const inactiveAirlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const hold = (body: object, cookie = travelerCookie) => {
    const req = http().post('/api/flight-bookings/hold');
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const holds = () => connection.collection('flight_holds');
  const service = () => testApp.app.get(FlightHoldsService);

  // A flight with one ECONOMY cabin of `seats` seats.
  const insertFlight = async (
    fields: {
      seats?: number;
      origin?: string;
      destination?: string;
      departInHours?: number;
      status?: string;
      airline?: Types.ObjectId;
    } = {},
  ) => {
    const {
      seats = 5,
      origin = 'CAI',
      destination = 'DXB',
      departInHours = 48,
      status = 'SCHEDULED',
      airline = airlineId,
    } = fields;
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(Date.now() + departInHours * HOUR);
    await connection.collection('flights').insertOne({
      _id: flightId,
      airlineId: airline,
      flightNumber: `NL${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: origin,
      destinationAirportId: destination,
      departureUtc: departure,
      arrivalUtc: new Date(departure.getTime() + 4 * HOUR),
      status,
      cabins: [
        {
          _id: cabinId,
          cabinClass: 'ECONOMY',
          capacity: seats,
          seatsAvailable: seats,
          heldCount: 0,
          confirmedCount: 0,
          priceMinor: 10000,
          currency: 'USD',
        },
      ],
    });
    return { flightId: flightId.toString(), cabinId: cabinId.toString() };
  };
  const cabinOf = async (flightId: string): Promise<Cabin> => {
    const flight = await connection
      .collection('flights')
      .findOne({ _id: new Types.ObjectId(flightId) });
    return (flight!.cabins as Cabin[])[0];
  };
  const expectInvariant = (cabin: Cabin) => {
    expect(cabin.capacity).toBe(
      cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount,
    );
    expect(cabin.seatsAvailable).toBeGreaterThanOrEqual(0);
    expect(cabin.heldCount).toBeGreaterThanOrEqual(0);
  };
  const oneWay = (
    flight: { flightId: string; cabinId: string },
    passengerCounts: object = { adults: 1, children: 0, infants: 0 },
  ) => ({
    tripType: 'ONE_WAY',
    items: [{ direction: 'OUTBOUND', ...flight }],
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
      email: 'unverified@example.com',
      password: PASSWORD,
      emailVerifiedAt: null,
    });
    await insertUser(connection, {
      email: 'moderator@example.com',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: airlineId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    await connection.collection('airlines').insertMany([
      { _id: airlineId, name: 'Nile Air', code: 'NL', isActive: true },
      { _id: inactiveAirlineId, name: 'Gone Air', code: 'GA', isActive: false },
    ]);
    travelerCookie = await login('traveler@example.com');
    unverifiedCookie = await login('unverified@example.com');
    moderatorCookie = await login('moderator@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('holding seats', () => {
    it('holds the seats for FLIGHT_HOLD_MINUTES and moves them from available to held', async () => {
      const flight = await insertFlight({ seats: 5 });

      const before = Date.now();
      const res = await hold(
        oneWay(flight, { adults: 2, children: 1, infants: 1 }),
      );

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        tripType: 'ONE_WAY',
        status: 'ACTIVE',
        passengerCounts: { adults: 2, children: 1, infants: 1 },
        // Lap infants take no seat: 2 adults + 1 child.
        items: [
          {
            direction: 'OUTBOUND',
            ...flight,
            cabinClass: 'ECONOMY',
            seatCount: 3,
          },
        ],
      });
      const expiresAt = new Date(res.body.expiresAt as string).getTime();
      expect(expiresAt).toBeGreaterThanOrEqual(
        before + FLIGHT_HOLD_MINUTES * MINUTE,
      );
      expect(expiresAt).toBeLessThanOrEqual(
        Date.now() + FLIGHT_HOLD_MINUTES * MINUTE,
      );
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 2, heldCount: 3 });
      expectInvariant(cabin);
    });

    it('holds both flights of a round trip in one hold', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });

      const res = await hold({
        tripType: 'ROUND_TRIP',
        items: [
          { direction: 'RETURN', ...inbound },
          { direction: 'OUTBOUND', ...outbound },
        ],
        passengerCounts: { adults: 1, children: 0, infants: 0 },
      });

      expect(res.status).toBe(201);
      expect(
        res.body.items.map((item: { direction: string }) => item.direction),
      ).toEqual(['OUTBOUND', 'RETURN']);
      expect((await cabinOf(outbound.flightId)).heldCount).toBe(1);
      expect((await cabinOf(inbound.flightId)).heldCount).toBe(1);
    });

    it('never holds more seats than available when many requests arrive at once', async () => {
      const seats = 5;
      const flight = await insertFlight({ seats });

      const results = await Promise.all(
        Array.from({ length: 20 }, () => hold(oneWay(flight))),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status === 201)).toHaveLength(seats);
      expect(statuses.filter((status) => status === 409)).toHaveLength(
        20 - seats,
      );
      for (const res of results.filter((each) => each.status === 409)) {
        expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
      }
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 0, heldCount: seats });
      expectInvariant(cabin);
      expect(
        await holds().countDocuments({
          'items.flightId': new Types.ObjectId(flight.flightId),
          status: 'ACTIVE',
        }),
      ).toBe(seats);
    });

    it('holds nothing when the second flight of a round trip has no seats left', async () => {
      const outbound = await insertFlight({ seats: 5, departInHours: 24 });
      const inbound = await insertFlight({
        seats: 1,
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });

      const res = await hold({
        tripType: 'ROUND_TRIP',
        items: [
          { direction: 'OUTBOUND', ...outbound },
          { direction: 'RETURN', ...inbound },
        ],
        passengerCounts: { adults: 2, children: 0, infants: 0 },
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
      const outboundCabin = await cabinOf(outbound.flightId);
      expect(outboundCabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
      expectInvariant(outboundCabin);
      expect(
        await holds().countDocuments({
          'items.flightId': new Types.ObjectId(outbound.flightId),
        }),
      ).toBe(0);
    });

    it('rejects a departed or cancelled flight with 409 and holds nothing', async () => {
      const departed = await insertFlight({ departInHours: -1 });
      const cancelled = await insertFlight({ status: 'CANCELLED' });

      for (const flight of [departed, cancelled]) {
        const res = await hold(oneWay(flight));
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
        expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
      }
    });

    it('returns 404 for an unknown flight, a cabin of another flight, or a deactivated airline', async () => {
      const flight = await insertFlight();
      const other = await insertFlight();
      const inactive = await insertFlight({ airline: inactiveAirlineId });

      for (const item of [
        { flightId: new Types.ObjectId().toString(), cabinId: flight.cabinId },
        { flightId: flight.flightId, cabinId: other.cabinId },
        inactive,
      ]) {
        const res = await hold(oneWay(item));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect((await cabinOf(inactive.flightId)).heldCount).toBe(0);
    });

    it('rejects a round trip that does not come back the same way, or leaves before arriving', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const wrongWay = await insertFlight({
        origin: 'DXB',
        destination: 'JED',
        departInHours: 96,
      });
      const tooEarly = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 25,
      });

      for (const inbound of [wrongWay, tooEarly]) {
        const res = await hold({
          tripType: 'ROUND_TRIP',
          items: [
            { direction: 'OUTBOUND', ...outbound },
            { direction: 'RETURN', ...inbound },
          ],
          passengerCounts: { adults: 1, children: 0, infants: 0 },
        });
        expect(res.status).toBe(400);
        expect(res.body.details.items).toHaveLength(1);
      }
      expect((await cabinOf(outbound.flightId)).heldCount).toBe(0);
    });
  });

  describe('access and validation', () => {
    it('requires a session (401), a verified email (403) and the traveler role (403)', async () => {
      const flight = await insertFlight();

      expect((await hold(oneWay(flight), '')).status).toBe(401);
      const unverified = await hold(oneWay(flight), unverifiedCookie);
      expect(unverified.status).toBe(403);
      expect(unverified.body.code).toBe('EMAIL_NOT_VERIFIED');
      const moderator = await hold(oneWay(flight), moderatorCookie);
      expect(moderator.status).toBe(403);
      expect(moderator.body.code).toBe('FORBIDDEN');
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });

    it('rejects invalid bodies with 400', async () => {
      const flight = await insertFlight();
      const item = { direction: 'OUTBOUND', ...flight };

      for (const body of [
        { tripType: 'ONE_WAY', items: [item] },
        {
          tripType: 'ONE_WAY',
          items: [item, { ...item, direction: 'RETURN' }],
          passengerCounts: { adults: 1, children: 0, infants: 0 },
        },
        {
          tripType: 'ROUND_TRIP',
          items: [item],
          passengerCounts: { adults: 1, children: 0, infants: 0 },
        },
        oneWay(flight, { adults: 5, children: 5, infants: 0 }),
        oneWay(flight, { adults: 1, children: 0, infants: 2 }),
        oneWay(flight, { adults: 0, children: 1, infants: 0 }),
        oneWay({ flightId: 'not-an-id', cabinId: flight.cabinId }),
        { ...oneWay(flight), seatCount: 1 },
      ]) {
        const res = await hold(body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });
  });

  describe('expiry', () => {
    const afterHold = () =>
      new Date(Date.now() + (FLIGHT_HOLD_MINUTES + 1) * MINUTE);

    it('releases an expired hold once, even when the sweep runs again', async () => {
      const flight = await insertFlight({ seats: 5 });
      const expiring = await hold(
        oneWay(flight, { adults: 2, children: 0, infants: 0 }),
      );
      expect(expiring.status).toBe(201);
      // A second hold in the same cabin is still active when the sweep runs, so a double
      // release would show in the counters instead of being stopped at zero.
      await holds().updateOne(
        { _id: new Types.ObjectId(expiring.body.id as string) },
        { $set: { expiresAt: new Date(Date.now() - MINUTE) } },
      );
      const staying = await hold(oneWay(flight));
      expect(staying.status).toBe(201);

      const now = new Date();
      await service().sweepExpiredHolds(now);
      await service().sweepExpiredHolds(now);
      // Called directly on the same hold as well: it is no longer ACTIVE, so nothing happens.
      await expect(
        service().expireHold(expiring.body.id as string, now),
      ).resolves.toBe(false);

      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 4, heldCount: 1 });
      expectInvariant(cabin);
      expect(
        await holds().findOne({
          _id: new Types.ObjectId(expiring.body.id as string),
        }),
      ).toMatchObject({
        status: 'EXPIRED',
        releaseReason: 'EXPIRED',
        releasedAt: expect.any(Date),
      });
      expect(
        await holds().findOne({
          _id: new Types.ObjectId(staying.body.id as string),
        }),
      ).toMatchObject({ status: 'ACTIVE' });
    });

    it('releases a round trip on both flights', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });
      const res = await hold({
        tripType: 'ROUND_TRIP',
        items: [
          { direction: 'OUTBOUND', ...outbound },
          { direction: 'RETURN', ...inbound },
        ],
        passengerCounts: { adults: 3, children: 0, infants: 0 },
      });
      expect(res.status).toBe(201);

      await service().sweepExpiredHolds(afterHold());

      for (const flight of [outbound, inbound]) {
        const cabin = await cabinOf(flight.flightId);
        expect(cabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
        expectInvariant(cabin);
      }
    });

    it('leaves a hold that has not expired yet alone', async () => {
      const flight = await insertFlight();
      const res = await hold(oneWay(flight));

      await service().sweepExpiredHolds(new Date());

      expect((await cabinOf(flight.flightId)).heldCount).toBe(1);
      expect(
        await holds().findOne({
          _id: new Types.ObjectId(res.body.id as string),
        }),
      ).toMatchObject({ status: 'ACTIVE' });
    });

    it('expires the Pending Payment booking of an expired hold and notifies its owner', async () => {
      const flight = await insertFlight();
      const res = await hold(oneWay(flight));
      const bookingId = new Types.ObjectId();
      await connection.collection('flight_bookings').insertOne({
        _id: bookingId,
        userId: travelerId,
        holdId: new Types.ObjectId(res.body.id as string),
        status: 'PENDING_PAYMENT',
      });
      await holds().updateOne(
        { _id: new Types.ObjectId(res.body.id as string) },
        { $set: { bookingId } },
      );

      await service().sweepExpiredHolds(afterHold());

      expect(
        await connection
          .collection('flight_bookings')
          .findOne({ _id: bookingId }),
      ).toMatchObject({ status: 'EXPIRED' });
      const notices = await connection
        .collection('notifications')
        .find({ userId: travelerId, type: 'BOOKING_EXPIRED' })
        .toArray();
      expect(notices).toHaveLength(1);
      expect(notices[0].payload).toEqual({
        bookingType: 'FLIGHT',
        bookingId: bookingId.toString(),
      });
    });
  });
});
