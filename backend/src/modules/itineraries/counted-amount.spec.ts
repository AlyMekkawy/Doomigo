import { BookingStatus } from '../../common/enums/shared.enums';
import { countedAmount } from './itineraries.service';

const booking = (
  status: BookingStatus,
  refundDueMinor: number | null = null,
) => ({
  id: 'b1',
  status,
  bookingReference: 'ABC123',
  date: '2026-12-01',
  label: 'Hotel',
  totalMinor: 10000,
  refundDueMinor,
  currency: 'USD',
});

// ITN-27: what a linked booking adds to the budget is what was paid, net of refunds.
describe('countedAmount (ITN-27)', () => {
  it.each([
    [BookingStatus.CONFIRMED, null, 10000],
    [BookingStatus.COMPLETED, null, 10000],
    // cancelled with a partial refund: what was kept
    [BookingStatus.CANCELLED, 2500, 7500],
    // a full refund
    [BookingStatus.CANCELLED, 10000, 0],
    // never below 0
    [BookingStatus.CANCELLED, 12000, 0],
    // nothing refunded under the tiers: all of it was kept
    [BookingStatus.CANCELLED, 0, 10000],
    // the refund is unknown
    [BookingStatus.CANCELLED, null, 0],
    [BookingStatus.PENDING_PAYMENT, null, 0],
    [BookingStatus.EXPIRED, null, 0],
  ])('%s with refund %s counts %d', (status, refund, expected) => {
    expect(countedAmount(booking(status, refund))).toBe(expected);
  });
});
