import { PaymentStatus } from '../../common/enums/shared.enums';

// PAY-01: our status for a PaymentIntent, from Stripe's status. A requires_payment_method intent
// that already has a last_payment_error is a declined attempt the payer may retry with the same
// PaymentIntent (Stripe Elements), so it is FAILED, not PENDING.
export const toPaymentStatus = (intent: {
  status: string;
  last_payment_error?: unknown;
}): PaymentStatus => {
  switch (intent.status) {
    case 'succeeded':
      return PaymentStatus.SUCCEEDED;
    case 'processing':
      return PaymentStatus.PROCESSING;
    case 'canceled':
      return PaymentStatus.CANCELED;
    case 'requires_payment_method':
      return intent.last_payment_error
        ? PaymentStatus.FAILED
        : PaymentStatus.PENDING;
    default:
      // requires_confirmation, requires_action, requires_capture
      return PaymentStatus.PENDING;
  }
};

// PAY-01 (SCHEMA.md §7.3): the only allowed payment transitions. A card decline goes
// PENDING -> FAILED without PROCESSING, and Elements may confirm the same PaymentIntent again
// after a decline, so FAILED can still move on. SUCCEEDED, CANCELED and EXPIRED are final.
const PAYMENT_TRANSITIONS: Readonly<
  Record<PaymentStatus, readonly PaymentStatus[]>
> = {
  [PaymentStatus.PENDING]: [
    PaymentStatus.PROCESSING,
    PaymentStatus.SUCCEEDED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.PROCESSING]: [
    PaymentStatus.SUCCEEDED,
    PaymentStatus.FAILED,
    PaymentStatus.CANCELED,
  ],
  [PaymentStatus.FAILED]: [
    PaymentStatus.PROCESSING,
    PaymentStatus.SUCCEEDED,
    PaymentStatus.CANCELED,
    PaymentStatus.EXPIRED,
  ],
  [PaymentStatus.SUCCEEDED]: [],
  [PaymentStatus.CANCELED]: [],
  [PaymentStatus.EXPIRED]: [],
};

export const canPaymentTransition = (
  from: PaymentStatus,
  to: PaymentStatus,
): boolean =>
  Object.hasOwn(PAYMENT_TRANSITIONS, from) &&
  PAYMENT_TRANSITIONS[from].includes(to);

// The statuses a payment may move to `to` from: every write filters on them, so two writers
// can never both apply a transition.
export const allowedFrom = (to: PaymentStatus): PaymentStatus[] =>
  (Object.keys(PAYMENT_TRANSITIONS) as PaymentStatus[]).filter((from) =>
    canPaymentTransition(from, to),
  );

// Attempts that may still take money: a new attempt must not start beside them.
export const OPEN_PAYMENT_STATUSES: readonly PaymentStatus[] = [
  PaymentStatus.PENDING,
  PaymentStatus.PROCESSING,
];
