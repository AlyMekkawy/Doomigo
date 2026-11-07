import request from 'supertest';

import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

describe('Airports API (FLT-02, e2e)', () => {
  let testApp: TestApp;

  const http = () => request(testApp.app.getHttpServer());

  beforeAll(async () => {
    testApp = await createTestApp();

    const airportModel = testApp.connection.model('Airport');
    await airportModel.create([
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
      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body).toHaveLength(3);

      expect(res.body[0]).toMatchObject({
        id: 'CAI',
        iataCode: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        city: 'cairo',
        country: 'EG',
        timeZone: 'Africa/Cairo',
      });
      expect(res.body[0]._id).toBeUndefined();
      expect(res.body[0].__v).toBeUndefined();
    });

    it('filters airports by q substring (case-insensitive on name or code)', async () => {
      const res = await http().get('/api/airports?q=kennedy');

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].iataCode).toBe('JFK');
    });

    it('filters airports by countryCode', async () => {
      const res = await http().get('/api/airports?countryCode=EG');

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].iataCode).toBe('CAI');
    });

    it('filters airports by cityId', async () => {
      const res = await http().get('/api/airports?cityId=dubai');

      expect(res.status).toBe(200);
      expect(res.body).toHaveLength(1);
      expect(res.body[0].iataCode).toBe('DXB');
    });
  });

  describe('GET /api/airports/:iataCode', () => {
    it('returns the airport matching the IATA code (case-insensitive)', async () => {
      const res = await http().get('/api/airports/cai');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: 'CAI',
        iataCode: 'CAI',
        name: 'Cairo International Airport',
        cityId: 'cairo',
        countryCode: 'EG',
        timeZone: 'Africa/Cairo',
      });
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
