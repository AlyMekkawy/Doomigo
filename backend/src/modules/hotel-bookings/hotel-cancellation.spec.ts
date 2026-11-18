import { Types } from 'mongoose';

import { BookingStatus } from '../../common/enums/shared.enums';
import { checkInAt, quoteHotelCancellation } from './hotel-checkout.service';
import type { HotelCancellationPolicies } from './hotel-checkout.service';

// HTL-21: "cancel their own Confirmed reservation as a whole before the check-in date, after
// viewing the refund computed from the hotel's tiers (HTL-10) on the full total".
describe('checkInAt (HTL-21)', () => {
  it("is the check-in date at the check-in time in the hotel's zone", () => {
    // Cairo is UTC+2 in December; Kiritimati UTC+14.
    expect(
      checkInAt('2026-12-10', {
        checkInTime: '14:00',
        timeZone: 'Africa/Cairo',
      }).toISOString(),
    ).toBe('2026-12-10T12:00:00.000Z');
    expect(
      checkInAt('2026-12-10', {
        checkInTime: '14:00',
        timeZone: 'Pacific/Kiritimati',
      }).toISOString(),
    ).toBe('2026-12-10T00:00:00.000Z');
  });
});

describe('quoteHotelCancellation (HTL-21)', () => {
  const hotelId = new Types.ObjectId();
  const reservation = (
    fields: Partial<{ status: BookingStatus; checkInDate: string }> = {},
  ) => ({
    _id: new Types.ObjectId(),
    hotelId,
    status: BookingStatus.CONFIRMED,
    checkInDate: '2026-12-10',
    // Two rooms, two nights: the full total is what the tiers apply to.
    priceSnapshot: { currency: 'USD', totalMinor: 36000 },
    ...fields,
  });
  // HTL-10 tiers: 100% from 3 days before check-in, 50% from 1 day before.
  const policies = (
    fields: Partial<HotelCancellationPolicies> = {},
  ): HotelCancellationPolicies => ({
    checkInTime: '14:00',
    timeZone: 'Africa/Cairo',
    cancellationPolicy: {
      refundable: true,
      version: 2,
      tiers: [
        { minHoursBefore: 72, refundPercent: 100, flatFeeMinor: 0 },
        { minHoursBefore: 24, refundPercent: 50, flatFeeMinor: 0 },
      ],
    },
    ...fields,
  });
  // Check-in is 2026-12-10 14:00 Cairo = 12:00 UTC.
  const hoursBefore = (hours: number) =>
    new Date(Date.parse('2026-12-10T12:00:00.000Z') - hours * 3_600_000);

  it.each([
    [96, 36000, 100],
    [72, 36000, 100],
    [71, 18000, 50],
    [24, 18000, 50],
  ])(
    '%ih before check-in -> %i (%i%) of the full total',
    (hours, refundMinor, refundPercent) => {
      const { quote, refund } = quoteHotelCancellation(
        reservation(),
        policies(),
        'Nile Palace',
        hoursBefore(hours),
      );

      expect(quote).toMatchObject({
        cancellable: true,
        reason: null,
        paidMinor: 36000,
        currency: 'USD',
        refundMinor,
        refundPercent,
        hoursBeforeCheckIn: hours,
        policy: {
          hotelId: hotelId.toString(),
          hotelName: 'Nile Palace',
          refundable: true,
          tiers: [
            { daysBeforeCheckIn: 3, refundPercent: 100 },
            { daysBeforeCheckIn: 1, refundPercent: 50 },
          ],
        },
      });
      expect(refund).toMatchObject({ hoursBefore: hours, policyVersion: 2 });
    },
  );

  it('is still cancellable the day before check-in, under no tier (0)', () => {
    // 2026-12-09 23:00 Cairo: 15h before check-in.
    const { quote } = quoteHotelCancellation(
      reservation(),
      policies(),
      null,
      hoursBefore(15),
    );

    expect(quote).toMatchObject({ cancellable: true, refundMinor: 0 });
  });

  it("is blocked on the check-in date in the hotel's zone, while it is still the day before in UTC", () => {
    // 2026-12-09 22:30 UTC is 2026-12-10 00:30 in Cairo.
    const { quote } = quoteHotelCancellation(
      reservation(),
      policies(),
      null,
      new Date('2026-12-09T22:30:00.000Z'),
    );

    expect(quote).toMatchObject({
      cancellable: false,
      reason: 'CHECK_IN_REACHED',
      refundMinor: 0,
      refundPercent: 0,
    });
  });

  it('is blocked for anything but a Confirmed reservation, first', () => {
    for (const status of [
      BookingStatus.PENDING_PAYMENT,
      BookingStatus.EXPIRED,
      BookingStatus.CANCELLED,
      BookingStatus.COMPLETED,
    ]) {
      expect(
        quoteHotelCancellation(
          reservation({ status }),
          policies(),
          null,
          hoursBefore(96),
        ).quote,
      ).toMatchObject({
        cancellable: false,
        reason: 'NOT_CONFIRMED',
        refundMinor: 0,
      });
    }
  });

  it('refunds nothing for a hotel with no policy or a non-refundable one', () => {
    const none = quoteHotelCancellation(
      reservation(),
      policies({ cancellationPolicy: null }),
      null,
      hoursBefore(96),
    ).quote;
    const nonRefundable = quoteHotelCancellation(
      reservation(),
      policies({
        cancellationPolicy: { refundable: false, version: 1, tiers: [] },
      }),
      null,
      hoursBefore(96),
    ).quote;

    expect(none).toMatchObject({
      cancellable: true,
      refundMinor: 0,
      policy: { refundable: false, tiers: [] },
    });
    expect(nonRefundable).toMatchObject({
      cancellable: true,
      refundMinor: 0,
      policy: { refundable: false },
    });
  });
});
