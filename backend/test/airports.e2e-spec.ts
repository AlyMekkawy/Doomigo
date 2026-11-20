import request from 'supertest';

import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

describe('Airports API (FLT-02, e2e)', () => {
  let testApp: TestApp;

  const http = () => request(testApp.app.getHttpServer());

  beforeAll(async () => {
    testApp = await createTestApp();
    const { connection } = testApp;

    await connection.model('Country').create([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      { _id: 'US', name: 'United States', currency: 'USD' },
    ]);
    await connection.model('City').create([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG' },
      { _id: 'dubai', name: 'Dubai', countryCode: 'AE' },
      { _id: 'new_york', name: 'New York', countryCode: 'US' },
    ]);
    await connection.model('Airport').create([
      {
        _id: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      },
      {
        _id: 'DXB',
        name: 'Dubai International Airport',
        cityId: 'dubai',
        countryCode: 'AE',
        timeZone: 'Asia/Dubai',
      },
      {
        _id: 'JFK',
        name: 'John F. Kennedy International Airport',
        cityId: 'new_york',
        countryCode: 'US',
        timeZone: 'America/New_York',
      },
    ]);
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('GET /api/airports', () => {
    it('returns the predefined list of airports sorted by name ascending', async () => {
      const res = await http().get('/api/airports');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 3 });
      expect(res.body.items).toHaveLength(3);

      expect(
        res.body.items.map((a: { iataCode: string }) => a.iataCode),
      ).toEqual(['CAI', 'DXB', 'JFK']);
      // FLT-02: IATA code, name, city, country and IANA time zone, nothing else.
      expect(res.body.items[0]).toEqual({
        iataCode: 'CAI',
        name: 'Cairo International Airport',
        city: { id: 'cairo', name: 'Cairo' },
        country: { code: 'EG', name: 'Egypt' },
        timeZone: 'Africa/Cairo',
      });
    });

    // GEN-05: the list is paged like every other, 10 by default.
    it('pages the airports with page and limit, keeping the filters', async () => {
      const page2 = await http()
        .get('/api/airports')
        .query({ page: 2, limit: 2 });

      expect(page2.status).toBe(200);
      expect(page2.body).toMatchObject({ page: 2, limit: 2, total: 3 });
      expect(
        page2.body.items.map((a: { iataCode: string }) => a.iataCode),
      ).toEqual(['JFK']);

      const filtered = await http()
        .get('/api/airports')
        .query({ countryCode: 'EG', limit: 1 });
      expect(filtered.body).toMatchObject({ total: 1, limit: 1 });
      expect(filtered.body.items[0].iataCode).toBe('CAI');
    });

    it('filters airports by q substring (case-insensitive on name or code)', async () => {
      const byName = await http().get('/api/airports?q=kennedy');
      const byCode = await http().get('/api/airports?q=dx');

      expect(byName.status).toBe(200);
      expect(byName.body.items).toHaveLength(1);
      expect(byName.body.items[0].iataCode).toBe('JFK');
      expect(
        byCode.body.items.map((a: { iataCode: string }) => a.iataCode),
      ).toEqual(['DXB']);
    });

    it('treats regex characters in q as plain text', async () => {
      const res = await http().get('/api/airports').query({ q: '.*' });

      expect(res.status).toBe(200);
      expect(res.body.items).toEqual([]);
    });

    it('filters airports by countryCode', async () => {
      const res = await http().get('/api/airports?countryCode=EG');

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].iataCode).toBe('CAI');
    });

    it('filters airports by cityId', async () => {
      const res = await http().get('/api/airports?cityId=dubai');

      expect(res.status).toBe(200);
      expect(res.body.items).toHaveLength(1);
      expect(res.body.items[0].iataCode).toBe('DXB');
    });

    it('normalises the case of countryCode and cityId', async () => {
      const byCountry = await http().get('/api/airports?countryCode=eg');
      const byCity = await http().get('/api/airports?cityId=NEW_YORK');

      expect(byCountry.body.items[0].iataCode).toBe('CAI');
      expect(byCity.body.items[0].iataCode).toBe('JFK');
    });

    it.each([
      ['a 3-letter countryCode', { countryCode: 'EGY' }, 'countryCode'],
      ['a q over 100 characters', { q: 'a'.repeat(101) }, 'q'],
      ['an unknown parameter', { sort: 'name' }, 'sort'],
      ['a limit over the maximum', { limit: 101 }, 'limit'],
    ])('returns 400 VALIDATION_FAILED for %s', async (_name, query, field) => {
      const res = await http().get('/api/airports').query(query);

      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details[field].length).toBeGreaterThan(0);
    });
  });

  describe('GET /api/airports/:iataCode', () => {
    it('returns the airport matching the IATA code (case-insensitive)', async () => {
      const res = await http().get('/api/airports/cai');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        iataCode: 'CAI',
        name: 'Cairo International Airport',
        city: { id: 'cairo', name: 'Cairo' },
        country: { code: 'EG', name: 'Egypt' },
        timeZone: 'Africa/Cairo',
      });
    });

    it('returns 404 NOT_FOUND for a malformed code', async () => {
      const res = await http().get('/api/airports/CAIRO');

      expect(res.status).toBe(404);
      expect(res.body.code).toBe('NOT_FOUND');
    });

    it('returns 404 NOT_FOUND for an unknown airport code', async () => {
      const res = await http().get('/api/airports/ZZZ');

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({
        statusCode: 404,
        code: 'NOT_FOUND',
        message: 'Airport not found',
      });
    });
  });
});
