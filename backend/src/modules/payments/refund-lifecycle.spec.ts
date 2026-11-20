import { RefundStatus } from './payments.enums';
import {
  canRefundTransition,
  refundAllowedFrom,
  toRefundStatus,
} from './refund-lifecycle';

describe('toRefundStatus (PAY-03)', () => {
  it.each([
    ['pending', RefundStatus.PENDING],
    ['requires_action', RefundStatus.PENDING],
    ['succeeded', RefundStatus.REFUNDED],
    ['failed', RefundStatus.FAILED],
    ['canceled', RefundStatus.FAILED],
    [undefined, RefundStatus.PENDING],
  ])('%s -> %s', (status, expected) => {
    expect(toRefundStatus({ status })).toBe(expected);
  });

  it('uses the requirement names Pending, Refunded, Failed', () => {
    expect(Object.values(RefundStatus).sort()).toEqual([
      'FAILED',
      'PENDING',
      'REFUNDED',
    ]);
  });
});

describe('refund transitions (PAY-03, SCHEMA.md §7.5)', () => {
  it('lets a pending refund settle either way, and a refunded one still fail', () => {
    expect(
      canRefundTransition(RefundStatus.PENDING, RefundStatus.REFUNDED),
    ).toBe(true);
    expect(canRefundTransition(RefundStatus.PENDING, RefundStatus.FAILED)).toBe(
      true,
    );
    expect(
      canRefundTransition(RefundStatus.REFUNDED, RefundStatus.FAILED),
    ).toBe(true);
  });

  it('never revives a failed refund or un-refunds one', () => {
    expect(
      canRefundTransition(RefundStatus.FAILED, RefundStatus.REFUNDED),
    ).toBe(false);
    expect(canRefundTransition(RefundStatus.FAILED, RefundStatus.PENDING)).toBe(
      false,
    );
    expect(
      canRefundTransition(RefundStatus.REFUNDED, RefundStatus.PENDING),
    ).toBe(false);
  });

  it('rejects unknown statuses, including prototype keys', () => {
    expect(
      canRefundTransition('constructor' as RefundStatus, RefundStatus.FAILED),
    ).toBe(false);
  });

  it('lists the statuses each write must filter on', () => {
    expect(refundAllowedFrom(RefundStatus.REFUNDED)).toEqual([
      RefundStatus.PENDING,
    ]);
    expect(refundAllowedFrom(RefundStatus.FAILED).sort()).toEqual([
      RefundStatus.PENDING,
      RefundStatus.REFUNDED,
    ]);
    expect(refundAllowedFrom(RefundStatus.PENDING)).toEqual([]);
  });
});
