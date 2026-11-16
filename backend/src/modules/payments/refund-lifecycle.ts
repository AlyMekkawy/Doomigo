import { RefundStatus } from './payments.enums';

// PAY-03: "show its status (Pending, Refunded, Failed) on the booking details". Our status for
// a Stripe refund, from Stripe's status. requires_action (some payment methods need the customer
// to act) is still on its way, so it stays PENDING; a canceled refund never paid anything back.
export const toRefundStatus = (refund: {
  status?: string | null;
}): RefundStatus => {
  switch (refund.status) {
    case 'succeeded':
      return RefundStatus.REFUNDED;
    case 'failed':
    case 'canceled':
      return RefundStatus.FAILED;
    default:
      // pending, requires_action
      return RefundStatus.PENDING;
  }
};

// PAY-03 (SCHEMA.md §7.5): the only allowed refund transitions. Stripe can still fail a refund
// after reporting it succeeded (the card issuer returns it), so REFUNDED can become FAILED.
// FAILED is final.
const REFUND_TRANSITIONS: Readonly<
  Record<RefundStatus, readonly RefundStatus[]>
> = {
  [RefundStatus.PENDING]: [RefundStatus.REFUNDED, RefundStatus.FAILED],
  [RefundStatus.REFUNDED]: [RefundStatus.FAILED],
  [RefundStatus.FAILED]: [],
};

export const canRefundTransition = (
  from: RefundStatus,
  to: RefundStatus,
): boolean =>
  Object.hasOwn(REFUND_TRANSITIONS, from) &&
  REFUND_TRANSITIONS[from].includes(to);

// The statuses a refund may move to `to` from: every write filters on them, so two writers (the
// API call and a webhook delivery) can never both apply a transition.
export const refundAllowedFrom = (to: RefundStatus): RefundStatus[] =>
  (Object.keys(REFUND_TRANSITIONS) as RefundStatus[]).filter((from) =>
    canRefundTransition(from, to),
  );
