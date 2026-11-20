import { stayEndsAt } from './hotel-checkout.service';

// GEN-11: when a hotel stay ends, so the reservation can become Completed.
describe('stayEndsAt (GEN-11)', () => {
  const snapshot = (checkOutTime: string, timeZone: string) => ({
    checkOutTime,
    timeZone,
  });

  it("is the check-out date at the check-out time in the hotel's zone", () => {
    // Cairo is UTC+2 in December.
    expect(
      stayEndsAt({
        checkOutDate: '2026-12-10',
        policySnapshot: snapshot('12:00', 'Africa/Cairo'),
      }).toISOString(),
    ).toBe('2026-12-10T10:00:00.000Z');
    // Kiritimati is UTC+14, Pago Pago UTC-11: the same local time, 25 hours apart.
    expect(
      stayEndsAt({
        checkOutDate: '2026-12-10',
        policySnapshot: snapshot('11:00', 'Pacific/Kiritimati'),
      }).toISOString(),
    ).toBe('2026-12-09T21:00:00.000Z');
    expect(
      stayEndsAt({
        checkOutDate: '2026-12-10',
        policySnapshot: snapshot('11:00', 'Pacific/Pago_Pago'),
      }).toISOString(),
    ).toBe('2026-12-10T22:00:00.000Z');
  });

  it('falls back to 12:00 UTC without a policy snapshot', () => {
    expect(
      stayEndsAt({ checkOutDate: '2026-12-10', policySnapshot: null }),
    ).toEqual(new Date('2026-12-10T12:00:00.000Z'));
  });

  it('takes one hour later when the check-out time is skipped by a clock change', () => {
    // New York skips 02:00-03:00 on 2027-03-14 (EST -> EDT).
    expect(
      stayEndsAt({
        checkOutDate: '2027-03-14',
        policySnapshot: snapshot('02:30', 'America/New_York'),
      }).toISOString(),
    ).toBe('2027-03-14T07:30:00.000Z');
  });
});
