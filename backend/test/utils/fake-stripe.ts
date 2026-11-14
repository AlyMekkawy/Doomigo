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

export class FakeStripe {
  readonly intents = new Map<string, FakeIntent>();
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
