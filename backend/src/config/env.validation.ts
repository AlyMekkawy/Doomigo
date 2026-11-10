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
}).custom((env: Record<string, unknown>, helpers) =>
  // ACC-02: production must really send verification emails.
  env.NODE_ENV === 'production' && !env.SMTP_HOST
    ? helpers.message({ custom: '"SMTP_HOST" is required in production' })
    : env,
);
