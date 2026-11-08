// GEN-15: every error a user can meet carries a project code and a message they can
// read, including the ones Nest raises by itself (unknown route, unexpected failure).
import { Controller, Get } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { Connection } from 'mongoose';
import request from 'supertest';

import { configureApp } from '../src/app.setup';
import { TEST_JWT_SECRET } from './utils/test-app';

// Test-only route standing in for an unexpected failure (e.g. a lost database connection).
@Controller('test-failures')
class TestFailuresController {
  @Get()
  fail(): never {
    throw new Error('db exploded at mongodb://secret-host:27017');
  }
}

jest.setTimeout(120_000);

describe('Readable errors (GEN-15, e2e)', () => {
  let mongo: MongoMemoryServer;
  let app: NestExpressApplication;

  beforeAll(async () => {
    mongo = await MongoMemoryServer.create();
    process.env.MONGODB_URI = mongo.getUri('doomigo-test');
    process.env.JWT_SECRET = TEST_JWT_SECRET;
    const { AppModule } = jest.requireActual<typeof import('../src/app.module')>(
      '../src/app.module',
    );

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestFailuresController],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    await app.get<Connection>(getConnectionToken()).syncIndexes();
  });

  afterAll(async () => {
    await app?.close();
    await mongo?.stop();
  });

  const http = () => request(app.getHttpServer());

  it('answers an unknown route with NOT_FOUND and a readable message', async () => {
    const res = await http().get('/api/no-such-thing');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'This page or action does not exist',
    });
  });

  it('answers a wrong method on a known path the same way', async () => {
    const res = await http().delete('/api/auth/login');

    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    expect(JSON.stringify(res.body)).not.toContain('Cannot');
  });

  it('answers an unexpected failure with INTERNAL_ERROR and no internal details', async () => {
    const res = await http().get('/api/test-failures');

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong on our side. Please try again.',
    });
    expect(JSON.stringify(res.body)).not.toMatch(/secret-host|exploded|stack/);
  });

  it('keeps errors the app already describes unchanged', async () => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email: 'nobody@example.com', password: 'secret123' });

    expect(res.status).toBe(401);
    expect(res.body).toEqual({
      statusCode: 401,
      code: 'UNAUTHENTICATED',
      message: 'Invalid email or password',
    });
  });

  it('keeps validation errors in the field-level format', async () => {
    const res = await http().post('/api/auth/register').send({});

    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(Object.keys(res.body.details as object)).toEqual(
      expect.arrayContaining(['name', 'email', 'password', 'acceptedTerms']),
    );
  });
});
