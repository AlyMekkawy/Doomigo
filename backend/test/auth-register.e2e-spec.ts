// Black-box tests for POST /api/auth/register (ACC-01).
// They talk to the app only over HTTP; the database is a throwaway in-memory MongoDB,
// never the shared Atlas instance.
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection } from 'mongoose';
import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';

jest.setTimeout(120_000);

const URL = '/api/auth/register';

const validPayload = () => ({
  name: 'Jane Traveler',
  email: 'jane@example.com',
  password: 'secret123',
  acceptedTerms: true,
});

describe('POST /api/auth/register (e2e)', () => {
  let app: INestApplication<App>;
  let mongo: MongoMemoryServer;
  let connection: Connection;

  const register = (body: Record<string, unknown>) =>
    request(app.getHttpServer()).post(URL).send(body);

  const expectValidationError = (
    res: request.Response,
    ...fields: string[]
  ) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    for (const field of fields) {
      expect(Array.isArray(res.body.details?.[field])).toBe(true);
      expect(res.body.details[field].length).toBeGreaterThan(0);
    }
  };

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('doomigo-test');

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();

    connection = app.get<Connection>(getConnectionToken());
    await Promise.all(
      Object.values(connection.models).map((model) => model.syncIndexes()),
    );
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  describe('success', () => {
    it('registers a user and returns a safe public profile', async () => {
      const before = Date.now();
      const res = await register(validPayload());
      const after = Date.now();

      expect(res.status).toBe(201);
      expect(res.body).toEqual(
        expect.objectContaining({
          id: expect.any(String),
          name: 'Jane Traveler',
          email: 'jane@example.com',
          role: 'TRAVELER',
          termsAcceptedAt: expect.any(String),
          createdAt: expect.any(String),
        }),
      );
      const acceptedAt = Date.parse(res.body.termsAcceptedAt);
      expect(acceptedAt).toBeGreaterThanOrEqual(before);
      expect(acceptedAt).toBeLessThanOrEqual(after);
      expect(res.body).not.toHaveProperty('password');
      expect(res.body).not.toHaveProperty('passwordHash');
      expect(JSON.stringify(res.body)).not.toContain('secret123');
    });

    it('trims and lowercases the email', async () => {
      const res = await register({
        ...validPayload(),
        email: '  Jane@Example.COM ',
      });

      expect(res.status).toBe(201);
      expect(res.body.email).toBe('jane@example.com');
    });

    it('accepts a password of exactly 8 characters with a letter and a digit', async () => {
      const res = await register({ ...validPayload(), password: 'abcdefg1' });
      expect(res.status).toBe(201);
    });
  });

  describe('email', () => {
    it.each([
      ['malformed', 'not-an-email'],
      ['missing domain', 'jane@'],
      ['empty', ''],
    ])('rejects an invalid email (%s)', async (_label, email) => {
      const res = await register({ ...validPayload(), email });
      expectValidationError(res, 'email');
    });

    it('rejects a missing email', async () => {
      const { email: _omit, ...body } = validPayload();
      const res = await register(body);
      expectValidationError(res, 'email');
    });

    it('rejects an already registered email with 409 EMAIL_TAKEN', async () => {
      expect((await register(validPayload())).status).toBe(201);

      const res = await register({ ...validPayload(), name: 'Someone Else' });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('EMAIL_TAKEN');
      expect(res.body.details.email.length).toBeGreaterThan(0);
    });

    it('treats emails differing only in case as the same account', async () => {
      expect((await register(validPayload())).status).toBe(201);

      const res = await register({
        ...validPayload(),
        email: 'JANE@EXAMPLE.COM',
      });

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('EMAIL_TAKEN');
    });
  });

  describe('password', () => {
    it.each([
      ['shorter than 8 characters', 'abcde12'],
      ['without a digit', 'abcdefgh'],
      ['without a letter', '12345678'],
      ['empty', ''],
    ])('rejects a password %s', async (_label, password) => {
      const res = await register({ ...validPayload(), password });
      expectValidationError(res, 'password');
    });

    it('rejects a missing password', async () => {
      const { password: _omit, ...body } = validPayload();
      const res = await register(body);
      expectValidationError(res, 'password');
    });
  });

  describe('terms and privacy consent', () => {
    it.each([
      ['false', false],
      ['the string "true"', 'true'],
      ['null', null],
    ])('rejects acceptedTerms = %s', async (_label, acceptedTerms) => {
      const res = await register({ ...validPayload(), acceptedTerms });
      expectValidationError(res, 'acceptedTerms');
    });

    it('rejects a missing consent', async () => {
      const { acceptedTerms: _omit, ...body } = validPayload();
      const res = await register(body);
      expectValidationError(res, 'acceptedTerms');
    });
  });

  describe('name', () => {
    it.each([
      ['empty', ''],
      ['whitespace only', '    '],
      ['longer than 100 characters', 'a'.repeat(101)],
    ])('rejects a name that is %s', async (_label, name) => {
      const res = await register({ ...validPayload(), name });
      expectValidationError(res, 'name');
    });

    it('rejects a missing name', async () => {
      const { name: _omit, ...body } = validPayload();
      const res = await register(body);
      expectValidationError(res, 'name');
    });
  });

  describe('form-level behaviour', () => {
    it('reports every invalid field at once', async () => {
      const res = await register({
        name: '',
        email: 'bad',
        password: 'short',
        acceptedTerms: false,
      });
      expectValidationError(res, 'name', 'email', 'password', 'acceptedTerms');
    });

    it('rejects a client-supplied role and never creates an elevated account', async () => {
      const res = await register({ ...validPayload(), role: 'ADMIN' });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');

      const retry = await register(validPayload());
      expect(retry.status).toBe(201);
      expect(retry.body.role).toBe('TRAVELER');
    });

    it('does not persist anything when a registration is rejected', async () => {
      const rejected = await register({ ...validPayload(), password: 'nodigits' });
      expect(rejected.status).toBe(400);

      const res = await register(validPayload());
      expect(res.status).toBe(201);
    });
  });
});
