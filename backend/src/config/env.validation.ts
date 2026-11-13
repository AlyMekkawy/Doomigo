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

  // PAY-01: Stripe in test mode. Without them, the payment routes answer 503
  // PAYMENTS_UNAVAILABLE (development and tests); production must configure both.
  STRIPE_SECRET_KEY: Joi.string().optional().allow(''),
  STRIPE_WEBHOOK_SECRET: Joi.string().optional().allow(''),
}).custom((env: Record<string, unknown>, helpers) => {
  if (env.NODE_ENV !== 'production') return env;
  // ACC-02: production must really send verification emails.
  if (!env.SMTP_HOST) {
    return helpers.message({ custom: '"SMTP_HOST" is required in production' });
  }
  // PAY-01: production must really take payments.
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_WEBHOOK_SECRET) {
    return helpers.message({
      custom:
        '"STRIPE_SECRET_KEY" and "STRIPE_WEBHOOK_SECRET" are required in production',
    });
  }
  return env;
});
