// GEN-11: the booking lifecycle on the real models and database (in-memory replica set).
// Fixtures are inserted directly; transitions go through the Mongoose models and services, so the
// lifecycle plugin and the completion sweeps run exactly as in production.
import { Connection, Model, Types } from 'mongoose';

import { BookingStatus } from '../src/common/enums/shared.enums';
import { FlightBookingsService } from '../src/modules/flight-bookings/flight-bookings.service';
import { HotelBookingsService } from '../src/modules/hotel-bookings/hotel-bookings.service';
import { utcToLocalDateTime } from '../src/modules/flights/utils/flight-time.util';
import { TestApp, createTestApp } from './utils/test-app';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const { PENDING_PAYMENT, CONFIRMED, COMPLETED, EXPIRED, CANCELLED } =
  BookingStatus;

describe('Booking lifecycle (GEN-11, e2e)', () => {
  let testApp: TestApp;
  let connection: Connection;
  let flightBookings: Model<{ status: BookingStatus }>;
  let hotelBookings: Model<{ status: BookingStatus }>;

  const statusOf = async (collection: string, _id: Types.ObjectId) =>
    (await connection.collection(collection).findOne({ _id }))?.status as
      BookingStatus | undefined;

  // A flight booking with one segment per arrival time (only the fields the sweep reads).
  const insertFlightBooking = async (
    status: BookingStatus,
    arrivals: Date[] = [new Date(Date.now() + 24 * HOUR)],
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('flight_bookings').insertOne({
      _id,
      userId: new Types.ObjectId(),
      holdId: new Types.ObjectId(),
      tripType: arrivals.length === 2 ? 'ROUND_TRIP' : 'ONE_WAY',
      segments: arrivals.map((arrivalUtc) => ({
        flightSnapshot: {
          departureUtc: new Date(arrivalUtc.getTime() - 3 * HOUR),
          arrivalUtc,
        },
      })),
      status,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return _id;
  };

  const insertHotelBooking = async (
    status: BookingStatus,
    checkOutDate: string,
    policySnapshot: { checkOutTime: string; timeZone: string } | null,
    hotelId = new Types.ObjectId(),
  ) => {
    const _id = new Types.ObjectId();
    await connection.collection('hotel_bookings').insertOne({
      _id,
      userId: new Types.ObjectId(),
      hotelId,
      checkInDate: '2026-01-01',
      checkOutDate,
      status,
      policySnapshot,
      completedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    return _id;
  };

  // The hotel-local wall clock `offsetMs` from now, split into the booking's date and time.
  const localCheckOut = (timeZone: string, offsetMs: number) => {
    const local = utcToLocalDateTime(new Date(), timeZone);
    const shifted = new Date(Date.parse(`${local}:00Z`) + offsetMs)
      .toISOString()
      .slice(0, 16);
    return {
      checkOutDate: shifted.slice(0, 10),
      checkOutTime: shifted.slice(11, 16),
    };
  };

  beforeAll(async () => {
    testApp = await createTestApp();
    connection = testApp.connection;
    flightBookings = connection.model('FlightBooking');
    hotelBookings = connection.model('HotelBooking');
  });

  afterAll(async () => {
    await testApp?.close();
  });

  describe('write-time enforcement', () => {
    it.each([
      [PENDING_PAYMENT, CONFIRMED],
      [PENDING_PAYMENT, EXPIRED],
      [CONFIRMED, COMPLETED],
      [CONFIRMED, CANCELLED],
    ])('allows %s -> %s as a conditional update', async (from, to) => {
      for (const model of [flightBookings, hotelBookings]) {
        const collection = model.collection.collectionName;
        const _id =
          collection === 'flight_bookings'
            ? await insertFlightBooking(from)
            : await insertHotelBooking(from, '2030-01-02', null);

        const result = await model
          .updateOne({ _id, status: from }, { $set: { status: to } })
          .exec();

        expect(result.modifiedCount).toBe(1);
        expect(await statusOf(collection, _id)).toBe(to);
      }
    });

    it.each([
      [PENDING_PAYMENT, CANCELLED],
      [EXPIRED, CONFIRMED],
      [CANCELLED, CONFIRMED],
      [COMPLETED, CANCELLED],
      [CONFIRMED, EXPIRED],
      [CONFIRMED, PENDING_PAYMENT],
    ])('rejects %s -> %s and changes nothing', async (from, to) => {
      for (const model of [flightBookings, hotelBookings]) {
        const collection = model.collection.collectionName;
        const _id =
          collection === 'flight_bookings'
            ? await insertFlightBooking(from)
            : await insertHotelBooking(from, '2030-01-02', null);

        await expect(
          model
            .updateOne({ _id, status: from }, { $set: { status: to } })
            .exec(),
        ).rejects.toThrow(/GEN-11/);
        await expect(
          model.findOneAndUpdate({ _id, status: from }, { status: to }).exec(),
        ).rejects.toThrow(/GEN-11/);
        expect(await statusOf(collection, _id)).toBe(from);
      }
    });

    it('rejects a status write that does not filter on the current status', async () => {
      const _id = await insertFlightBooking(CONFIRMED);

      await expect(
        flightBookings
          .updateMany({ _id }, { $set: { status: CANCELLED } })
          .exec(),
      ).rejects.toThrow(/must filter on the current status/);
      expect(await statusOf('flight_bookings', _id)).toBe(CONFIRMED);
    });

    it('rejects a status change through document.save()', async () => {
      const _id = await insertHotelBooking(CONFIRMED, '2030-01-02', null);
      const booking = await hotelBookings.findById(_id).exec();
      booking!.status = CANCELLED;

      await expect(
        booking!.save({ validateBeforeSave: false }),
      ).rejects.toThrow(/conditional update/);
      expect(await statusOf('hotel_bookings', _id)).toBe(CONFIRMED);
    });

    it('rejects creating a booking in any status but Pending Payment', async () => {
      await expect(
        new flightBookings({ status: CONFIRMED }).save({
          validateBeforeSave: false,
        }),
      ).rejects.toThrow(/created as PENDING_PAYMENT/);
    });
  });

  describe('hold timeout (FLT-22): Pending Payment -> Expired', () => {
    it('expires the Pending Payment booking of a lapsed hold, but never a Confirmed one', async () => {
      const service = testApp.app.get(FlightBookingsService);
      const pending = await insertFlightBooking(PENDING_PAYMENT);
      const confirmed = await insertFlightBooking(CONFIRMED);
      const lapsed = new Date(Date.now() - 1000);
      await connection.collection('flight_holds').insertMany(
        [pending, confirmed].map((bookingId) => ({
          userId: new Types.ObjectId(),
          tripType: 'ONE_WAY',
          items: [],
          passengerCounts: { adults: 1, children: 0, infants: 0 },
          status: 'ACTIVE',
          expiresAt: lapsed,
          bookingId,
          releasedAt: null,
          releaseReason: null,
          createdAt: lapsed,
          updatedAt: lapsed,
        })),
      );

      await service.expireDueHolds();

      expect(await statusOf('flight_bookings', pending)).toBe(EXPIRED);
      expect(await statusOf('flight_bookings', confirmed)).toBe(CONFIRMED);
    });
  });

  describe('flight completion: Confirmed -> Completed', () => {
    it('completes Confirmed bookings once every segment has arrived', async () => {
      const service = testApp.app.get(FlightBookingsService);
      const past = new Date(Date.now() - 2 * HOUR);
      const future = new Date(Date.now() + 2 * HOUR);
      const done = await insertFlightBooking(CONFIRMED, [past]);
      const roundTripDone = await insertFlightBooking(CONFIRMED, [
        new Date(past.getTime() - 48 * HOUR),
        past,
      ]);
      const returnStillToFly = await insertFlightBooking(CONFIRMED, [
        past,
        future,
      ]);
      const upcoming = await insertFlightBooking(CONFIRMED, [future]);
      const cancelled = await insertFlightBooking(CANCELLED, [past]);
      const pending = await insertFlightBooking(PENDING_PAYMENT, [past]);

      await service.completeFinishedBookings();

      expect(await statusOf('flight_bookings', done)).toBe(COMPLETED);
      expect(await statusOf('flight_bookings', roundTripDone)).toBe(COMPLETED);
      expect(await statusOf('flight_bookings', returnStillToFly)).toBe(
        CONFIRMED,
      );
      expect(await statusOf('flight_bookings', upcoming)).toBe(CONFIRMED);
      expect(await statusOf('flight_bookings', cancelled)).toBe(CANCELLED);
      expect(await statusOf('flight_bookings', pending)).toBe(PENDING_PAYMENT);
      const stored = await connection
        .collection('flight_bookings')
        .findOne({ _id: done });
      expect(stored?.completedAt).toBeInstanceOf(Date);

      // Running again (or in parallel) changes nothing more.
      const [a, b] = await Promise.all([
        service.completeFinishedBookings(),
        service.completeFinishedBookings(),
      ]);
      expect(a.completed + b.completed).toBe(0);
    });
  });

  describe('hotel completion: Confirmed -> Completed', () => {
    it.each(['Pacific/Kiritimati', 'Africa/Cairo', 'Pacific/Pago_Pago'])(
      'completes a stay once check-out has passed in the hotel zone (%s)',
      async (timeZone) => {
        const service = testApp.app.get(HotelBookingsService);
        const before = localCheckOut(timeZone, -30 * 60_000);
        const after = localCheckOut(timeZone, 30 * 60_000);
        const ended = await insertHotelBooking(CONFIRMED, before.checkOutDate, {
          checkOutTime: before.checkOutTime,
          timeZone,
        });
        const notYet = await insertHotelBooking(CONFIRMED, after.checkOutDate, {
          checkOutTime: after.checkOutTime,
          timeZone,
        });
        const cancelled = await insertHotelBooking(
          CANCELLED,
          before.checkOutDate,
          {
            checkOutTime: before.checkOutTime,
            timeZone,
          },
        );

        await service.completeFinishedStays();

        expect(await statusOf('hotel_bookings', ended)).toBe(COMPLETED);
        expect(await statusOf('hotel_bookings', notYet)).toBe(CONFIRMED);
        expect(await statusOf('hotel_bookings', cancelled)).toBe(CANCELLED);
      },
    );

    it("uses the hotel's own check-out time when the booking has no policy snapshot", async () => {
      const service = testApp.app.get(HotelBookingsService);
      const timeZone = 'Asia/Tokyo';
      const before = localCheckOut(timeZone, -30 * 60_000);
      const hotelId = new Types.ObjectId();
      await connection.collection('hotels').insertOne({
        _id: hotelId,
        name: 'Fallback Hotel',
        timeZone,
        checkInTime: '15:00',
        checkOutTime: before.checkOutTime,
        isActive: true,
      });
      const ended = await insertHotelBooking(
        CONFIRMED,
        before.checkOutDate,
        null,
        hotelId,
      );

      await service.completeFinishedStays();

      expect(await statusOf('hotel_bookings', ended)).toBe(COMPLETED);
    });
  });
});
