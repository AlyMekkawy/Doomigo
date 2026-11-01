# Doomigo Backend

REST API for Doomigo, a travel planning and booking platform. It's a single NestJS modular monolith on MongoDB Atlas (Mongoose). The Next.js frontend is a separate app.

**Status:** kickoff skeleton. App bootstrap, config validation, Swagger and the health check are in place. Feature modules are empty stubs, ready for implementation.

## Getting started

Requires Node.js 20+ and access to a MongoDB database.

```bash
npm install
cp .env.example .env   # then fill in MONGODB_URI
npm run start:dev
```

Once it's running (default port 3000):

- Health check: <http://localhost:3000/api/health>
- Swagger docs: <http://localhost:3000/api/docs>

All routes are served under `/api`.

## Environment variables

| Variable | Required | Default | Notes |
|---|---|---|---|
| `MONGODB_URI` | Yes | - | Connection string. The app won't start without it. |
| `PORT` | No | `3000` | |
| `NODE_ENV` | No | `development` | `development`, `test` or `production` |

Don't ever commit .env. 
## Scripts

| Command | Purpose |
|---|---|
| `npm run start:dev` | Run with watch mode |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run the compiled build |
| `npm run lint` | Lint with oxlint |
| `npm test` | Run unit tests |
| `npm run test:cov` | Run unit tests with coverage |

## Project layout

```text
src/
  main.ts          # bootstrap: /api prefix, validation, Swagger
  app.module.ts    # config, Mongo connection, module wiring
  config/          # environment validation
  health/          # GET /api/health
  modules/         # one folder per domain
```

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

- Read [ARCHITECTURE.md](../.agents/ARCHITECTURE.md) for module boundaries and booking and payment rules.
- Read [AGENTS.md](../.agents/AGENTS.md) for the Git workflow, testing checklist and definition of done.
- Don't run destructive tests or fixture resets against the shared Atlas database.
