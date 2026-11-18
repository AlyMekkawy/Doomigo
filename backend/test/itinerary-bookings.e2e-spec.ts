// ITN-27: POST /api/itineraries/:id/bookings and DELETE /api/itineraries/:id/bookings/:linkId.
// Bookings are inserted directly (as flight-bookings-list does); the routes are black boxes.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
// Days 1-2 in Cairo (2027-03-01, 2027-03-02), day 3 in Dubai (2027-03-03).
const START = '2027-03-01';

describe('Linked bookings (e2e, ITN-27)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let owner: string;
  let other: string;
  let ownerId: Types.ObjectId;
  let otherId: Types.ObjectId;
  const hotelId = new Types.ObjectId();
  // Booking references are unique per collection.
  let referenceCount = 0;
  const nextReference = (prefix: string) =>
    `${prefix}${String(++referenceCount).padStart(5, '0')}`;

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const getOne = (id: string, cookie = owner) =>
    http().get(`/api/itineraries/${id}`).set('Cookie', cookie);
  const link = (id: string, body: object, cookie = owner) =>
    http()
      .post(`/api/itineraries/${id}/bookings`)
      .set('Cookie', cookie)
      .send(body);
  const unlink = (id: string, linkId: string, cookie = owner) =>
    http()
      .delete(`/api/itineraries/${id}/bookings/${linkId}`)
      .set('Cookie', cookie);

  const newItinerary = async (cookie = owner) => {
    const res = await http()
      .post('/api/itineraries')
      .set('Cookie', cookie)
      .send({
        title: 'Egypt and Dubai',
        countryIds: ['EG', 'AE'],
        startDate: START,
      });
    expect(res.status).toBe(201);
    await connection.collection('itineraries').updateOne(
      { _id: new Types.ObjectId(res.body.id as string) },
      {
        $set: {
          days: ['cairo', 'cairo', 'dubai'].map((cityId) => ({
            _id: new Types.ObjectId(),
            cityId,
            activities: [],
            budgetEntries: [],
          })),
        },
      },
    );
    return res.body.id as string;
  };

  // A one-way flight booking from Cairo, departing at `departureUtc`.
  const insertFlight = async (
    departureUtc: string,
    status = 'CONFIRMED',
    userId = ownerId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    const departure = new Date(departureUtc);
    await connection.collection('flight_bookings').insertOne({
      _id,
      userId,
      tripType: 'ONE_WAY',
      segments: [
        {
          direction: 'OUTBOUND',
          flightId: new Types.ObjectId(),
          cabinId: new Types.ObjectId(),
          cabinClass: 'ECONOMY',
          flightSnapshot: {
            airlineId: new Types.ObjectId(),
            airlineName: 'Nile Air',
            airlineCode: 'NL',
            flightNumber: 'NL100',
            originAirportId: 'CAI',
            originCode: 'CAI',
            originTimeZone: 'Africa/Cairo',
            destinationAirportId: 'DXB',
            destinationCode: 'DXB',
            destinationTimeZone: 'Asia/Dubai',
            departureUtc: departure,
            arrivalUtc: new Date(departure.getTime() + 4 * 3_600_000),
          },
        },
      ],
      passengers: [],
      passengerCounts: { adults: 1, children: 0, infants: 0 },
      priceSnapshot: { currency: 'USD', lines: [], totalMinor: 30000 },
      status,
      bookingReference:
        status === 'PENDING_PAYMENT' ? null : nextReference('F'),
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields,
    });
    return _id.toString();
  };

  const insertHotel = async (
    checkInDate: string,
    status = 'CONFIRMED',
    userId = ownerId,
    fields: Record<string, unknown> = {},
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId,
      hotelId,
      rooms: [],
      checkInDate,
      checkOutDate: '2027-03-04',
      nightCount: 1,
      guestCount: 2,
      status,
      priceSnapshot: { currency: 'USD', totalMinor: 40000 },
      policySnapshot: null,
      bookingReference:
        status === 'PENDING_PAYMENT' ? null : nextReference('H'),
      refundDueMinor: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...fields,
    });
    return _id.toString();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    await connection.collection('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
    ] as never[]);
    await connection.collection('hotels').insertOne({
      _id: hotelId,
      name: 'Nile View',
      isActive: true,
    });
    ownerId = await insertUser(connection, {
      email: 'owner@example.com',
      password: PASSWORD,
    });
    otherId = await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    owner = await login('owner@example.com');
    other = await login('other@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('places a flight on its outbound local departure date and a hotel on its check-in, counting both', async () => {
    const id = await newItinerary();
    // 22:30 UTC on 1 March is 00:30 on 2 March in Cairo: day 2, not day 1.
    const flight = await insertFlight('2027-03-01T22:30:00.000Z');
    const hotel = await insertHotel('2027-03-03');

    const linkedFlight = await link(id, {
      bookingType: 'FLIGHT',
      bookingId: flight,
    });
    expect(linkedFlight.status).toBe(201);
    const res = await link(id, { bookingType: 'HOTEL', bookingId: hotel });
    expect(res.status).toBe(201);

    const days = res.body.days as { id: string }[];
    expect(res.body.linkedBookings).toEqual([
      expect.objectContaining({
        bookingType: 'FLIGHT',
        bookingId: flight,
        bookingReference: expect.stringMatching(/^F[0-9]{5}$/),
        status: 'CONFIRMED',
        label: 'NL100 CAI-DXB',
        date: '2027-03-02',
        dayId: days[1].id,
        category: 'TRANSPORT',
        totalMinor: 30000,
        countedMinor: 30000,
        currency: 'USD',
      }),
      expect.objectContaining({
        bookingType: 'HOTEL',
        bookingId: hotel,
        label: 'Nile View',
        date: '2027-03-03',
        dayId: days[2].id,
        category: 'ACCOMMODATION',
        countedMinor: 40000,
      }),
    ]);
    // Each in its day's city-group subtotal (ITN-09).
    expect(res.body.cityGroups).toEqual([
      expect.objectContaining({
        cityId: 'cairo',
        budgetSubtotals: [{ currency: 'USD', amountMinor: 30000 }],
      }),
      expect.objectContaining({
        cityId: 'dubai',
        budgetSubtotals: [{ currency: 'USD', amountMinor: 40000 }],
      }),
    ]);
  });

  it('follows the flight as it is now when the airline moved it (FLT-05)', async () => {
    const id = await newItinerary();
    const flightId = new Types.ObjectId();
    const booking = await insertFlight('2027-03-01T08:00:00.000Z');
    await connection
      .collection('flight_bookings')
      .updateOne(
        { _id: new Types.ObjectId(booking) },
        { $set: { 'segments.0.flightId': flightId } },
      );
    // The live flight now leaves on 3 March.
    await connection.collection('flights').insertOne({
      _id: flightId,
      departureUtc: new Date('2027-03-03T08:00:00.000Z'),
      arrivalUtc: new Date('2027-03-03T12:00:00.000Z'),
      status: 'SCHEDULED',
    });

    const res = await link(id, { bookingType: 'FLIGHT', bookingId: booking });

    expect(res.status).toBe(201);
    expect(res.body.linkedBookings[0]).toMatchObject({
      date: '2027-03-03',
      dayId: res.body.days[2].id,
    });
  });

  it('counts a cancelled booking net of its refund, live', async () => {
    const id = await newItinerary();
    const hotel = await insertHotel('2027-03-01');
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: hotel })).status,
    ).toBe(201);

    await connection
      .collection('hotel_bookings')
      .updateOne(
        { _id: new Types.ObjectId(hotel) },
        { $set: { status: 'CANCELLED', refundDueMinor: 30000 } },
      );
    const res = await getOne(id);

    expect(res.body.linkedBookings[0]).toMatchObject({
      status: 'CANCELLED',
      refundDueMinor: 30000,
      countedMinor: 10000,
    });
    expect(res.body.cityGroups[0].budgetSubtotals).toEqual([
      { currency: 'USD', amountMinor: 10000 },
    ]);
  });

  it('keeps a link whose date leaves the itinerary, unplaced and uncounted, until the dates match again', async () => {
    const id = await newItinerary();
    const hotel = await insertHotel('2027-03-01');
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: hotel })).status,
    ).toBe(201);

    const moved = await http()
      .patch(`/api/itineraries/${id}`)
      .set('Cookie', owner)
      .send({ startDate: '2027-03-05' });
    expect(moved.status).toBe(200);
    let res = await getOne(id);
    expect(res.body.linkedBookings[0]).toMatchObject({ dayId: null });
    expect(
      res.body.cityGroups.every(
        (g: { budgetSubtotals: unknown[] }) => g.budgetSubtotals.length === 0,
      ),
    ).toBe(true);

    await http()
      .patch(`/api/itineraries/${id}`)
      .set('Cookie', owner)
      .send({ startDate: '2027-02-28' });
    res = await getOne(id);
    // Now the second day.
    expect(res.body.linkedBookings[0]).toMatchObject({
      dayId: res.body.days[1].id,
    });
  });

  it("refuses a booking on no day (400), someone else's or unknown (404), unpaid (409), or linked twice (409)", async () => {
    const id = await newItinerary();
    const outside = await insertHotel('2027-04-01');
    const theirs = await insertHotel('2027-03-01', 'CONFIRMED', otherId);
    const pending = await insertHotel('2027-03-01', 'PENDING_PAYMENT');
    const expired = await insertFlight('2027-03-01T08:00:00.000Z', 'EXPIRED');
    const mine = await insertHotel('2027-03-01');

    const notADay = await link(id, {
      bookingType: 'HOTEL',
      bookingId: outside,
    });
    expect(notADay.status).toBe(400);
    expect(notADay.body.details.bookingId[0]).toContain('2027-04-01');
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: theirs })).status,
    ).toBe(404);
    expect(
      (
        await link(id, {
          bookingType: 'HOTEL',
          bookingId: new Types.ObjectId().toString(),
        })
      ).status,
    ).toBe(404);
    // The right id under the wrong type is unknown too.
    expect(
      (await link(id, { bookingType: 'FLIGHT', bookingId: mine })).status,
    ).toBe(404);
    for (const bookingId of [pending]) {
      const res = await link(id, { bookingType: 'HOTEL', bookingId });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('BOOKING_NOT_LINKABLE');
    }
    expect(
      (await link(id, { bookingType: 'FLIGHT', bookingId: expired })).body.code,
    ).toBe('BOOKING_NOT_LINKABLE');
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: mine })).status,
    ).toBe(201);
    const twice = await link(id, { bookingType: 'HOTEL', bookingId: mine });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe('ALREADY_LINKED');

    expect(
      (await link(id, { bookingType: 'CAR', bookingId: mine })).status,
    ).toBe(400);
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: 'nope' })).status,
    ).toBe(400);
  });

  it('links a booking once when the same link is sent in parallel', async () => {
    const id = await newItinerary();
    const hotel = await insertHotel('2027-03-02');

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        link(id, { bookingType: 'HOTEL', bookingId: hotel }),
      ),
    );

    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(4);
    expect((await getOne(id)).body.linkedBookings).toHaveLength(1);
  });

  it('unlinks, leaving the booking itself untouched', async () => {
    const id = await newItinerary();
    const hotel = await insertHotel('2027-03-02');
    const linked = await link(id, { bookingType: 'HOTEL', bookingId: hotel });
    const linkId = linked.body.linkedBookings[0].id as string;

    expect((await unlink(id, linkId, other)).status).toBe(404);
    const res = await unlink(id, linkId);

    expect(res.status).toBe(200);
    expect(res.body.linkedBookings).toEqual([]);
    expect(res.body.cityGroups[0].budgetSubtotals).toEqual([]);
    expect((await unlink(id, linkId)).status).toBe(404);
    expect((await unlink(id, 'nope')).status).toBe(404);
    expect(
      await connection
        .collection('hotel_bookings')
        .countDocuments({
          _id: new Types.ObjectId(hotel),
          status: 'CONFIRMED',
        }),
    ).toBe(1);
  });

  it("is the owner's only, and links never reach the public view or a clone (ACC-11)", async () => {
    const id = await newItinerary();
    const hotel = await insertHotel('2027-03-02');
    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: hotel })).status,
    ).toBe(201);
    await connection
      .collection('itineraries')
      .updateOne(
        { _id: new Types.ObjectId(id) },
        { $set: { visibility: 'PUBLIC', publishedAt: new Date() } },
      );

    expect(
      (await link(id, { bookingType: 'HOTEL', bookingId: hotel }, other))
        .status,
    ).toBe(404);
    expect((await getOne(id, other)).status).toBe(404);
    expect(
      (await http().post(`/api/itineraries/${id}/bookings`).send({})).status,
    ).toBe(401);

    const publicView = await http().get(`/api/itineraries/public/${id}`);
    expect(publicView.status).toBe(200);
    expect(publicView.body).not.toHaveProperty('linkedBookings');
    expect(publicView.body.cityGroups[0].budgetSubtotals).toEqual([]);

    const clone = await http()
      .post(`/api/itineraries/${id}/clone`)
      .set('Cookie', other);
    expect(clone.status).toBe(201);
    expect(clone.body.linkedBookings).toEqual([]);
    expect(
      (await getOne(clone.body.id as string, other)).body.linkedBookings,
    ).toEqual([]);
  });
});
