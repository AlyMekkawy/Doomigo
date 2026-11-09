// Black-box tests for the health check and the API-wide error envelope
// { statusCode, code, message, details? } (GEN-02, GEN-13).
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

describe('Health and error format (e2e)', () => {
  let testApp: TestApp;

  const http = () => request(testApp.app.getHttpServer());
  const expectEnvelope = (res: request.Response, status: number, code: string) => {
    expect(res.status).toBe(status);
    expect(res.body).toEqual(
      expect.objectContaining({ statusCode: status, code, message: expect.anything() }),
    );
    // Nest's default shape is not used anywhere.
    expect(res.body.error).toBeUndefined();
  };

  beforeAll(async () => {
    testApp = await createTestApp();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('GET /api/health', () => {
    it('reports the API and the database as up', async () => {
      const res = await http().get('/api/health');

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: 'ok', service: 'doomigo-api', database: 'up' });
    });
  });

  describe('error envelope', () => {
    it('answers an unknown route with 404 NOT_FOUND', async () => {
      expectEnvelope(await http().get('/api/does-not-exist'), 404, 'NOT_FOUND');
      expectEnvelope(await http().delete('/api/health'), 404, 'NOT_FOUND');
    });

    it('answers malformed JSON with 400 VALIDATION_FAILED on the body', async () => {
      const res = await http()
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send('{"email": "a@b.c", "password": ');

      expectEnvelope(res, 400, 'VALIDATION_FAILED');
      expect(res.body.details.body.length).toBeGreaterThan(0);
    });

    it('answers a body over 1 MB with 413 PAYLOAD_TOO_LARGE', async () => {
      const res = await http()
        .post('/api/auth/login')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ email: 'a@b.c', password: 'x'.repeat(1_100_000) }));

      expectEnvelope(res, 413, 'PAYLOAD_TOO_LARGE');
    });

    it('keeps the codes the API already sends (validation details included)', async () => {
      const res = await http().post('/api/auth/register').send({});

      expectEnvelope(res, 400, 'VALIDATION_FAILED');
      expect(Object.keys(res.body.details)).toEqual(
        expect.arrayContaining(['name', 'email', 'password']),
      );
    });

    it('accepts a full-length post body in a multi-byte script (BLG-01, ~200 KB of JSON)', async () => {
      await insertUser(testApp.connection, {
        email: 'writer@example.com',
        password: 'secret123',
      });
      const login = await http()
        .post('/api/auth/login')
        .send({ email: 'writer@example.com', password: 'secret123' });

      const res = await http()
        .post('/api/posts')
        .set('Cookie', cookieHeader(login))
        .send({ title: 'رحلة', body: 'ر'.repeat(50_000) });

      expect(res.status).toBe(201);
      expect(res.body.body).toHaveLength(50_000);
    });
  });
});
