import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { OpenAPIObject } from '@nestjs/swagger';

import {
  ACCESS_COOKIE_NAME,
  MAX_PAGE_LIMIT,
  PASSWORD_CHANGE_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from './config/business.constants';

// Served at /api/docs (the UI) and /api/docs-json (the OpenAPI document).
export const SWAGGER_PATH = 'api/docs';

const DESCRIPTION = `Travel planning and booking platform: accounts, flights, hotels, bookings, payments,
itineraries and the blog. Each operation names the requirement IDs it implements (for example FLT-22).

**Trying the API from this page**
1. Run \`POST /api/auth/login\` with "Try it out" (a seeded account, or one created with \`POST /api/auth/register\`).
   The server sets the \`${ACCESS_COOKIE_NAME}\` and \`${REFRESH_COOKIE_NAME}\` cookies (httpOnly, so no token is shown or
   pasted anywhere, ACC-19). This page is served by the API itself, so the browser sends them on every later call.
2. Every protected operation now runs as that account. Its role decides what is allowed (traveler, hotel or airline
   moderator, admin); a forbidden role gets 403.
3. \`GET /api/auth/me\` shows who you are; \`POST /api/auth/logout\` ends the session.

**Errors** always use one envelope: \`{ statusCode, code, message, details? }\`. \`details\` maps a field to its
messages for a 400 \`VALIDATION_FAILED\` (GEN-02); some other errors carry details too (for example
\`details.lockedUntil\` on 423 \`ACCOUNT_LOCKED\`). Unknown body or query fields are rejected with \`VALIDATION_FAILED\`.
Lists are paged with \`page\` and \`limit\` (10 by default, at most ${MAX_PAGE_LIMIT}, GEN-05) and return
\`{ items, page, limit, total }\`; only short fixed lists (\`GET /api/currencies\`, \`GET /api/countries\`) are plain
arrays. Money is in minor units (\`amountMinor\`, \`totalMinor\`).`;

const TAGS: [string, string][] = [
  [
    'auth',
    'Register, log in and out, sessions, email verification, password reset (ACC-01..08, ACC-19)',
  ],
  ['users', 'Your own account: profile, deactivation (ACC-09, ACC-11, ACC-12)'],
  [
    'admin',
    'Accounts, moderators, providers, bookings, analytics, reports, content and the audit log (ACC-07a, ACC-13..17, BON-01, GEN-07, GEN-10)',
  ],
  ['reports', 'Report a post, comment, review or itinerary (GEN-09)'],
  ['notifications', 'In-app notifications (GEN-01)'],
  [
    'Reference Data',
    'Airports, countries, cities and currencies (FLT-02, ITN-01, HTL-11, GEN-12)',
  ],
  ['airlines', 'Airline profiles and policies (FLT-01, FLT-08, FLT-09)'],
  [
    'flights',
    'Flights, cabins, search, details, cancellation and manifests (FLT-03..06, FLT-11..17, FLT-29)',
  ],
  [
    'flight-bookings',
    'Booking, holds, seats, e-tickets, cancellation and changes (FLT-19..28)',
  ],
  [
    'hotels',
    'Hotels, rooms, availability, search, details and reviews (HTL-01..15, HTL-22, HTL-24)',
  ],
  ['hotel-bookings', 'Reservations, cancellation and reviews (HTL-16..23)'],
  ['reviews', 'Edit, delete and reply to reviews (HTL-23, HTL-26)'],
  ['bookings', 'Provider policies before payment (PAY-02)'],
  ['payments', 'Stripe payments and refunds (PAY-01, PAY-03)'],
  [
    'itineraries',
    'Itineraries, days, activities, budgets, sharing and cloning (ITN-01..28)',
  ],
  ['posts', 'Blog posts, likes, images and itinerary links (BLG-01..13)'],
  ['comments', 'Edit and delete comments (BLG-07)'],
  ['tags', 'Posts by tag (BLG-08)'],
  ['authors', 'Public author pages (BLG-12)'],
  ['favourites', 'Saved hotels and itineraries (BON-02)'],
  ['health', 'Liveness and database check'],
];

// The OpenAPI document of every controller route.
export const buildSwaggerDocument = (app: INestApplication): OpenAPIObject => {
  const builder = new DocumentBuilder()
    .setTitle('Doomigo API')
    .setDescription(DESCRIPTION)
    .setVersion('1.0')
    // ACC-19: both tokens are httpOnly cookies, set by POST /api/auth/login. Each scheme is named
    // after its cookie, which is the name @ApiCookieAuth(ACCESS_COOKIE_NAME) refers to (the
    // default name, "cookie", would leave every protected route pointing at no scheme).
    .addCookieAuth(ACCESS_COOKIE_NAME, undefined, ACCESS_COOKIE_NAME)
    .addCookieAuth(REFRESH_COOKIE_NAME, undefined, REFRESH_COOKIE_NAME)
    // ACC-07a / ACC-13: set by a login with a temporary password, for POST /api/auth/reset-password.
    .addCookieAuth(
      PASSWORD_CHANGE_COOKIE_NAME,
      undefined,
      PASSWORD_CHANGE_COOKIE_NAME,
    );
  for (const [name, description] of TAGS) builder.addTag(name, description);
  return SwaggerModule.createDocument(app, builder.build());
};

// Serves the UI at /api/docs and the document at /api/docs-json. Calls from the UI carry the
// session cookies, so every operation can be tried after POST /api/auth/login.
export const setupSwagger = (app: INestApplication): OpenAPIObject => {
  const document = buildSwaggerDocument(app);
  SwaggerModule.setup(SWAGGER_PATH, app, document, {
    customSiteTitle: 'Doomigo API',
    swaggerOptions: {
      persistAuthorization: true,
      withCredentials: true,
      tagsSorter: 'alpha',
      displayRequestDuration: true,
      docExpansion: 'none',
      filter: true,
    },
  });
  return document;
};
