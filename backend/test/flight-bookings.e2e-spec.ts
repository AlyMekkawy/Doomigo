// Black-box tests for FLT-19 (passenger details), FLT-21 (booking summary) and FLT-22 (proceed to
// payment: atomic seat reservation and the Pending Payment booking with its 10-minute hold), plus
// the GEN-11 transition they implement (Pending Payment -> Expired).
//   POST /api/flight-bookings/summary
//   POST /api/flight-bookings
//   GET  /api/flight-bookings/:id
// Airlines and flights are inserted directly (complete documents, as FLT-03/04/08 would store
// them); the expiry sweep is called directly, so no test waits for the clock. Every scenario of
// the earlier hold suite is kept here, adapted to the booking (marked "(ported)").
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { FLIGHT_HOLD_MINUTES } from '../src/config/business.constants';
import { FlightCheckoutService } from '../src/modules/flight-bookings/flight-checkout.service';
import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

const ZONES: Record<string, string> = {
  CAI: 'Africa/Cairo',
  DXB: 'Asia/Dubai',
  JED: 'Asia/Riyadh',
};

interface Cabin {
  _id: Types.ObjectId;
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

interface Segment {
  flightId: string;
  cabinId: string;
  departureLocalDate: string;
}

// Dates of birth that are these types for any departure in the next months.
const ADULT_DOB = '1990-05-17';
const CHILD_DOB = '2020-01-01';
const INFANT_DOB = '2026-06-01';

const passenger = (fields: Record<string, unknown> = {}) => ({
  fullName: 'Jane Traveler',
  dateOfBirth: ADULT_DOB,
  documentNumber: 'A1234567',
  passengerType: 'ADULT',
  ...fields,
});
const child = (fields: Record<string, unknown> = {}) =>
  passenger({
    fullName: 'Kid Traveler',
    dateOfBirth: CHILD_DOB,
    passengerType: 'CHILD',
    ...fields,
  });
const infant = (fields: Record<string, unknown> = {}) =>
  passenger({
    fullName: 'Baby Traveler',
    dateOfBirth: INFANT_DOB,
    passengerType: 'INFANT',
    ...fields,
  });

// The same date `years` earlier (YYYY-MM-DD).
const yearsBefore = (date: string, years: number) =>
  `${Number(date.slice(0, 4)) - years}${date.slice(4)}`;

describe('Flight bookings (e2e, FLT-19, FLT-21, FLT-22)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerCookie: string;
  let otherCookie: string;
  let unverifiedCookie: string;
  let moderatorCookie: string;
  let adminCookie: string;
  let travelerId: Types.ObjectId;
  const airlineId = new Types.ObjectId();
  const noPolicyAirlineId = new Types.ObjectId();
  const inactiveAirlineId = new Types.ObjectId();
  const EXTRA_BAG_MINOR = 2500;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const post = (path: string, body: object, cookie = travelerCookie) => {
    const req = http().post(path);
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const book = (body: object, cookie = travelerCookie) =>
    post('/api/flight-bookings', body, cookie);
  const summary = (body: object, cookie = travelerCookie) =>
    post('/api/flight-bookings/summary', body, cookie);
  const getBooking = (id: string, cookie = travelerCookie) =>
    http().get(`/api/flight-bookings/${id}`).set('Cookie', cookie);
  const bookings = () => connection.collection('flight_bookings');
  const service = () => testApp.app.get(FlightCheckoutService);

  // A flight with one ECONOMY cabin of `seats` seats (fares: adult and child 10000, infant 1000).
  const insertFlight = async (
    fields: {
      seats?: number;
      origin?: string;
      destination?: string;
      departInHours?: number;
      departInMinutes?: number;
      status?: string;
      airline?: Types.ObjectId;
      maxWeightKgPerBag?: number;
    } = {},
  ): Promise<Segment> => {
    const {
      seats = 5,
      origin = 'CAI',
      destination = 'DXB',
      departInHours = 48,
      departInMinutes,
      status = 'SCHEDULED',
      airline = airlineId,
      maxWeightKgPerBag = 23,
    } = fields;
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(
      Date.now() +
        (departInMinutes !== undefined
          ? departInMinutes * MINUTE
          : departInHours * HOUR),
    );
    const arrival = new Date(departure.getTime() + 4 * HOUR);
    const departureLocal = utcToLocalDateTime(departure, ZONES[origin]);
    await connection.collection('flights').insertOne({
      _id: flightId,
      airlineId: airline,
      flightNumber: `NL${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: origin,
      destinationAirportId: destination,
      departureLocal,
      arrivalLocal: utcToLocalDateTime(arrival, ZONES[destination]),
      departureLocalDate: departureLocal.slice(0, 10),
      departureUtc: departure,
      arrivalUtc: arrival,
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
          fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });
    return {
      flightId: flightId.toString(),
      cabinId: cabinId.toString(),
      departureLocalDate: departureLocal.slice(0, 10),
    };
  };
  const cabinOf = async (flightId: string): Promise<Cabin> => {
    const flight = await connection
      .collection('flights')
      .findOne({ _id: new Types.ObjectId(flightId) });
    return (flight!.cabins as Cabin[])[0];
  };
  // capacity === seatsAvailable + heldCount + confirmedCount, every counter >= 0.
  const expectInvariant = (cabin: Cabin) => {
    expect(cabin.capacity).toBe(
      cabin.seatsAvailable + cabin.heldCount + cabin.confirmedCount,
    );
    expect(cabin.seatsAvailable).toBeGreaterThanOrEqual(0);
    expect(cabin.heldCount).toBeGreaterThanOrEqual(0);
  };
  const seg = (flight: Segment, direction = 'OUTBOUND') => ({
    direction,
    flightId: flight.flightId,
    cabinId: flight.cabinId,
  });
  const oneWay = (flight: Segment, passengers: object[] = [passenger()]) => ({
    tripType: 'ONE_WAY',
    segments: [seg(flight)],
    passengers,
  });
  const roundTrip = (
    outbound: Segment,
    inbound: Segment,
    passengers: object[] = [passenger()],
  ) => ({
    tripType: 'ROUND_TRIP',
    segments: [seg(outbound), seg(inbound, 'RETURN')],
    passengers,
  });
  const expireNow = (id: string) =>
    bookings().updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
    );
  const afterHold = () =>
    new Date(Date.now() + (FLIGHT_HOLD_MINUTES + 1) * MINUTE);

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection.model('Airport').create(
      Object.entries(ZONES).map(([code, timeZone]) => ({
        _id: code,
        name: `${code} Airport`,
        cityId: code.toLowerCase(),
        countryCode: 'EG',
        timeZone,
      })),
    );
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
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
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
    const policy = {
      version: 1,
      updatedAt: new Date(),
      extraBag: { priceMinor: EXTRA_BAG_MINOR, maxExtraBagsPerPassenger: 2 },
    };
    await connection.collection('airlines').insertMany([
      {
        _id: airlineId,
        name: 'Nile Air',
        code: 'NL',
        isActive: true,
        baggagePolicy: policy,
      },
      {
        _id: noPolicyAirlineId,
        name: 'Plain Air',
        code: 'PA',
        isActive: true,
        baggagePolicy: null,
      },
      {
        _id: inactiveAirlineId,
        name: 'Gone Air',
        code: 'GA',
        isActive: false,
        baggagePolicy: policy,
      },
    ]);
    travelerCookie = await login('traveler@example.com');
    otherCookie = await login('other@example.com');
    unverifiedCookie = await login('unverified@example.com');
    moderatorCookie = await login('moderator@example.com');
    adminCookie = await login('admin@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // ==========================================
  // FLT-21: summary before payment
  // ==========================================

  describe('POST /api/flight-bookings/summary (FLT-21)', () => {
    it('shows the flight, passengers, baggage and total, and reserves nothing', async () => {
      const flight = await insertFlight({ seats: 5 });

      const res = await summary(
        oneWay(flight, [
          passenger({
            extraBags: [
              { direction: 'OUTBOUND', count: 2, weightKgPerBag: 20 },
            ],
          }),
          passenger({ fullName: 'Second Adult' }),
          child(),
          infant(),
        ]),
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        tripType: 'ONE_WAY',
        segments: [
          {
            direction: 'OUTBOUND',
            flight: {
              id: flight.flightId,
              airline: {
                id: airlineId.toString(),
                name: 'Nile Air',
                code: 'NL',
              },
              originAirportId: 'CAI',
              destinationAirportId: 'DXB',
              // GEN-06: local times with their zones.
              departure: {
                timeZone: 'Africa/Cairo',
                local: expect.any(String),
              },
              arrival: { timeZone: 'Asia/Dubai', local: expect.any(String) },
            },
            cabin: { id: flight.cabinId, cabinClass: 'ECONOMY' },
          },
        ],
        passengerCounts: { adults: 2, children: 1, infants: 1 },
        passengers: [
          {
            fullName: 'Jane Traveler',
            extraBags: [
              { direction: 'OUTBOUND', count: 2, weightKgPerBag: 20 },
            ],
          },
          { fullName: 'Second Adult', extraBags: [] },
          { passengerType: 'CHILD' },
          { passengerType: 'INFANT' },
        ],
        // 2 adults x 10000 + 1 child x 10000 + 1 infant x 1000 (10%) + 2 bags x 2500
        price: { currency: 'USD', totalMinor: 36000 },
      });
      expect(res.body).not.toHaveProperty('id');
      expect(res.body).not.toHaveProperty('status');
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
      expect(
        await bookings().countDocuments({
          'segments.flightId': new Types.ObjectId(flight.flightId),
        }),
      ).toBe(0);
    });

    it('prices a round trip per segment and lists every line', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
        airline: noPolicyAirlineId,
      });

      const res = await summary(
        roundTrip(outbound, inbound, [passenger(), child()]),
      );

      expect(res.status).toBe(200);
      expect(
        res.body.price.lines.map(
          (line: {
            direction: string;
            passengerType: string;
            totalMinor: number;
          }) => [line.direction, line.passengerType, line.totalMinor],
        ),
      ).toEqual([
        ['OUTBOUND', 'ADULT', 10000],
        ['OUTBOUND', 'CHILD', 10000],
        ['RETURN', 'ADULT', 10000],
        ['RETURN', 'CHILD', 10000],
      ]);
      expect(res.body.price.totalMinor).toBe(40000);
    });

    it('reports 409 when there are not enough seats now, still reserving nothing', async () => {
      const flight = await insertFlight({ seats: 1 });

      const res = await summary(oneWay(flight, [passenger(), passenger()]));

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });

    it('needs a session and the traveler role', async () => {
      const flight = await insertFlight();
      expect((await summary(oneWay(flight), '')).status).toBe(401);
      expect((await summary(oneWay(flight), moderatorCookie)).status).toBe(403);
      expect((await summary(oneWay(flight), adminCookie)).status).toBe(403);
    });
  });

  // ==========================================
  // FLT-19: passenger details and extra baggage
  // ==========================================

  describe('passenger details and baggage (FLT-19, FLT-12(b))', () => {
    it('accepts a passenger who turns 12 on the departure date as an ADULT, not a CHILD', async () => {
      const flight = await insertFlight();
      const dob = yearsBefore(flight.departureLocalDate, 12);

      expect(
        (await summary(oneWay(flight, [passenger({ dateOfBirth: dob })])))
          .status,
      ).toBe(200);
      const asChild = await summary(
        oneWay(flight, [passenger(), child({ dateOfBirth: dob })]),
      );
      expect(asChild.status).toBe(400);
      expect(asChild.body.details).toHaveProperty([
        'passengers.1.passengerType',
      ]);
    });

    it('accepts a passenger who turns 2 on the departure date as a CHILD, not an INFANT', async () => {
      const flight = await insertFlight();
      const dob = yearsBefore(flight.departureLocalDate, 2);

      expect(
        (
          await summary(
            oneWay(flight, [passenger(), child({ dateOfBirth: dob })]),
          )
        ).status,
      ).toBe(200);
      expect(
        (
          await summary(
            oneWay(flight, [passenger(), infant({ dateOfBirth: dob })]),
          )
        ).status,
      ).toBe(400);
    });

    it('rejects a passenger type that does not match the date of birth', async () => {
      const flight = await insertFlight();

      for (const wrong of [
        passenger({ passengerType: 'CHILD' }),
        child({ passengerType: 'ADULT' }),
        infant({ passengerType: 'CHILD' }),
      ]) {
        const res = await summary(oneWay(flight, [passenger(), wrong]));
        expect(res.status).toBe(400);
        expect(res.body.details).toHaveProperty(['passengers.1.passengerType']);
      }
    });

    it('rejects a date of birth in the future or after the departure', async () => {
      const flight = await insertFlight();
      const res = await summary(
        oneWay(flight, [passenger(), infant({ dateOfBirth: '2099-01-01' })]),
      );
      expect(res.status).toBe(400);
      expect(res.body.details).toHaveProperty(['passengers.1.dateOfBirth']);
    });

    it('needs at least one adult and no more infants than adults (FLT-12(b))', async () => {
      const flight = await insertFlight();

      const noAdult = await summary(oneWay(flight, [child()]));
      expect(noAdult.status).toBe(400);
      expect(noAdult.body.details).toHaveProperty('passengers');

      const tooManyInfants = await summary(
        oneWay(flight, [passenger(), infant(), infant()]),
      );
      expect(tooManyInfants.status).toBe(400);
      expect(tooManyInfants.body.details).toHaveProperty('passengers');
    });

    it("limits extra bags to the airline's maximum per passenger (FLT-08)", async () => {
      const flight = await insertFlight();
      const withBags = (count: number) =>
        oneWay(flight, [
          passenger({
            extraBags: [{ direction: 'OUTBOUND', count, weightKgPerBag: 20 }],
          }),
        ]);

      expect((await summary(withBags(2))).status).toBe(200);
      const over = await summary(withBags(3));
      expect(over.status).toBe(400);
      expect(over.body.details).toHaveProperty(['passengers.0.extraBags']);
    });

    it('allows no extra bags on an airline without an extra-bag policy, but still books it', async () => {
      const flight = await insertFlight({ airline: noPolicyAirlineId });

      const bags = await summary(
        oneWay(flight, [
          passenger({
            extraBags: [{ direction: 'OUTBOUND', count: 1, weightKgPerBag: 5 }],
          }),
        ]),
      );
      expect(bags.status).toBe(400);
      expect(bags.body.details).toHaveProperty(['passengers.0.extraBags']);
      expect((await summary(oneWay(flight))).status).toBe(200);
    });

    it("limits each extra bag's weight to the cabin's free-bag maximum (FLT-08)", async () => {
      const flight = await insertFlight({ maxWeightKgPerBag: 23 });
      const weighing = (weightKgPerBag: number) =>
        oneWay(flight, [
          passenger({
            extraBags: [{ direction: 'OUTBOUND', count: 1, weightKgPerBag }],
          }),
        ]);

      expect((await summary(weighing(23))).status).toBe(200);
      expect((await summary(weighing(23.5))).status).toBe(400);
    });

    it('rejects extra bags for a direction the trip does not have, or two entries for one direction', async () => {
      const flight = await insertFlight();
      for (const extraBags of [
        [{ direction: 'RETURN', count: 1, weightKgPerBag: 10 }],
        [
          { direction: 'OUTBOUND', count: 1, weightKgPerBag: 10 },
          { direction: 'OUTBOUND', count: 1, weightKgPerBag: 10 },
        ],
      ]) {
        const res = await summary(oneWay(flight, [passenger({ extraBags })]));
        expect(res.status).toBe(400);
        expect(res.body.details).toHaveProperty(['passengers.0.extraBags']);
      }
    });

    it('requires a full name, date of birth and passport/ID number for each passenger', async () => {
      const flight = await insertFlight();
      for (const field of ['fullName', 'dateOfBirth', 'documentNumber']) {
        const incomplete: Record<string, unknown> = passenger();
        delete incomplete[field];
        const res = await summary(oneWay(flight, [incomplete]));
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });

    it('adds the baggage fee to the booking total (FLT-19) and stores it on the booking', async () => {
      const flight = await insertFlight();

      const res = await book(
        oneWay(flight, [
          passenger({
            extraBags: [
              { direction: 'OUTBOUND', count: 1, weightKgPerBag: 15 },
            ],
          }),
        ]),
      );

      expect(res.status).toBe(201);
      expect(res.body.price.totalMinor).toBe(10000 + EXTRA_BAG_MINOR);
      const stored = await bookings().findOne({
        _id: new Types.ObjectId(res.body.id as string),
      });
      expect(stored?.priceSnapshot.totalMinor).toBe(10000 + EXTRA_BAG_MINOR);
      expect(stored?.passengers[0]).toMatchObject({
        fullName: 'Jane Traveler',
        documentNumber: 'A1234567',
        extraBags: [{ direction: 'OUTBOUND', count: 1, weightKgPerBag: 15 }],
      });
    });
  });

  // ==========================================
  // FLT-22: proceed to payment
  // ==========================================

  describe('POST /api/flight-bookings (FLT-22)', () => {
    it('reserves the seats and creates a Pending Payment booking held for 10 minutes (ported)', async () => {
      const flight = await insertFlight({ seats: 5 });

      const before = Date.now();
      const res = await book(
        oneWay(flight, [passenger(), passenger(), child(), infant()]),
      );

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        status: 'PENDING_PAYMENT',
        tripType: 'ONE_WAY',
        passengerCounts: { adults: 2, children: 1, infants: 1 },
      });
      const holdEnds = new Date(res.body.holdExpiresAt as string).getTime();
      expect(holdEnds).toBeGreaterThanOrEqual(
        before + FLIGHT_HOLD_MINUTES * MINUTE,
      );
      expect(holdEnds).toBeLessThanOrEqual(
        Date.now() + FLIGHT_HOLD_MINUTES * MINUTE,
      );
      // Infants take no seat: 2 adults + 1 child are held.
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 2, heldCount: 3 });
      expectInvariant(cabin);
      const stored = await bookings().findOne({
        _id: new Types.ObjectId(res.body.id as string),
      });
      expect(stored).toMatchObject({
        status: 'PENDING_PAYMENT',
        userId: travelerId,
      });
    });

    it('books both flights of a round trip as one booking, OUTBOUND first (ported)', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });

      const res = await book({
        tripType: 'ROUND_TRIP',
        segments: [seg(inbound, 'RETURN'), seg(outbound)],
        passengers: [passenger()],
      });

      expect(res.status).toBe(201);
      expect(
        res.body.segments.map((each: { direction: string }) => each.direction),
      ).toEqual(['OUTBOUND', 'RETURN']);
      expect((await cabinOf(outbound.flightId)).heldCount).toBe(1);
      expect((await cabinOf(inbound.flightId)).heldCount).toBe(1);
    });

    // FLT-12(a)+(b): "round-trip search returning outbound and return options, booked as one
    // booking with two segments, one payment and one reference"; "adults and children pay the
    // cabin fare and occupy a seat, infants pay 10% of the fare and occupy no seat".
    it('books an outbound and a return option from a round-trip search as one booking (FLT-12)', async () => {
      const outbound = await insertFlight({ departInHours: 24 * 40 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 24 * 47,
      });

      const found = await http().get('/api/flights/search').query({
        originAirportId: 'CAI',
        destinationAirportId: 'DXB',
        departureDate: outbound.departureLocalDate,
        returnDate: inbound.departureLocalDate,
        adults: 2,
        children: 1,
        infants: 1,
        cabinClass: 'ECONOMY',
        limit: 100,
      });
      expect(found.status).toBe(200);
      type Option = {
        id: string;
        cabins: { id: string; cabinClass: string }[];
      };
      const outOption = (found.body.outbound.items as Option[]).find(
        (item) => item.id === outbound.flightId,
      );
      const backOption = (found.body.return.items as Option[]).find(
        (item) => item.id === inbound.flightId,
      );
      expect(outOption?.cabins.map((c) => c.id)).toEqual([outbound.cabinId]);
      expect(backOption?.cabins.map((c) => c.id)).toEqual([inbound.cabinId]);

      const before = await bookings().countDocuments();
      const res = await book({
        tripType: 'ROUND_TRIP',
        segments: [
          {
            direction: 'OUTBOUND',
            flightId: outOption!.id,
            cabinId: outOption!.cabins[0].id,
          },
          {
            direction: 'RETURN',
            flightId: backOption!.id,
            cabinId: backOption!.cabins[0].id,
          },
        ],
        passengers: [
          passenger(),
          passenger({ fullName: 'John Traveler' }),
          child(),
          infant(),
        ],
      });

      expect(res.status).toBe(201);
      // One booking for both flights.
      expect(await bookings().countDocuments()).toBe(before + 1);
      const stored = await bookings().findOne({
        _id: new Types.ObjectId(res.body.id as string),
      });
      expect(stored).toMatchObject({
        tripType: 'ROUND_TRIP',
        status: 'PENDING_PAYMENT',
        passengerCounts: { adults: 2, children: 1, infants: 1 },
        // One reference for the whole trip, assigned at confirmation (FLT-23).
        bookingReference: null,
      });
      expect(
        (
          stored!.segments as { direction: string; flightId: Types.ObjectId }[]
        ).map((segment) => [segment.direction, segment.flightId.toString()]),
      ).toEqual([
        ['OUTBOUND', outbound.flightId],
        ['RETURN', inbound.flightId],
      ]);
      // One total (one payment): per segment 2 adults and 1 child at the cabin fare, and the
      // infant at 10% of it.
      expect(
        res.body.price.lines.map(
          (line: {
            direction: string;
            passengerType: string;
            unitMinor: number;
            quantity: number;
          }) => [
            line.direction,
            line.passengerType,
            line.unitMinor,
            line.quantity,
          ],
        ),
      ).toEqual([
        ['OUTBOUND', 'ADULT', 10000, 2],
        ['OUTBOUND', 'CHILD', 10000, 1],
        ['OUTBOUND', 'INFANT', 1000, 1],
        ['RETURN', 'ADULT', 10000, 2],
        ['RETURN', 'CHILD', 10000, 1],
        ['RETURN', 'INFANT', 1000, 1],
      ]);
      expect(res.body.price.totalMinor).toBe(2 * (3 * 10000 + 1000));
      expect(stored!.priceSnapshot.totalMinor).toBe(res.body.price.totalMinor);
      // Three seats on each flight: the infant takes none.
      for (const flightId of [outbound.flightId, inbound.flightId]) {
        const cabin = await cabinOf(flightId);
        expect(cabin.heldCount).toBe(3);
        expectInvariant(cabin);
      }
    });

    it('never books more seats than available when many requests arrive at once (ported)', async () => {
      const seats = 5;
      const flight = await insertFlight({ seats });

      const results = await Promise.all(
        Array.from({ length: 20 }, () => book(oneWay(flight))),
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
        await bookings().countDocuments({
          'segments.flightId': new Types.ObjectId(flight.flightId),
          status: 'PENDING_PAYMENT',
        }),
      ).toBe(seats);
    });

    it('books nothing when the second flight of a round trip has no seats left (ported)', async () => {
      const outbound = await insertFlight({ seats: 5, departInHours: 24 });
      const inbound = await insertFlight({
        seats: 1,
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });

      const res = await book(
        roundTrip(outbound, inbound, [passenger(), passenger()]),
      );

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
      const outboundCabin = await cabinOf(outbound.flightId);
      expect(outboundCabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
      expectInvariant(outboundCabin);
      expect(
        await bookings().countDocuments({
          'segments.flightId': new Types.ObjectId(outbound.flightId),
        }),
      ).toBe(0);
    });

    it('rejects a departed or cancelled flight with 409 and books nothing (ported; FLT-30)', async () => {
      const departed = await insertFlight({ departInHours: -1 });
      const cancelled = await insertFlight({ status: 'CANCELLED' });

      for (const flight of [departed, cancelled]) {
        const res = await book(oneWay(flight));
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('FLIGHT_NOT_BOOKABLE');
        expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
      }
    });

    it('returns 404 for an unknown flight, a cabin of another flight, or a deactivated airline (ported; ACC-15)', async () => {
      const flight = await insertFlight();
      const other = await insertFlight();
      const inactive = await insertFlight({ airline: inactiveAirlineId });

      for (const target of [
        { ...flight, flightId: new Types.ObjectId().toString() },
        { ...flight, cabinId: other.cabinId },
        inactive,
      ]) {
        const res = await book(oneWay(target));
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect((await cabinOf(inactive.flightId)).heldCount).toBe(0);
    });

    it('stops booking an airline once it is deactivated (ACC-15)', async () => {
      const deactivating = new Types.ObjectId();
      await connection.collection('airlines').insertOne({
        _id: deactivating,
        name: 'Soon Gone',
        code: 'SG',
        isActive: true,
        baggagePolicy: null,
      });
      const flight = await insertFlight({ airline: deactivating });
      expect((await book(oneWay(flight))).status).toBe(201);

      await connection
        .collection('airlines')
        .updateOne({ _id: deactivating }, { $set: { isActive: false } });

      expect((await book(oneWay(flight))).status).toBe(404);
      expect((await cabinOf(flight.flightId)).heldCount).toBe(1);
    });

    it('rejects a round trip that does not come back the same way, or leaves before arriving (ported)', async () => {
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
        const res = await book(roundTrip(outbound, inbound));
        expect(res.status).toBe(400);
        expect(res.body.details.segments).toHaveLength(1);
      }
      expect((await cabinOf(outbound.flightId)).heldCount).toBe(0);
    });

    it('never holds past the departure of a flight leaving within the hold time', async () => {
      const flight = await insertFlight({ departInMinutes: 3 });

      const res = await book(oneWay(flight));

      expect(res.status).toBe(201);
      const departure = await connection
        .collection('flights')
        .findOne({ _id: new Types.ObjectId(flight.flightId) });
      expect(new Date(res.body.holdExpiresAt as string)).toEqual(
        departure!.departureUtc,
      );
    });

    it('requires a session (401), a verified email (403) and the traveler role (403) (ported; ACC-02)', async () => {
      const flight = await insertFlight();

      expect((await book(oneWay(flight), '')).status).toBe(401);
      const unverified = await book(oneWay(flight), unverifiedCookie);
      expect(unverified.status).toBe(403);
      expect(unverified.body.code).toBe('EMAIL_NOT_VERIFIED');
      for (const cookie of [moderatorCookie, adminCookie]) {
        const res = await book(oneWay(flight), cookie);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
      }
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });

    it('rejects invalid bodies with 400 and books nothing (ported)', async () => {
      const flight = await insertFlight();
      const one = seg(flight);

      for (const body of [
        { tripType: 'ONE_WAY', segments: [one] },
        {
          tripType: 'ONE_WAY',
          segments: [one, { ...one, direction: 'RETURN' }],
          passengers: [passenger()],
        },
        { tripType: 'ROUND_TRIP', segments: [one], passengers: [passenger()] },
        oneWay(
          flight,
          Array.from({ length: 10 }, () => passenger()),
        ),
        oneWay({ ...flight, flightId: 'not-an-id' }),
        { ...oneWay(flight), seatCount: 1 },
        { ...oneWay(flight), totalMinor: 1 },
        // The review's 500: a prototype key as tripType.
        { ...oneWay(flight), tripType: 'constructor' },
        { ...oneWay(flight), tripType: 'toString' },
      ]) {
        const res = await book(body);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });
  });

  // ==========================================
  // FLT-22 / GEN-11: expiry
  // ==========================================

  describe('expiry: "the booking becomes Expired and the seats are released" (FLT-22, GEN-11)', () => {
    it('expires a booking once and releases its seats once, even when the sweep runs again (ported)', async () => {
      const flight = await insertFlight({ seats: 5 });
      const expiring = await book(oneWay(flight, [passenger(), passenger()]));
      expect(expiring.status).toBe(201);
      await expireNow(expiring.body.id as string);
      // A second booking on the same cabin stays held, so a double release would show in the
      // counters instead of being stopped at zero.
      const staying = await book(oneWay(flight));
      expect(staying.status).toBe(201);

      const now = new Date();
      await service().sweepExpiredBookings(now);
      await service().sweepExpiredBookings(now);
      await expect(
        service().expireBooking(expiring.body.id as string, now),
      ).resolves.toBe(false);

      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 4, heldCount: 1 });
      expectInvariant(cabin);
      expect(
        await bookings().findOne({
          _id: new Types.ObjectId(expiring.body.id as string),
        }),
      ).toMatchObject({ status: 'EXPIRED' });
      expect(
        await bookings().findOne({
          _id: new Types.ObjectId(staying.body.id as string),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT' });
    });

    it('releases once when several sweeps run at the same time', async () => {
      const flight = await insertFlight({ seats: 5 });
      const res = await book(oneWay(flight, [passenger(), passenger()]));
      await expireNow(res.body.id as string);
      await book(oneWay(flight));

      const now = new Date();
      const expired = await Promise.all(
        Array.from({ length: 5 }, () => service().sweepExpiredBookings(now)),
      );

      expect(expired.reduce((sum, count) => sum + count, 0)).toBe(1);
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 4, heldCount: 1 });
      expectInvariant(cabin);
    });

    it('releases a round trip on both flights (ported)', async () => {
      const outbound = await insertFlight({ departInHours: 24 });
      const inbound = await insertFlight({
        origin: 'DXB',
        destination: 'CAI',
        departInHours: 96,
      });
      const res = await book(
        roundTrip(outbound, inbound, [passenger(), passenger(), passenger()]),
      );
      expect(res.status).toBe(201);

      await service().sweepExpiredBookings(afterHold());

      for (const flight of [outbound, inbound]) {
        const cabin = await cabinOf(flight.flightId);
        expect(cabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
        expectInvariant(cabin);
      }
    });

    it('leaves a booking whose hold has not ended alone (ported)', async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));

      await service().sweepExpiredBookings(new Date());

      expect((await cabinOf(flight.flightId)).heldCount).toBe(1);
      expect(
        await bookings().findOne({
          _id: new Types.ObjectId(res.body.id as string),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT' });
    });

    it('notifies the owner that the booking expired (ported)', async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));
      const bookingId = res.body.id as string;

      await service().sweepExpiredBookings(afterHold());

      const notices = await connection
        .collection('notifications')
        .find({
          userId: travelerId,
          type: 'BOOKING_EXPIRED',
          'payload.bookingId': bookingId,
        })
        .toArray();
      expect(notices).toHaveLength(1);
      expect(notices[0].payload).toEqual({ bookingType: 'FLIGHT', bookingId });
    });

    it('never expires a booking that is no longer Pending Payment (GEN-11: only Pending Payment -> Expired)', async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));
      // FLT-23 has no endpoint yet: confirm it as it will (held seat becomes booked).
      await bookings().updateOne(
        { _id: new Types.ObjectId(res.body.id as string) },
        { $set: { status: 'CONFIRMED' } },
      );
      await connection
        .collection('flights')
        .updateOne(
          { _id: new Types.ObjectId(flight.flightId) },
          { $inc: { 'cabins.0.heldCount': -1, 'cabins.0.confirmedCount': 1 } },
        );

      await service().sweepExpiredBookings(afterHold());

      expect(
        await bookings().findOne({
          _id: new Types.ObjectId(res.body.id as string),
        }),
      ).toMatchObject({ status: 'CONFIRMED' });
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ heldCount: 0, confirmedCount: 1 });
      expectInvariant(cabin);
    });
  });

  // ==========================================
  // GET /api/flight-bookings/:id
  // ==========================================

  describe('GET /api/flight-bookings/:id', () => {
    it("returns the owner's booking", async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));

      const read = await getBooking(res.body.id as string);

      expect(read.status).toBe(200);
      expect(read.body).toMatchObject({
        id: res.body.id,
        status: 'PENDING_PAYMENT',
        price: res.body.price,
        passengers: res.body.passengers,
      });
    });

    it('expires a booking whose hold has ended when it is read, before the sweep runs', async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));
      await expireNow(res.body.id as string);

      const read = await getBooking(res.body.id as string);

      expect(read.status).toBe(200);
      expect(read.body.status).toBe('EXPIRED');
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 5, heldCount: 0 });
      expectInvariant(cabin);
    });

    it("returns 404 for someone else's booking, an unknown id or a malformed id (ACC-11)", async () => {
      const flight = await insertFlight();
      const res = await book(oneWay(flight));

      expect(
        (await getBooking(res.body.id as string, otherCookie)).status,
      ).toBe(404);
      expect((await getBooking(new Types.ObjectId().toString())).status).toBe(
        404,
      );
      expect((await getBooking('not-an-id')).status).toBe(404);
      expect(
        (await http().get(`/api/flight-bookings/${res.body.id as string}`))
          .status,
      ).toBe(401);
    });
  });

  // Project Description §8.4: POST /api/flight-bookings/hold (FLT-22) is the same operation as
  // POST /api/flight-bookings.
  describe('POST /api/flight-bookings/hold (FLT-22)', () => {
    const hold = (body: object, cookie = travelerCookie) =>
      post('/api/flight-bookings/hold', body, cookie);

    it('reserves the seats and creates a Pending Payment booking, exactly like POST /api/flight-bookings', async () => {
      const viaHold = await insertFlight({ seats: 5 });
      const viaBook = await insertFlight({ seats: 5 });
      const people = [passenger(), child(), infant()];

      const before = Date.now();
      const held = await hold(oneWay(viaHold, people));
      const booked = await book(oneWay(viaBook, people));

      expect(held.status).toBe(201);
      expect(held.body).toMatchObject({
        id: expect.stringMatching(/^[0-9a-f]{24}$/),
        status: 'PENDING_PAYMENT',
        passengerCounts: { adults: 1, children: 1, infants: 1 },
      });
      // The same response shape and price as the other route.
      expect(Object.keys(held.body as object).sort()).toEqual(
        Object.keys(booked.body as object).sort(),
      );
      expect(held.body.price).toEqual(booked.body.price);
      expect(
        new Date(held.body.holdExpiresAt as string).getTime(),
      ).toBeGreaterThanOrEqual(before + FLIGHT_HOLD_MINUTES * MINUTE);
      // Infants take no seat: 1 adult + 1 child are held, on both routes alike.
      const cabin = await cabinOf(viaHold.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 3, heldCount: 2 });
      expect(cabin).toMatchObject({
        seatsAvailable: (await cabinOf(viaBook.flightId)).seatsAvailable,
      });
      expectInvariant(cabin);
      expect(
        await bookings().findOne({
          _id: new Types.ObjectId(held.body.id as string),
        }),
      ).toMatchObject({ status: 'PENDING_PAYMENT', userId: travelerId });
      // The booking is opened like any other.
      expect((await getBooking(held.body.id as string)).status).toBe(200);
    });

    it('never holds more seats than remain (409), reserving nothing', async () => {
      const flight = await insertFlight({ seats: 1 });

      const res = await hold(oneWay(flight, [passenger(), passenger()]));

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('INSUFFICIENT_INVENTORY');
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });

    it('validates the body (400) and needs a session (401), a verified email and the traveler role (403)', async () => {
      const flight = await insertFlight();

      expect((await hold({ tripType: 'ONE_WAY' })).status).toBe(400);
      expect((await hold(oneWay(flight), '')).status).toBe(401);
      const unverified = await hold(oneWay(flight), unverifiedCookie);
      expect(unverified.status).toBe(403);
      expect(unverified.body.code).toBe('EMAIL_NOT_VERIFIED');
      for (const cookie of [moderatorCookie, adminCookie]) {
        expect((await hold(oneWay(flight), cookie)).status).toBe(403);
      }
      expect((await cabinOf(flight.flightId)).heldCount).toBe(0);
    });
  });
});
