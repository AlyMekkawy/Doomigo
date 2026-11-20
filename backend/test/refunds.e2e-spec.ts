// PAY-03 / ACC-11: GET /api/refunds/:id (Project Description §8.7). The payment and its refund
// are inserted directly; the route is a black box.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('GET /api/refunds/:id (e2e, PAY-03)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let ownerId: Types.ObjectId;
  let owner: string;
  let other: string;
  let admin: string;
  let refundId: string;
  const bookingId = new Types.ObjectId();
  const paymentId = new Types.ObjectId();

  const http = () => request(testApp.app.getHttpServer());
  const login = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const getRefund = (id: string, cookie?: string) => {
    const req = http().get(`/api/refunds/${id}`);
    return cookie ? req.set('Cookie', cookie) : req;
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    ownerId = await insertUser(connection, {
      email: 'owner@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'other@example.com',
      password: PASSWORD,
    });
    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    owner = await login('owner@example.com');
    other = await login('other@example.com');
    admin = await login('admin@example.com');

    const now = new Date();
    await connection.collection('payments').insertOne({
      _id: paymentId,
      userId: ownerId,
      bookingType: 'HOTEL',
      bookingId,
      attemptNumber: 1,
      amountMinor: 40000,
      currency: 'USD',
      status: 'SUCCEEDED',
      stripePaymentIntentId: 'pi_refunds_e2e',
      createdAt: now,
      updatedAt: now,
    });
    const refund = await connection.collection('refunds').insertOne({
      paymentId,
      userId: ownerId,
      bookingType: 'HOTEL',
      bookingId,
      amountMinor: 20000,
      currency: 'USD',
      status: 'REFUNDED',
      stripeRefundId: 're_refunds_e2e',
      reason: 'USER_CANCELLATION',
      appliedPolicy: null,
      changeId: null,
      failureReason: null,
      createdAt: now,
      updatedAt: now,
    });
    refundId = refund.insertedId.toString();
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it("shows the owner the refund's status, amount and what it refunds", async () => {
    const res = await getRefund(refundId, owner);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: refundId,
      amountMinor: 20000,
      currency: 'USD',
      status: 'REFUNDED',
      reason: 'USER_CANCELLATION',
      failureReason: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
      bookingType: 'HOTEL',
      bookingId: bookingId.toString(),
      paymentId: paymentId.toString(),
    });
    // Nothing internal leaks (the Stripe refund id, the user id).
    expect(res.body).not.toHaveProperty('stripeRefundId');
    expect(res.body).not.toHaveProperty('userId');
  });

  it("is a 404 for someone else's, an unknown or a malformed refund (ACC-11)", async () => {
    expect((await getRefund(refundId, other)).status).toBe(404);
    expect(
      (await getRefund(new Types.ObjectId().toString(), owner)).status,
    ).toBe(404);
    expect((await getRefund('nope', owner)).status).toBe(404);
  });

  it('is for travelers with a session: admin 403, guest 401', async () => {
    expect((await getRefund(refundId, admin)).status).toBe(403);
    expect((await getRefund(refundId)).status).toBe(401);
  });
});
