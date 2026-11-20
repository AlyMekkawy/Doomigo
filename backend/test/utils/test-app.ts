import { INestApplication } from '@nestjs/common';
import { getConnectionToken } from '@nestjs/mongoose';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModuleBuilder } from '@nestjs/testing';
import { hash } from 'bcryptjs';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { Connection, Types } from 'mongoose';
import { App } from 'supertest/types';

import { configureApp } from '../../src/app.setup';

// Test-only secret; never used outside the in-memory test app.
export const TEST_JWT_SECRET = 'test-only-jwt-secret-0123456789abcdef';

export interface TestApp {
  app: INestApplication<App>;
  connection: Connection;
  close: () => Promise<void>;
}

export interface TestAppOptions {
  // Extra environment, applied after the safe defaults below (e.g. a test-only Stripe
  // webhook secret).
  env?: Record<string, string>;
  // Replaces providers before compiling, e.g. a fake Stripe client (PAY-01).
  override?: (builder: TestingModuleBuilder) => TestingModuleBuilder;
  // Runs after configureApp and before app.init(), as main.ts does, e.g. to mount the Swagger
  // UI (routes added after init are not reachable).
  beforeInit?: (app: INestApplication<App>) => void;
}

// Boots the real AppModule against a throwaway in-memory MongoDB
// (never the shared Atlas database) with the production HTTP configuration.
export const createTestApp = async (
  options: TestAppOptions = {},
): Promise<TestApp> => {
  // Single-node replica set: transactions (SCHEMA §10.1) need one.
  const mongo = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  process.env.MONGODB_URI = mongo.getUri('doomigo-test');
  process.env.JWT_SECRET = TEST_JWT_SECRET;
  // ACC-02: never send real mail from tests, even if .env configures SMTP.
  process.env.SMTP_HOST = '';
  // PAY-01: never call Stripe from tests, even if .env configures it. A test that needs
  // payments passes test-only values in options.env and overrides STRIPE_CLIENT with a fake.
  process.env.STRIPE_SECRET_KEY = '';
  process.env.STRIPE_WEBHOOK_SECRET = '';
  process.env.STRIPE_PUBLISHABLE_KEY = '';
  Object.assign(process.env, options.env ?? {});

  try {
    // Imported only now: ConfigModule.forRoot validates the env when AppModule loads.
    const { AppModule } = jest.requireActual<
      typeof import('../../src/app.module')
    >('../../src/app.module');

    const builder = Test.createTestingModule({ imports: [AppModule] });
    const moduleRef = await (options.override?.(builder) ?? builder).compile();

    // PAY-01: the Stripe webhook checks its signature on the raw body, as in main.ts.
    const app = moduleRef.createNestApplication<NestExpressApplication>({
      rawBody: true,
    });
    configureApp(app);
    options.beforeInit?.(app);
    await app.init();

    const connection = app.get<Connection>(getConnectionToken());
    await Promise.all(
      Object.values(connection.models).map((model) => model.syncIndexes()),
    );

    return {
      app,
      connection,
      close: async () => {
        await app.close();
        await mongo.stop();
      },
    };
  } catch (error) {
    await mongo.stop();
    throw error;
  }
};

// Fixture for accounts the public API cannot create (admins, moderators, suspended users).
export const insertUser = async (
  connection: Connection,
  fields: { email: string; password: string } & Record<string, unknown>,
): Promise<Types.ObjectId> => {
  const { password, ...rest } = fields;
  const _id = new Types.ObjectId();
  const now = new Date();
  await connection.collection('users').insertOne({
    _id,
    name: 'Fixture User',
    role: 'TRAVELER',
    status: 'ACTIVE',
    moderatorAssignment: null,
    profile: {},
    preferences: {},
    termsConsent: null,
    // ACC-02: fixtures are verified unless a test says otherwise (emailVerifiedAt: null).
    emailVerifiedAt: now,
    failedLoginAttempts: 0,
    lockedUntil: null,
    tokenVersion: 0,
    passwordChangedAt: null,
    mustChangePassword: false,
    lastLoginAt: null,
    deactivatedAt: null,
    createdAt: now,
    updatedAt: now,
    ...rest,
    passwordHash: await hash(password, 4),
  });
  return _id;
};
