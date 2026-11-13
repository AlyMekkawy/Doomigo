// Black-box tests for FLT-28 seat selection (SCHEMA.md §5.8):
//   GET   /api/flight-bookings/:id/seats
//   PATCH /api/flight-bookings/:id/seat
// Bookings are made through POST /api/flight-bookings (FLT-22); airlines and flights are inserted
// directly, as in flight-bookings.e2e-spec.ts. Statuses that have no endpoint yet (Confirmed,
// Cancelled, Completed) are set directly in the database, as that suite does.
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
const RACERS = 20;

const ZONES: Record<string, string> = {
  CAI: 'Africa/Cairo',
  DXB: 'Asia/Dubai',
};

interface Cabin {
  capacity: number;
  seatsAvailable: number;
  heldCount: number;
  confirmedCount: number;
}

interface Flight {
  flightId: string;
  cabinId: string;
}

interface SeatsView {
  bookingId: string;
  status: string;
  segments: {
    direction: string;
    flightId: string;
    flightNumber: string;
    cabin: {
      id: string;
      cabinClass: string;
      capacity: number;
      seatLetters: string;
      rowCount: number;
    };
    takenSeats: string[];
  }[];
  passengers: {
    id: string;
    fullName: string;
    passengerType: string;
    seats: { direction: string; seat: string }[];
  }[];
}

const passenger = (fields: Record<string, unknown> = {}) => ({
  fullName: 'Jane Traveler',
  dateOfBirth: '1990-05-17',
  documentNumber: 'A1234567',
  passengerType: 'ADULT',
  ...fields,
});
const infant = () =>
  passenger({
    fullName: 'Baby Traveler',
    dateOfBirth: '2026-06-01',
    passengerType: 'INFANT',
  });

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

describe('Flight seat selection (e2e, FLT-28)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let travelerCookie: string;
  let otherCookie: string;
  let unverifiedCookie: string;
  let moderatorCookie: string;
  let adminCookie: string;
  const racerCookies: string[] = [];
  const airlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const getSeats = (id: string, cookie = travelerCookie) =>
    http().get(`/api/flight-bookings/${id}/seats`).set('Cookie', cookie);
  const pick = (id: string, body: object, cookie = travelerCookie) =>
    http()
      .patch(`/api/flight-bookings/${id}/seat`)
      .set('Cookie', cookie)
      .send(body);
  const bookings = () => connection.collection('flight_bookings');
  const assignments = () => connection.collection('flight_seat_assignments');
  const service = () => testApp.app.get(FlightCheckoutService);

  // A flight with one ECONOMY cabin (A-F) of `seats` seats.
  const insertFlight = async (
    fields: {
      seats?: number;
      origin?: string;
      destination?: string;
      departInHours?: number;
    } = {},
  ): Promise<Flight> => {
    const {
      seats = 120,
      origin = 'CAI',
      destination = 'DXB',
      departInHours = 48,
    } = fields;
    const flightId = new Types.ObjectId();
    const cabinId = new Types.ObjectId();
    const departure = new Date(Date.now() + departInHours * HOUR);
    const arrival = new Date(departure.getTime() + 4 * HOUR);
    const departureLocal = utcToLocalDateTime(departure, ZONES[origin]);
    await connection.collection('flights').insertOne({
      _id: flightId,
      airlineId,
      flightNumber: `NL${Math.floor(Math.random() * 9000) + 1000}`,
      originAirportId: origin,
      destinationAirportId: destination,
      departureLocal,
      arrivalLocal: utcToLocalDateTime(arrival, ZONES[destination]),
      departureLocalDate: departureLocal.slice(0, 10),
      departureUtc: departure,
      arrivalUtc: arrival,
      status: 'SCHEDULED',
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
          maxWeightKgPerBag: 23,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });
    return { flightId: flightId.toString(), cabinId: cabinId.toString() };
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
  const oneWay = (flight: Flight, passengers: object[] = [passenger()]) => ({
    tripType: 'ONE_WAY',
    segments: [{ direction: 'OUTBOUND', ...flight }],
    passengers,
  });
  const roundTrip = (
    outbound: Flight,
    inbound: Flight,
    passengers: object[] = [passenger()],
  ) => ({
    tripType: 'ROUND_TRIP',
    segments: [
      { direction: 'OUTBOUND', ...outbound },
      { direction: 'RETURN', ...inbound },
    ],
    passengers,
  });
  // Books through FLT-22 and returns the booking id and its passengers' ids, in request order.
  const book = async (body: object, cookie = travelerCookie) => {
    const res = await http()
      .post('/api/flight-bookings')
      .set('Cookie', cookie)
      .send(body);
    expect(res.status).toBe(201);
    const id = res.body.id as string;
    const seats = await getSeats(id, cookie);
    expect(seats.status).toBe(200);
    return {
      id,
      passengerIds: (seats.body as SeatsView).passengers.map((each) => each.id),
    };
  };
  const roundTripFlights = async () => ({
    outbound: await insertFlight({ departInHours: 24 }),
    inbound: await insertFlight({
      origin: 'DXB',
      destination: 'CAI',
      departInHours: 72,
    }),
  });
  const setStatus = (id: string, status: string) =>
    bookings().updateOne({ _id: new Types.ObjectId(id) }, { $set: { status } });
  const seatsOfBooking = (id: string) =>
    assignments()
      .find({ bookingId: new Types.ObjectId(id) })
      .toArray();
  const takenOn = async (flight: Flight) =>
    (
      await assignments()
        .find({ flightId: new Types.ObjectId(flight.flightId) })
        .toArray()
    )
      .map((each) => each.seat as string)
      .sort();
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
    await connection.collection('airlines').insertOne({
      _id: airlineId,
      name: 'Nile Air',
      code: 'NL',
      isActive: true,
      baggagePolicy: null,
    });
    const users = [
      { email: 'traveler@example.com' },
      { email: 'other@example.com' },
      { email: 'unverified@example.com', emailVerifiedAt: null },
      { email: 'admin@example.com', role: 'ADMIN' },
      {
        email: 'moderator@example.com',
        role: 'AIRLINE_MODERATOR',
        moderatorAssignment: {
          providerType: 'AIRLINE',
          providerId: airlineId,
          assignedAt: new Date(),
          assignedBy: new Types.ObjectId(),
        },
      },
      ...Array.from({ length: RACERS }, (_, index) => ({
        email: `racer${index}@example.com`,
      })),
    ];
    for (const user of users) {
      await insertUser(connection, { ...user, password: PASSWORD });
    }
    travelerCookie = await login('traveler@example.com');
    otherCookie = await login('other@example.com');
    unverifiedCookie = await login('unverified@example.com');
    moderatorCookie = await login('moderator@example.com');
    adminCookie = await login('admin@example.com');
    for (let index = 0; index < RACERS; index++) {
      racerCookies.push(await login(`racer${index}@example.com`));
    }
  });

  afterAll(async () => {
    await testApp?.close();
  });

  // ==========================================
  // GET /api/flight-bookings/:id/seats
  // ==========================================

  describe('GET /api/flight-bookings/:id/seats', () => {
    it("shows each flight's generated seat map and the passengers who can choose", async () => {
      const { outbound, inbound } = await roundTripFlights();
      const { id, passengerIds } = await book(
        roundTrip(outbound, inbound, [passenger(), infant()]),
      );

      const res = await getSeats(id);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        bookingId: id,
        status: 'PENDING_PAYMENT',
        segments: [
          {
            direction: 'OUTBOUND',
            flightId: outbound.flightId,
            flightNumber: expect.stringMatching(/^NL\d{4}$/) as unknown,
            cabin: {
              id: outbound.cabinId,
              cabinClass: 'ECONOMY',
              capacity: 120,
              seatLetters: 'ABCDEF',
              rowCount: 20,
            },
            takenSeats: [],
          },
          expect.objectContaining({
            direction: 'RETURN',
            flightId: inbound.flightId,
          }) as unknown,
        ],
        passengers: [
          {
            id: passengerIds[0],
            fullName: 'Jane Traveler',
            passengerType: 'ADULT',
            seats: [],
          },
          {
            id: passengerIds[1],
            fullName: 'Baby Traveler',
            passengerType: 'INFANT',
            seats: [],
          },
        ],
      });
    });
  });

  // ==========================================
  // PATCH /api/flight-bookings/:id/seat
  // ==========================================

  describe('PATCH /api/flight-bookings/:id/seat', () => {
    it('chooses a seat on a Pending Payment booking; everyone on the flight then sees it taken, and no seat count changes', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const theirs = await book(oneWay(flight), otherCookie);
      const countersBefore = await cabinOf(flight.flightId);

      const res = await pick(mine.id, {
        passengerId: mine.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '14c',
      });

      expect(res.status).toBe(200);
      const view = res.body as SeatsView;
      expect(view.passengers[0].seats).toEqual([
        { direction: 'OUTBOUND', seat: '14C' },
      ]);
      expect(view.segments[0].takenSeats).toEqual(['14C']);
      const other = (await getSeats(theirs.id, otherCookie)).body as SeatsView;
      expect(other.segments[0].takenSeats).toEqual(['14C']);
      expect(other.passengers[0].seats).toEqual([]);
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toEqual(countersBefore);
      expectInvariant(cabin);
    });

    it('chooses a seat per flight of a round trip; RETURN is refused on a one-way booking', async () => {
      const { outbound, inbound } = await roundTripFlights();
      const trip = await book(roundTrip(outbound, inbound));
      const passengerId = trip.passengerIds[0];

      expect(
        (
          await pick(trip.id, {
            passengerId,
            direction: 'OUTBOUND',
            seat: '3A',
          })
        ).status,
      ).toBe(200);
      const res = await pick(trip.id, {
        passengerId,
        direction: 'RETURN',
        seat: '20F',
      });

      expect(res.status).toBe(200);
      expect((res.body as SeatsView).passengers[0].seats).toEqual([
        { direction: 'OUTBOUND', seat: '3A' },
        { direction: 'RETURN', seat: '20F' },
      ]);
      expect(await takenOn(outbound)).toEqual(['3A']);
      expect(await takenOn(inbound)).toEqual(['20F']);

      const single = await book(oneWay(await insertFlight()));
      const refused = await pick(single.id, {
        passengerId: single.passengerIds[0],
        direction: 'RETURN',
        seat: '1A',
      });
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: 'VALIDATION_FAILED',
        details: { direction: [expect.any(String)] },
      });
    });

    it('changes a seat in one step: the old seat is freed for anyone and the passenger keeps exactly one', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const theirs = await book(oneWay(flight), otherCookie);
      const passengerId = mine.passengerIds[0];
      await pick(mine.id, { passengerId, direction: 'OUTBOUND', seat: '14C' });

      const res = await pick(mine.id, {
        passengerId,
        direction: 'OUTBOUND',
        seat: '15A',
      });

      expect(res.status).toBe(200);
      expect(await seatsOfBooking(mine.id)).toEqual([
        expect.objectContaining({ seat: '15A' }),
      ]);
      expect(
        (
          await pick(
            theirs.id,
            {
              passengerId: theirs.passengerIds[0],
              direction: 'OUTBOUND',
              seat: '14C',
            },
            otherCookie,
          )
        ).status,
      ).toBe(200);
      expect(await takenOn(flight)).toEqual(['14C', '15A']);
    });

    it('keeps the old seat when the new one is taken (409 SEAT_TAKEN)', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const theirs = await book(oneWay(flight), otherCookie);
      const passengerId = mine.passengerIds[0];
      await pick(mine.id, { passengerId, direction: 'OUTBOUND', seat: '14C' });
      await pick(
        theirs.id,
        {
          passengerId: theirs.passengerIds[0],
          direction: 'OUTBOUND',
          seat: '15A',
        },
        otherCookie,
      );

      const res = await pick(mine.id, {
        passengerId,
        direction: 'OUTBOUND',
        seat: '15A',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SEAT_TAKEN');
      const view = (await getSeats(mine.id)).body as SeatsView;
      expect(view.passengers[0].seats).toEqual([
        { direction: 'OUTBOUND', seat: '14C' },
      ]);
      expect(await takenOn(flight)).toEqual(['14C', '15A']);
    });

    it('choosing the seat the passenger already has changes nothing', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const body = {
        passengerId: mine.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '7D',
      };
      await pick(mine.id, body);
      const [before] = await seatsOfBooking(mine.id);

      const res = await pick(mine.id, body);

      expect(res.status).toBe(200);
      expect(await seatsOfBooking(mine.id)).toEqual([before]);
    });

    it('two passengers of one booking cannot share a seat', async () => {
      const flight = await insertFlight();
      const family = await book(
        oneWay(flight, [passenger(), passenger({ fullName: 'John Traveler' })]),
      );
      await pick(family.id, {
        passengerId: family.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '1A',
      });

      const res = await pick(family.id, {
        passengerId: family.passengerIds[1],
        direction: 'OUTBOUND',
        seat: '1A',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('SEAT_TAKEN');
    });

    it('rejects infants, seats outside the cabin and malformed bodies with 400, writing nothing', async () => {
      const flight = await insertFlight({ seats: 8 }); // 1A-1F, 2A, 2B
      const trip = await book(oneWay(flight, [passenger(), infant()]));
      const [adultId, infantId] = trip.passengerIds;
      const expect400 = async (body: object, field: string) => {
        const res = await pick(trip.id, body);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
          code: 'VALIDATION_FAILED',
          details: {
            [field]: expect.arrayContaining([expect.any(String)]) as unknown,
          },
        });
      };
      const valid = { passengerId: adultId, direction: 'OUTBOUND', seat: '2B' };

      await expect400({ ...valid, passengerId: infantId }, 'passengerId');
      await expect400({ ...valid, seat: '1G' }, 'seat');
      await expect400({ ...valid, seat: '2C' }, 'seat');
      await expect400({ ...valid, seat: '01A' }, 'seat');
      await expect400({ ...valid, passengerId: 'abc' }, 'passengerId');
      await expect400({ ...valid, direction: 'INBOUND' }, 'direction');
      await expect400({ ...valid, cabinId: flight.cabinId }, 'cabinId');
      await expect400({ passengerId: adultId, direction: 'OUTBOUND' }, 'seat');
      expect(await seatsOfBooking(trip.id)).toEqual([]);

      expect((await pick(trip.id, valid)).status).toBe(200);
    });

    it("returns 404 for someone else's booking, an unknown or malformed id, or a passenger not on the booking (ACC-11)", async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const body = {
        passengerId: mine.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '1A',
      };

      for (const res of [
        await getSeats(mine.id, otherCookie),
        await pick(mine.id, body, otherCookie),
        await getSeats(new Types.ObjectId().toString()),
        await pick(new Types.ObjectId().toString(), body),
        await getSeats('not-an-id'),
        await pick('not-an-id', body),
        await pick(mine.id, {
          ...body,
          passengerId: new Types.ObjectId().toString(),
        }),
      ]) {
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await seatsOfBooking(mine.id)).toEqual([]);
    });

    it('needs a session (401), the traveler role (403) and, to choose, a verified email (403)', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const body = {
        passengerId: mine.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '1A',
      };

      expect(
        (await http().get(`/api/flight-bookings/${mine.id}/seats`)).status,
      ).toBe(401);
      expect(
        (await http().patch(`/api/flight-bookings/${mine.id}/seat`).send(body))
          .status,
      ).toBe(401);
      for (const cookie of [moderatorCookie, adminCookie]) {
        expect((await getSeats(mine.id, cookie)).status).toBe(403);
        expect((await pick(mine.id, body, cookie)).status).toBe(403);
      }
      const unverified = await pick(mine.id, body, unverifiedCookie);
      expect(unverified.status).toBe(403);
      expect(unverified.body.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await seatsOfBooking(mine.id)).toEqual([]);
    });

    it('refuses a booking whose hold has ended, even before the sweep, and frees its seats (409 HOLD_EXPIRED)', async () => {
      const flight = await insertFlight();
      const mine = await book(oneWay(flight));
      const theirs = await book(oneWay(flight), otherCookie);
      const passengerId = mine.passengerIds[0];
      await pick(mine.id, { passengerId, direction: 'OUTBOUND', seat: '1A' });
      await bookings().updateOne(
        { _id: new Types.ObjectId(mine.id) },
        { $set: { holdExpiresAt: new Date(Date.now() - MINUTE) } },
      );

      const res = await pick(mine.id, {
        passengerId,
        direction: 'OUTBOUND',
        seat: '1B',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('HOLD_EXPIRED');
      expect(
        await bookings().findOne({ _id: new Types.ObjectId(mine.id) }),
      ).toMatchObject({ status: 'EXPIRED' });
      expect(await seatsOfBooking(mine.id)).toEqual([]);
      expect(
        (
          await pick(
            theirs.id,
            {
              passengerId: theirs.passengerIds[0],
              direction: 'OUTBOUND',
              seat: '1A',
            },
            otherCookie,
          )
        ).status,
      ).toBe(200);
    });

    it('allows a Confirmed booking and refuses Cancelled or Completed ones (409 INVALID_STATE_TRANSITION)', async () => {
      const flight = await insertFlight();
      const confirmed = await book(oneWay(flight));
      await setStatus(confirmed.id, 'CONFIRMED');
      const body = (trip: { passengerIds: string[] }, seat: string) => ({
        passengerId: trip.passengerIds[0],
        direction: 'OUTBOUND',
        seat,
      });

      expect((await pick(confirmed.id, body(confirmed, '1A'))).status).toBe(
        200,
      );

      for (const status of ['CANCELLED', 'COMPLETED']) {
        const trip = await book(oneWay(flight));
        await setStatus(trip.id, status);
        const res = await pick(trip.id, body(trip, '2A'));
        expect(res.status).toBe(409);
        expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
        expect(await seatsOfBooking(trip.id)).toEqual([]);
      }
    });

    it('refuses a flight that has departed (409 FLIGHT_NOT_BOOKABLE) but still allows the return flight', async () => {
      const { outbound, inbound } = await roundTripFlights();
      const trip = await book(roundTrip(outbound, inbound));
      await setStatus(trip.id, 'CONFIRMED');
      await connection.collection('flights').updateOne(
        { _id: new Types.ObjectId(outbound.flightId) },
        {
          $set: {
            status: 'DEPARTED',
            departureUtc: new Date(Date.now() - HOUR),
          },
        },
      );
      const passengerId = trip.passengerIds[0];

      const departed = await pick(trip.id, {
        passengerId,
        direction: 'OUTBOUND',
        seat: '1A',
      });
      const back = await pick(trip.id, {
        passengerId,
        direction: 'RETURN',
        seat: '1A',
      });

      expect(departed.status).toBe(409);
      expect(departed.body.code).toBe('FLIGHT_NOT_BOOKABLE');
      expect(back.status).toBe(200);
      expect(await takenOn(outbound)).toEqual([]);
      expect(await takenOn(inbound)).toEqual(['1A']);
    });
  });

  // ==========================================
  // Release (FLT-22 expiry)
  // ==========================================

  describe('release on expiry', () => {
    it("frees the booking's seats once, even when several expiries run at the same time", async () => {
      const flight = await insertFlight({ seats: 10 });
      const family = await book(
        oneWay(flight, [passenger(), passenger({ fullName: 'John Traveler' })]),
      );
      const theirs = await book(oneWay(flight), otherCookie);
      await pick(family.id, {
        passengerId: family.passengerIds[0],
        direction: 'OUTBOUND',
        seat: '1A',
      });
      await pick(family.id, {
        passengerId: family.passengerIds[1],
        direction: 'OUTBOUND',
        seat: '1B',
      });

      // As the sweep and parallel reads would: each runs its own transaction.
      const expired = await Promise.all(
        Array.from({ length: 5 }, () =>
          service().expireBooking(family.id, afterHold()),
        ),
      );

      expect(expired.filter(Boolean)).toHaveLength(1);
      expect(await seatsOfBooking(family.id)).toEqual([]);
      expect(await takenOn(flight)).toEqual([]);
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 9, heldCount: 1 });
      expectInvariant(cabin);
      expect(
        (
          await pick(
            theirs.id,
            {
              passengerId: theirs.passengerIds[0],
              direction: 'OUTBOUND',
              seat: '1A',
            },
            otherCookie,
          )
        ).status,
      ).toBe(200);
    });
  });

  // ==========================================
  // Concurrency
  // ==========================================

  describe('concurrency', () => {
    it(`${RACERS} travelers choosing the same seat at once: exactly one gets it, the others get 409 SEAT_TAKEN, never a 500`, async () => {
      const flight = await insertFlight({ seats: 30 });
      const trips: { id: string; passengerIds: string[] }[] = [];
      for (const cookie of racerCookies) {
        trips.push(await book(oneWay(flight), cookie));
      }

      const results = await Promise.all(
        trips.map((trip, index) =>
          pick(
            trip.id,
            {
              passengerId: trip.passengerIds[0],
              direction: 'OUTBOUND',
              seat: '1A',
            },
            racerCookies[index],
          ),
        ),
      );

      const statuses = results.map((res) => res.status);
      expect(statuses.filter((status) => status >= 500)).toEqual([]);
      expect(statuses.filter((status) => status === 200)).toHaveLength(1);
      expect(
        results
          .filter((res) => res.status !== 200)
          .map((res) => `${res.status} ${res.body.code}`),
      ).toEqual(Array.from({ length: RACERS - 1 }, () => '409 SEAT_TAKEN'));
      expect(
        await assignments().countDocuments({
          flightId: new Types.ObjectId(flight.flightId),
          seat: '1A',
        }),
      ).toBe(1);
      const cabin = await cabinOf(flight.flightId);
      expect(cabin).toMatchObject({ seatsAvailable: 10, heldCount: RACERS });
      expectInvariant(cabin);
    });

    it('one passenger choosing two seats at once ends with exactly one of them', async () => {
      for (let round = 0; round < 3; round++) {
        const flight = await insertFlight();
        const mine = await book(oneWay(flight));
        const choose = (seat: string) =>
          pick(mine.id, {
            passengerId: mine.passengerIds[0],
            direction: 'OUTBOUND',
            seat,
          });

        const results = await Promise.all([choose('14C'), choose('15A')]);

        for (const res of results) {
          expect([200, 409]).toContain(res.status);
        }
        const held = await seatsOfBooking(mine.id);
        expect(held).toHaveLength(1);
        expect(['14C', '15A']).toContain(held[0].seat);
        expect(await takenOn(flight)).toEqual([held[0].seat]);
      }
    });

    it('a seat choice racing the expiry never outlives the booking', async () => {
      for (let round = 0; round < 10; round++) {
        const flight = await insertFlight({ seats: 10 });
        const mine = await book(oneWay(flight));

        const [res] = await Promise.all([
          pick(mine.id, {
            passengerId: mine.passengerIds[0],
            direction: 'OUTBOUND',
            seat: '1A',
          }),
          delay(round * 2).then(() =>
            service().expireBooking(mine.id, afterHold()),
          ),
        ]);

        expect([200, 409]).toContain(res.status);
        if (res.status === 409) {
          expect(['HOLD_EXPIRED', 'CONFLICT']).toContain(res.body.code);
        }
        expect(
          await bookings().findOne({ _id: new Types.ObjectId(mine.id) }),
        ).toMatchObject({ status: 'EXPIRED' });
        expect(await seatsOfBooking(mine.id)).toEqual([]);
        const cabin = await cabinOf(flight.flightId);
        expect(cabin).toMatchObject({ seatsAvailable: 10, heldCount: 0 });
        expectInvariant(cabin);
      }
    });
  });
});
