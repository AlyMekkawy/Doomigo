# Doomigo Frontend

For the repository documentation index and task-specific reading paths, see the [root README](../README.md#documentation) and [frontend agent guide](AGENTS.md).

Web app for Doomigo, a travel planning and booking platform. Next.js (App Router) with TypeScript, talking to the NestJS backend in `../backend`.

## Getting started

Requires Node.js 22.18+ (the unit tests run TypeScript directly) and the backend running on port 3000 (see the [backend README](../backend/README.md)).

```bash
npm install
npm run dev
```

Open <http://localhost:3001>. On Windows PowerShell with script restrictions, use `npm.cmd` instead of `npm`.

## How it reaches the backend

The browser never calls the backend directly. `next.config.ts` rewrites `/api/*` and `/uploads/*` to the backend, so requests stay same-origin and the session's httpOnly cookies are sent with them (ACC-19). Server Components call the backend through `src/lib/api.server.ts`.

| Variable | Required | Default | Notes |
|---|---|---|---|
| `BACKEND_URL` | No | `http://localhost:3000` | Where `/api` and `/uploads` are forwarded. |

Stripe's publishable key comes from the backend with each payment, so the frontend needs no Stripe settings.

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Development server on port 3001 |
| `npm run build` | Production build; its route list shows each page's rendering mode |
| `npm start` | Serve the production build on port 3001 |
| `npm run typecheck` | TypeScript check |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (`src/**/*.spec.ts`, Node's test runner) |
| `npm run check:lib` | Self-checks for the shared helpers in `src/lib` |

The first build downloads Google Fonts, so it needs network access.

## Project layout

```text
app/
  (auth)/        # sign in, register, verify email, password reset (static)
  (consumer)/    # public pages and the traveler's own: search, stories, itineraries, bookings, account
  (checkout)/    # booking and payment steps
  (workspace)/   # itinerary planner and story editor
  (manage)/      # moderator and admin console under /manage
src/
  components/    # shared UI, layouts, shells and brand assets
  features/      # self-contained features (domain, application, infrastructure, ui)
  lib/           # API clients, session, formatting
  config/        # navigation for every shell and role
  styles/        # design tokens
proxy.ts         # sends guests from signed-in areas to sign in and back
```

How each page renders (static, ISR, server-rendered or client) is listed in [docs/RENDERING.md](../docs/RENDERING.md).

## Before you contribute

- Read the [frontend working instructions](.agents/AGENTS.md), then the [product](.agents/PRODUCT.md) and [design](.agents/DESIGN.md) context before UI work.
- Page specifications are in [FRONTEND_PAGES.md](../docs/FRONTEND_PAGES.md); the manual test checklist is [TESTING.md](../docs/TESTING.md).
- Don't invent endpoints or fields: the backend's Swagger docs (<http://localhost:3000/api/docs>) are the contract.
