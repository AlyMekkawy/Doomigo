// Black-box tests for PATCH /api/users/me (ACC-09).
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('PATCH /api/users/me (e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;

  const http = () => request(testApp.app.getHttpServer());
  const login = (email: string) =>
    http().post('/api/auth/login').send({ email, password: PASSWORD });
  const update = (body: object, cookie?: string) => {
    const req = http().patch('/api/users/me').send(body);
    return cookie ? req.set('Cookie', cookie) : req;
  };
  const insertAndLogin = async (
    email = 'user@example.com',
    fields: Record<string, unknown> = {},
  ) => {
    const id = await insertUser(connection, {
      email,
      password: PASSWORD,
      name: 'Original Name',
      ...fields,
    });
    const res = await login(email);
    expect(res.status).toBe(200);
    return { id, cookie: cookieHeader(res) };
  };
  const expectFieldError = (res: request.Response, field: string) => {
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details[field].length).toBeGreaterThan(0);
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    // GEN-12: the supported currencies come from the seeded countries (plus the booking currency, USD).
    await connection.collection('countries').insertMany([
      { _id: 'EG', name: 'Egypt', currency: 'EGP' },
      { _id: 'AE', name: 'United Arab Emirates', currency: 'AED' },
      { _id: 'SA', name: 'Saudi Arabia', currency: 'SAR' },
    ] as never[]);
  });

  beforeEach(async () => {
    await connection.collection('users').deleteMany({});
    await connection.collection('auth_sessions').deleteMany({});
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it('updates any supplied subset and returns a stable flat profile', async () => {
    const { id, cookie } = await insertAndLogin();

    const nameOnly = await update({ name: '  Jane Traveler  ' }, cookie);
    expect(nameOnly.status).toBe(200);
    expect(nameOnly.body).toEqual({
      id: id.toString(),
      name: 'Jane Traveler',
      email: 'user@example.com',
      role: 'TRAVELER',
      phone: null,
      displayCurrency: null,
    });

    const rest = await update(
      { phone: '  +201001234567  ', displayCurrency: ' egp ' },
      cookie,
    );
    expect(rest.status).toBe(200);
    expect(rest.body).toEqual(
      expect.objectContaining({
        name: 'Jane Traveler',
        phone: '+201001234567',
        displayCurrency: 'EGP',
      }),
    );
  });

  it.each([
    ['ADMIN', {}],
    [
      'AIRLINE_MODERATOR',
      {
        moderatorAssignment: {
          providerType: 'AIRLINE',
          providerId: new Types.ObjectId(),
          assignedAt: new Date(),
          assignedBy: new Types.ObjectId(),
        },
      },
    ],
    [
      'HOTEL_MODERATOR',
      {
        moderatorAssignment: {
          providerType: 'HOTEL',
          providerId: new Types.ObjectId(),
          assignedAt: new Date(),
          assignedBy: new Types.ObjectId(),
        },
      },
    ],
  ])('allows a logged-in %s to update their profile', async (role, extra) => {
    const { cookie } = await insertAndLogin('staff@example.com', { role, ...extra });

    const res = await update({ displayCurrency: 'usd' }, cookie);

    expect(res.status).toBe(200);
    expect(res.body).toEqual(
      expect.objectContaining({ role, displayCurrency: 'USD' }),
    );
  });

  it('requires an authenticated session', async () => {
    const res = await update({ name: 'Jane' });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('UNAUTHENTICATED');
  });

  it.each([
    ['body', 'empty', {}],
    ['name', 'blank', { name: '   ' }],
    ['name', 'null', { name: null }],
    ['name', 'too long', { name: 'x'.repeat(101) }],
    ['phone', 'not E.164', { phone: '0100 123 4567' }],
    ['phone', 'null', { phone: null }],
    ['displayCurrency', 'not three letters', { displayCurrency: 'US' }],
    ['displayCurrency', 'null', { displayCurrency: null }],
    ['email', 'not editable', { email: 'other@example.com' }],
    ['role', 'not editable', { role: 'ADMIN' }],
    ['status', 'not editable', { status: 'SUSPENDED' }],
  ])('rejects %s when it is %s', async (field, _label, body) => {
    const { cookie } = await insertAndLogin();
    expectFieldError(await update(body, cookie), field);
  });

  it('does not persist valid fields when another field is invalid', async () => {
    const { id, cookie } = await insertAndLogin();

    const res = await update(
      { name: 'Should Not Save', phone: 'invalid' },
      cookie,
    );

    expectFieldError(res, 'phone');
    const stored = await connection.collection('users').findOne({ _id: id });
    expect(stored?.name).toBe('Original Name');
  });

  it('rejects a currency that is not supported, saving nothing (ACC-09)', async () => {
    const { id, cookie } = await insertAndLogin();

    const res = await update(
      { name: 'Should Not Save', displayCurrency: 'zzz' },
      cookie,
    );

    expectFieldError(res, 'displayCurrency');
    const stored = await connection.collection('users').findOne({ _id: id });
    expect(stored?.name).toBe('Original Name');
    expect(stored?.preferences?.displayCurrency).toBeUndefined();
  });

  it("accepts a seeded country's currency", async () => {
    const { cookie } = await insertAndLogin();

    const res = await update({ displayCurrency: 'aed' }, cookie);

    expect(res.status).toBe(200);
    expect(res.body.displayCurrency).toBe('AED');
  });

  it('lists the supported currencies for guests: countries plus the booking currency (GEN-12)', async () => {
    const res = await http().get('/api/currencies');

    expect(res.status).toBe(200);
    expect(res.body).toEqual(['AED', 'EGP', 'SAR', 'USD']);
  });
});
