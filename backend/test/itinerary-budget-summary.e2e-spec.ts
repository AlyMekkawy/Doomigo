// ITN-18 (with ITN-14): GET /api/itineraries/:id/budget-summary. The exchange-rate API is replaced
// by a fake (FX_RATES_CLIENT), so the daily fetch, the database cache and the API being down can
// all be played out. The tests run in order: the rates' cache and retry state carry over.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  FX_RATES_CLIENT,
  type FetchedRates,
  type FxRatesClient,
} from '../src/modules/fx/fx-rates.client';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

class FakeFxRates implements FxRatesClient {
  calls = 0;
  failing = false;
  // Units per 1 USD.
  rates: Record<string, number> = { USD: 1, EGP: 50, AED: 4, JPY: 150 };

  fetchLatest(base: string): Promise<FetchedRates> {
    this.calls++;
    if (this.failing) return Promise.reject(new Error('API down'));
    return Promise.resolve({
      base,
      rates: { ...this.rates },
      providerUpdatedAt: new Date('2026-11-18T00:02:31.000Z'),
    });
  }
}

describe('GET /api/itineraries/:id/budget-summary (e2e, ITN-18)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let owner: string;
  let other: string;
  let ownerId: Types.ObjectId;
  let itineraryId: string;
  const fx = new FakeFxRates();
  const hotelId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const summary = (query = '', cookie = owner, id = itineraryId) =>
    http()
      .get(`/api/itineraries/${id}/budget-summary${query}`)
      .set('Cookie', cookie);
  const setPreference = (currency: string | null) =>
    connection
      .collection('users')
      .updateOne(
        { _id: ownerId },
        currency
          ? { $set: { 'preferences.displayCurrency': currency } }
          : { $unset: { 'preferences.displayCurrency': '' } },
      );
  const amountOf = (res: request.Response, category: string) =>
    (res.body.byCategory as { category: string; amountMinor: number }[]).find(
      (row) => row.category === category,
    )?.amountMinor;

  beforeAll(async () => {
    testApp = await createTestApp({
      override: (builder) =>
        builder.overrideProvider(FX_RATES_CLIENT).useValue(fx),
    });
    connection = testApp.connection;
    await connection.collection('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      { _id: 'JP', name: 'Japan', currency: 'JPY' },
    ] as never[]);
    await connection
      .collection('hotels')
      .insertOne({ _id: hotelId, name: 'Palm Stay', isActive: true });
    ownerId = await insertUser(connection, {
      email: 'owner@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    owner = await login('owner@example.com');
    other = await login('other@example.com');

    // Days 1-2 in Cairo, day 3 in Dubai, from 2027-03-01.
    const created = await http()
      .post('/api/itineraries')
      .set('Cookie', owner)
      .send({
        title: 'Cairo and Dubai',
        countryIds: ['EG', 'AE'],
        startDate: '2027-03-01',
      });
    itineraryId = created.body.id as string;
    const dayIds = [
      new Types.ObjectId(),
      new Types.ObjectId(),
      new Types.ObjectId(),
    ];
    await connection.collection('itineraries').updateOne(
      { _id: new Types.ObjectId(itineraryId) },
      {
        $set: {
          days: [
            {
              _id: dayIds[0],
              cityId: 'cairo',
              // 100.00 EGP of food
              budgetEntries: [
                {
                  _id: new Types.ObjectId(),
                  category: 'FOOD',
                  amountMinor: 10000,
                  currency: 'EGP',
                },
              ],
              // a 20.00 AED activity (= $5.00), counted under ACTIVITY
              activities: [
                {
                  _id: new Types.ObjectId(),
                  title: 'Felucca',
                  attractionId: null,
                  startTime: null,
                  cost: { amountMinor: 2000, currency: 'AED' },
                  images: [],
                },
              ],
            },
            {
              _id: dayIds[1],
              cityId: 'cairo',
              budgetEntries: [],
              activities: [],
            },
            {
              _id: dayIds[2],
              cityId: 'dubai',
              budgetEntries: [],
              activities: [],
            },
          ],
          // 500.00 EGP (= $10.00) of intercity transport on day 3
          transportCosts: [
            {
              _id: new Types.ObjectId(),
              fromCityId: 'cairo',
              toCityId: 'dubai',
              dayId: dayIds[2],
              mode: 'FLIGHT',
              amountMinor: 50000,
              currency: 'EGP',
            },
          ],
        },
      },
    );

    // A $400.00 hotel linked on day 3 (ITN-27), in the platform currency.
    const hotelBooking = new Types.ObjectId();
    await connection.collection('hotel_bookings').insertOne({
      _id: hotelBooking,
      userId: ownerId,
      hotelId,
      rooms: [],
      checkInDate: '2027-03-03',
      checkOutDate: '2027-03-05',
      nightCount: 2,
      guestCount: 2,
      status: 'CONFIRMED',
      priceSnapshot: { currency: 'USD', totalMinor: 40000 },
      policySnapshot: null,
      bookingReference: 'PALM01',
      refundDueMinor: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const linked = await http()
      .post(`/api/itineraries/${itineraryId}/bookings`)
      .set('Cookie', owner)
      .send({ bookingType: 'HOTEL', bookingId: hotelBooking.toString() });
    expect(linked.status).toBe(201);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("converts the whole budget to the user's preferred currency, fetching and caching the rates once", async () => {
    await setPreference('EGP');

    const res = await summary();

    expect(res.status).toBe(200);
    expect(fx.calls).toBe(1);
    expect(res.body).toMatchObject({
      itineraryId,
      currency: 'EGP',
      rateDate: '2026-11-18',
      stale: false,
      // 100 + 250 (activity) + 500 (transport) + 20,000 (hotel) EGP
      totalMinor: 10000 + 25000 + 50000 + 2000000,
      unassignedMinor: 0,
    });
    expect(amountOf(res, 'FOOD')).toBe(10000);
    expect(amountOf(res, 'ACTIVITY')).toBe(25000);
    expect(amountOf(res, 'TRANSPORT')).toBe(50000);
    expect(amountOf(res, 'ACCOMMODATION')).toBe(2000000);
    expect(amountOf(res, 'LOCAL_TRANSPORT')).toBe(0);
    expect(
      res.body.byDay.map((d: { dayNumber: number; totalMinor: number }) => [
        d.dayNumber,
        d.totalMinor,
      ]),
    ).toEqual([
      [1, 35000],
      [2, 0],
      [3, 2050000],
    ]);
    expect(res.body.byCityGroup).toEqual([
      { cityId: 'cairo', fromDay: 1, toDay: 2, dayCount: 2, totalMinor: 35000 },
      {
        cityId: 'dubai',
        fromDay: 3,
        toDay: 3,
        dayCount: 1,
        totalMinor: 2050000,
      },
    ]);
    expect(res.body.rates).toEqual([
      { currency: 'AED', rate: 12.5 },
      { currency: 'EGP', rate: 1 },
      { currency: 'USD', rate: 50 },
    ]);
    // The booking line keeps its own amount; only its share of the budget is converted.
    expect(res.body.lines).toContainEqual(
      expect.objectContaining({
        source: 'BOOKING',
        category: 'ACCOMMODATION',
        amountMinor: 40000,
        currency: 'USD',
        convertedMinor: 2000000,
      }),
    );

    // Cached in the database.
    const cached = await connection
      .collection('exchange_rates')
      .findOne({ _id: 'USD' as never });
    expect(cached).toMatchObject({
      rateDate: '2026-11-18',
      rates: { EGP: 50, AED: 4 },
    });
  });

  it('serves later requests from the cache, and leaves bookings in the platform currency (PAY-04)', async () => {
    const res = await summary();

    expect(res.status).toBe(200);
    expect(fx.calls).toBe(1);
    const itinerary = await http()
      .get(`/api/itineraries/${itineraryId}`)
      .set('Cookie', owner);
    expect(itinerary.body.linkedBookings[0]).toMatchObject({
      totalMinor: 40000,
      currency: 'USD',
    });
  });

  it("uses ?currency instead, with that currency's own decimals (JPY has none)", async () => {
    const res = await summary('?currency=jpy');

    expect(res.status).toBe(200);
    // ¥300 + ¥750 + ¥1500 + ¥60000
    expect(res.body).toMatchObject({ currency: 'JPY', totalMinor: 62550 });
  });

  it("falls back to the itinerary's currency when the user has no preference", async () => {
    await setPreference(null);

    const res = await summary();

    // $2 + $5 + $10 + $400
    expect(res.body).toMatchObject({ currency: 'USD', totalMinor: 41700 });
  });

  it('rejects an unsupported or malformed currency', async () => {
    const unsupported = await summary('?currency=GBP');
    expect(unsupported.status).toBe(400);
    expect(unsupported.body.code).toBe('INVALID_CURRENCY');

    const malformed = await summary('?currency=dollars');
    expect(malformed.status).toBe(400);
    expect(malformed.body.code).toBe('VALIDATION_FAILED');

    expect((await summary('?other=1')).status).toBe(400);
  });

  it("is the owner's only (ACC-11)", async () => {
    expect((await summary('', other)).status).toBe(404);
    expect(
      (await summary('', owner, new Types.ObjectId().toString())).status,
    ).toBe(404);
    expect((await summary('', owner, 'nope')).status).toBe(404);
    expect(
      (await http().get(`/api/itineraries/${itineraryId}/budget-summary`))
        .status,
    ).toBe(401);
  });

  it('uses the last cached rates when the API is down, flagged stale once they are old', async () => {
    await connection
      .collection('exchange_rates')
      .updateOne(
        { _id: 'USD' as never },
        { $set: { fetchedAt: new Date(Date.now() - 40 * 3_600_000) } },
      );
    fx.failing = true;

    const res = await summary('?currency=EGP');

    expect(res.status).toBe(200);
    expect(fx.calls).toBe(2);
    expect(res.body).toMatchObject({
      currency: 'EGP',
      rateDate: '2026-11-18',
      stale: true,
    });
    expect(res.body.totalMinor).toBe(2085000);
  });

  it('answers 503 with the unconverted totals when no rates were ever cached and the API is down', async () => {
    await connection.collection('exchange_rates').deleteMany({});

    const res = await summary();

    expect(res.status).toBe(503);
    expect(res.body.code).toBe('FX_UNAVAILABLE');
    expect(res.body.details.totalsByCurrency).toEqual([
      { currency: 'AED', amountMinor: 2000 },
      { currency: 'EGP', amountMinor: 60000 },
      { currency: 'USD', amountMinor: 40000 },
    ]);
  });
});
