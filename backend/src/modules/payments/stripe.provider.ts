import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

// PAY-01: the Stripe API client (test mode only: env.validation requires sk_test_ keys). Null
// when STRIPE_SECRET_KEY is not set, and every payment route then answers 503
// PAYMENTS_UNAVAILABLE. Tests replace it with a fake that keeps Stripe's real, offline webhook
// signature check.
export const STRIPE_CLIENT = Symbol('STRIPE_CLIENT');

// The parts of the SDK payments uses: PaymentIntents (PAY-01), Refunds (PAY-03) and the offline
// webhook signature check.
export type StripeClient = Pick<
  Stripe,
  'paymentIntents' | 'refunds' | 'webhooks'
>;

export const stripeClientProvider = {
  provide: STRIPE_CLIENT,
  inject: [ConfigService],
  useFactory: (config: ConfigService): StripeClient | null => {
    const secretKey = config.get<string>('STRIPE_SECRET_KEY');
    return secretKey ? new Stripe(secretKey) : null;
  },
};
