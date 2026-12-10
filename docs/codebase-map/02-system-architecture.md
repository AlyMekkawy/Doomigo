# System architecture

CONFIRMED from `frontend/next.config.ts`, HTTP/session helpers, backend bootstrap/setup, and all domain module registrations. [Diagram source](./02-system-architecture.mmd).

```mermaid
flowchart TD
  subgraph browser[Browser]
    UI[Consumer and management UI]
    Cookies[(httpOnly cookies)]
  end
  subgraph next[Next.js - port 3001]
    Pages[Pages and layouts]
    Proxy[proxy.ts route gate]
    Rewrite[API and uploads rewrites]
    ServerAPI[serverApi]
  end
  subgraph nest[NestJS - port 3000 default]
    HTTP[Controllers - guards - validation]
    Services[Domain services]
    Jobs[In-process schedules]
    Static[Static uploads handler]
  end
  UI -->|navigate| Proxy
  Proxy --> Pages
  Pages -->|render| UI
  Cookies -->|included on requests| UI
  UI -->|fetch /api| Rewrite
  Rewrite -->|HTTP /api| HTTP
  Pages --> ServerAPI
  ServerAPI -->|direct HTTP and forwarded cookies| HTTP
  HTTP --> Services
  Jobs --> Services
  Services --> Mongo[(MongoDB replica set)]
  Services --> Disk[(Backend upload directory)]
  UI -->|image /uploads| Rewrite
  Rewrite --> Static
  Static --> Disk
  Services --> Stripe([Stripe test API])
  Stripe -.->|HTTP webhook| HTTP
  Services --> Mail([SMTP or Ethereal])
  Services --> FX([Public FX API])
```

## Request boundary

`api()` and `serverApi()` are separate paths: browser fetch uses a same-origin Next rewrite and includes credentials; server fetch forwards visitor cookies directly and disables fetch caching. `serverApi` does not forward backend Set-Cookie responses to the browser.

`configureApp` installs `/api`, cookie parsing, JSON/urlencoded limits of **1mb**, transforming DTO validation with a whitelist and rejection of unknown fields, and `AllExceptionsFilter`. Guards run before handler DTO pipes. Unexpected errors become generic `500 INTERNAL_ERROR`; their underlying stack is logged by the filter. Its ordinary 4xx branches do not log.

`proxy.ts` checks only the **presence** of either session cookie for selected frontend URLs. Server pages can call `requireRole`; API guards and service ownership/assignment checks enforce real access. Public routes omit authentication guards unless explicitly declared; AppModule does not install a global auth guard.

## Domain ownership

| Domain | Owns | Boundary to remember |
|---|---|---|
| users / auth | Accounts / sessions and credential orchestration | UsersController is registered in AuthModule; users still owns account persistence |
| flights / flight-bookings | Inventory/policies / bookings, passengers, seats and changes | Booking modules import inventory services and payments |
| hotels / hotel-bookings | Rooms/night inventory / reservations and reviews | Search/details/calendar GET routes live in hotel-bookings |
| payments | Payment, refund and Stripe event records | Booking handlers registered at startup own booking transitions |
| itineraries / fx | Plans, nested days/activities/costs / cached rates | Linked bookings read through exported services |
| blog / favourites | Community content / saved target references | Reuses itinerary and hotel services |
| administration | Audits/reports and cross-domain staff actions | Registers callbacks into owning services |
| notifications / mail | In-app messages / outgoing mail | Business domains decide when notifications are warranted |

## Scheduled and external work

`business.constants.ts` defines hold sweeps every minute, completion sweeps every 15 minutes, and FX cron `5 0 * * *`. ScheduleModule is omitted when `NODE_ENV === 'test'`. The FX comment says UTC, but its `@Cron` supplies no explicit timeZone; scheduling timezone is a runtime assumption to verify. These are in-process jobs, not separately deployed workers.

`FxService` uses a MongoDB cache, shares an in-flight fetch per process, refreshes after 24 hours, limits request-triggered failed refresh retries to hourly, and marks rates stale after 36 hours. Its HTTP client times out at 10 seconds. `StorageService` writes UUID-named PNG/JPG files to backend disk. Stripe environment validation permits test-key prefixes. Mail supports SMTP, development Ethereal, and log fallback.

No deployment or external-service behavior was validated. This diagram represents source boundaries, not confirmed hosting topology.
