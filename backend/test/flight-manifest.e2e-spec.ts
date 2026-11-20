// FLT-29: an airline moderator views, per flight, its bookings (reference, passenger names, cabin,
// seats and status) and the seats remaining per cabin, and exports the passenger list as CSV:
//   GET /api/flights/:id/bookings
//   GET /api/flights/:id/passengers/export
// The flight, bookings and seat choices are inserted directly; the routes are black boxes.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;

interface Row {
  bookingReference: string | null;
  status: string;
  direction: string;
  cabin: { cabinClass: string };
  passengers: {
    fullName: string;
    passengerType: string;
    seat: string | null;
  }[];
}

describe('FLT-29 flight bookings and passenger list (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let moderator: string;
  let otherModerator: string;
  let traveler: string;
  let travelerId: Types.ObjectId;
  const airlineId = new Types.ObjectId();
  const otherAirlineId = new Types.ObjectId();
  const flightId = new Types.ObjectId();
  const economy = new Types.ObjectId();
  const business = new Types.ObjectId();
  const otherFlightId = new Types.ObjectId();
  const departure = new Date(Date.now() + 48 * HOUR);

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const bookings = (
    query: Record<string, string | number> = {},
    cookie = moderator,
    id = flightId.toString(),
  ) =>
    http()
      .get(`/api/flights/${id}/bookings`)
      .query(query)
      .set('Cookie', cookie);
  const exportCsv = (cookie = moderator, id = flightId.toString()) =>
    http()
      .get(`/api/flights/${id}/passengers/export`)
      .set('Cookie', cookie)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const references = (res: request.Response) =>
    (res.body.items as Row[]).map((row) => row.bookingReference);

  const insertFlight = (
    _id: Types.ObjectId,
    airline: Types.ObjectId,
    flightNumber: string,
  ) =>
    connection.collection('flights').insertOne({
      _id,
      airlineId: airline,
      flightNumber,
      originAirportId: 'CAI',
      destinationAirportId: 'DXB',
      departureLocal: utcToLocalDateTime(departure, 'Africa/Cairo'),
      arrivalLocal: utcToLocalDateTime(
        new Date(departure.getTime() + 4 * HOUR),
        'Asia/Dubai',
      ),
      departureLocalDate: utcToLocalDateTime(departure, 'Africa/Cairo').slice(
        0,
        10,
      ),
      departureUtc: departure,
      arrivalUtc: new Date(departure.getTime() + 4 * HOUR),
      status: 'SCHEDULED',
      cabins: [
        {
          _id: economy,
          cabinClass: 'ECONOMY',
          capacity: 6,
          seatsAvailable: 2,
          heldCount: 1,
          confirmedCount: 3,
          priceMinor: 10000,
          fares: { adultMinor: 10000, childMinor: 10000, infantMinor: 1000 },
          currency: 'USD',
          freeBagCount: 1,
          maxWeightKgPerBag: 23,
        },
        {
          _id: business,
          cabinClass: 'BUSINESS',
          capacity: 2,
          seatsAvailable: 1,
          heldCount: 0,
          confirmedCount: 1,
          priceMinor: 50000,
          fares: { adultMinor: 50000, childMinor: 50000, infantMinor: 5000 },
          currency: 'USD',
          freeBagCount: 2,
          maxWeightKgPerBag: 32,
        },
      ],
      cancelledAt: null,
      cancellationReason: null,
      lastScheduleChangeAt: null,
    });

  const leg = (
    direction: 'OUTBOUND' | 'RETURN',
    flight: Types.ObjectId,
    cabinId: Types.ObjectId,
    cabinClass: string,
  ) => ({
    direction,
    flightId: flight,
    cabinId,
    cabinClass,
    flightSnapshot: {
      airlineId,
      airlineName: 'Nile Air',
      airlineCode: 'NL',
      flightNumber: 'NL100',
      originAirportId: 'CAI',
      originTimeZone: 'Africa/Cairo',
      destinationAirportId: 'DXB',
      destinationTimeZone: 'Asia/Dubai',
      departureUtc: departure,
      arrivalUtc: new Date(departure.getTime() + 4 * HOUR),
    },
  });
  // A booking with these passengers ([name, type, seat?]); `createdMinutesAgo` orders them.
  const insertBooking = async (
    reference: string | null,
    status: string,
    segments: ReturnType<typeof leg>[],
    passengers: [string, string, string?][],
    createdMinutesAgo: number,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const people = passengers.map(([fullName, passengerType]) => ({
      _id: new Types.ObjectId(),
      fullName,
      passengerType,
      dateOfBirth: passengerType === 'INFANT' ? '2025-06-01' : '1990-05-17',
      documentNumber: `DOC-${fullName.length}`,
      extraBags: [],
      ticketNumber: reference ? `${reference}-${fullName.slice(0, 2)}` : null,
    }));
    const created = new Date(Date.now() - createdMinutesAgo * 60_000);
    await connection.collection('flight_bookings').insertOne({
      _id,
      userId: travelerId,
      tripType: segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
      segments,
      passengers: people,
      passengerCounts: { adults: 1, children: 0, infants: 0 },
      priceSnapshot: { currency: 'USD', lines: [], totalMinor: 20000 },
      status,
      holdExpiresAt: null,
      bookingReference: reference,
      confirmedAt: reference ? created : null,
      policySnapshots: [],
      createdAt: created,
      updatedAt: created,
      ...fields,
    });
    // FLT-28: the chosen seats on this flight.
    for (const [index, [, , seat]] of passengers.entries()) {
      if (!seat) continue;
      const segment = segments.find((s) => s.flightId.equals(flightId))!;
      await connection.collection('flight_seat_assignments').insertOne({
        bookingId: _id,
        passengerId: people[index]._id,
        flightId,
        cabinId: segment.cabinId,
        seat,
        createdAt: created,
        updatedAt: created,
      });
    }
    return _id.toString();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    // GEN-06: the flight response shows times in each airport's zone, from the airport list.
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
    moderator = await login('ops@nile.test');
    otherModerator = await login('ops@gulf.test');
    traveler = await login('traveler@example.com');

    await insertFlight(flightId, airlineId, 'NL100');
    await insertFlight(otherFlightId, airlineId, 'NL200');

    const eco = leg('OUTBOUND', flightId, economy, 'ECONOMY');
    // Oldest first: FAMILY (adult 3B, child 3A, infant on lap), then a round trip whose RETURN is
    // this flight (in Business, seat 1A), then a cancelled one, a completed one.
    await insertBooking(
      'FAMILY',
      'CONFIRMED',
      [eco],
      [
        ['Layla Hassan', 'ADULT', '3B'],
        ['Omar Hassan', 'CHILD', '3A'],
        ['Nour Hassan', 'INFANT'],
      ],
      50,
    );
    await insertBooking(
      'RETURN',
      'CONFIRMED',
      [
        leg('OUTBOUND', otherFlightId, economy, 'ECONOMY'),
        leg('RETURN', flightId, business, 'BUSINESS'),
      ],
      [['Ahmed Fathy', 'ADULT', '1A']],
      40,
    );
    await insertBooking(
      'CANCEL',
      'CANCELLED',
      [eco],
      [['Mona Saleh', 'ADULT']],
      30,
      { cancelledAt: new Date(), cancelledBy: 'AIRLINE' },
    );
    await insertBooking(
      'FLOWN1',
      'COMPLETED',
      [eco],
      [['=HYPERLINK("http://evil")', 'ADULT', '2C']],
      20,
    );
    // Never shown: an unpaid hold, an expired one, and a booking on another flight.
    await insertBooking(
      null,
      'PENDING_PAYMENT',
      [eco],
      [['Pending Person', 'ADULT']],
      10,
    );
    await insertBooking(
      null,
      'EXPIRED',
      [eco],
      [['Expired Person', 'ADULT']],
      5,
    );
    await insertBooking(
      'ELSEWH',
      'CONFIRMED',
      [leg('OUTBOUND', otherFlightId, economy, 'ECONOMY')],
      [['Someone Else', 'ADULT']],
      1,
    );
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('GET /api/flights/:id/bookings', () => {
    it("lists the flight's Confirmed, Completed and Cancelled bookings, oldest first, never holds or other flights", async () => {
      const res = await bookings();

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 4 });
      expect(references(res)).toEqual(['FAMILY', 'RETURN', 'CANCEL', 'FLOWN1']);
    });

    it('shows each booking with its reference, passenger names, cabin, seats on this flight and status', async () => {
      const items = (await bookings()).body.items as Row[];

      expect(items[0]).toMatchObject({
        bookingReference: 'FAMILY',
        status: 'CONFIRMED',
        direction: 'OUTBOUND',
        cabin: { cabinClass: 'ECONOMY' },
        passengers: [
          { fullName: 'Layla Hassan', passengerType: 'ADULT', seat: '3B' },
          { fullName: 'Omar Hassan', passengerType: 'CHILD', seat: '3A' },
          { fullName: 'Nour Hassan', passengerType: 'INFANT', seat: null },
        ],
      });
      // A round trip shows the leg on this flight: its return, in Business.
      expect(items[1]).toMatchObject({
        bookingReference: 'RETURN',
        direction: 'RETURN',
        cabin: { cabinClass: 'BUSINESS' },
        passengers: [{ fullName: 'Ahmed Fathy', seat: '1A' }],
      });
      expect(items[2]).toMatchObject({
        bookingReference: 'CANCEL',
        status: 'CANCELLED',
        cancelledBy: 'AIRLINE',
        passengers: [{ fullName: 'Mona Saleh', seat: null }],
      });
      // Passports and dates of birth are never shown.
      const text = JSON.stringify(items);
      expect(text).not.toContain('DOC-');
      expect(text).not.toContain('1990-05-17');
    });

    it('shows the seats remaining per cabin, and the flight', async () => {
      const res = await bookings();

      expect(res.body.seatsRemaining).toEqual([
        {
          cabinId: economy.toString(),
          cabinClass: 'ECONOMY',
          capacity: 6,
          seatsRemaining: 2,
        },
        {
          cabinId: business.toString(),
          cabinClass: 'BUSINESS',
          capacity: 2,
          seatsRemaining: 1,
        },
      ]);
      expect(res.body.flight).toMatchObject({
        id: flightId.toString(),
        flightNumber: 'NL100',
        status: 'SCHEDULED',
      });
    });

    it('filters by one status and pages through (GEN-05)', async () => {
      expect(references(await bookings({ status: 'CANCELLED' }))).toEqual([
        'CANCEL',
      ]);
      expect(references(await bookings({ status: 'CONFIRMED' }))).toEqual([
        'FAMILY',
        'RETURN',
      ]);
      const second = await bookings({ page: 2, limit: 3 });
      expect(second.body).toMatchObject({ page: 2, limit: 3, total: 4 });
      expect(references(second)).toEqual(['FLOWN1']);
    });

    it('rejects a hidden or unknown status, a bad page or an unknown field (400)', async () => {
      for (const query of [
        { status: 'PENDING_PAYMENT' },
        { status: 'EXPIRED' },
        { status: 'SOON' },
        { limit: 101 },
        { group: 'UPCOMING' },
      ] as Record<string, string | number>[]) {
        const res = await bookings(query);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
      }
    });
  });

  describe('GET /api/flights/:id/passengers/export', () => {
    it('downloads the passenger list as a CSV attachment, in seat order, without cancelled passengers', async () => {
      const res = await exportCsv();

      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
      expect(res.headers['content-disposition']).toMatch(
        /^attachment; filename="passengers-NL100-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      expect(res.headers['cache-control']).toBe('no-store');
      const csv = (res.body as Buffer).toString('utf8');
      expect(csv.startsWith('﻿')).toBe(true);
      const lines = csv.slice(1).split('\r\n');
      expect(lines.at(-1)).toBe('');
      expect(lines.slice(0, -1)).toEqual([
        'Booking reference,Passenger name,Passenger type,Cabin,Seat,Ticket number',
        'RETURN,Ahmed Fathy,ADULT,BUSINESS,1A,RETURN-Ah',
        // A traveler-typed formula is never run by a spreadsheet: apostrophe, then quoted.
        `FLOWN1,"'=HYPERLINK(""http://evil"")",ADULT,ECONOMY,2C,FLOWN1-=H`,
        'FAMILY,Omar Hassan,CHILD,ECONOMY,3A,FAMILY-Om',
        'FAMILY,Layla Hassan,ADULT,ECONOMY,3B,FAMILY-La',
        'FAMILY,Nour Hassan,INFANT,ECONOMY,,FAMILY-No',
      ]);
      expect(csv).not.toContain('Mona Saleh');
      expect(csv).not.toContain('Pending Person');
      expect(csv).not.toContain('Someone Else');
      expect(csv).not.toContain('DOC-');
    });

    it('exports an empty list (header only) for a flight with no passengers', async () => {
      const empty = new Types.ObjectId();
      await insertFlight(empty, airlineId, 'NL300');

      const res = await exportCsv(moderator, empty.toString());

      expect((res.body as Buffer).toString('utf8')).toBe(
        '﻿Booking reference,Passenger name,Passenger type,Cabin,Seat,Ticket number\r\n',
      );
    });
  });

  describe('access (ACC-11)', () => {
    it.each([
      ['bookings', (cookie: string, id?: string) => bookings({}, cookie, id)],
      ['export', (cookie: string, id?: string) => exportCsv(cookie, id)],
    ] as const)(
      "%s: guest 401; traveler and another airline's moderator 403; unknown or malformed flight 404",
      async (_, call) => {
        expect(
          (await http().get(`/api/flights/${flightId.toString()}/bookings`))
            .status,
        ).toBe(401);
        expect((await call(traveler)).status).toBe(403);
        expect((await call(otherModerator)).status).toBe(403);
        expect(
          (await call(moderator, new Types.ObjectId().toString())).status,
        ).toBe(404);
        expect((await call(moderator, 'not-an-id')).status).toBe(404);
      },
    );
  });
});
