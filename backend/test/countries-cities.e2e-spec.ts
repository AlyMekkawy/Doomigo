import request from 'supertest';

import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

describe('Countries and cities API (ITN-01, HTL-11, e2e)', () => {
  let testApp: TestApp;

  const http = () => request(testApp.app.getHttpServer());

  beforeAll(async () => {
    testApp = await createTestApp();
    const { connection } = testApp;

    await connection.model('Country').create([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      { _id: 'FR', name: 'France', currency: 'EUR' },
    ]);
    await connection.model('City').create([
      { _id: 'cairo', name: 'Cairo', countryCode: 'EG' },
      { _id: 'luxor', name: 'Luxor', countryCode: 'EG' },
      { _id: 'alexandria', name: 'Alexandria', countryCode: 'EG' },
      { _id: 'dubai', name: 'Dubai', countryCode: 'AE' },
      { _id: 'paris', name: 'Paris', countryCode: 'FR' },
    ]);
  });

  afterAll(async () => {
    await testApp.close();
  });

  describe('GET /api/countries', () => {
    it('returns every country as { code, name }, sorted by name', async () => {
      const res = await http().get('/api/countries');

      expect(res.status).toBe(200);
      expect(res.body).toEqual([
        { code: 'EG', name: 'Egypt' },
        { code: 'FR', name: 'France' },
        { code: 'AE', name: 'United Arab Emirates' },
      ]);
    });
  });

  describe('GET /api/cities', () => {
    it('returns one page of cities sorted by name', async () => {
      const res = await http().get('/api/cities');

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ page: 1, limit: 10, total: 5 });
      expect(res.body.items[0]).toEqual({
        id: 'alexandria',
        name: 'Alexandria',
        countryCode: 'EG',
      });
    });

    it('filters by country code (case-insensitive) and by name', async () => {
      const byCountry = await http().get('/api/cities').query({ countryCode: 'eg' });
      expect(byCountry.status).toBe(200);
      expect(byCountry.body.items.map((c: { id: string }) => c.id)).toEqual([
        'alexandria',
        'cairo',
        'luxor',
      ]);

      const byName = await http()
        .get('/api/cities')
        .query({ countryCode: 'EG', q: 'LUX' });
      expect(byName.body).toMatchObject({ total: 1 });
      expect(byName.body.items[0].id).toBe('luxor');
    });

    it('treats q literally, so regex characters match nothing', async () => {
      const res = await http().get('/api/cities').query({ q: '.*' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ items: [], total: 0 });
    });

    // GEN-05: paged like every list.
    it('pages the cities with page and limit', async () => {
      const res = await http().get('/api/cities').query({ page: 2, limit: 2 });
      expect(res.body).toMatchObject({ page: 2, limit: 2, total: 5 });
      expect(res.body.items.map((c: { id: string }) => c.id)).toEqual([
        'dubai',
        'luxor',
      ]);
    });

    it('rejects an invalid country code with VALIDATION_FAILED', async () => {
      const res = await http().get('/api/cities').query({ countryCode: 'EGY' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(res.body.details.countryCode).toBeDefined();
    });
  });
});
