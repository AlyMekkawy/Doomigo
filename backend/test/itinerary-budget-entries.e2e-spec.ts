// ITN-14: budget entries per day (POST /api/itineraries/:id/days/:dayId/budgets,
// PATCH/DELETE /api/budgets/:id), and the budget summary picking them up. The exchange-rate
// API is replaced by a fake (FX_RATES_CLIENT), as in itinerary-budget-summary.e2e-spec.ts.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import {
  MAX_AMOUNT_MINOR,
  MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH,
} from '../src/config/business.constants';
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
  // Units per 1 USD.
  rates: Record<string, number> = { USD: 1, EGP: 50, AED: 4 };
  fetchLatest(base: string): Promise<FetchedRates> {
    return Promise.resolve({
      base,
      rates: { ...this.rates },
      providerUpdatedAt: new Date('2026-11-19T00:00:00.000Z'),
    });
  }
}

interface EntryView {
  id: string;
  category: string;
  description: string | null;
  amountMinor: number;
  currency: string;
}

describe('Budget entries (e2e, ITN-14)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let owner: string;
  let other: string;
  let itineraryId: string;
  let cairoDay: string;
  let dubaiDay: string;
  const fx = new FakeFxRates();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const addEntry = (body: unknown, cookie = owner, dayId = cairoDay, id = itineraryId) =>
    http().post(`/api/itineraries/${id}/days/${dayId}/budgets`).set('Cookie', cookie).send(body);
  const editEntry = (entryId: string, body: unknown, cookie = owner) =>
    http().patch(`/api/budgets/${entryId}`).set('Cookie', cookie).send(body);
  const deleteEntry = (entryId: string, cookie = owner) =>
    http().delete(`/api/budgets/${entryId}`).set('Cookie', cookie);
  const entriesOf = (res: request.Response, dayIndex = 0): EntryView[] =>
    res.body.days[dayIndex].budgetEntries;
  const stored = () => connection.collection('itineraries').findOne({ _id: new Types.ObjectId(itineraryId) });
  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };
  const FOOD = { category: 'FOOD', amountMinor: 5000, currency: 'EGP', description: 'Koshary' };

  beforeAll(async () => {
    testApp = await createTestApp({
      override: (builder) => builder.overrideProvider(FX_RATES_CLIENT).useValue(fx),
    });
    connection = testApp.connection;
    await connection.collection('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
    ] as never[]);
    await connection.collection('cities').insertMany([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG', timeZone: 'Africa/Cairo' },
      { _id: 'dubai', name: 'Dubai', countryCode: 'AE', timeZone: 'Asia/Dubai' },
    ] as never[]);
    await insertUser(connection, { email: 'owner@example.com', password: PASSWORD });
    await insertUser(connection, { email: 'other@example.com', password: PASSWORD });
    owner = await login('owner@example.com');
    other = await login('other@example.com');
  });

  beforeEach(async () => {
    const created = await http()
      .post('/api/itineraries')
      .set('Cookie', owner)
      .send({ title: 'Cairo and Dubai', countryIds: ['EG', 'AE'], startDate: '2027-03-01' });
    itineraryId = created.body.id;
    for (const cityId of ['cairo', 'dubai']) {
      const res = await http()
        .post(`/api/itineraries/${itineraryId}/days`)
        .set('Cookie', owner)
        .send({ cityId });
      expect(res.status).toBe(201);
    }
    const detail = await http().get(`/api/itineraries/${itineraryId}`).set('Cookie', owner);
    [cairoDay, dubaiDay] = detail.body.days.map((day: { id: string }) => day.id);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('POST /api/itineraries/:id/days/:dayId/budgets', () => {
    it('requires a session', async () => {
      const res = await http()
        .post(`/api/itineraries/${itineraryId}/days/${cairoDay}/budgets`)
        .send(FOOD);
      expect(res.status).toBe(401);
    });

    it('adds entries in each of the four categories, in a selected currency', async () => {
      const categories = ['FOOD', 'ACCOMMODATION', 'LOCAL_TRANSPORT', 'ACTIVITY'];
      let res: request.Response | undefined;
      for (const category of categories) {
        res = await addEntry({ category, amountMinor: 1000, currency: 'USD' });
        expect(res.status).toBe(201);
      }

      expect(entriesOf(res!).map((e) => e.category)).toEqual(categories);
      expect(entriesOf(res!)[0]).toEqual({
        id: expect.any(String),
        category: 'FOOD',
        description: null,
        amountMinor: 1000,
        currency: 'USD',
      });
      expect(entriesOf(res!, 1)).toEqual([]);
    });

    it('stores the description and normalises the currency code', async () => {
      const res = await addEntry({ ...FOOD, currency: ' egp ', description: '  Koshary  ' });

      expect(res.status).toBe(201);
      expect(entriesOf(res)[0]).toMatchObject({ description: 'Koshary', currency: 'EGP' });
    });

    it('accepts and stores a null description', async () => {
      const res = await addEntry({ ...FOOD, description: null });

      expect(res.status).toBe(201);
      expect(entriesOf(res)[0].description).toBeNull();
      expect((await stored())!.days[0].budgetEntries[0].description).toBeNull();
    });

    it('accepts zero but rejects negative, fractional or too large amounts', async () => {
      expect((await addEntry({ ...FOOD, amountMinor: 0 })).status).toBe(201);
      expectFieldError(await addEntry({ ...FOOD, amountMinor: -1 }), 'amountMinor');
      expectFieldError(await addEntry({ ...FOOD, amountMinor: 10.5 }), 'amountMinor');
      expectFieldError(await addEntry({ ...FOOD, amountMinor: MAX_AMOUNT_MINOR + 1 }), 'amountMinor');
      expectFieldError(await addEntry({ ...FOOD, amountMinor: '5000' }), 'amountMinor');
    });

    it('rejects a missing or unknown category', async () => {
      const { category: _category, ...noCategory } = FOOD;
      expectFieldError(await addEntry(noCategory), 'category');
      expectFieldError(await addEntry({ ...FOOD, category: 'SHOPPING' }), 'category');
    });

    it('rejects a missing, malformed or unsupported currency', async () => {
      const { currency: _currency, ...noCurrency } = FOOD;
      expectFieldError(await addEntry(noCurrency), 'currency');
      expectFieldError(await addEntry({ ...FOOD, currency: 'EG' }), 'currency');
      // A real ISO code, but not one of the supported currencies (GEN-12).
      expectFieldError(await addEntry({ ...FOOD, currency: 'JPY' }), 'currency');
      expect((await stored())!.days[0].budgetEntries).toEqual([]);
    });

    it('limits the description to 500 characters', async () => {
      const description = '🍜'.repeat(MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH);
      expect((await addEntry({ ...FOOD, description })).status).toBe(201);
      expectFieldError(await addEntry({ ...FOOD, description: description + '🍜' }), 'description');
    });

    it('rejects fields outside a budget entry', async () => {
      expect((await addEntry({ ...FOOD, dayNumber: 2 })).status).toBe(400);
    });

    it('allows at most 30 entries per day', async () => {
      await connection.collection('itineraries').updateOne(
        { _id: new Types.ObjectId(itineraryId) },
        {
          $set: {
            'days.0.budgetEntries': Array.from({ length: 29 }, () => ({
              _id: new Types.ObjectId(),
              category: 'FOOD',
              amountMinor: 100,
              currency: 'EGP',
            })),
          },
        },
      );

      expect((await addEntry(FOOD)).status).toBe(201);
      expectFieldError(await addEntry(FOOD), 'budgetEntries');
      expect((await stored())!.days[0].budgetEntries).toHaveLength(30);
    });

    it('returns 404 for an unknown or malformed day, or an unknown itinerary', async () => {
      expect((await addEntry(FOOD, owner, new Types.ObjectId().toString())).status).toBe(404);
      expect((await addEntry(FOOD, owner, 'not-a-day')).status).toBe(404);
      expect((await addEntry(FOOD, owner, cairoDay, new Types.ObjectId().toString())).status).toBe(404);
    });

    it("returns 404 for someone else's itinerary and adds nothing", async () => {
      expect((await addEntry(FOOD, other)).status).toBe(404);
      expect((await stored())!.days[0].budgetEntries).toEqual([]);
    });

    it("counts the entry in the city group's subtotal", async () => {
      await addEntry(FOOD);
      const res = await addEntry({ category: 'ACTIVITY', amountMinor: 700, currency: 'USD' });

      expect(res.body.cityGroups[0].budgetSubtotals).toEqual([
        { currency: 'EGP', amountMinor: 5000 },
        { currency: 'USD', amountMinor: 700 },
      ]);
    });
  });

  describe('PATCH /api/budgets/:id', () => {
    let entryId: string;

    beforeEach(async () => {
      entryId = entriesOf(await addEntry(FOOD))[0].id;
    });

    it('requires a session', async () => {
      expect((await http().patch(`/api/budgets/${entryId}`).send({ amountMinor: 1 })).status).toBe(401);
    });

    it('changes only the supplied fields', async () => {
      const res = await editEntry(entryId, { amountMinor: 7500, category: 'ACCOMMODATION' });

      expect(res.status).toBe(200);
      expect(entriesOf(res)[0]).toEqual({
        id: entryId,
        category: 'ACCOMMODATION',
        description: 'Koshary',
        amountMinor: 7500,
        currency: 'EGP',
      });
    });

    it('changes the currency to another supported one', async () => {
      const res = await editEntry(entryId, { currency: 'aed' });

      expect(entriesOf(res)[0].currency).toBe('AED');
    });

    it('clears the description with null or an empty string', async () => {
      expect(entriesOf(await editEntry(entryId, { description: null }))[0].description).toBeNull();
      await editEntry(entryId, { description: 'Lunch' });
      expect(entriesOf(await editEntry(entryId, { description: '' }))[0].description).toBeNull();
    });

    it('validates the fields and rejects an empty update', async () => {
      expectFieldError(await editEntry(entryId, {}), 'body');
      expectFieldError(await editEntry(entryId, { amountMinor: -5 }), 'amountMinor');
      expectFieldError(await editEntry(entryId, { category: 'SHOPPING' }), 'category');
      expectFieldError(await editEntry(entryId, { currency: 'JPY' }), 'currency');
      expectFieldError(await editEntry(entryId, { category: null }), 'category');
      expect((await stored())!.days[0].budgetEntries[0]).toMatchObject({ amountMinor: 5000 });
    });

    it('edits the right entry when there are several', async () => {
      const res = await addEntry({ category: 'ACCOMMODATION', amountMinor: 30000, currency: 'USD' }, owner, dubaiDay);
      const otherEntry = entriesOf(res, 1)[0].id;

      const edited = await editEntry(otherEntry, { amountMinor: 25000 });

      expect(entriesOf(edited, 1)[0].amountMinor).toBe(25000);
      expect(entriesOf(edited, 0)[0].amountMinor).toBe(5000);
    });

    it("returns 404 for an unknown, malformed or someone else's entry", async () => {
      expect((await editEntry(new Types.ObjectId().toString(), { amountMinor: 1 })).status).toBe(404);
      expect((await editEntry('not-an-id', { amountMinor: 1 })).status).toBe(404);
      const res = await editEntry(entryId, { amountMinor: 1 }, other);
      expect(res.status).toBe(404);
      expect(res.body.message).toBe('Budget entry not found');
      expect((await stored())!.days[0].budgetEntries[0].amountMinor).toBe(5000);
    });
  });

  describe('DELETE /api/budgets/:id', () => {
    let entryId: string;

    beforeEach(async () => {
      entryId = entriesOf(await addEntry(FOOD))[0].id;
      await addEntry({ category: 'LOCAL_TRANSPORT', amountMinor: 200, currency: 'USD' });
    });

    it('requires a session', async () => {
      expect((await http().delete(`/api/budgets/${entryId}`)).status).toBe(401);
    });

    it('deletes the entry and keeps the others', async () => {
      const res = await deleteEntry(entryId);

      expect(res.status).toBe(200);
      expect(entriesOf(res).map((e) => e.category)).toEqual(['LOCAL_TRANSPORT']);
      expect((await deleteEntry(entryId)).status).toBe(404);
    });

    it("returns 404 for an unknown, malformed or someone else's entry", async () => {
      expect((await deleteEntry(new Types.ObjectId().toString())).status).toBe(404);
      expect((await deleteEntry('not-an-id')).status).toBe(404);
      expect((await deleteEntry(entryId, other)).status).toBe(404);
      expect((await stored())!.days[0].budgetEntries).toHaveLength(2);
    });
  });

  describe('total budget by category and by day (GET /budget-summary)', () => {
    const summary = () =>
      http().get(`/api/itineraries/${itineraryId}/budget-summary?currency=USD`).set('Cookie', owner);
    const amountOf = (res: request.Response, category: string) =>
      (res.body.byCategory as { category: string; amountMinor: number }[]).find(
        (row) => row.category === category,
      )?.amountMinor;

    it('includes budget entries, activity costs and intercity transport', async () => {
      // Day 1 (Cairo): 50.00 EGP of food (= $1.00), $2.00 of in-city transport, and a
      // 4.00 AED activity (= $1.00). Day 2 (Dubai): $300.00 of accommodation and a
      // Cairo to Dubai transport cost of 100.00 EGP (= $2.00).
      await addEntry(FOOD);
      await addEntry({ category: 'LOCAL_TRANSPORT', amountMinor: 200, currency: 'USD' });
      const activity = await http()
        .post(`/api/itineraries/${itineraryId}/days/${cairoDay}/activities`)
        .set('Cookie', owner)
        .send({ title: 'Felucca', cost: { amountMinor: 400, currency: 'AED' } });
      expect(activity.status).toBe(201);
      const hotelRes = await addEntry(
        { category: 'ACCOMMODATION', amountMinor: 30000, currency: 'USD' },
        owner,
        dubaiDay,
      );
      const hotelEntry = entriesOf(hotelRes, 1)[0].id;
      const transport = await http()
        .post(`/api/itineraries/${itineraryId}/transport-costs`)
        .set('Cookie', owner)
        .send({ fromCityId: 'cairo', toCityId: 'dubai', dayId: dubaiDay, amountMinor: 10000, currency: 'EGP' });
      expect(transport.status).toBe(201);

      const res = await summary();

      expect(res.status).toBe(200);
      expect(res.body.currency).toBe('USD');
      expect(amountOf(res, 'FOOD')).toBe(100);
      expect(amountOf(res, 'LOCAL_TRANSPORT')).toBe(200);
      expect(amountOf(res, 'ACTIVITY')).toBe(100);
      expect(amountOf(res, 'ACCOMMODATION')).toBe(30000);
      expect(amountOf(res, 'TRANSPORT')).toBe(200);
      expect(res.body.totalMinor).toBe(30600);
      expect(
        res.body.byDay.map((day: { dayNumber: number; totalMinor: number }) => [day.dayNumber, day.totalMinor]),
      ).toEqual([
        [1, 400],
        [2, 30200],
      ]);

      // Deleting an entry recalculates the totals.
      expect((await deleteEntry(hotelEntry)).status).toBe(200);
      const after = await summary();
      expect(after.body.totalMinor).toBe(600);
      expect(amountOf(after, 'ACCOMMODATION')).toBe(0);
      expect(after.body.byDay[1].totalMinor).toBe(200);
    });

    it('reflects an edited amount', async () => {
      const entryId = entriesOf(await addEntry(FOOD))[0].id;
      await editEntry(entryId, { amountMinor: 10000 });

      const res = await summary();

      expect(amountOf(res, 'FOOD')).toBe(200);
      expect(res.body.totalMinor).toBe(200);
    });
  });
});
