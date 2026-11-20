import { PaymentStatus } from '../../common/enums/shared.enums';
import {
  allowedFrom,
  canPaymentTransition,
  toPaymentStatus,
} from './payment-lifecycle';

describe('toPaymentStatus (PAY-01)', () => {
  it.each([
    ['requires_payment_method', undefined, PaymentStatus.PENDING],
    ['requires_confirmation', undefined, PaymentStatus.PENDING],
    ['requires_action', undefined, PaymentStatus.PENDING],
    ['processing', undefined, PaymentStatus.PROCESSING],
    ['succeeded', undefined, PaymentStatus.SUCCEEDED],
    ['canceled', undefined, PaymentStatus.CANCELED],
    [
      'requires_payment_method',
      { message: 'Your card was declined.' },
      PaymentStatus.FAILED,
    ],
  ])('%s (last error %j) -> %s', (status, lastError, expected) => {
    expect(toPaymentStatus({ status, last_payment_error: lastError })).toBe(
      expected,
    );
  });
});

describe('payment transitions (PAY-01, SCHEMA.md §7.3)', () => {
  it('lets a declined card skip PROCESSING and be confirmed again after a decline', () => {
    expect(
      canPaymentTransition(PaymentStatus.PENDING, PaymentStatus.FAILED),
    ).toBe(true);
    expect(
      canPaymentTransition(PaymentStatus.FAILED, PaymentStatus.SUCCEEDED),
    ).toBe(true);
    expect(
      canPaymentTransition(PaymentStatus.FAILED, PaymentStatus.EXPIRED),
    ).toBe(true);
  });

  it('never leaves a final status', () => {
    for (const final of [
      PaymentStatus.SUCCEEDED,
      PaymentStatus.CANCELED,
      PaymentStatus.EXPIRED,
    ]) {
      for (const to of Object.values(PaymentStatus)) {
        expect(canPaymentTransition(final, to)).toBe(false);
      }
    }
  });

  it('does not expire a payment Stripe is processing', () => {
    expect(
      canPaymentTransition(PaymentStatus.PROCESSING, PaymentStatus.EXPIRED),
    ).toBe(false);
  });

  it('lists the statuses each target can be reached from', () => {
    expect(allowedFrom(PaymentStatus.SUCCEEDED).sort()).toEqual(
      [
        PaymentStatus.FAILED,
        PaymentStatus.PENDING,
        PaymentStatus.PROCESSING,
      ].sort(),
    );
    expect(allowedFrom(PaymentStatus.EXPIRED).sort()).toEqual(
      [PaymentStatus.FAILED, PaymentStatus.PENDING].sort(),
    );
    expect(allowedFrom(PaymentStatus.PENDING)).toEqual([]);
  });

  it('rejects unknown statuses', () => {
    expect(
      canPaymentTransition(
        'constructor' as PaymentStatus,
        PaymentStatus.FAILED,
      ),
    ).toBe(false);
  });
});
