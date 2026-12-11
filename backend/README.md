# Doomigo Backend

For the repository documentation index and task-specific reading paths, see the [root README](../README.md#documentation) and [root agent guide](../AGENTS.md).

REST API for Doomigo, a travel planning and booking platform. It's a single NestJS modular monolith on MongoDB Atlas (Mongoose). The Next.js frontend is a separate app.

**Status:** accounts and admin, airline and airport reference data, hotel profiles and rooms, blog (posts and comments) and itineraries (with days) are implemented. Bookings, payments, likes, reports and the remaining itinerary features are not built yet; see requirements.md for the full list.

## Getting started

Requires Node.js 20+ and a MongoDB **replica set** (see below).

```bash
npm install
cp .env.example .env   # then fill in MONGODB_URI and JWT_SECRET
npm run seed           # reference data, the admin and demo data (development only)
npm run start:dev
```

Once it's running (default port 3000):

- Health check: <http://localhost:3000/api/health> (200 when the API and the database are up, 503 otherwise)
- Swagger docs: <http://localhost:3000/api/docs>

All routes are served under `/api`. Uploaded images are served under `/uploads`.

### MongoDB must be a replica set

Some writes are transactions (a comment and the post's comment count, a post and its comments when deleted, an admin action and its audit entry). MongoDB only supports transactions on a replica set:

- **MongoDB Atlas** clusters are replica sets, so they work as they are.
- **Local MongoDB**: start it as a one-node replica set, e.g. `mongod --replSet rs0` and then `rs.initiate()` once in `mongosh`, and use `mongodb://localhost:27017/doomigo?replicaSet=rs0`. A plain standalone `mongod` makes those requests fail with 500.
- The e2e tests start their own in-memory replica set; they never touch your database.

## Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `MONGODB_URI` | Yes | - | Connection string of a replica set. The app won't start without it. |
| `JWT_SECRET` | Yes | - | Signs session tokens; at least 32 characters (`openssl rand -hex 32`). |
| `PORT` | No | `3000` | |
| `NODE_ENV` | No | `development` | `development`, `test` or `production` |
| `BOOKING_CURRENCY` | No | `USD` | The one currency all flight and hotel prices are stored in. |
| `UPLOAD_DIR` | No | `uploads` | Folder for uploaded images. A relative path resolves from the folder the server is started in (`backend/` with the npm scripts), so use an absolute path in production. |
| `APP_URL` | No | `http://localhost:3001` | Frontend base URL for links in emails (verification, notifications). |
| `SMTP_HOST` | Production | - | SMTP server for outgoing mail (ACC-02, GEN-01-b). Empty in development: mail goes to an Ethereal test inbox and the log shows each mail's preview link. Empty in tests: mail is only logged. |
| `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | No | `587`, `false`, -, - | SMTP connection and login. |
| `MAIL_FROM` | No | `Doomigo <no-reply@doomigo.local>` | Sender of outgoing mail. |
| `SEED_ADMIN_EMAIL` | Seed only | - | The admin account the seed creates (ACC-18). |
| `SEED_ADMIN_PASSWORD` | Seed only | - | At least 8 characters with a letter and a digit. |
| `SEED_DEMO_PASSWORD` | Seed only | - | Shared password of the demo traveler and moderators. |
| `SEED_REFERENCE_DIR` | No | `seed/reference` | Folder with Countries, Cities, Airports and Attractions CSV files. |

Don't ever commit `.env`.

## Scripts

| Command | Purpose |
|---|---|
| `npm run start:dev` | Run with watch mode |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run the compiled build |
| `npm run seed` | Load reference data, the admin and demo data (refuses to run with `NODE_ENV=production`) |
| `npm run seed:testing` | The above plus the extra data `docs/TESTING.md` needs |
| `npm run seed:evaluation -- --date=YYYY-MM-DD` | The evaluation Seed List for day D, through the real services and Stripe test payments. Needs an empty database (or `--reset`), `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`. Writes `seed/evaluation-files/` (summary, IMG test files) |
| `npm run seed:evaluation:reset -- --date=YYYY-MM-DD` | Drops the database, then runs the evaluation seed |
| `npm run seed:evaluation:refresh` | Right before the slot: U4 lock, S1 idle session (prints its cookies), HOLD-F5 |
| `npm run seed:evaluation -- --fx-fail` / `--fx-restore` | FXF: delete the cached exchange rates / fetch them again |
| `npm run lint` | Lint with oxlint |
| `npm test` | Run unit tests |
| `npm run test:cov` | Run unit tests with coverage |
| `npm run test:e2e` | Run the HTTP end-to-end tests against an in-memory MongoDB replica set |

## Setting up production

The seed is a development tool: it refuses to run with `NODE_ENV=production`, and besides the reference data and the admin it always creates demo content (airlines, flights, hotels, posts) and demo accounts (a traveler and two moderators) that share `SEED_DEMO_PASSWORD`. To set up a production database with it:

1. Run it once from a trusted machine with `NODE_ENV=development` and `MONGODB_URI` pointing at the production cluster. Set `SEED_ADMIN_PASSWORD` and `SEED_DEMO_PASSWORD` to long random values that are not reused anywhere.
2. Log in as the admin and suspend the demo traveler and moderator accounts (`PATCH /api/admin/accounts/:id/suspend`), or delete them and the demo content directly in the database.
3. Run the API with `NODE_ENV=production`, an absolute `UPLOAD_DIR` on persistent storage, and the same `BOOKING_CURRENCY` as the seeded data.

Re-running the seed is safe: it skips what already exists.

Databases that already hold flights from before FLT-03's local times: run `npm run seed` once before starting the new API. It fills in `departureLocal`, `arrivalLocal` and `departureLocalDate` (from the UTC times and the airports' time zones) and each cabin's `priceMinor`, so the unique index on airline, flight number and local departure date can be built. It changes nothing else. The old unique index on `{ airlineId, flightNumber, departureUtc }` can stay: the new index is stricter, so the old one never rejects anything new. To remove it anyway: `db.flights.dropIndex('airlineId_1_flightNumber_1_departureUtc_1')`.

## Project layout

```text
src/
  main.ts          # bootstrap and Swagger
  app.setup.ts     # /api prefix, body limits, validation, error format, uploads (shared with e2e tests)
  app.module.ts    # config, Mongo connection, module wiring
  config/          # environment validation and business constants
  common/          # shared DTOs, schemas, media uploads, transactions
  health/          # GET /api/health
  modules/         # one folder per domain
  seed/            # npm run seed
```

Every error response has the same shape: `{ statusCode, code, message, details? }`, where `details` maps a field name to its messages.

| Module | Owns |
|---|---|
| `auth` | Login, registration flows, sessions, guards |
| `users` | User schema, profiles, roles, account status |
| `administration` | Admin endpoints, oversight, audit logs |
| `flights` | Airlines, airports, schedules, fares, inventory |
| `flight-bookings` | Passengers, seat holds, booking state, e-tickets |
| `hotels` | Hotels, rooms, availability, pricing |
| `hotel-bookings` | Reservations, room allocation, reviews |
| `payments` | Stripe test mode, payments, refunds, webhooks |
| `itineraries` | Itineraries, activities, budgeting, currency conversion |
| `blog` | Posts, comments, likes, content reports |
| `notifications` | In-app notifications |

Each entity has one owning module. Other modules go through its exported services, never its Mongoose models directly.

## Before you contribute

- Read [ARCHITECTURE.md](../docs/ARCHITECTURE.md) for module boundaries and booking and payment rules.
- Read [backend working instructions](.agents/AGENTS.md) for the Git workflow, testing checklist and definition of done.
- Don't run destructive tests or fixture resets against the shared Atlas database.
