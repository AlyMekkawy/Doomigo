import Stripe from 'stripe';

// PAY-01 e2e: an in-memory stand-in for the Stripe API. PaymentIntents live in a Map; nothing
// leaves the machine. `webhooks` is Stripe's real implementation, which works offline, so
// signatures are generated and verified exactly as in production.
export const TEST_WEBHOOK_SECRET = 'whsec_test_only_doomigo';

interface FakeIntent {
  id: string;
  object: 'payment_intent';
  amount: number;
  currency: string;
  status: string;
  client_secret: string;
  metadata: Record<string, string>;
  last_payment_error: { message: string } | null;
  latest_charge: { id: string; created: number } | null;
}

// PAY-03: a refund as the Stripe Refunds API returns it.
interface FakeRefund {
  id: string;
  object: 'refund';
  amount: number;
  payment_intent: string;
  status: string;
  failure_reason: string | null;
  metadata: Record<string, string>;
}

export class FakeStripe {
  readonly intents = new Map<string, FakeIntent>();
  readonly refundsById = new Map<string, FakeRefund>();
  // PAY-03: set to make the next refunds.create fail: 'unreachable' as a network error (the
  // refund stays pending), 'rejected' as a Stripe invalid-request error (the refund fails).
  failNextRefund: 'unreachable' | 'rejected' | null = null;
  private refundCounter = 0;
  // Idempotency keys already used for a refund, as Stripe remembers them.
  private readonly refundKeys = new Map<string, string>();
  readonly webhooks: Stripe['webhooks'] = new Stripe(
    'sk_test_fake_for_offline_webhooks',
  ).webhooks;
  // Set to make the next paymentIntents.create fail, as if Stripe were unreachable.
  failNextCreate = false;
  private counter = 0;

  readonly paymentIntents = {
    create: jest.fn(
      (
        params: {
          amount: number;
          currency: string;
          metadata?: Record<string, string>;
        },
        options?: { idempotencyKey?: string },
      ) => {
        if (this.failNextCreate) {
          this.failNextCreate = false;
          return Promise.reject(new Error('Stripe is unreachable'));
        }
        void options;
        this.counter += 1;
        const id = `pi_fake_${this.counter}`;
        const intent: FakeIntent = {
          id,
          object: 'payment_intent',
          amount: params.amount,
          currency: params.currency,
          status: 'requires_payment_method',
          client_secret: `${id}_secret_test`,
          metadata: params.metadata ?? {},
          last_payment_error: null,
          latest_charge: null,
        };
        this.intents.set(id, intent);
        return Promise.resolve({ ...intent });
      },
    ),
    retrieve: jest.fn((id: string) => {
      const intent = this.intents.get(id);
      return intent
        ? Promise.resolve({ ...intent })
        : Promise.reject(new Error(`No such payment_intent: ${id}`));
    }),
    cancel: jest.fn((id: string) => {
      const intent = this.intents.get(id);
      if (!intent)
        return Promise.reject(new Error(`No such payment_intent: ${id}`));
      if (['succeeded', 'canceled', 'processing'].includes(intent.status)) {
        return Promise.reject(
          new Error(
            `You cannot cancel this PaymentIntent because it has a status of ${intent.status}.`,
          ),
        );
      }
      intent.status = 'canceled';
      return Promise.resolve({ ...intent });
    }),
  };

  readonly refunds = {
    create: jest.fn(
      (
        params: {
          payment_intent: string;
          amount: number;
          metadata?: Record<string, string>;
        },
        options?: { idempotencyKey?: string },
      ) => {
        if (this.failNextRefund) {
          const kind = this.failNextRefund;
          this.failNextRefund = null;
          return Promise.reject(
            Object.assign(
              new Error(
                kind === 'rejected'
                  ? 'Charge has already been refunded.'
                  : 'Stripe is unreachable',
              ),
              {
                type:
                  kind === 'rejected'
                    ? 'StripeInvalidRequestError'
                    : 'StripeConnectionError',
              },
            ),
          );
        }
        const key = options?.idempotencyKey;
        const replay = key ? this.refundKeys.get(key) : undefined;
        if (replay)
          return Promise.resolve({ ...this.refundsById.get(replay)! });
        const intent = this.intents.get(params.payment_intent);
        if (intent?.status !== 'succeeded') {
          return Promise.reject(
            Object.assign(
              new Error(`PaymentIntent ${params.payment_intent} has no charge`),
              { type: 'StripeInvalidRequestError' },
            ),
          );
        }
        // As Stripe: a PaymentIntent can be refunded in several parts (FLT-27: a lower fare, then
        // a cancellation), never for more than it charged in all (failed refunds aside).
        const refunded = [...this.refundsById.values()]
          .filter(
            (each) =>
              each.payment_intent === params.payment_intent &&
              each.status !== 'failed',
          )
          .reduce((sum, each) => sum + each.amount, 0);
        if (refunded + params.amount > intent.amount) {
          return Promise.reject(
            Object.assign(
              new Error(
                `Refund amount (${params.amount}) is greater than unrefunded amount on charge (${intent.amount - refunded})`,
              ),
              { type: 'StripeInvalidRequestError' },
            ),
          );
        }
        this.refundCounter += 1;
        const refund: FakeRefund = {
          id: `re_fake_${this.refundCounter}`,
          object: 'refund',
          amount: params.amount,
          payment_intent: params.payment_intent,
          status: 'pending',
          failure_reason: null,
          metadata: params.metadata ?? {},
        };
        this.refundsById.set(refund.id, refund);
        if (key) this.refundKeys.set(key, refund.id);
        return Promise.resolve({ ...refund });
      },
    ),
    retrieve: jest.fn((id: string) => {
      const refund = this.refundsById.get(id);
      return refund
        ? Promise.resolve({ ...refund })
        : Promise.reject(new Error(`No such refund: ${id}`));
    }),
  };

  // PAY-03: what Stripe does later with a refund (the money arrives, or the issuer returns it).
  settleRefund(
    id: string,
    status: 'succeeded' | 'failed',
    failureReason?: string,
  ): FakeRefund {
    const refund = this.refundsById.get(id)!;
    refund.status = status;
    refund.failure_reason =
      status === 'failed' ? (failureReason ?? 'lost_or_stolen_card') : null;
    return refund;
  }

  // A signed webhook delivery for a refund.
  refundEvent(
    type: string,
    refundId: string,
    eventId = `evt_${refundId}_${type}_${Date.now()}`,
    object: Record<string, unknown> = { ...this.refundsById.get(refundId) },
  ): { payload: string; signature: string } {
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      type,
      data: { object },
    });
    const signature = this.webhooks.generateTestHeaderString({
      payload,
      secret: TEST_WEBHOOK_SECRET,
    });
    return { payload, signature };
  }

  // What Stripe Elements does in the browser: the card is charged (or declined).
  succeed(id: string, at = new Date()): FakeIntent {
    const intent = this.intents.get(id)!;
    intent.status = 'succeeded';
    intent.last_payment_error = null;
    intent.latest_charge = {
      id: `ch_${id}`,
      created: Math.floor(at.getTime() / 1000),
    };
    return intent;
  }

  decline(id: string, message = 'Your card was declined.'): FakeIntent {
    const intent = this.intents.get(id)!;
    intent.status = 'requires_payment_method';
    intent.last_payment_error = { message };
    return intent;
  }

  // A signed webhook delivery for the intent, as Stripe would send it.
  event(
    type: string,
    intentId: string,
    eventId = `evt_${intentId}_${type}_${Date.now()}`,
  ): { payload: string; signature: string } {
    const payload = JSON.stringify({
      id: eventId,
      object: 'event',
      type,
      data: { object: { ...this.intents.get(intentId) } },
    });
    const signature = this.webhooks.generateTestHeaderString({
      payload,
      secret: TEST_WEBHOOK_SECRET,
    });
    return { payload, signature };
  }
}
