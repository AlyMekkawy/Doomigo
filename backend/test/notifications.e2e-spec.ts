// Black-box tests for GEN-01: in-app notifications (list, unread count, mark as read).
// Notifications are created through NotificationsService, as the event modules will do.
import { Types } from 'mongoose';
import request from 'supertest';

import { NotificationType } from '../src/modules/notifications/notifications.enums';
import { NotificationsService } from '../src/modules/notifications/notifications.service';
import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';

describe('Notifications (GEN-01, e2e)', () => {
  let testApp: TestApp;
  let notifications: NotificationsService;
  let janeId: Types.ObjectId;
  let janeCookie: string;
  let bobCookie: string;
  let bobNotificationId: string;

  const http = () => request(testApp.app.getHttpServer());
  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const titles = (res: request.Response) =>
    (res.body.items as { title: string }[]).map((item) => item.title);

  beforeAll(async () => {
    testApp = await createTestApp();
    notifications = testApp.app.get(NotificationsService);

    janeId = await insertUser(testApp.connection, {
      email: 'jane@example.com',
      password: PASSWORD,
    });
    const bobId = await insertUser(testApp.connection, {
      email: 'bob@example.com',
      password: PASSWORD,
    });

    // 12 for Jane (more than one page), created oldest first: "Jane 1" ... "Jane 12".
    for (let i = 1; i <= 12; i++) {
      await notifications.notify(janeId, {
        type: NotificationType.BOOKING_CONFIRMED,
        title: `Jane ${i}`,
        message: `Booking ${i} is confirmed.`,
        payload: { bookingId: `b${i}` },
      });
    }
    await notifications.notifyMany([bobId], {
      type: NotificationType.ACCOUNT_SUSPENDED,
      title: 'Bob 1',
      message: 'Your account was suspended.',
    });
    bobNotificationId = (
      await notifications.listForUser(bobId, { page: 1, limit: 10 })
    ).items[0].id;

    janeCookie = await loggedIn('jane@example.com');
    bobCookie = await loggedIn('bob@example.com');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  it.each([
    ['get', '/api/notifications'],
    ['get', '/api/notifications/unread-count'],
    ['patch', '/api/notifications/read-all'],
    ['patch', `/api/notifications/${new Types.ObjectId().toString()}/read`],
  ] as const)('requires a session for %s %s', async (method, path) => {
    const res = await http()[method](path);

    expect(res.status).toBe(401);
    expect(res.body).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('lists only your own notifications, newest first, 10 per page', async () => {
    const res = await http()
      .get('/api/notifications')
      .set('Cookie', janeCookie);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ page: 1, limit: 10, total: 12 });
    expect(titles(res)).toEqual(
      Array.from({ length: 10 }, (_, i) => `Jane ${12 - i}`),
    );
    expect(res.body.items[0]).toEqual({
      id: expect.any(String),
      type: 'BOOKING_CONFIRMED',
      title: 'Jane 12',
      message: 'Booking 12 is confirmed.',
      payload: { bookingId: 'b12' },
      readAt: null,
      createdAt: expect.any(String),
    });

    const page2 = await http()
      .get('/api/notifications')
      .query({ page: 2 })
      .set('Cookie', janeCookie);
    expect(titles(page2)).toEqual(['Jane 2', 'Jane 1']);
  });

  it('rejects an invalid unread value', async () => {
    const res = await http()
      .get('/api/notifications')
      .query({ unread: 'yes' })
      .set('Cookie', janeCookie);

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { unread: ['unread must be true or false'] },
    });
  });

  it('marks a notification read, keeps the first read time, and updates the count and filter', async () => {
    const before = await http()
      .get('/api/notifications/unread-count')
      .set('Cookie', janeCookie);
    expect(before.body).toEqual({ count: 12 });

    const list = await http()
      .get('/api/notifications')
      .set('Cookie', janeCookie);
    const newest = list.body.items[0] as { id: string };

    const first = await http()
      .patch(`/api/notifications/${newest.id}/read`)
      .set('Cookie', janeCookie);
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      id: newest.id,
      readAt: expect.any(String),
    });

    const again = await http()
      .patch(`/api/notifications/${newest.id}/read`)
      .set('Cookie', janeCookie);
    expect(again.status).toBe(200);
    expect(again.body.readAt).toBe(first.body.readAt);

    const after = await http()
      .get('/api/notifications/unread-count')
      .set('Cookie', janeCookie);
    expect(after.body).toEqual({ count: 11 });

    const unread = await http()
      .get('/api/notifications')
      .query({ unread: 'true' })
      .set('Cookie', janeCookie);
    expect(unread.body.total).toBe(11);
    expect(titles(unread)).not.toContain('Jane 12');
  });

  it.each([
    ['someone else’s notification', () => bobNotificationId],
    ['an unknown id', () => new Types.ObjectId().toString()],
    ['an invalid id', () => 'not-an-id'],
  ])('returns 404 NOT_FOUND for %s', async (_label, id) => {
    const res = await http()
      .patch(`/api/notifications/${id()}/read`)
      .set('Cookie', janeCookie);

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Notification not found',
    });
  });

  it('leaves Bob’s notification unread after Jane’s attempt', async () => {
    const res = await http()
      .get('/api/notifications/unread-count')
      .set('Cookie', bobCookie);

    expect(res.body).toEqual({ count: 1 });
  });

  it('marks all of your notifications read without touching other users', async () => {
    const res = await http()
      .patch('/api/notifications/read-all')
      .set('Cookie', janeCookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ updated: 11 });

    const jane = await http()
      .get('/api/notifications/unread-count')
      .set('Cookie', janeCookie);
    expect(jane.body).toEqual({ count: 0 });

    const bob = await http()
      .get('/api/notifications/unread-count')
      .set('Cookie', bobCookie);
    expect(bob.body).toEqual({ count: 1 });
  });
});
