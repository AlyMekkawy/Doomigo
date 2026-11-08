# Doomigo Backend Architecture

Process, testing, Git, and agent instructions live in [`AGENTS.md`](../AGENTS.md).

## 1. Project and constraints

Doomigo is a travel planning and booking platform with authentication, flight and hotel search and booking, payments, itineraries and budgeting, a blog/community, notifications, and administration.

- **Stack:** TypeScript, NestJS REST API, MongoDB Atlas with Mongoose; Next.js is a separate frontend.
- **Style:** one feature-based **modular monolith**, one NestJS backend, one shared Atlas database. No microservices.

## 2. Architectural principles

1. **Organize by domain ownership, not by HTTP route or actor alone.** Each persistent entity and business invariant has one authoritative module.
2. **Keep controllers thin.** Controllers handle routing, request validation, authorization entry points, and response mapping. Services own business workflows and data operations.
3. **Encapsulate persistence.** The owning module defines its Mongoose schemas and writes its collections. Other modules use deliberately exported providers, not direct model injection for foreign collections.
4. **Reuse business logic without duplicating it.** Administrator endpoints may be distinct from user endpoints, but administrative orchestration delegates to domain services.
5. **Enforce security server-side.** Never trust frontend role checks, object IDs, pricing, booking status, or payment results.
6. **Prefer the simplest implementation that satisfies an acceptance criterion.** Do not add generic repository layers, CQRS, events, queues, or abstractions without a concrete need.
7. **Keep public contracts stable.** Discuss changes to shared DTOs, exported services, schema relationships, or lifecycle states with affected module owners before implementation.

## 3. Top-level feature modules

| Module | Owns | Does **not** own |
|---|---|---|
| `auth` | Login/logout, registration orchestration, password-change/reset authentication flows, session/token handling, authentication guards | A second user schema or profile persistence |
| `users` | User schema, profile data, account status, roles and moderator-provider assignments, account-domain operations | A separate authentication store; independent admin copies of users |
| `administration` | Admin-only HTTP endpoints, cross-domain oversight, content-report workflow coordination, audit log access and audit recording | Duplicate user/booking/blog collections or independently reimplemented domain rules |
| `reference-data` | Seeded, read-only countries, cities, airports and attractions | Writes through the API; flight or hotel inventory |
| `flights` | Airlines, flight schedules, cabin inventory, fares, baggage/cancellation policies and inventory mutation primitives | Customer booking lifecycle and payment transactions |
| `flight-bookings` | Passengers, flight booking records, seat-hold orchestration and expiry, booking state, e-tickets | Raw flight inventory updates outside `flights`; Stripe transaction records |
| `hotels` | Hotel records, room records, availability, pricing, blocked dates, hotel policies | Customer reservation lifecycle and Stripe records |
| `hotel-bookings` | Hotel reservation records, date-overlap/room-allocation workflow, booking state, eligible reviews | Uncontrolled room inventory updates outside `hotels` |
| `payments` | Stripe test-mode integration, payment and refund records, webhook verification, payment state | Directly inventing booking confirmations without a booking-domain transition |
| `itineraries` | Itineraries, ordered days, activities, media references, budgeting, transport costs, currency conversion, visibility and cloning | Independent copies of flight/hotel inventories |
| `blog` | Posts, tags, comments, likes, reports about community content, author ownership | Account records or general-purpose admin account management |
| `notifications` | In-app notifications, read/delivery state and a stable notification publishing interface | Business rules that decide whether a booking/payment is valid |

**Users vs administration is an intentional team decision.** `UsersModule` remains the authoritative owner of user/account data. `AdministrationModule` may expose routes such as `/api/admin/accounts`, but it must call exported `UsersService` operations instead of defining another user model or reproducing the same account state transitions. Similar delegation applies to admin booking views and community moderation.

Audit logging initially lives under `administration` (for example `audit.service.ts`, `audit-log.schema.ts`). Do not introduce a separate `AuditModule` unless implementation complexity warrants a reviewed change.

## 4. File layout

```text
backend/
  src/
    main.ts
    app.module.ts
    config/
      env.validation.ts
    common/
      decorators/
      guards/
      filters/
      interceptors/
      dto/
    modules/
      auth/
      users/
      administration/
      reference-data/
      flights/
      flight-bookings/
      hotels/
      hotel-bookings/
      payments/
      itineraries/
      blog/
      notifications/
    health/
  test/
  .env.example
  README.md
```

The default module layout is:

```text
modules/<feature>/
  dto/
  schemas/
  <feature>.controller.ts
  <feature>.service.ts
  <feature>.module.ts
  <feature>.controller.spec.ts
  <feature>.service.spec.ts
```

Use this as a **baseline**, not a fixed list of required files. Add domain-specific controllers or services when needed (such as `admin-accounts.controller.ts`, `inventory-holds.service.ts`, or `refunds.service.ts`) inside the owning module.

Keep constants/enums near the feature that owns them. Add a shared utility to `common/` only when it is genuinely cross-cutting.

## 5. Dependency and ownership rules

- `auth` uses exported `users` operations for account lookup, registration persistence, status checks, and credential-related account mutations. `users` must not depend on `auth` to read its own records.
- `administration` may depend on exported `users`, booking, and `blog` interfaces for privileged queries/actions. Admin does not bypass domain rules by directly querying other modules' models.
- `flight-bookings` requests atomic inventory holds/releases through `flights`; `hotel-bookings` requests atomic reservation/availability operations through `hotels`. The inventory-owning module implements the atomic persistence behavior.
- `payments` verifies payments/refunds; booking modules own booking-state transitions. **Avoid `payments` importing booking modules while booking modules import `payments`.** Define one orchestration direction or a narrowly scoped event/callback contract before implementing payment confirmation. Record the decision in a reviewed PR.
- `itineraries` reuses flight/hotel search interfaces rather than recreating those queries or persisting duplicate availability as authoritative data.
- Feature modules can call a `notifications` publishing API without letting notifications determine business outcomes.
- Never solve a circular dependency by casually adding `forwardRef()`; first reconsider ownership and interface direction.

## 6. HTTP API contracts

- Prefix all backend routes with `/api` and expose Swagger documentation at `/api/docs` during development.
- Use RESTful routes consistent with the project PDF's endpoint catalog; optional endpoints are not mandatory.
- Use appropriate HTTP status codes and consistent structured error handling. Do not leak stack traces or secrets in responses.
- Validate pagination, filtering, sorting, dates, IDs, and ownership on the server. Never accept a client-supplied price or privilege change without independently checking it.
- Document endpoints, request DTOs, response shape, authorization, and important errors with Swagger decorators.
- Use a deliberate, consistent response convention across modules; do not introduce competing response wrappers.
- **GEN-14 API organization:** every route belongs to exactly one Swagger group (`@ApiTags`) listed, in order and with a description, in `API_TAGS` (`src/swagger.setup.ts`), and has an `@ApiOperation` summary naming its requirement ID. A module adding its first route registers its group there; `test/api-structure.e2e-spec.ts` enforces this.
- **GEN-14 cancel / go back:** an edit changes only the fields it sends and leaves everything else as it was; a rejected request changes nothing; multi-step flows (e.g. booking holds) must not discard data the user did not choose to cancel.

## 7. Authentication, authorization, and moderation

- Treat roles as privileges, not module boundaries: guest, registered traveler, administrator, airline moderator, hotel moderator.
- A moderator manages **exactly the assigned provider**; enforce provider ownership in the backend service, not only on a dashboard.
- Users may access only their own private bookings, profiles, and private itineraries unless an explicit administrative rule permits otherwise.
- Session/token transport for the frontend must use secure `httpOnly` cookies, **not** browser-accessible `localStorage` or `sessionStorage`.
- Enforce account status and session expiry. Keep generic credential errors for invalid login, and implement the specified suspension behavior.
- Administrative moderation, suspension, and sensitive actions should generate audit records where required.
- Do not log passwords, access tokens, payment secrets, or sensitive personal data.

## 8. Booking, inventory, and payment invariants

These are cross-cutting design constraints, not optional niceties:

- **No overselling or double-booking:** implement concurrency-safe flight seat holds and hotel room/date allocation in MongoDB. A read-then-write check without an atomic guard is insufficient.
- **Holds expire:** unused seat capacity must be released when the specified hold window ends. Use the workbook for exact timing and edge cases.
- **Booking confirmation requires verified payment:** do not confirm from a frontend redirect or unverified client payload. Verify Stripe test-mode outcomes server-side; verify webhook authenticity.
- **Idempotency:** repeated webhook delivery or payment retries must not double-confirm a booking or double-apply a refund.
- **State transitions:** define allowed pending/held/confirmed/cancelled/expired/refunded transitions before parallel implementation, including the ownership of each transition.
- **Policies:** show and record policy acceptance and timestamp before payment; calculate cancellations/refunds using the policy applicable to that booking.
- **Atomic groups:** multi-room reservations must succeed or fail consistently, according to the workbook's acceptance criteria.
- **Time:** store canonical instants with explicit timezone handling; use the relevant airport's timezone for displayed flight scheduling rather than assuming the server timezone.

## 9. Configuration, external services, and data

- Use the official reference datasets for countries, cities, airports, and attractions and preserve their identifiers.
- Stripe runs in **test mode**. FXRatesAPI integration runs through the NestJS backend, not directly from the frontend with exposed credentials.
- Handle upstream API failures, bad currency codes, unavailable FX rates, and Stripe failures explicitly.