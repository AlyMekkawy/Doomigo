import { BookingStatus } from '../../common/enums/shared.enums';
import { BOOKING_TRANSITIONS, canTransition } from './booking-lifecycle';

// GEN-11: "Pending Payment -> Confirmed -> Completed, with Pending Payment -> Expired (hold
// timeout) and Confirmed -> Cancelled (user or provider cancellation) as the only other
// transitions."
describe('GEN-11 booking lifecycle', () => {
  const allowed: [BookingStatus, BookingStatus][] = [
    [BookingStatus.PENDING_PAYMENT, BookingStatus.CONFIRMED],
    [BookingStatus.CONFIRMED, BookingStatus.COMPLETED],
    [BookingStatus.PENDING_PAYMENT, BookingStatus.EXPIRED],
    [BookingStatus.CONFIRMED, BookingStatus.CANCELLED],
  ];

  it.each(allowed)('allows %s -> %s', (from, to) => {
    expect(canTransition(from, to)).toBe(true);
  });

  it('allows nothing else (every other pair of statuses is rejected)', () => {
    const statuses = Object.values(BookingStatus);
    const isAllowed = (from: BookingStatus, to: BookingStatus) =>
      allowed.some(([a, b]) => a === from && b === to);
    for (const from of statuses) {
      for (const to of statuses) {
        expect([from, to, canTransition(from, to)]).toEqual([
          from,
          to,
          isAllowed(from, to),
        ]);
      }
    }
  });

  it('lists every status, so no status is silently missing from the table', () => {
    expect(Object.keys(BOOKING_TRANSITIONS).sort()).toEqual(
      Object.values(BookingStatus).sort(),
    );
  });

  it('rejects values that are not statuses, including prototype keys', () => {
    expect(
      canTransition('constructor' as BookingStatus, BookingStatus.EXPIRED),
    ).toBe(false);
    expect(
      canTransition(BookingStatus.PENDING_PAYMENT, 'toString' as BookingStatus),
    ).toBe(false);
  });
});
