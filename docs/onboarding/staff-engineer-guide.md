# Staff Engineer Guide

Why Doomigo is built the way it is. All citations are to `main`. Where a rationale is recorded in the repository it is cited; where it is my reading of the code, it is marked **(inferred)**.

## 1. Executive summary

Doomigo is a modular monolith: one NestJS API over one MongoDB database, with a separate Next.js 16 frontend that reaches it through a same-origin rewrite ([docs/ARCHITECTURE.md:5](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L5), [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts)). It owns accounts and sessions, flight and hotel inventory, the booking lifecycle, trip planning, a blog with moderation, notifications and an audit trail. It delegates card handling to Stripe, exchange rates to a public API, and mail to SMTP. There is no queue, no cache server and no second service: concurrency is solved inside MongoDB, and background work runs as cron jobs in the API process.

## 2. The core architectural insight

**Every invariant that matters is enforced by a single conditional write, not by application-level checking.** Seats, rooms, booking status, payment uniqueness, webhook processing and report uniqueness all follow it. Code may read first for a friendly error, but the write re-states the condition, or a unique index rejects the loser.

In Python-style pseudocode:

```python
def hold_seats(flight_id, cabin_id, n, tx):
    changed = flights.update_one(
        filter={"_id": flight_id, "status": "SCHEDULED",
                "cabins": {"id": cabin_id, "seats_available": at_least(n)}},
        update={"seats_available": -n, "held": +n},
        tx=tx)
    if changed == 0:
        raise Conflict("INSUFFICIENT_INVENTORY")

def expire(booking_id, tx):
    booking = bookings.find_one_and_update(
        {"_id": booking_id, "status": "PENDING_PAYMENT"},
        {"status": "EXPIRED"}, tx=tx)
    if booking:                      # only the winner releases
        release_seats(booking, tx)   # so seats are released at most once
```

The consequence: two API instances could run the same sweep and the data would stay correct **(inferred)**.

| Invariant mechanism | Python analogue | Here |
|---|---|---|
| Conditional update | `UPDATE ... WHERE` with a row count check | `updateOne` filter plus `modifiedCount` |
| Unique index | Database constraint | `Schema.index(..., { unique: true })` |
| Transaction | `with session.begin()` | `withTransaction(connection, fn)` |
| Idempotency record | Processed-message table | `stripe_events` |

## 3. System architecture

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
graph TB
  subgraph Client
    BR[Browser]
  end
  subgraph Web[Next.js]
    PX[proxy.ts]
    SSR[Server Components]
    RW[Rewrites]
  end
  subgraph API[NestJS modular monolith]
    EDGE[Guards, pipe, filter]
    ID[auth and users]
    INV[flights and hotels]
    BK[flight-bookings and hotel-bookings]
    PAY[payments]
    PLAN[itineraries and fx]
    SOC[blog, favourites, administration]
    NTF[notifications]
  end
  DB[(MongoDB)]
  STR[Stripe]
  BR --> PX --> SSR --> EDGE
  BR --> RW --> EDGE
  EDGE --> ID
  EDGE --> BK
  BK --> INV
  BK --> PAY
  BK --> NTF
  PAY --> STR
  STR --> PAY
  INV --> DB
  BK --> DB
  PAY --> DB
  PLAN --> DB
  SOC --> DB
  ID --> DB
```
<!-- Sources: docs/ARCHITECTURE.md, backend/src/app.module.ts -->

**The heart of the system** is the pair of checkout services ([backend/src/modules/flight-bookings/flight-checkout.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts), [backend/src/modules/hotel-bookings/hotel-checkout.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-checkout.service.ts)). They coordinate inventory, state, payment and notification. The flight one is well over a thousand lines, and most of the system's risk lives there.

A dependency rule worth knowing: `payments` must not import the booking modules while they import `payments` ([docs/ARCHITECTURE.md:94](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L94)). The inversion is a handler interface that booking modules implement ([backend/src/modules/payments/payment-booking-handler.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payment-booking-handler.ts)). The architecture also forbids resolving cycles with `forwardRef()`.

## 4. Domain model

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
erDiagram
  USER {
    ObjectId id
    string role
    string status
    int tokenVersion
  }
  FLIGHT {
    ObjectId id
    date departureUtc
    array cabins
  }
  FLIGHT_BOOKING {
    ObjectId id
    string status
    date holdExpiresAt
    object priceSnapshot
    array policySnapshots
  }
  ROOM_AVAILABILITY {
    ObjectId roomId
    string localDate
    string status
  }
  HOTEL_BOOKING {
    ObjectId id
    string status
    object priceSnapshot
    object policySnapshot
  }
  PAYMENT {
    string idempotencyKey
    string status
    int amountMinor
  }
  USER ||--o{ FLIGHT_BOOKING : makes
  USER ||--o{ HOTEL_BOOKING : makes
  FLIGHT ||--o{ FLIGHT_BOOKING : includes
  HOTEL_BOOKING ||--o{ ROOM_AVAILABILITY : claims
  FLIGHT_BOOKING ||--o{ PAYMENT : has
  HOTEL_BOOKING ||--o{ PAYMENT : has
  PAYMENT ||--o{ REFUND : has
```
<!-- Sources: backend/src/modules/*/schemas -->

| Entity | Invariant | Enforced by | Source |
|---|---|---|---|
| Flight cabin | Never oversold | Conditional `$inc` | [backend/src/modules/flights/flights.service.ts:1972](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.service.ts#L1972) |
| Flight seat | One passenger per seat | Unique index | [backend/src/modules/flight-bookings/schemas/flight-seat-assignment.schema.ts:50](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/schemas/flight-seat-assignment.schema.ts#L50) |
| Room night | One row per room and date | Unique index | [backend/src/modules/hotels/schemas/room-availability.schema.ts:64](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/schemas/room-availability.schema.ts#L64) |
| Booking | Only listed transitions | Table plus status-conditional update | [backend/src/modules/flight-bookings/booking-lifecycle.ts:32](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts#L32) |
| Payment | Unique idempotency key | Unique index | [backend/src/modules/payments/schemas/payment.schema.ts:92](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/payment.schema.ts#L92) |
| Payment | At most one success per booking | Partial unique index | [backend/src/modules/payments/schemas/payment.schema.ts:100](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/payment.schema.ts#L100) |
| Refund | One per payment and change | Unique index | [backend/src/modules/payments/schemas/refund.schema.ts:122](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/refund.schema.ts#L122) |
| Webhook event | Processed once | Unique event id | [backend/src/modules/payments/schemas/stripe-event.schema.ts:41](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/schemas/stripe-event.schema.ts#L41) |
| Review | One per reservation | Unique index | [backend/src/modules/hotel-bookings/schemas/review.schema.ts:87](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/schemas/review.schema.ts#L87) |
| Like | One per user per post | Unique index | [backend/src/modules/blog/schemas/like.schema.ts:26](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/schemas/like.schema.ts#L26) |
| Favourite | One per user per target | Unique index | [backend/src/modules/favourites/schemas/favourite.schema.ts:29](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/schemas/favourite.schema.ts#L29) |
| Session | Removed after expiry | TTL index | [backend/src/modules/auth/schemas/auth-session.schema.ts:38](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/schemas/auth-session.schema.ts#L38) |

Two modelling choices stand out. **Snapshots:** bookings copy price lines and provider policies at purchase time, so a later policy edit cannot change what a customer agreed to. **Embedding:** an itinerary holds its days, activities, budgets and costs in one document, which makes reordering atomic but bounds growth, hence hard caps such as 60 days and 30 activities per day ([backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts)).

## 5. Key abstractions

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
classDiagram
  class CanActivate {
    +canActivate(context)
  }
  class JwtAuthGuard
  class OptionalJwtAuthGuard
  class RolesGuard
  class EmailVerifiedGuard
  CanActivate <|.. JwtAuthGuard
  CanActivate <|.. RolesGuard
  CanActivate <|.. EmailVerifiedGuard
  JwtAuthGuard <|-- OptionalJwtAuthGuard
  class PaymentBookingHandler
  class FlightCheckoutService {
    +book()
    +confirm()
    +expireBooking()
  }
  class HotelCheckoutService
  class PaymentsService {
    +startPayment()
    +handleWebhook()
  }
  PaymentBookingHandler <|.. FlightCheckoutService
  PaymentBookingHandler <|.. HotelCheckoutService
  PaymentsService --> PaymentBookingHandler
```
<!-- Sources: backend/src/modules/auth/guards, backend/src/modules/payments/payment-booking-handler.ts -->

| Abstraction | Load it carries | Python analogue |
|---|---|---|
| Guard | Authentication and authorisation | FastAPI dependency that raises |
| `PaymentBookingHandler` | Lets payments drive bookings without importing them | Protocol class |
| `withTransaction` | Retry of transient and unknown-commit errors with jittered backoff and a 2 s deadline | Context manager with retry |
| `baseToJSON` | Strips `__v` and `passwordHash` on output | Serializer exclude |
| Frontend port and gateway | Testable console logic | Repository interface |

## 6. Request lifecycle

Paying for a held booking.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
sequenceDiagram
  autonumber
  participant U as Browser
  participant A as API payments
  participant S as Stripe
  participant H as Booking handler
  participant D as MongoDB
  U->>A: POST /api/bookings/:type/:id/accept-policies
  A->>H: record acceptance
  U->>A: POST /api/payments
  A->>H: is the booking payable
  A->>D: create Payment with idempotency key
  A->>S: create PaymentIntent
  A-->>U: client secret
  U->>S: confirm card, directly
  S->>A: webhook with signed raw body
  A->>D: claim event id
  A->>S: retrieve the intent again
  A->>H: confirm(booking, payment, succeededAt)
  H->>D: transaction: status and seats
```
<!-- Sources: backend/src/modules/payments, backend/src/modules/flight-bookings/flight-checkout.service.ts -->

Three things to notice:

- The webhook handler treats the event as a hint and re-reads the intent from Stripe, so out-of-order deliveries converge ([backend/src/modules/payments/payments.service.ts:366](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L366)).
- A failed handler marks the event `FAILED` and rethrows, so Stripe redelivers; `claimEvent` lets `FAILED` and stuck `RECEIVED` events run again ([backend/src/modules/payments/payments.service.ts:437](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L437)).
- Confirmation compares Stripe's success time with the hold deadline, not the time the webhook arrived ([backend/src/modules/flight-bookings/flight-checkout.service.ts:1019](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts#L1019)). A late success is not confirmable and is refunded.

## 7. State transitions

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> CONFIRMED
  PENDING_PAYMENT --> EXPIRED
  CONFIRMED --> COMPLETED
  CONFIRMED --> CANCELLED
```
<!-- Sources: backend/src/modules/flight-bookings/booking-lifecycle.ts -->

| Entity | States |
|---|---|
| Payment | `PENDING`, `PROCESSING`, `SUCCEEDED`, `FAILED`, `CANCELED`, `EXPIRED` |
| Refund | `PENDING`, `REFUNDED`, `FAILED` |
| Flight | `SCHEDULED`, `CANCELLED`, `DEPARTED` |
| Flight change | `PENDING_PAYMENT`, `APPLIED`, `EXPIRED` |
| Room night | `AVAILABLE`, `BLOCKED`, `HELD`, `BOOKED` |
| Account | `ACTIVE`, `SUSPENDED`, `DEACTIVATED` |
| Blog post | `DRAFT`, `PUBLISHED` |

The comment above the booking table still lists hotel cancellation as a placeholder, although `POST /api/hotel-bookings/:id/cancel` exists ([backend/src/modules/flight-bookings/booking-lifecycle.ts:29](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts#L29), [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:231](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L231)).

## 8. Decision log

| Decision | Alternatives | Rationale | Source |
|---|---|---|---|
| Modular monolith | Microservices | Recorded: explicitly no microservices | [docs/ARCHITECTURE.md:5](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L5) |
| One owner per collection | Shared models | Keeps invariants in one place | [docs/ARCHITECTURE.md:94](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L94) |
| No repository layer, CQRS or queues | Layered abstractions | Recorded: simplest thing that meets acceptance criteria | [docs/ARCHITECTURE.md:12](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L12) |
| Tokens in httpOnly cookies | Bearer tokens in storage | ACC-19 | [backend/src/modules/auth/auth.cookies.ts:13](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.cookies.ts#L13) |
| Same-origin rewrite | CORS | Cookies travel without cross-site configuration | [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts) |
| JWT plus server session | Stateless JWT only | Revocation and 30-minute idle timeout | [backend/src/modules/auth/guards/jwt-auth.guard.ts:95](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L95) |
| Guard reloads the user each request | Trust token claims | Suspension and role changes apply at once **(inferred)** | [backend/src/modules/auth/guards/jwt-auth.guard.ts:100](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L100) |
| Refresh token not rotated | Rotation | Recorded in the guard comment; no reason given | [backend/src/modules/auth/guards/jwt-auth.guard.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts) |
| Cron in process | Job queue | No extra infrastructure **(inferred)** | [backend/src/app.module.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.module.ts) |
| Stripe only, test mode | Other providers | Requirement PAY-01; keys are pattern-checked | [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts) |
| Integer minor units | Decimals | Exact arithmetic **(inferred)** | [frontend/src/lib/format.ts:11](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/format.ts#L11) |
| Rendering mode per page | One mode for all | Recorded per page, including privacy reasons | [docs/RENDERING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/RENDERING.md) |
| No UI component library | A design system dependency | Custom design identity; only React, Next and Stripe at runtime | [frontend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/package.json) |

## 9. Dependency rationale

| Dependency | Purpose | Replaces | Source |
|---|---|---|---|
| `@nestjs/*` 12 | Modules, DI, HTTP | Hand-wired Express | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `mongoose` 9 | Schemas and transactions | Raw driver | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `class-validator`, `class-transformer` | DTO validation | Manual checks | [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts) |
| `joi` | Env validation | Runtime surprises | [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts) |
| `@nestjs/jwt`, `bcryptjs` | Tokens and password hashes | Hand-rolled crypto | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `@nestjs/schedule` | Sweeps and FX fetch | External scheduler | [backend/src/app.module.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.module.ts) |
| `stripe` | Payments and webhook signatures | Direct HTTP | [backend/src/modules/payments/stripe.provider.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/stripe.provider.ts) |
| `nodemailer` | Mail | Provider SDK | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `pdfkit`, `bidi-js` | Itinerary and e-ticket PDFs, right-to-left text | A headless browser | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `multer` | Image uploads | Manual multipart | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `oxlint` | Type-aware lint | ESLint in the backend | [backend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/package.json) |
| `@stripe/react-stripe-js` | Card element | Raw card fields, which would widen PCI scope | [frontend/package.json](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/package.json) |

## 10. Data flow and state

| Store | Holds | Lifetime | Consistency |
|---|---|---|---|
| MongoDB | All domain data | Permanent | Transactions and unique indexes |
| `auth_sessions` | Refresh sessions | TTL index | Strong |
| `exchange_rates` | Daily rates | Refreshed daily, stale after 36 h | Eventual |
| Local disk (`UPLOAD_DIR`) | Images | Permanent | Not transactional with the database |
| Next.js cache | ISR pages and reference data | 300 s for stories, a day for reference data | Eventual, with on-demand revalidation |
| Browser cookies | Tokens | 15 and 30 minutes | Server is authoritative |

Writes go browser to rewrite to API. Reads for server-rendered pages go from the Next server straight to the API, forwarding cookies ([frontend/src/lib/api.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.server.ts)). A silent refresh during such a server call is not passed back to the browser; this is a recorded shortcut in the same file.

## 11. Failure modes and error handling

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
flowchart TD
  T[Something is thrown] --> H{HttpException}
  H -- has a code --> P[Pass the body through]
  H -- status 500 or more --> I[Generic INTERNAL_ERROR]
  H -- other --> M[Map status to code]
  T --> O{Body parser error}
  O -- bad JSON --> V[400 VALIDATION_FAILED]
  O -- too large --> L[413 PAYLOAD_TOO_LARGE]
  T --> U[Unknown] --> I
  I --> LOG[Log message and stack]
```
<!-- Sources: backend/src/app.setup.ts -->

| Failure | Behaviour |
|---|---|
| Transient transaction error | Whole callback retried until a 2 s deadline |
| Unknown commit result | Commit retried without rerunning the callback |
| Webhook handler error | Event marked failed, Stripe redelivers |
| Payment succeeds after the hold | Not confirmed; automatic refund path |
| Notification or mail failure after commit | Best effort; the state change stands |
| FX API down | Cached rates, flagged stale after 36 h |
| Stripe not configured | Payment routes answer 503 |
| Backend unreachable from the web | `NETWORK_ERROR`, or the route's `error.tsx` |

## 12. Performance characteristics

No benchmarks, load tests or latency targets are recorded in the repository. The following comes from reading the code.

| Hot path or limit | Note |
|---|---|
| Every authenticated request | Reads the user and updates the session |
| Flight search | Aggregation over flights with cabin matching; backed by a route, status and time index |
| Admin providers list | Merges and pages in memory, a recorded shortcut |
| Admin bookings list | Window capped at 10,000 |
| Airline flight search in the console | Scans pages in the browser, a recorded shortcut |
| Cron jobs | Run in every API instance; correct but duplicated if scaled out **(inferred)** |
| Uploads | Local disk, so a second instance needs shared storage |
| Itinerary documents | Bounded by hard caps, far under the document size limit **(inferred)** |

## 13. Security model

| Area | Control | Source |
|---|---|---|
| Authentication | 15-minute access JWT, 30-minute idle session, hashed refresh token | [backend/src/modules/auth/schemas/auth-session.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/schemas/auth-session.schema.ts) |
| Cookies | httpOnly, Secure; access `lax`, refresh `strict` | [backend/src/modules/auth/auth.cookies.ts:13](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.cookies.ts#L13) |
| Brute force | Lock after 5 failures for 15 minutes | [backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts) |
| Revocation | `tokenVersion` checked on each request | [backend/src/modules/auth/guards/jwt-auth.guard.ts:104](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L104) |
| Authorisation | Role guard plus ownership checks in services | [backend/src/modules/auth/guards/roles.guard.ts:18](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/roles.guard.ts#L18) |
| Input | Whitelist validation, unknown fields rejected | [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts) |
| Uploads | Size and type limits, `nosniff`, dotfiles denied | [backend/src/app.setup.ts:181](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts#L181) |
| Webhook | Signature over the raw body | [backend/src/modules/payments/payments.service.ts:377](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L377) |
| Card data | Never reaches the backend | [frontend/.agents/PRODUCT.md](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/.agents/PRODUCT.md) |
| Server actions | Check session and id format, since they are public endpoints | [frontend/src/lib/revalidate.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/revalidate.ts) |

Trust boundaries: the browser is untrusted; `proxy.ts` only checks that a cookie exists and is a convenience ([frontend/proxy.ts:8](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/proxy.ts#L8)); Stripe is trusted only after signature verification.

Sensitive data: passport or ID numbers and dates of birth are stored on flight bookings. I found no field-level encryption or retention policy.

Not found in the code: request rate limiting (apart from account lockout and the email resend cooldown), security headers middleware, or a CSRF token. Cross-site protection rests on SameSite cookies and the absence of CORS **(inferred)**.

## 14. Testing strategy

| Level | Tool | Scope |
|---|---|---|
| Backend unit | Jest with mocked models | Services, controllers, pure rules |
| Backend e2e | Jest, supertest, in-memory replica set | Over 80 spec files across routes, including atomicity |
| Frontend unit | `node --test` | Domain rules, use cases, gateways |
| Manual | [docs/TESTING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/TESTING.md) | Every action by role |

Not covered: there are no frontend component or browser tests, no load tests, and no CI workflow. The `npm test` glob in the frontend only matches `src/`, so the two specs under `app/` are skipped unless run by path.

## 15. Known technical debt

| Issue | Risk | Affected files |
|---|---|---|
| Currency default `USD` while product and UI documents say EGP | High | [backend/src/config/business.constants.ts:3](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts#L3) |
| No CI; checks depend on each developer | High | repository root |
| No rate limiting | Medium | [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts) |
| Very large checkout services | Medium | [backend/src/modules/flight-bookings/flight-checkout.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts) |
| Uploads on local disk | Medium | [backend/src/common/media/media.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/media/media.config.ts) |
| Policy update is not audited for hotels | Medium | [backend/src/modules/hotels/hotels.service.ts:599](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.service.ts#L599) |
| Open `TODO(VERIFY-n)` assumptions | Medium | [backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts) |
| Stale backend README status | Low | [backend/README.md](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/README.md) |
| Management navigation links to `/manage/flight-bookings`, which has no page | Low | [frontend/src/config/navigation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/config/navigation.ts) |
| Placeholder copy on the not-found page | Low | [frontend/app/not-found.tsx:9](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/not-found.tsx#L9) |
| In-memory paging of providers | Low | [backend/src/modules/administration/admin-providers.controller.ts:138](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-providers.controller.ts#L138) |
| Passenger step cannot recover a pending hold | Low | [frontend/app/(checkout)/book/flight/passengers/PassengerStep.tsx:281](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28checkout%29/book/flight/passengers/PassengerStep.tsx#L281) |
| Two frontend architecture styles | Low | `frontend/app`, `frontend/src/features` |

## 16. Where to go deep

1. [docs/ARCHITECTURE.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md)
2. [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts)
3. [backend/src/modules/auth/guards/jwt-auth.guard.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts)
4. [backend/src/modules/favourites/favourites.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.service.ts), the smallest complete module
5. [backend/src/modules/flight-bookings/booking-lifecycle.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts)
6. [backend/src/modules/flight-bookings/flight-checkout.service.ts:983](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts#L983)
7. [backend/src/modules/payments/payments.service.ts:366](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts#L366)
8. [backend/test/payments.e2e-spec.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/test/payments.e2e-spec.ts)
9. [docs/RENDERING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/RENDERING.md), then [frontend/src/lib/api.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.server.ts)
10. [docs/SCHEMA.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/SCHEMA.md) for anything about persistence

See also the [Contributor Guide](./contributor-guide.md) and the existing codebase map at [docs/codebase-map/INDEX.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/codebase-map/INDEX.md).
