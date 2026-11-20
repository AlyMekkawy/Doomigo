import * as Joi from 'joi';

export const envValidationSchema = Joi.object({
  NODE_ENV: Joi.string()
    .valid('development', 'test', 'production')
    .default('development'),

  PORT: Joi.number().port().default(3000),

  MONGODB_URI: Joi.string().required(),

  JWT_SECRET: Joi.string().min(32).required(),

  // ACC-02: base URL of the frontend; verification links point to its /verify-email page.
  APP_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .default('http://localhost:3001'),

  // ACC-02: outgoing mail. Without SMTP_HOST, mails are written to the server log
  // instead (development and tests); production must configure a real server.
  SMTP_HOST: Joi.string().optional().allow(''),
  SMTP_PORT: Joi.number().port().default(587),
  SMTP_SECURE: Joi.boolean().default(false),
  SMTP_USER: Joi.string().optional().allow(''),
  SMTP_PASS: Joi.string().optional().allow(''),
  MAIL_FROM: Joi.string().default('Doomigo <no-reply@doomigo.local>'),

  // PAY-01: Stripe in TEST MODE only, so the key prefixes are enforced. Without
  // STRIPE_SECRET_KEY every payment route answers 503 PAYMENTS_UNAVAILABLE (development and
  // tests); without STRIPE_WEBHOOK_SECRET the webhook does.
  STRIPE_SECRET_KEY: Joi.string()
    .pattern(/^sk_test_/, 'a Stripe test-mode secret key (sk_test_...)')
    .optional()
    .allow(''),
  STRIPE_WEBHOOK_SECRET: Joi.string()
    .pattern(/^whsec_/, 'a Stripe webhook signing secret (whsec_...)')
    .optional()
    .allow(''),
  STRIPE_PUBLISHABLE_KEY: Joi.string()
    .pattern(/^pk_test_/, 'a Stripe test-mode publishable key (pk_test_...)')
    .optional()
    .allow(''),

  // ITN-18: the exchange-rate API (open.er-api.com format). Empty: the default.
  FX_RATES_URL: Joi.string()
    .uri({ scheme: ['http', 'https'] })
    .optional()
    .allow(''),
}).custom((env: Record<string, unknown>, helpers) =>
  // ACC-02: production must really send verification emails.
  env.NODE_ENV === 'production' && !env.SMTP_HOST
    ? helpers.message({ custom: '"SMTP_HOST" is required in production' })
    : env,
);
