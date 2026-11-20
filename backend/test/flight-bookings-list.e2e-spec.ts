// FLT-25: GET /api/flight-bookings (your bookings grouped as Upcoming, Past and Cancelled) and
// GET /api/flight-bookings/:id ("open full details"). Bookings are inserted directly, so each
// group can be set up at any point in time; the routes are black boxes.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('GET /api/flight-bookings (e2e, FLT-25)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let traveler: string;
  let other: string;
  let moderator: string;
  let travelerId: Types.ObjectId;
  let otherId: Types.ObjectId;
  const airlineId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const list = (
    query: Record<string, string | number> = {},
    cookie = traveler,
  ) => http().get('/api/flight-bookings').query(query).set('Cookie', cookie);
  const references = (res: request.Response) =>
    (res.body.items as { bookingReference: string }[]).map(
      (item) => item.bookingReference,
    );

  // A flight of the booking, departing `offsetMs` from now (negative: already departed).
  const segment = (
    direction: 'OUTBOUND' | 'RETURN',
    offsetMs: number,
    flightNumber = 'NL1234',
  ) => {
    const departureUtc = new Date(Date.now() + offsetMs);
    return {
      direction,
      flightId: new Types.ObjectId(),
      cabinId: new Types.ObjectId(),
      cabinClass: 'ECONOMY',
      flightSnapshot: {
        airlineId,
        airlineName: 'Nile Air',
        airlineCode: 'NL',
        flightNumber,
        originAirportId: direction === 'OUTBOUND' ? 'CAI' : 'DXB',
        originTimeZone:
          direction === 'OUTBOUND' ? 'Africa/Cairo' : 'Asia/Dubai',
        destinationAirportId: direction === 'OUTBOUND' ? 'DXB' : 'CAI',
        destinationTimeZone:
          direction === 'OUTBOUND' ? 'Asia/Dubai' : 'Africa/Cairo',
        departureUtc,
        arrivalUtc: new Date(departureUtc.getTime() + 4 * HOUR),
      },
    };
  };
  const insertBooking = async (
    reference: string | null,
    status: string,
    segments: ReturnType<typeof segment>[],
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const now = new Date();
    await connection.collection('flight_bookings').insertOne({
      _id,
      userId: travelerId,
      tripType: segments.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
      segments,
      passengers: [
        {
          _id: new Types.ObjectId(),
          fullName: 'Layla Hassan',
          passengerType: 'ADULT',
          dateOfBirth: '1990-05-17',
          documentNumber: 'A1234567',
          extraBags: [],
          ticketNumber: reference ? `${reference}-1` : null,
        },
        {
          _id: new Types.ObjectId(),
          fullName: 'Omar Hassan',
          passengerType: 'CHILD',
          dateOfBirth: '2018-03-02',
          documentNumber: 'B7654321',
          extraBags: [],
          ticketNumber: reference ? `${reference}-2` : null,
        },
      ],
      passengerCounts: { adults: 1, children: 1, infants: 0 },
      priceSnapshot: { currency: 'USD', lines: [], totalMinor: 20000 },
      status,
      holdExpiresAt:
        status === 'PENDING_PAYMENT'
          ? new Date(now.getTime() + 5 * 60_000)
          : null,
      bookingReference: reference,
      confirmedAt: reference ? now : null,
      policySnapshots: [],
      createdAt: now,
      updatedAt: now,
      ...fields,
    });
    return _id.toString();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    travelerId = await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    otherId = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'ops@nile.test',
      password: PASSWORD,
      role: 'AIRLINE_MODERATOR',
      moderatorAssignment: {
        providerType: 'AIRLINE',
        providerId: airlineId,
        assignedAt: new Date(),
        assignedBy: new Types.ObjectId(),
      },
    });
    traveler = await login('traveler@example.com');
    other = await login('other@example.com');
    moderator = await login('ops@nile.test');

    // Upcoming: departing in 10 days, in 2 days, and a round trip whose outbound has already
    // departed but whose return is in 3 days (still upcoming).
    await insertBooking('UPLATE', 'CONFIRMED', [segment('OUTBOUND', 10 * DAY)]);
    await insertBooking('UPSOON', 'CONFIRMED', [
      segment('OUTBOUND', 2 * DAY, 'NL2002'),
    ]);
    await insertBooking('MIDWAY', 'CONFIRMED', [
      segment('OUTBOUND', -2 * DAY),
      segment('RETURN', 3 * DAY),
    ]);
    // Past: a one-way flown 5 days ago, a round trip whose return flew 1 day ago, a Completed one.
    await insertBooking('FLOWN5', 'CONFIRMED', [segment('OUTBOUND', -5 * DAY)]);
    await insertBooking('FLOWN1', 'CONFIRMED', [
      segment('OUTBOUND', -6 * DAY),
      segment('RETURN', -1 * DAY),
    ]);
    await insertBooking('DONE30', 'COMPLETED', [
      segment('OUTBOUND', -30 * DAY),
    ]);
    // Cancelled: by the airline (FLT-06) a day ago, and an older one.
    await insertBooking('CANCEL', 'CANCELLED', [segment('OUTBOUND', 4 * DAY)], {
      cancelledAt: new Date(Date.now() - DAY),
      cancelledBy: 'AIRLINE',
      cancellationReason: 'Aircraft unavailable',
      refundDueMinor: 20000,
    });
    await insertBooking(
      'OLDCXL',
      'CANCELLED',
      [segment('OUTBOUND', 20 * DAY)],
      {
        cancelledAt: new Date(Date.now() - 7 * DAY),
        cancelledBy: 'AIRLINE',
        refundDueMinor: 20000,
      },
    );
    // Never listed: an unpaid hold and an expired one.
    await insertBooking(null, 'PENDING_PAYMENT', [
      segment('OUTBOUND', 6 * DAY),
    ]);
    await insertBooking(null, 'EXPIRED', [segment('OUTBOUND', 6 * DAY)]);
    // Someone else's.
    await insertBooking('OTHERS', 'CONFIRMED', [segment('OUTBOUND', DAY)], {
      userId: otherId,
    });
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('lists Upcoming by default, soonest departure first, a round trip with its return ahead included', async () => {
    const res = await list();

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 3 });
    // MIDWAY's first flight departed 2 days ago: it sorts first by its first departure.
    expect(references(res)).toEqual(['MIDWAY', 'UPSOON', 'UPLATE']);
    expect(references(await list({ group: 'UPCOMING' }))).toEqual(
      references(res),
    );
  });

  it('shows each row with its reference, flights, dates, passengers, cabin and status, without passports', async () => {
    const res = await list({ group: 'UPCOMING' });
    const item = (res.body.items as Record<string, unknown>[]).find(
      (row) => row.bookingReference === 'UPSOON',
    )!;

    expect(item).toEqual({
      id: expect.any(String),
      status: 'CONFIRMED',
      bookingReference: 'UPSOON',
      tripType: 'ONE_WAY',
      segments: [
        {
          direction: 'OUTBOUND',
          flight: {
            id: expect.any(String),
            flightNumber: 'NL2002',
            airline: {
              id: airlineId.toHexString(),
              name: 'Nile Air',
              code: 'NL',
            },
            originAirportId: 'CAI',
            destinationAirportId: 'DXB',
            departure: {
              utc: expect.any(String),
              local: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/),
              timeZone: 'Africa/Cairo',
              utcOffset: expect.stringMatching(/^[+-]\d{2}:\d{2}$/),
            },
            arrival: expect.objectContaining({ timeZone: 'Asia/Dubai' }),
          },
          cabin: { id: expect.any(String), cabinClass: 'ECONOMY' },
        },
      ],
      passengers: [
        { fullName: 'Layla Hassan', passengerType: 'ADULT' },
        { fullName: 'Omar Hassan', passengerType: 'CHILD' },
      ],
      passengerCounts: { adults: 1, children: 1, infants: 0 },
      price: { currency: 'USD', totalMinor: 20000 },
      createdAt: expect.any(String),
      confirmedAt: expect.any(String),
      cancelledAt: null,
    });
    expect(JSON.stringify(res.body)).not.toContain('A1234567');
    expect(JSON.stringify(res.body)).not.toContain('1990-05-17');
  });

  it('lists Past: Confirmed with every flight departed and Completed, latest last departure first', async () => {
    const res = await list({ group: 'PAST' });

    expect(res.body.total).toBe(3);
    expect(references(res)).toEqual(['FLOWN1', 'FLOWN5', 'DONE30']);
    expect(
      (res.body.items as { status: string }[]).map((item) => item.status),
    ).toEqual(['CONFIRMED', 'CONFIRMED', 'COMPLETED']);
  });

  it('lists Cancelled, most recently cancelled first', async () => {
    const res = await list({ group: 'CANCELLED' });

    expect(references(res)).toEqual(['CANCEL', 'OLDCXL']);
    expect(res.body.items[0]).toMatchObject({
      status: 'CANCELLED',
      cancelledAt: expect.any(String),
    });
  });

  it("never lists Pending Payment, Expired or another user's bookings (ACC-11)", async () => {
    const all = [
      ...references(await list({ group: 'UPCOMING', limit: 100 })),
      ...references(await list({ group: 'PAST', limit: 100 })),
      ...references(await list({ group: 'CANCELLED', limit: 100 })),
    ];

    expect(all).toHaveLength(8);
    expect(all).not.toContain(null);
    expect(all).not.toContain('OTHERS');
    expect(references(await list({}, other))).toEqual(['OTHERS']);
  });

  it('pages through a group (GEN-05)', async () => {
    const first = await list({ group: 'UPCOMING', page: 1, limit: 2 });
    const second = await list({ group: 'UPCOMING', page: 2, limit: 2 });

    expect(first.body).toMatchObject({ page: 1, limit: 2, total: 3 });
    expect(references(first)).toEqual(['MIDWAY', 'UPSOON']);
    expect(references(second)).toEqual(['UPLATE']);
  });

  it('opens a listed booking in full, with why and when it was cancelled', async () => {
    const row = (await list({ group: 'CANCELLED' })).body.items[0] as {
      id: string;
    };

    const res = await http()
      .get(`/api/flight-bookings/${row.id}`)
      .set('Cookie', traveler);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      id: row.id,
      status: 'CANCELLED',
      bookingReference: 'CANCEL',
      cancelledAt: expect.any(String),
      cancelledBy: 'AIRLINE',
      cancellationReason: 'Aircraft unavailable',
      refundDueMinor: 20000,
      refund: null,
      passengers: [
        expect.objectContaining({
          documentNumber: 'A1234567',
          ticketNumber: 'CANCEL-1',
        }),
        expect.objectContaining({ fullName: 'Omar Hassan' }),
      ],
    });
    // Someone else's booking stays hidden behind 404.
    expect(
      (await http().get(`/api/flight-bookings/${row.id}`).set('Cookie', other))
        .status,
    ).toBe(404);
  });

  it('shows no cancellation facts on a booking that is not cancelled', async () => {
    const row = (await list()).body.items[0] as { id: string };

    const res = await http()
      .get(`/api/flight-bookings/${row.id}`)
      .set('Cookie', traveler);

    expect(res.body).toMatchObject({
      status: 'CONFIRMED',
      cancelledAt: null,
      cancelledBy: null,
      cancellationReason: null,
      refundDueMinor: null,
    });
  });

  it('rejects an unknown group, a bad page or an unknown field (400)', async () => {
    for (const query of [
      { group: 'SOON' },
      { group: 'upcoming' },
      { page: 0 },
      { limit: 101 },
      { status: 'CONFIRMED' },
    ] as Record<string, string | number>[]) {
      const res = await list(query);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
    }
  });

  it('needs a session and the traveler role', async () => {
    expect((await http().get('/api/flight-bookings')).status).toBe(401);
    expect((await list({}, moderator)).status).toBe(403);
  });
});
