import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

// PAY-01: the only place that talks to Stripe (test mode). Card details never reach the
// backend: the frontend confirms the PaymentIntent with Stripe Elements using the client
// secret, and the backend only creates, re-reads, cancels and refunds PaymentIntents.
// Tests replace the API calls with a fake (subclass) but keep the real webhook verification.

export interface PaymentIntentSummary {
  id: string;
  status: Stripe.PaymentIntent.Status;
  amountMinor: number;
  currency: string;
  // Returned to the payer only; never stored or logged.
  clientSecret: string | null;
  // Stripe's message for the last failed attempt, if any.
  lastErrorMessage: string | null;
}

export interface RefundSummary {
  id: string;
  // pending | requires_action | succeeded | failed | canceled
  status: string;
}

export interface CreatePaymentIntentInput {
  amountMinor: number;
  currency: string;
  metadata: Record<string, string>;
  idempotencyKey: string;
}

export interface CreateRefundInput {
  paymentIntentId: string;
  amountMinor: number;
  metadata: Record<string, string>;
  idempotencyKey: string;
}

const summarize = (intent: Stripe.PaymentIntent): PaymentIntentSummary => ({
  id: intent.id,
  status: intent.status,
  amountMinor: intent.amount,
  currency: intent.currency.toUpperCase(),
  clientSecret: intent.client_secret,
  lastErrorMessage: intent.last_payment_error?.message ?? null,
});

@Injectable()
export class StripeGateway {
  private readonly logger = new Logger(StripeGateway.name);
  private readonly stripe: Stripe | null;
  private readonly webhookSecret: string | null;

  constructor(config: ConfigService) {
    const secretKey = config.get<string>('STRIPE_SECRET_KEY') || null;
    this.webhookSecret = config.get<string>('STRIPE_WEBHOOK_SECRET') || null;
    this.stripe = secretKey ? new Stripe(secretKey) : null;
    if (!this.isConfigured) {
      this.logger.warn(
        'Stripe is not configured (STRIPE_SECRET_KEY / STRIPE_WEBHOOK_SECRET): payments are unavailable',
      );
    }
  }

  get isConfigured(): boolean {
    return this.stripe !== null && this.webhookSecret !== null;
  }

  // PAY-01: card payments without redirects, so the payer stays on the payment page.
  async createPaymentIntent(
    input: CreatePaymentIntentInput,
  ): Promise<PaymentIntentSummary> {
    const intent = await this.client().paymentIntents.create(
      {
        amount: input.amountMinor,
        currency: input.currency.toLowerCase(),
        metadata: input.metadata,
        automatic_payment_methods: { enabled: true, allow_redirects: 'never' },
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return summarize(intent);
  }

  // SCHEMA.md §7.4 step 3: the PaymentIntent as Stripe has it now; the event payload alone is
  // never trusted.
  async retrievePaymentIntent(id: string): Promise<PaymentIntentSummary> {
    return summarize(await this.client().paymentIntents.retrieve(id));
  }

  // PAY-01: "when the hold expires the PaymentIntent is cancelled". A PaymentIntent that can
  // no longer be cancelled (it already succeeded, or is already cancelled) is returned as it
  // is, so the caller acts on its real status.
  async cancelPaymentIntent(id: string): Promise<PaymentIntentSummary> {
    try {
      return summarize(await this.client().paymentIntents.cancel(id));
    } catch (error) {
      const current = await this.retrievePaymentIntent(id);
      if (current.status === 'succeeded' || current.status === 'canceled') {
        return current;
      }
      throw error;
    }
  }

  async createRefund(input: CreateRefundInput): Promise<RefundSummary> {
    const refund = await this.client().refunds.create(
      {
        payment_intent: input.paymentIntentId,
        amount: input.amountMinor,
        metadata: input.metadata,
      },
      { idempotencyKey: input.idempotencyKey },
    );
    return { id: refund.id, status: refund.status ?? 'pending' };
  }

  // SCHEMA.md §7.4 step 1: verifies the Stripe-Signature header against the raw body.
  // Throws on a missing or wrong signature.
  constructEvent(rawBody: Buffer, signature: string): Stripe.Event {
    if (!this.webhookSecret) throw new Error('Stripe webhooks are not configured');
    return this.client().webhooks.constructEvent(
      rawBody,
      signature,
      this.webhookSecret,
    );
  }

  private client(): Stripe {
    if (!this.stripe) throw new Error('Stripe is not configured');
    return this.stripe;
  }
}
