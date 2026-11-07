// Black-box tests for GEN-02: every form reports invalid input as field-level messages
// in one envelope { statusCode: 400, code: 'VALIDATION_FAILED', message, details }.
// The database is a throwaway in-memory MongoDB, touched only to arrange fixtures.
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

type Details = Record<string, string[]>;

describe('Field-level validation messages (GEN-02, e2e)', () => {
  let testApp: TestApp;
  let adminCookie: string;
  let travelerCookie: string;

  const http = () => request(testApp.app.getHttpServer());

  const loggedIn = async (email: string) => {
    const res = await http().post('/api/auth/login').send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };

  // Every field maps to a non-empty list of distinct, display-ready messages.
  const expectFieldErrors = (res: request.Response, fields: string[]): Details => {
    expect(res.status).toBe(400);
    expect(res.body).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      details: expect.any(Object),
    });
    const details = res.body.details as Details;
    expect(Object.keys(details).sort()).toEqual([...fields].sort());
    for (const messages of Object.values(details)) {
      expect(messages.length).toBeGreaterThan(0);
      expect(new Set(messages).size).toBe(messages.length);
      for (const message of messages) expect(typeof message).toBe('string');
    }
    return details;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    await insertUser(testApp.connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    await insertUser(testApp.connection, {
      email: 'jane@example.com',
      password: PASSWORD,
    });
    adminCookie = await loggedIn('admin@example.com');
    travelerCookie = await loggedIn('jane@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('request bodies', () => {
    it('reports every missing register field, with the "required" message first', async () => {
      const res = await http().post('/api/auth/register').send({});

      const details = expectFieldErrors(res, ['name', 'email', 'password', 'acceptedTerms']);
      expect(details.name[0]).toBe('Name is required');
      expect(details.password[0]).toBe('Password is required');
      expect(details.email).toEqual(['Enter a valid email address']);
      expect(details.acceptedTerms).toEqual(['You must accept the terms and privacy policy']);
    });

    it('reports only the fields that are wrong', async () => {
      const res = await http().post('/api/auth/register').send({
        name: 'Jane Traveler',
        email: 'not-an-email',
        password: 'short',
        acceptedTerms: true,
      });

      const details = expectFieldErrors(res, ['email', 'password']);
      expect(details.password).toEqual([
        'Password must be at least 8 characters and contain a letter and a digit',
      ]);
    });

    it('names a field the form does not have', async () => {
      const res = await http().post('/api/auth/register').send({
        name: 'Jane Traveler',
        email: 'new@example.com',
        password: 'secret123',
        acceptedTerms: true,
        role: 'ADMIN',
      });

      const details = expectFieldErrors(res, ['role']);
      expect(details.role).toEqual(['role is not an allowed field']);
    });

    it('answers malformed JSON with details.body and no parser output', async () => {
      const res = await http()
        .post('/api/auth/register')
        .set('Content-Type', 'application/json')
        .send('{"name": "Jane",');

      const details = expectFieldErrors(res, ['body']);
      expect(details.body).toEqual(['Request body must be valid JSON']);
      expect(JSON.stringify(res.body)).not.toMatch(/position|token|line \d/i);
    });

    it('answers a JSON array body with the form fields, never an "undefined" key', async () => {
      const res = await http().post('/api/auth/register').send([]);

      expectFieldErrors(res, ['name', 'email', 'password', 'acceptedTerms']);
    });

    it('reports a whole-form problem from a controller under details.body', async () => {
      const res = await http().patch('/api/users/me').set('Cookie', travelerCookie).send({});

      const details = expectFieldErrors(res, ['body']);
      expect(details.body).toEqual(['Provide at least one profile field to update']);
    });

    it('reports a service-level check on its field', async () => {
      const res = await http()
        .patch('/api/auth/change-password')
        .set('Cookie', travelerCookie)
        .send({ currentPassword: 'wrong-password1', newPassword: 'brandnew42' });

      const details = expectFieldErrors(res, ['currentPassword']);
      expect(details.currentPassword).toEqual(['Current password is incorrect']);
    });
  });

  describe('query forms (search and filters)', () => {
    it('gives display-ready messages for pagination fields', async () => {
      const res = await http()
        .get('/api/admin/accounts')
        .query({ page: 0, limit: 500 })
        .set('Cookie', adminCookie);

      const details = expectFieldErrors(res, ['page', 'limit']);
      expect(details.page).toEqual(['Page must be at least 1']);
      expect(details.limit).toEqual(['Limit must be between 1 and 100']);
    });

    it('lists the allowed values for an enum filter', async () => {
      const res = await http()
        .get('/api/admin/accounts')
        .query({ role: 'SUPERUSER', page: 'abc' })
        .set('Cookie', adminCookie);

      const details = expectFieldErrors(res, ['role', 'page']);
      expect(details.role[0]).toMatch(/^Role must be one of: .*TRAVELER/);
      expect(details.page[0]).toBe('Page must be a whole number');
    });

    it('applies the same envelope to other list forms', async () => {
      const res = await http()
        .get('/api/admin/bookings')
        .query({ type: 'TRAIN', from: '2026-02-30' })
        .set('Cookie', adminCookie);

      const details = expectFieldErrors(res, ['type', 'from']);
      expect(details.type[0]).toMatch(/^Type must be one of: /);
    });
  });

  describe('API documentation', () => {
    it('documents the 400 response of form endpoints with the shared schema', () => {
      const document = SwaggerModule.createDocument(
        testApp.app,
        new DocumentBuilder().build(),
      );
      const ref = '#/components/schemas/ValidationErrorResponse';

      for (const [path, method] of [
        ['/api/auth/register', 'post'],
        ['/api/users/me', 'patch'],
        ['/api/admin/accounts', 'get'],
      ] as const) {
        const operation = document.paths[path][method];
        expect(operation?.responses['400']).toEqual(
          expect.objectContaining({
            content: { 'application/json': { schema: { $ref: ref } } },
          }),
        );
      }

      const schema = document.components?.schemas?.ValidationErrorResponse as {
        required: string[];
        properties: Record<string, { type?: string; additionalProperties?: unknown }>;
      };
      expect(schema.required).toEqual(
        expect.arrayContaining(['statusCode', 'code', 'message', 'details']),
      );
      expect(schema.properties.details).toEqual(
        expect.objectContaining({
          type: 'object',
          additionalProperties: { type: 'array', items: { type: 'string' } },
        }),
      );
    });
  });
});
