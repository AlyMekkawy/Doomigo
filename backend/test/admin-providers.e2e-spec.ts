// Black-box tests for ACC-15 (provider half):
//   PATCH /api/admin/providers/:type/:id/deactivate
//   PATCH /api/admin/providers/:type/:id/reactivate
// Requests go over HTTP. The database is touched only to arrange what the API cannot create
// here (a hotel, moderator accounts, confirmed bookings) and to inspect the audit log and
// the notifications.
import { Connection, Types } from 'mongoose';
import request from 'supertest';

import { cookieHeader } from './utils/cookies';
import { TestApp, createTestApp, insertUser } from './utils/test-app';

jest.setTimeout(120_000);

const PASSWORD = 'secret123';
const DAY = 24 * 60 * 60 * 1000;
const isoDate = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

describe('Admin provider deactivation (e2e, ACC-15)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let adminCookie: string;
  let travelerCookie: string;
  let airlineModCookie: string;
  let hotelModCookie: string;
  let airlineId: string;
  const hotelId = new Types.ObjectId();
  const otherHotelId = new Types.ObjectId();
  const ids: Record<string, Types.ObjectId> = {};

  const http = () => request(testApp.app.getHttpServer());
  const loggedIn = async (email: string) => {
    const res = await http()
      .post('/api/auth/login')
      .send({ email, password: PASSWORD });
    expect(res.status).toBe(200);
    return cookieHeader(res);
  };
  const change = (
    action: 'deactivate' | 'reactivate',
    type: string,
    id: string,
    cookie = adminCookie,
    body: object = {},
  ) => {
    const req = http().patch(`/api/admin/providers/${type}/${id}/${action}`);
    return (cookie ? req.set('Cookie', cookie) : req).send(body);
  };
  const assignment = (
    providerType: 'AIRLINE' | 'HOTEL',
    providerId: unknown,
  ) => ({
    providerType,
    providerId,
    assignedAt: new Date(),
    assignedBy: new Types.ObjectId(),
  });
  const notificationsOf = (userId: Types.ObjectId, type: string) =>
    connection.collection('notifications').find({ userId, type }).toArray();
  const audits = (action: string, targetId: string) =>
    connection
      .collection('audit_logs')
      .find({ action, targetId: new Types.ObjectId(targetId) })
      .toArray();
  const hotelBooking = (
    userId: Types.ObjectId,
    fields: Record<string, unknown>,
  ) => ({
    _id: new Types.ObjectId(),
    userId,
    hotelId,
    status: 'CONFIRMED',
    checkInDate: isoDate(5),
    checkOutDate: isoDate(7),
    ...fields,
  });
  const flightBooking = (
    userId: Types.ObjectId,
    fields: Record<string, unknown> = {},
    departureOffsetDays = 5,
    bookedAirline: unknown = undefined,
  ) => ({
    _id: new Types.ObjectId(),
    userId,
    holdId: new Types.ObjectId(),
    status: 'CONFIRMED',
    segments: [
      {
        flightSnapshot: {
          airlineId: bookedAirline ?? new Types.ObjectId(airlineId),
          departureUtc: new Date(Date.now() + departureOffsetDays * DAY),
        },
      },
    ],
    ...fields,
  });

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;

    await insertUser(connection, {
      email: 'admin@example.com',
      password: PASSWORD,
      role: 'ADMIN',
    });
    await insertUser(connection, {
      email: 'traveler@example.com',
      password: PASSWORD,
    });
    adminCookie = await loggedIn('admin@example.com');
    travelerCookie = await loggedIn('traveler@example.com');

    const airline = await http()
      .post('/api/airlines')
      .set('Cookie', adminCookie)
      .send({ name: 'Nile Air', code: 'NL' });
    expect(airline.status).toBe(201);
    airlineId = airline.body.id as string;

    const now = new Date();
    const hotel = {
      cityId: 'cairo',
      address: '1 Corniche El Nil',
      timeZone: 'Africa/Cairo',
      checkInTime: '14:00',
      checkOutTime: '12:00',
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    await connection.collection('hotels').insertMany([
      { _id: hotelId, name: 'Nile Palace', ...hotel },
      { _id: otherHotelId, name: 'Other Inn', ...hotel },
    ]);
    await connection.collection('cities').insertOne({
      _id: 'cairo' as unknown as Types.ObjectId,
      name: 'Cairo',
      countryCode: 'EG',
      timeZone: 'Africa/Cairo',
    });

    // Moderators: active, suspended and deleted (deactivated) ones for each provider.
    const moderator = async (
      key: string,
      role: string,
      providerAssignment: object,
      status = 'ACTIVE',
    ) => {
      ids[key] = await insertUser(connection, {
        email: `${key.toLowerCase()}@example.com`,
        password: PASSWORD,
        role,
        status,
        moderatorAssignment: providerAssignment,
      });
    };
    await moderator(
      'airlineMod',
      'AIRLINE_MODERATOR',
      assignment('AIRLINE', new Types.ObjectId(airlineId)),
    );
    await moderator(
      'hotelMod',
      'HOTEL_MODERATOR',
      assignment('HOTEL', hotelId),
    );
    await moderator(
      'suspendedHotelMod',
      'HOTEL_MODERATOR',
      assignment('HOTEL', hotelId),
      'SUSPENDED',
    );
    await moderator(
      'deletedHotelMod',
      'HOTEL_MODERATOR',
      assignment('HOTEL', hotelId),
      'DEACTIVATED',
    );
    await moderator(
      'otherHotelMod',
      'HOTEL_MODERATOR',
      assignment('HOTEL', otherHotelId),
    );
    airlineModCookie = await loggedIn('airlinemod@example.com');
    hotelModCookie = await loggedIn('hotelmod@example.com');

    // Travelers and their bookings.
    for (const key of [
      'guestUpcoming',
      'guestToday',
      'guestPast',
      'guestCancelled',
      'guestOtherHotel',
      'flyerUpcoming',
      'flyerPast',
      'flyerOtherAirline',
    ]) {
      ids[key] = await insertUser(connection, {
        email: `${key.toLowerCase()}@example.com`,
        password: PASSWORD,
      });
    }
    await connection.collection('hotel_bookings').insertMany([
      hotelBooking(ids.guestUpcoming, {}),
      hotelBooking(ids.guestToday, {
        checkInDate: isoDate(-2),
        checkOutDate: isoDate(0),
      }),
      hotelBooking(ids.guestPast, {
        checkInDate: isoDate(-5),
        checkOutDate: isoDate(-3),
      }),
      hotelBooking(ids.guestCancelled, { status: 'CANCELLED' }),
      hotelBooking(ids.guestOtherHotel, { hotelId: otherHotelId }),
    ]);
    await connection
      .collection('flight_bookings')
      .insertMany([
        flightBooking(ids.flyerUpcoming),
        flightBooking(ids.flyerPast, {}, -2),
        flightBooking(ids.flyerOtherAirline, {}, 5, new Types.ObjectId()),
      ]);
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('access and path values', () => {
    it('rejects a guest (401) and non-admins (403)', async () => {
      expect(
        (await change('deactivate', 'hotel', hotelId.toString(), '')).status,
      ).toBe(401);
      for (const cookie of [travelerCookie, hotelModCookie]) {
        const res = await change(
          'deactivate',
          'hotel',
          hotelId.toString(),
          cookie,
        );
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('FORBIDDEN');
      }
    });

    it('returns 404 for an unknown type, an unknown id, a malformed id or the wrong type', async () => {
      for (const [type, id] of [
        ['boat', hotelId.toString()],
        ['HOTEL', hotelId.toString()],
        ['hotel', new Types.ObjectId().toString()],
        ['hotel', 'not-an-id'],
        ['airline', hotelId.toString()],
      ]) {
        const res = await change('deactivate', type, id);
        expect(res.status).toBe(404);
        expect(res.body.code).toBe('NOT_FOUND');
      }
      expect(await audits('PROVIDER_DEACTIVATED', hotelId.toString())).toEqual(
        [],
      );
    });

    it('rejects a reason over 500 characters with 400', async () => {
      const res = await change(
        'deactivate',
        'hotel',
        hotelId.toString(),
        adminCookie,
        { reason: 'x'.repeat(501) },
      );
      expect(res.status).toBe(400);
    });
  });

  describe('hotel', () => {
    const hotelPage = () => http().get(`/api/hotels/${hotelId.toString()}`);
    const moderatorEdit = () =>
      http()
        .put(`/api/hotels/${hotelId.toString()}/policies`)
        .set('Cookie', hotelModCookie)
        .send({ checkInTime: '15:00', checkOutTime: '11:00' });

    it('deactivates: hidden, not editable, bookings kept, audited, the right people notified', async () => {
      expect((await hotelPage()).status).toBe(200);

      const res = await change(
        'deactivate',
        'hotel',
        hotelId.toString(),
        adminCookie,
        { reason: 'Licence expired' },
      );

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: hotelId.toString(),
        type: 'hotel',
        isActive: false,
      });
      expect((await hotelPage()).status).toBe(404);
      expect((await moderatorEdit()).status).toBe(404);

      // Existing Confirmed bookings remain valid.
      expect(
        await connection
          .collection('hotel_bookings')
          .countDocuments({ hotelId, status: 'CONFIRMED' }),
      ).toBe(3);

      const [entry] = await audits('PROVIDER_DEACTIVATED', hotelId.toString());
      expect(entry).toMatchObject({
        actorRole: 'ADMIN',
        targetType: 'HOTEL',
        metadata: {
          name: 'Nile Palace',
          before: true,
          after: false,
          reason: 'Licence expired',
        },
      });

      for (const key of [
        'hotelMod',
        'suspendedHotelMod',
        'guestUpcoming',
        'guestToday',
      ]) {
        const notes = await notificationsOf(ids[key], 'PROVIDER_DEACTIVATED');
        expect(notes).toHaveLength(1);
        expect(notes[0].payload).toEqual({
          providerType: 'HOTEL',
          providerId: hotelId.toString(),
        });
        expect(notes[0].message).not.toContain('Licence expired');
      }
      for (const key of [
        'deletedHotelMod',
        'otherHotelMod',
        'guestPast',
        'guestCancelled',
        'guestOtherHotel',
      ]) {
        expect(
          await notificationsOf(ids[key], 'PROVIDER_DEACTIVATED'),
        ).toHaveLength(0);
      }
      expect(
        (await notificationsOf(ids.guestUpcoming, 'PROVIDER_DEACTIVATED'))[0]
          .message,
      ).toContain('remains valid');
    });

    it('rejects a repeat with 409, with no new audit entry or notification', async () => {
      const res = await change('deactivate', 'hotel', hotelId.toString());

      expect(res.status).toBe(409);
      expect(res.body).toEqual({
        statusCode: 409,
        code: 'INVALID_STATE_TRANSITION',
        message: 'Provider is already deactivated',
      });
      expect(
        await audits('PROVIDER_DEACTIVATED', hotelId.toString()),
      ).toHaveLength(1);
      expect(
        await notificationsOf(ids.hotelMod, 'PROVIDER_DEACTIVATED'),
      ).toHaveLength(1);
    });

    it('reactivates: visible and editable again, moderators notified, travelers not', async () => {
      const res = await change('reactivate', 'hotel', hotelId.toString());

      expect(res.status).toBe(200);
      expect(res.body.isActive).toBe(true);
      expect((await hotelPage()).status).toBe(200);
      expect((await moderatorEdit()).status).toBe(200);
      expect(
        await audits('PROVIDER_REACTIVATED', hotelId.toString()),
      ).toHaveLength(1);
      expect(
        await notificationsOf(ids.hotelMod, 'PROVIDER_REACTIVATED'),
      ).toHaveLength(1);
      expect(
        await notificationsOf(ids.guestUpcoming, 'PROVIDER_REACTIVATED'),
      ).toHaveLength(0);

      expect(
        (await change('reactivate', 'hotel', hotelId.toString())).status,
      ).toBe(409);
    });
  });

  describe('airline', () => {
    const airlinePage = () => http().get(`/api/airlines/${airlineId}`);
    const moderatorEdit = () =>
      http()
        .patch(`/api/airlines/${airlineId}`)
        .set('Cookie', airlineModCookie)
        .send({ description: 'Edited' });

    it('deactivates: hidden, not editable, moderators and upcoming flyers notified', async () => {
      const res = await change('deactivate', 'airline', airlineId);

      expect(res.status).toBe(200);
      expect(res.body).toEqual({
        id: airlineId,
        type: 'airline',
        isActive: false,
      });
      expect((await airlinePage()).status).toBe(404);
      expect((await moderatorEdit()).status).toBe(404);
      expect(
        await connection
          .collection('flight_bookings')
          .countDocuments({ status: 'CONFIRMED' }),
      ).toBe(3);

      for (const key of ['airlineMod', 'flyerUpcoming']) {
        expect(
          await notificationsOf(ids[key], 'PROVIDER_DEACTIVATED'),
        ).toHaveLength(1);
      }
      for (const key of ['flyerPast', 'flyerOtherAirline']) {
        expect(
          await notificationsOf(ids[key], 'PROVIDER_DEACTIVATED'),
        ).toHaveLength(0);
      }
    });

    it('reactivates: the page and the moderator edit work again', async () => {
      expect((await change('reactivate', 'airline', airlineId)).status).toBe(
        200,
      );
      expect((await airlinePage()).status).toBe(200);
      expect((await moderatorEdit()).status).toBe(200);
    });
  });

  it('changes the state once when two admins deactivate at the same time', async () => {
    const id = otherHotelId.toString();

    const results = await Promise.all([
      change('deactivate', 'hotel', id),
      change('deactivate', 'hotel', id),
    ]);

    expect(results.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(await audits('PROVIDER_DEACTIVATED', id)).toHaveLength(1);
    expect(
      await notificationsOf(ids.otherHotelMod, 'PROVIDER_DEACTIVATED'),
    ).toHaveLength(1);
    expect(
      await notificationsOf(ids.guestOtherHotel, 'PROVIDER_DEACTIVATED'),
    ).toHaveLength(1);
  });
});
