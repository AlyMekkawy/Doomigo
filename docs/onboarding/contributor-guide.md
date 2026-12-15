# Contributor Guide

For engineers joining Doomigo who already know Python or JavaScript. Doomigo is TypeScript end to end, so this guide skips the language primer and spends its space on NestJS, Next.js and this codebase's conventions.

All citations point at the `main` branch. Unmerged work on other branches is not described here.

**Contents**

- Part II: This codebase (sections 3 to 7)
- Part III: Getting productive (sections 8 to 13)
- Appendices: glossary, endpoint reference, key files, quick reference

---

## Before you start: the two frameworks in ten minutes

If you know Express or FastAPI and plain React, this table is enough to read the code.

| You know | NestJS equivalent | Where to see it |
|---|---|---|
| Express `app.use(...)` setup | `configureApp(app)` | [backend/src/app.setup.ts:173](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts#L173) |
| Express router / FastAPI `APIRouter` | `@Controller('path')` class | [backend/src/modules/favourites/favourites.controller.ts:45](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.controller.ts#L45) |
| FastAPI `Depends()` | Constructor injection of `@Injectable()` classes | [backend/src/modules/favourites/favourites.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.service.ts) |
| Pydantic request model | DTO class with `class-validator` decorators | [backend/src/modules/favourites/dto/add-favourite.dto.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/dto/add-favourite.dto.ts) |
| Auth middleware | Guard implementing `CanActivate` | [backend/src/modules/auth/guards/jwt-auth.guard.ts:48](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L48) |
| Exception handler | `@Catch()` exception filter | [backend/src/app.setup.ts:152](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts#L152) |
| SQLAlchemy / Mongoose model | `@Schema()` class plus `SchemaFactory` | [backend/src/modules/favourites/schemas/favourite.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/schemas/favourite.schema.ts) |

| You know | Next.js App Router equivalent | Where to see it |
|---|---|---|
| Client-side route table | Folders under `app/`; `page.tsx` is a route | [frontend/app/(consumer)/favourites/page.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28consumer%29/favourites/page.tsx) |
| Shared layout component | `layout.tsx` in a route group `(name)` | [frontend/app/(consumer)/layout.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28consumer%29/layout.tsx) |
| `useEffect` data fetching | `async` Server Component that awaits the API | [frontend/app/(consumer)/favourites/page.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28consumer%29/favourites/page.tsx) |
| Ordinary React component | Client Component, marked `"use client"` | [frontend/app/(auth)/sign-in/SignInForm.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28auth%29/sign-in/SignInForm.tsx) |
| Express middleware on the web server | `proxy.ts` | [frontend/proxy.ts:8](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/proxy.ts#L8) |
| Dev-server proxy | `rewrites()` | [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts) |

Next.js 16 differs from older releases, so read the frontend's own warning first: [frontend/AGENTS.md](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/AGENTS.md). Two differences you will meet on day one: `params` and `searchParams` are Promises, and middleware is now `proxy.ts`.

---

## 3. What this project does

Doomigo is a travel planning and booking platform. A traveller sketches a trip day by day, books flights and hotels that fit it, pays through Stripe in test mode, and can publish the trip or write stories about it. Airline moderators, hotel moderators and admins run the supply side from a management console.

It is a university software-engineering team project that is graded as a real product ([frontend/.agents/PRODUCT.md](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/.agents/PRODUCT.md)).

| Role | Value in code | Home after sign-in | Can do |
|---|---|---|---|
| Guest | none | `/` | Search flights and hotels, read public trips and stories |
| Traveller | `TRAVELER` | `/` | Book, pay, plan trips, write, save, report |
| Airline moderator | `AIRLINE_MODERATOR` | `/manage` | One airline: profile, flights, cabins, policies, manifests |
| Hotel moderator | `HOTEL_MODERATOR` | `/manage` | One hotel: profile, rooms, availability, policies, reservations, review replies |
| Admin | `ADMIN` | `/manage` | Accounts, providers, reports, audit logs, analytics, read-only bookings |

---

## 4. Project structure

```text
Doomigo/
  backend/                  NestJS 12 REST API (port 3000)
    src/
      main.ts               bootstrap: rawBody for Stripe, Swagger, listen
      app.setup.ts          /api prefix, validation, error envelope, uploads
      app.module.ts         config, Mongo connection, module list
      config/               env schema (Joi) and business constants
      common/               shared DTOs, enums, schemas, mail, media, transactions
      health/               GET /api/health
      modules/<domain>/     controller, service, module, dto/, schemas/
      seed/                 npm run seed
    test/                   e2e specs on an in-memory replica set
  frontend/                 Next.js 16 App Router (port 3001)
    app/
      (auth)/               sign-in, register, password flows
      (consumer)/           public and traveller pages
      (checkout)/           passengers, seats, review, pay
      (manage)/             moderator and admin console
      (workspace)/          trip planner and story editor
    src/
      components/           ui/ primitives, layouts/, shells/, brand/
      features/             layered code for the more involved console pages
      lib/                  api clients, session, formatting
      config/navigation.ts  every nav item, per role
    proxy.ts                sends guests to sign in
  docs/                     requirements, architecture, schema, rendering, testing
```

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
graph TB
  B[Browser]
  subgraph FE[Next.js on port 3001]
    P[proxy.ts]
    S[Server Components]
    C[Client Components]
    R[rewrite /api and /uploads]
  end
  subgraph BE[NestJS on port 3000]
    G[Guards and ValidationPipe]
    CT[Controllers]
    SV[Services]
    CR[Cron sweeps]
  end
  DB[(MongoDB replica set)]
  ST[Stripe test mode]
  FX[Exchange rate API]
  SM[SMTP or Ethereal]
  B --> P --> S
  B --> C --> R --> G
  S --> G
  G --> CT --> SV --> DB
  CR --> SV
  SV --> ST
  SV --> FX
  SV --> SM
  ST -- webhook --> CT
```
<!-- Sources: frontend/next.config.ts, frontend/proxy.ts, backend/src/app.module.ts, backend/src/app.setup.ts -->

### Backend modules

Each collection has exactly one owning module. Other modules call the owner's exported service and never inject its model ([docs/ARCHITECTURE.md:94](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/ARCHITECTURE.md#L94)).

| Module | Owns |
|---|---|
| `auth` | Sessions, tokens, guards, registration and password flows |
| `users` | Accounts, profiles, roles, moderator assignments |
| `administration` | Admin endpoints, content reports, audit log |
| `reference-data` | Seeded countries, cities, airports, attractions |
| `flights` | Airlines, flights, cabin inventory, fares, policies |
| `flight-bookings` | Passengers, holds, booking state, seats, e-tickets |
| `hotels` | Hotels, rooms, availability, pricing |
| `hotel-bookings` | Reservations, room allocation, reviews |
| `payments` | Stripe, payments, refunds, webhook events |
| `itineraries` | Trips, days, activities, budgets, transport costs |
| `blog` | Posts, tags, comments, likes |
| `notifications` | In-app notifications and their emails |
| `favourites` | Saved hotels and public trips |
| `fx` | Cached exchange rates |

---

## 5. Core concepts

### 5.1 Data model

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
erDiagram
  USER ||--o{ AUTH_SESSION : has
  USER ||--o{ ITINERARY : owns
  USER ||--o{ BLOG_POST : writes
  USER ||--o{ FLIGHT_BOOKING : makes
  USER ||--o{ HOTEL_BOOKING : makes
  AIRLINE ||--o{ FLIGHT : operates
  FLIGHT ||--o{ FLIGHT_BOOKING : "appears in"
  HOTEL ||--o{ ROOM : has
  ROOM ||--o{ ROOM_AVAILABILITY : "one row per night"
  HOTEL ||--o{ HOTEL_BOOKING : receives
  HOTEL_BOOKING ||--o| REVIEW : earns
  FLIGHT_BOOKING ||--o{ PAYMENT : "paid by"
  HOTEL_BOOKING ||--o{ PAYMENT : "paid by"
  PAYMENT ||--o{ REFUND : returns
  BLOG_POST ||--o{ COMMENT : has
  BLOG_POST ||--o{ LIKE : has
```
<!-- Sources: backend/src/modules/*/schemas -->

Field-level detail lives in [docs/SCHEMA.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/SCHEMA.md).

### 5.2 Money is an integer in minor units

Fields end in `Minor` (`totalMinor`, `priceMinor`, `amountMinor`). Never do money arithmetic in floating point. The frontend formats with `formatMoney` ([frontend/src/lib/format.ts:11](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/format.ts#L11)):

```ts
formatMoney(425000, "EGP"); // "EGP 4,250"
formatMoney(1250, "USD");   // "USD 12.50"
```

The product says the platform currency is EGP, but the backend default is `USD` unless `BOOKING_CURRENCY` is set ([backend/src/config/business.constants.ts:3](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts#L3)). Set it in your `.env`; see section 13.

### 5.3 Time

- Flights store both a UTC instant (`departureUtc`) and the airport's local wall-clock string (`departureLocal`).
- Hotel nights are calendar strings `YYYY-MM-DD` in the hotel's time zone.
- Display flight times with the airport's zone, never the viewer's (GEN-06).

### 5.4 Holds

Starting a checkout creates a booking in `PENDING_PAYMENT` that holds inventory for 10 minutes ([backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts)). A cron job expires it every minute if it was not paid.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
stateDiagram-v2
  [*] --> PENDING_PAYMENT
  PENDING_PAYMENT --> CONFIRMED : payment verified in time
  PENDING_PAYMENT --> EXPIRED : hold timeout
  CONFIRMED --> COMPLETED : trip is over
  CONFIRMED --> CANCELLED : user or provider cancels
  EXPIRED --> [*]
  COMPLETED --> [*]
  CANCELLED --> [*]
```
<!-- Sources: backend/src/modules/flight-bookings/booking-lifecycle.ts -->

The allowed transitions are one table in code. Every status change checks it and then does a conditional update ([backend/src/modules/flight-bookings/booking-lifecycle.ts:32](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts#L32)).

### 5.5 The error envelope

Every backend error has the same shape:

```json
{ "statusCode": 400, "code": "VALIDATION_FAILED", "message": "Validation failed",
  "details": { "targetType": ["targetType must be HOTEL or ITINERARY"] } }
```

Branch on `code`, not on `message`. Unexpected errors become a generic `INTERNAL_ERROR`; the stack goes to the log only ([backend/src/app.setup.ts:152](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts#L152)).

### 5.6 Lists are always paginated

```ts
export interface Paginated<T> { items: T[]; page: number; limit: number; total: number; }
```

Default 10, maximum 100 ([backend/src/common/dto/pagination-query.dto.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/dto/pagination-query.dto.ts)). The only bare arrays are short fixed lists such as countries and currencies.

---

## 6. Request lifecycle

A traveller saves a hotel: `POST /api/favourites`.

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
sequenceDiagram
  autonumber
  participant B as Browser
  participant N as Next rewrite
  participant J as JwtAuthGuard
  participant R as RolesGuard
  participant V as ValidationPipe
  participant C as FavouritesController
  participant S as FavouritesService
  participant H as HotelsService
  participant D as MongoDB
  B->>N: POST /api/favourites with cookies
  N->>J: forward to port 3000
  J->>D: load user, slide session
  J->>R: req.user attached
  R->>V: role is TRAVELER
  V->>C: AddFavouriteDto
  C->>S: add(userId, targetType, targetId)
  S->>H: is the hotel active
  H->>D: find
  S->>D: findOne, then create
  S-->>B: targetType, targetId, addedAt
```
<!-- Sources: backend/src/modules/favourites, backend/src/modules/auth/guards -->

The order matters: **guards run before pipes**, so an unauthenticated request with a bad body gets 401, not 400.

Step by step:

1. The browser calls a same-origin URL through `api()` ([frontend/src/lib/api.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.ts)), so the httpOnly cookies go with it.
2. `JwtAuthGuard` verifies the access cookie, reloads the account, and slides the idle deadline ([backend/src/modules/auth/guards/jwt-auth.guard.ts:95](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts#L95)).
3. `RolesGuard` compares the role from the database, not from the client ([backend/src/modules/auth/guards/roles.guard.ts:18](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/roles.guard.ts#L18)).
4. The global `ValidationPipe` strips nothing silently: unknown fields are rejected.
5. The controller passes plain values to the service ([backend/src/modules/favourites/favourites.controller.ts:51](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.controller.ts#L51)).
6. The service asks the owning service whether the target exists, then writes. A duplicate-key error from a parallel request is swallowed, so the call is idempotent.

---

## 7. Key patterns

### 7.1 Add a backend endpoint

1. Put it in the module that owns the data.
2. Write a DTO with validation and Swagger decorators.

```ts
export class AddFavouriteDto {
  @ApiProperty({ enum: FavouriteTargetType })
  @IsEnum(FavouriteTargetType, { message: 'targetType must be HOTEL or ITINERARY' })
  targetType: FavouriteTargetType;

  @ApiProperty({ description: 'Id of the hotel or the public itinerary.' })
  @IsString({ message: 'targetId must be a string' })
  targetId: string;
}
```

3. Add a thin controller method. Guards and roles go on the class or the handler.

```ts
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.TRAVELER)
@Controller('favourites')
export class FavouritesController {
  constructor(private readonly favouritesService: FavouritesService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  add(@Body() dto: AddFavouriteDto, @CurrentUser() current: AuthenticatedUser) {
    return this.favouritesService.add(current.id, dto.targetType, dto.targetId);
  }
}
```

4. Put the logic in the service and throw errors with an explicit `code`.

```ts
const targetNotFound = () =>
  new NotFoundException({
    statusCode: HttpStatus.NOT_FOUND,
    code: 'NOT_FOUND',
    message: 'Hotel or itinerary not found',
  });
```

5. If the route creates a hold, a booking or a payment, add `EmailVerifiedGuard` after the other two (ACC-02).
6. Add unit specs next to the file and an e2e spec in `backend/test/`.

### 7.2 Add a collection

```ts
@Schema({ timestamps: true, collection: 'favourites', toJSON: baseToJSON })
export class Favourite {
  @Prop({ type: MongooseSchema.Types.ObjectId, ref: 'User', required: true })
  userId: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(FavouriteTargetType), required: true })
  targetType: FavouriteTargetType;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true })
  targetId: Types.ObjectId;

  createdAt: Date;
}
export const FavouriteSchema = SchemaFactory.createForClass(Favourite);
FavouriteSchema.index({ userId: 1, targetType: 1, targetId: 1 }, { unique: true });
```

Register it with `MongooseModule.forFeature` in the owning module only ([backend/src/modules/favourites/favourites.module.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.module.ts)). Put uniqueness and race protection in indexes, not only in code.

### 7.3 Change inventory or money safely

Never read, check, then write. Make the check part of the update filter:

```ts
const result = await this.flightModel.updateOne(
  { _id: flightId, status: FlightStatus.SCHEDULED, departureUtc: { $gt: now },
    cabins: { $elemMatch: { _id: cabinId, seatsAvailable: { $gte: seatCount } } } },
  { $inc: { 'cabins.$.seatsAvailable': -seatCount, 'cabins.$.heldCount': seatCount } },
  { session },
);
if (result.modifiedCount === 0) { /* throw 409 INSUFFICIENT_INVENTORY */ }
```

Source: [backend/src/modules/flights/flights.service.ts:1972](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.service.ts#L1972). When two collections must change together, wrap both in `withTransaction` and pass the `session` to every call ([backend/src/common/database/with-transaction.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/database/with-transaction.ts)). The callback can be retried, so keep emails and notifications outside it.

### 7.4 Add a frontend page

1. Look up the page's rendering mode in [docs/RENDERING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/RENDERING.md).
2. Create `page.tsx` in the route group that has the right shell.
3. Fetch on the server, pass plain data to a client component.

```tsx
export default async function SavedPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { page, type } = await searchParams;
  // validate the query, then:
  const data = await serverApi("/favourites", { query: { page } });
  return <SavedList initial={{ data }} />;
}
```

| Helper | Runs on | Sends cookies | Use for |
|---|---|---|---|
| `api()` | Browser | Yes | Actions and client refetches |
| `serverApi()` | Server | Forwards the visitor's | Per-user or per-request pages |
| `publicApi()` | Server | No | ISR pages and shared reference data |

Sources: [frontend/src/lib/api.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.ts), [frontend/src/lib/api.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.server.ts).

4. Guard restricted server pages inside the page, because a layout cannot do it alone ([frontend/src/lib/session.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/session.server.ts)):

```tsx
const user = await requireRole(["ADMIN"], "/manage/audit-logs");
if (!user) return <NoAccess />;
```

5. Handle loading, empty, error and success states. Use components from `src/components/ui` before writing new ones.
6. Style with a CSS Module and `var(--dg-*)` tokens ([frontend/src/styles/tokens.css](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/styles/tokens.css)).

### 7.5 The layered feature pattern

Several console pages keep logic in `src/features/<name>/` with four layers. The domain and application layers have no React or Next imports, so plain `node --test` can run them.

| Layer | Holds | Audit logs example |
|---|---|---|
| `domain` | Types and pure rules | [frontend/src/features/audit-logs/domain/audit-log.rules.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/features/audit-logs/domain/audit-log.rules.ts) |
| `application` | Use cases and ports | [frontend/src/features/audit-logs/application/list-audit-logs.use-case.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/features/audit-logs/application/list-audit-logs.use-case.ts) |
| `infrastructure` | HTTP gateway and DTO mapper | [frontend/src/features/audit-logs/infrastructure/audit-log.http-gateway.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/features/audit-logs/infrastructure/audit-log.http-gateway.ts) |
| `ui` | React views | [frontend/src/features/audit-logs/ui/audit-logs-view.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/features/audit-logs/ui/audit-logs-view.tsx) |

```ts
export function createListAuditLogsUseCase(port: AuditLogsReadPort) {
  return async function listAuditLogs(rawParams: RawAuditLogsSearchParams = {}) {
    const query = normalizeAuditLogsQuery(rawParams);
    const page = await port.listAuditLogs(query);
    return { ...page, query };
  };
}
```

Most consumer pages do not use it: their logic sits beside `page.tsx`. Follow whatever the neighbouring page does.

### 7.6 Sign-in form errors

```ts
try {
  const user = await api<SessionUser>("/auth/login", { body: values });
} catch (err) {
  if (!(err instanceof ApiError)) throw err;
  if (err.code === "VALIDATION_FAILED") setErrors(fieldErrors(err));
}
```

Full version: [frontend/app/(auth)/sign-in/SignInForm.tsx](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28auth%29/sign-in/SignInForm.tsx).

---

## 8. Prerequisites and setup

| Tool | Version | Install (Windows) |
|---|---|---|
| Node.js | 20.9 or newer | `winget install OpenJS.NodeJS.LTS` |
| Git | any recent | `winget install Git.Git` |
| MongoDB | Atlas cluster, or a local **replica set** | Atlas in the browser, or `winget install MongoDB.Server` |
| Stripe CLI | for payment testing | `winget install Stripe.StripeCli` |

A standalone `mongod` is not enough: transactions need a replica set, and without one those requests answer 500 ([backend/README.md](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/README.md)).

### 8.1 Clone and install

```powershell
git clone https://github.com/AlyMekkawy/Doomigo.git
cd Doomigo/backend
npm install
cd ../frontend
npm install
```

Expected: both finish with an `added N packages` line and no `ERR!`.

### 8.2 Configure the backend

```powershell
cd ../backend
copy .env.example .env
```

Fill in:

| Variable | Needed | Notes |
|---|---|---|
| `MONGODB_URI` | Yes | Replica set connection string |
| `JWT_SECRET` | Yes | At least 32 characters |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | For seeding | Password: 8+ characters with a letter and a digit |
| `SEED_DEMO_PASSWORD` | For seeding | Shared by every demo account |
| `BOOKING_CURRENCY` | Recommended | `EGP` to match the product |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PUBLISHABLE_KEY` | For payments | Test keys only; live keys are refused at startup |
| `SMTP_HOST` | No in development | Empty means mails go to an Ethereal test inbox and the log prints a preview link |
| `FX_RATES_URL` | No | Defaults to a free public API |

The schema that enforces this is [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts).

### 8.3 Seed and run

```powershell
npm run seed           # reference data, admin, demo data
npm run seed:testing   # the same plus end-to-end test fixtures
npm run start:dev
```

Expected: Nest logs its mapped routes and keeps running. Check `http://localhost:3000/api/health`:

```json
{ "status": "ok", "service": "doomigo-api", "database": "up" }
```

Swagger is at `http://localhost:3000/api/docs`.

In a second terminal:

```powershell
cd frontend
npm run dev
```

Expected: `http://localhost:3001` shows the home page.

For payments, in a third terminal:

```powershell
stripe listen --forward-to localhost:3000/api/payments/webhook
```

Expected: it prints a `whsec_...` secret. Put it in `.env` and restart the API. Without the listener, payments never confirm.

Test accounts and Stripe test cards are listed in [docs/TESTING.md:15](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/TESTING.md#L15).

---

## 9. Your first task

A practice exercise: let a traveller know how many items they have saved. It is not a planned feature, so do it on a throwaway branch.

1. **Service.** In `FavouritesService` add:

```ts
count(userId: string): Promise<number> {
  return this.favouriteModel.countDocuments({ userId: new Types.ObjectId(userId) }).exec();
}
```

2. **Controller.** Add the route **above** the parameter routes:

```ts
@Get('count')
@ApiOperation({ summary: 'How many items you saved' })
async count(@CurrentUser() current: AuthenticatedUser): Promise<{ total: number }> {
  return { total: await this.favouritesService.count(current.id) };
}
```

The class-level guards already apply.

3. **Test.** In [backend/src/modules/favourites/favourites.service.spec.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.service.spec.ts), `countDocuments` is already mocked:

```ts
it('counts only the caller\'s favourites', async () => {
  model.countDocuments.mockReturnValue(chain(3));
  await expect(service.count(USER)).resolves.toBe(3);
});
```

4. **Try it.** Sign in through Swagger, call `GET /api/favourites/count`, expect `{ "total": 0 }`.
5. **Frontend.** In the saved page, `await serverApi<{ total: number }>("/favourites/count")` and render it in the page header.
6. **Verify.** `npm run lint`, `npm test`, `npm run build` in the backend; `npm run typecheck` and `npm run lint` in the frontend.

---

## 10. Development workflow

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
flowchart LR
  A[Update develop] --> B[Create branch]
  B --> C[Implement and test]
  C --> D[Log AI prompts]
  D --> E[Open PR into develop]
  E --> F{Review and checks}
  F -- changes --> C
  F -- approved --> G[Merge into develop]
  G --> H[Release PR into main]
```
<!-- Sources: backend/.agents/AGENTS.md, docs/FRONTEND_PAGES.md -->

| Rule | Detail |
|---|---|
| Branch names | `feature/<requirement-id>-<description>`, `fix/...`, `refactor/...`, `docs/...` |
| Commits | Conventional, with the requirement ID: `feat(flights): implement search (FLT-11)` |
| Pull requests | Target `develop`; say what you tested; await a reviewer |
| `main` | Release and milestone PRs only; never push directly |
| Code owner | `@AlyMekkawy` for everything ([.github/CODEOWNERS](https://github.com/AlyMekkawy/Doomigo/blob/main/.github/CODEOWNERS)) |
| AI use | Record material prompts in [AI_PROMPTS.txt](https://github.com/AlyMekkawy/Doomigo/blob/main/AI_PROMPTS.txt) |
| Frontend pages | One page per branch and PR; tell the team before editing shared components |

Source: [backend/.agents/AGENTS.md](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/.agents/AGENTS.md). There is no CI workflow in the repository, so checks run only on your machine.

---

## 11. Running tests

### Backend (Jest)

| Goal | Command (in `backend/`) |
|---|---|
| All unit tests | `npm test` |
| One file | `npm test -- favourites.service` |
| One test | `npm test -- favourites.service -t "idempotent"` |
| Coverage | `npm run test:cov` |
| End to end | `npm run test:e2e` |
| One e2e file | `npm run test:e2e -- favourites` |
| Lint | `npm run lint` (oxlint, type-aware) |
| Build | `npm run build` |

The e2e suite starts its own in-memory replica set and never touches your database. Do not run destructive suites against the shared Atlas database.

### Frontend (node:test)

| Goal | Command (in `frontend/`) |
|---|---|
| All unit tests | `npm test` |
| One file | `node --test src/lib/phone.spec.ts` |
| Formatting helper checks | `npm run check:lib` |
| Types | `npm run typecheck` |
| Lint | `npm run lint` |
| Production build | `npm run build` |

`npm test` only picks up `src/**/*.spec.ts`. Specs under `app/` must be run by path.

### Manual end to end

[docs/TESTING.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/TESTING.md) is a checklist of every action by role. Follow its run order, because later roles depend on data made by earlier ones.

---

## 12. Debugging guide

| Symptom | Likely cause | Fix |
|---|---|---|
| API exits at startup naming a variable | Joi validation failed | Fix `.env` against [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts) |
| 500 on comment, booking or admin action | MongoDB is not a replica set | Use Atlas or `mongod --replSet rs0` then `rs.initiate()` |
| Frontend shows a network error | Backend is not running | Start it; check `/api/health` |
| Payment stays pending | Webhook not forwarded or wrong secret | Run `stripe listen`; update `STRIPE_WEBHOOK_SECRET` |
| 503 `PAYMENTS_UNAVAILABLE` | No Stripe key | Add the test keys |
| 403 `EMAIL_NOT_VERIFIED` when booking | New account not verified | Open the Ethereal preview link from the server log |
| Signed out after a while | 30 minutes idle | Expected; sign in again |
| 423 `ACCOUNT_LOCKED` | 5 failed logins | Wait 15 minutes |
| 400 with `details` on an extra field | Unknown fields are rejected | Remove the field or add it to the DTO |
| A new dynamic route returns the wrong handler | A `:id` route is declared first | Put fixed paths above parameter paths |
| ISR page shows old content | Cache not refreshed | Call the action in [frontend/src/lib/revalidate.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/revalidate.ts) |
| "cookies" error on a cached page | `serverApi` used on an ISR page | Use `publicApi` |
| Uploads over 10 MB cut off | Proxy body limit | Already raised to 30 MB in [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts) |
| Cron jobs never fire in tests | `ScheduleModule` is skipped when `NODE_ENV=test` | Call the sweep method directly |

---

## 13. Common pitfalls

1. **Injecting another module's model.** Call its exported service.
2. **Read-then-write on inventory.** Put the condition in the update filter.
3. **Side effects inside `withTransaction`.** The callback can run again.
4. **Returning a bare array.** Return `Paginated<T>`.
5. **Trusting the client for prices or roles.** The backend recomputes both.
6. **Storing tokens in `localStorage`.** Forbidden by ACC-19.
7. **Calling `http://localhost:3000` from the browser.** There is no CORS; call `/api`.
8. **Making a per-user page ISR.** One cached copy would be shown to everyone.
9. **Assuming the currency.** `BOOKING_CURRENCY` defaults to `USD`, while product documents say EGP.
10. **Trusting old status text.** [backend/README.md](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/README.md) still says bookings and payments are not built. They are.
11. **Inventing a field or endpoint in the UI.** Raise the gap with the lead instead.
12. **Writing Next.js from memory.** Check the bundled docs for version 16.

---

## Appendix A: glossary

| Term | Meaning |
|---|---|
| Access token | Short-lived JWT (15 minutes) in the `access_token` cookie |
| Activity | A planned item inside an itinerary day |
| Airline moderator | Account that manages exactly one airline |
| App Router | Next.js routing based on folders under `app/` |
| Audit log | Record of admin actions |
| Availability | Per-room, per-night status row |
| Baggage policy | Free bags and extra-bag price per airline |
| Booking reference | Code issued when a booking is confirmed |
| Cabin | Economy, Premium Economy, Business or First inventory on a flight |
| Cancellation tier | Refund percentage and fee by notice period |
| Client Component | React component that runs in the browser |
| Completion sweep | Cron that marks finished trips `COMPLETED` |
| Controller | Class that maps HTTP routes |
| Decorator | `@Something` annotation that adds behaviour or metadata |
| DTO | Data transfer object: a validated request shape |
| Envelope | The standard error body |
| ETicket | PDF ticket for a confirmed flight |
| Exception filter | Turns thrown errors into responses |
| Expired | A hold that ran out unpaid |
| Favourite | A saved hotel or public itinerary |
| Gateway | Frontend adapter that calls the API |
| Guard | Class that allows or rejects a request |
| Hold | Temporary reservation of seats or rooms |
| Hotel moderator | Account that manages exactly one hotel |
| Hydrated document | A full Mongoose document, as opposed to a plain object |
| Idempotent | Safe to repeat with the same result |
| Itinerary | A trip made of ordered days |
| ISR | Cached page rebuilt in the background |
| Lean | Mongoose query returning plain objects |
| Manifest | A flight's bookings and passengers |
| Minor units | Money as integer cents or piasters |
| Moderation | Hiding or deleting user content |
| Module | NestJS unit grouping a feature |
| PaymentIntent | Stripe's object for one payment |
| Pipe | Transforms or validates input |
| Port | Interface the application layer depends on |
| Provider | An airline or hotel; in NestJS also any injectable class |
| Refresh token | Token that renews the access token silently |
| Replica set | MongoDB deployment that supports transactions |
| Requirement ID | Code such as `FLT-22` from the requirements list |
| Rewrite | Next.js forwarding a path to the backend |
| Route group | Folder in parentheses that does not affect the URL |
| Server Component | React component rendered only on the server |
| Service | Class holding business logic |
| Shell | Page frame with header and navigation |
| Snapshot | Copy of price or policy stored on a booking |
| SSR | Server-side rendering on each request |
| Sweep | Scheduled cleanup job |
| Token version | Counter that invalidates old tokens |
| Visibility | `PRIVATE` or `PUBLIC` itinerary |
| Webhook | Stripe calling the backend about an event |

---

## Appendix B: endpoint reference

Generated from the controllers on `main`. All paths start with `/api`. "Roles" lists the role guard on the class or handler; "session" means signed in with any role; "open" means no guard was found on the handler.

| Method and path | Roles | Source |
|---|---|---|
| `GET /api/health` | open | [backend/src/health/health.controller.ts:22](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/health/health.controller.ts#L22) |
| `GET /api/admin/accounts` | ADMIN | [backend/src/modules/administration/admin-accounts.controller.ts:121](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-accounts.controller.ts#L121) |
| `POST /api/admin/moderators` | ADMIN | [backend/src/modules/administration/admin-accounts.controller.ts:142](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-accounts.controller.ts#L142) |
| `POST /api/admin/users/:id/reset-password` | ADMIN | [backend/src/modules/administration/admin-accounts.controller.ts:266](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-accounts.controller.ts#L266) |
| `PATCH /api/admin/accounts/:id/suspend` | ADMIN | [backend/src/modules/administration/admin-accounts.controller.ts:313](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-accounts.controller.ts#L313) |
| `PATCH /api/admin/accounts/:id/reactivate` | ADMIN | [backend/src/modules/administration/admin-accounts.controller.ts:353](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-accounts.controller.ts#L353) |
| `GET /api/admin/analytics` | ADMIN | [backend/src/modules/administration/admin-analytics.controller.ts:30](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-analytics.controller.ts#L30) |
| `GET /api/admin/audit-logs` | ADMIN | [backend/src/modules/administration/admin-audit-logs.controller.ts:55](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-audit-logs.controller.ts#L55) |
| `GET /api/admin/bookings` | ADMIN | [backend/src/modules/administration/admin-bookings.controller.ts:32](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-bookings.controller.ts#L32) |
| `GET /api/admin/providers` | ADMIN | [backend/src/modules/administration/admin-providers.controller.ts:119](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-providers.controller.ts#L119) |
| `PATCH /api/admin/providers/:type/:id/deactivate` | ADMIN | [backend/src/modules/administration/admin-providers.controller.ts:166](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-providers.controller.ts#L166) |
| `PATCH /api/admin/providers/:type/:id/reactivate` | ADMIN | [backend/src/modules/administration/admin-providers.controller.ts:195](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-providers.controller.ts#L195) |
| `GET /api/admin/reports` | ADMIN | [backend/src/modules/administration/admin-reports.controller.ts:59](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-reports.controller.ts#L59) |
| `PATCH /api/admin/reports/:id` | ADMIN | [backend/src/modules/administration/admin-reports.controller.ts:77](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-reports.controller.ts#L77) |
| `PATCH /api/admin/content/:type/:id/hide` | ADMIN | [backend/src/modules/administration/admin-reports.controller.ts:111](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-reports.controller.ts#L111) |
| `DELETE /api/admin/content/:type/:id` | ADMIN | [backend/src/modules/administration/admin-reports.controller.ts:149](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/admin-reports.controller.ts#L149) |
| `POST /api/reports` | session | [backend/src/modules/administration/reports.controller.ts:37](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/administration/reports.controller.ts#L37) |
| `POST /api/auth/forgot-password` | open | [backend/src/modules/auth/auth.controller.ts:81](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L81) |
| `POST /api/auth/password-reset` | open | [backend/src/modules/auth/auth.controller.ts:102](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L102) |
| `POST /api/auth/register` | open | [backend/src/modules/auth/auth.controller.ts:125](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L125) |
| `POST /api/auth/login` | open | [backend/src/modules/auth/auth.controller.ts:145](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L145) |
| `POST /api/auth/reset-password` | open | [backend/src/modules/auth/auth.controller.ts:179](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L179) |
| `PATCH /api/auth/change-password` | session | [backend/src/modules/auth/auth.controller.ts:220](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L220) |
| `POST /api/auth/logout` | open | [backend/src/modules/auth/auth.controller.ts:259](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L259) |
| `GET /api/auth/me` | session | [backend/src/modules/auth/auth.controller.ts:278](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L278) |
| `POST /api/auth/verify-email` | open | [backend/src/modules/auth/auth.controller.ts:296](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L296) |
| `GET /api/auth/verify-email` | open | [backend/src/modules/auth/auth.controller.ts:316](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L316) |
| `POST /api/auth/verify-email/resend` | session | [backend/src/modules/auth/auth.controller.ts:335](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/auth.controller.ts#L335) |
| `GET /api/authors/:id` | open | [backend/src/modules/blog/authors.controller.ts:20](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/authors.controller.ts#L20) |
| `POST /api/posts/:id/images` | session | [backend/src/modules/blog/blog-images.controller.ts:45](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog-images.controller.ts#L45) |
| `DELETE /api/posts/:id/images/:imageId` | session | [backend/src/modules/blog/blog-images.controller.ts:67](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog-images.controller.ts#L67) |
| `POST /api/posts` | session | [backend/src/modules/blog/blog.controller.ts:62](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L62) |
| `GET /api/posts/mine` | session | [backend/src/modules/blog/blog.controller.ts:87](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L87) |
| `GET /api/posts/mine/:id` | session | [backend/src/modules/blog/blog.controller.ts:112](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L112) |
| `GET /api/posts` | open | [backend/src/modules/blog/blog.controller.ts:138](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L138) |
| `GET /api/posts/:id` | open, session optional | [backend/src/modules/blog/blog.controller.ts:159](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L159) |
| `PATCH /api/posts/:id` | session | [backend/src/modules/blog/blog.controller.ts:186](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L186) |
| `PATCH /api/posts/:id/itinerary` | session | [backend/src/modules/blog/blog.controller.ts:240](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L240) |
| `DELETE /api/posts/:id` | session | [backend/src/modules/blog/blog.controller.ts:276](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L276) |
| `POST /api/posts/:id/comments` | session | [backend/src/modules/blog/blog.controller.ts:301](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L301) |
| `POST /api/posts/:id/like` | session | [backend/src/modules/blog/blog.controller.ts:329](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L329) |
| `DELETE /api/posts/:id/like` | session | [backend/src/modules/blog/blog.controller.ts:356](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/blog.controller.ts#L356) |
| `PATCH /api/comments/:id` | session | [backend/src/modules/blog/comments.controller.ts:39](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/comments.controller.ts#L39) |
| `DELETE /api/comments/:id` | session | [backend/src/modules/blog/comments.controller.ts:69](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/comments.controller.ts#L69) |
| `GET /api/tags/:tag/posts` | open | [backend/src/modules/blog/tags.controller.ts:24](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/blog/tags.controller.ts#L24) |
| `POST /api/favourites` | TRAVELER | [backend/src/modules/favourites/favourites.controller.ts:51](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.controller.ts#L51) |
| `GET /api/favourites` | TRAVELER | [backend/src/modules/favourites/favourites.controller.ts:74](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.controller.ts#L74) |
| `DELETE /api/favourites/:targetType/:targetId` | TRAVELER | [backend/src/modules/favourites/favourites.controller.ts:94](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/favourites/favourites.controller.ts#L94) |
| `POST /api/flight-bookings/summary` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:114](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L114) |
| `POST /api/flight-bookings` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:146](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L146) |
| `POST /api/flight-bookings/hold` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:161](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L161) |
| `GET /api/flight-bookings` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:174](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L174) |
| `GET /api/flight-bookings/:id` | TRAVELER, ADMIN | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:203](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L203) |
| `GET /api/flight-bookings/:id/cancellation` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:237](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L237) |
| `POST /api/flight-bookings/:id/cancel` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:266](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L266) |
| `GET /api/flight-bookings/:id/change-flight` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:306](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L306) |
| `PATCH /api/flight-bookings/:id/change-flight` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:338](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L338) |
| `GET /api/flight-bookings/:id/e-ticket` | TRAVELER | [backend/src/modules/flight-bookings/flight-bookings.controller.ts:376](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-bookings.controller.ts#L376) |
| `POST /api/flights/:id/cancel` | AIRLINE_MODERATOR | [backend/src/modules/flight-bookings/flight-cancellation.controller.ts:44](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-cancellation.controller.ts#L44) |
| `GET /api/flights/:id/bookings` | AIRLINE_MODERATOR | [backend/src/modules/flight-bookings/flight-manifest.controller.ts:48](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-manifest.controller.ts#L48) |
| `GET /api/flights/:id/passengers/export` | AIRLINE_MODERATOR | [backend/src/modules/flight-bookings/flight-manifest.controller.ts:74](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-manifest.controller.ts#L74) |
| `GET /api/flight-bookings/:id/seats` | TRAVELER | [backend/src/modules/flight-bookings/flight-seats.controller.ts:47](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-seats.controller.ts#L47) |
| `PATCH /api/flight-bookings/:id/seat` | TRAVELER | [backend/src/modules/flight-bookings/flight-seats.controller.ts:72](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-seats.controller.ts#L72) |
| `GET /api/airlines/:id/flights` | AIRLINE_MODERATOR, ADMIN | [backend/src/modules/flights/airlines.controller.ts:70](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L70) |
| `POST /api/airlines` | ADMIN | [backend/src/modules/flights/airlines.controller.ts:102](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L102) |
| `GET /api/airlines/:id` | open | [backend/src/modules/flights/airlines.controller.ts:137](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L137) |
| `PATCH /api/airlines/:id` | AIRLINE_MODERATOR | [backend/src/modules/flights/airlines.controller.ts:152](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L152) |
| `PUT /api/airlines/:id/baggage-policy` | AIRLINE_MODERATOR | [backend/src/modules/flights/airlines.controller.ts:195](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L195) |
| `GET /api/airlines/:id/baggage-policy` | open | [backend/src/modules/flights/airlines.controller.ts:230](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L230) |
| `PUT /api/airlines/:id/cancellation-policy` | AIRLINE_MODERATOR | [backend/src/modules/flights/airlines.controller.ts:249](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L249) |
| `GET /api/airlines/:id/cancellation-policy` | open | [backend/src/modules/flights/airlines.controller.ts:283](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/airlines.controller.ts#L283) |
| `POST /api/flights` | AIRLINE_MODERATOR | [backend/src/modules/flights/flights.controller.ts:60](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L60) |
| `GET /api/flights/search` | open | [backend/src/modules/flights/flights.controller.ts:90](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L90) |
| `GET /api/flights/:id` | open | [backend/src/modules/flights/flights.controller.ts:144](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L144) |
| `POST /api/flights/:id/cabins` | AIRLINE_MODERATOR | [backend/src/modules/flights/flights.controller.ts:164](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L164) |
| `PATCH /api/flights/:id/cabins/:cabinId` | AIRLINE_MODERATOR | [backend/src/modules/flights/flights.controller.ts:195](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L195) |
| `PATCH /api/flights/:id` | AIRLINE_MODERATOR | [backend/src/modules/flights/flights.controller.ts:226](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L226) |
| `GET /api/hotels/:id/availability` | HOTEL_MODERATOR | [backend/src/modules/hotel-bookings/hotel-availability.controller.ts:33](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-availability.controller.ts#L33) |
| `POST /api/hotel-bookings` | TRAVELER | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:72](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L72) |
| `GET /api/hotel-bookings` | TRAVELER | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:107](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L107) |
| `GET /api/hotel-bookings/:id` | TRAVELER, ADMIN | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:135](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L135) |
| `POST /api/hotel-bookings/:id/review` | TRAVELER | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:168](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L168) |
| `GET /api/hotel-bookings/:id/cancellation` | TRAVELER | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:202](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L202) |
| `POST /api/hotel-bookings/:id/cancel` | TRAVELER | [backend/src/modules/hotel-bookings/hotel-bookings.controller.ts:231](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-bookings.controller.ts#L231) |
| `GET /api/hotels/:id` | open, session optional | [backend/src/modules/hotel-bookings/hotel-details.controller.ts:30](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-details.controller.ts#L30) |
| `GET /api/hotels/:id/reviews` | open, session optional | [backend/src/modules/hotel-bookings/hotel-details.controller.ts:56](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-details.controller.ts#L56) |
| `GET /api/hotels/:id/reservations` | HOTEL_MODERATOR | [backend/src/modules/hotel-bookings/hotel-reservations.controller.ts:38](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-reservations.controller.ts#L38) |
| `DELETE /api/hotels/:id/rooms/:roomId` | HOTEL_MODERATOR | [backend/src/modules/hotel-bookings/hotel-room-deletion.controller.ts:38](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-room-deletion.controller.ts#L38) |
| `GET /api/hotels/search` | open | [backend/src/modules/hotel-bookings/hotel-search.controller.ts:27](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-search.controller.ts#L27) |
| `PATCH /api/reviews/:id` | TRAVELER | [backend/src/modules/hotel-bookings/reviews.controller.ts:59](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/reviews.controller.ts#L59) |
| `DELETE /api/reviews/:id` | TRAVELER | [backend/src/modules/hotel-bookings/reviews.controller.ts:98](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/reviews.controller.ts#L98) |
| `POST /api/reviews/:id/reply` | HOTEL_MODERATOR | [backend/src/modules/hotel-bookings/reviews.controller.ts:126](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/reviews.controller.ts#L126) |
| `POST /api/hotels` | ADMIN | [backend/src/modules/hotels/hotels.controller.ts:73](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L73) |
| `PATCH /api/hotels/:id` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:105](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L105) |
| `PUT /api/hotels/:id/policies` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:145](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L145) |
| `POST /api/hotels/:id/rooms` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:177](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L177) |
| `GET /api/hotels/:id/rooms/available` | open | [backend/src/modules/hotels/hotels.controller.ts:216](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L216) |
| `GET /api/hotels/:id/rooms/:roomId` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:247](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L247) |
| `PATCH /api/hotels/:id/rooms/:roomId` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:276](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L276) |
| `PATCH /api/hotels/:id/rooms/:roomId/availability` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:314](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L314) |
| `POST /api/hotels/:id/rooms/:roomId/availability` | HOTEL_MODERATOR | [backend/src/modules/hotels/hotels.controller.ts:352](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotels/hotels.controller.ts#L352) |
| `PATCH /api/activities/:id` | session | [backend/src/modules/itineraries/activities.controller.ts:47](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/activities.controller.ts#L47) |
| `DELETE /api/activities/:id` | session | [backend/src/modules/itineraries/activities.controller.ts:79](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/activities.controller.ts#L79) |
| `POST /api/activities/:id/images` | session | [backend/src/modules/itineraries/activities.controller.ts:93](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/activities.controller.ts#L93) |
| `DELETE /api/activities/:id/images/:imageId` | session | [backend/src/modules/itineraries/activities.controller.ts:114](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/activities.controller.ts#L114) |
| `PATCH /api/budgets/:id` | session | [backend/src/modules/itineraries/budget-entries.controller.ts:42](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/budget-entries.controller.ts#L42) |
| `DELETE /api/budgets/:id` | session | [backend/src/modules/itineraries/budget-entries.controller.ts:71](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/budget-entries.controller.ts#L71) |
| `POST /api/itineraries` | session | [backend/src/modules/itineraries/itineraries.controller.ts:71](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L71) |
| `GET /api/itineraries` | session | [backend/src/modules/itineraries/itineraries.controller.ts:88](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L88) |
| `GET /api/itineraries/:id` | session | [backend/src/modules/itineraries/itineraries.controller.ts:104](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L104) |
| `GET /api/itineraries/:id/hotels` | session | [backend/src/modules/itineraries/itineraries.controller.ts:120](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L120) |
| `GET /api/itineraries/:id/flights` | session | [backend/src/modules/itineraries/itineraries.controller.ts:144](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L144) |
| `GET /api/itineraries/:id/pdf` | session | [backend/src/modules/itineraries/itineraries.controller.ts:167](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L167) |
| `PATCH /api/itineraries/:id` | session | [backend/src/modules/itineraries/itineraries.controller.ts:194](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L194) |
| `DELETE /api/itineraries/:id` | session | [backend/src/modules/itineraries/itineraries.controller.ts:232](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L232) |
| `POST /api/itineraries/:id/days` | session | [backend/src/modules/itineraries/itineraries.controller.ts:248](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L248) |
| `POST /api/itineraries/:id/transport-costs` | session | [backend/src/modules/itineraries/itineraries.controller.ts:268](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L268) |
| `POST /api/itineraries/:id/bookings` | session | [backend/src/modules/itineraries/itineraries.controller.ts:285](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L285) |
| `DELETE /api/itineraries/:id/bookings/:linkId` | session | [backend/src/modules/itineraries/itineraries.controller.ts:311](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L311) |
| `POST /api/itineraries/:id/days/:dayId/activities` | session | [backend/src/modules/itineraries/itineraries.controller.ts:327](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L327) |
| `POST /api/itineraries/:id/days/:dayId/budgets` | session | [backend/src/modules/itineraries/itineraries.controller.ts:348](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L348) |
| `PATCH /api/itineraries/:id/days/reorder` | session | [backend/src/modules/itineraries/itineraries.controller.ts:374](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L374) |
| `PATCH /api/itineraries/:id/days/:dayId` | session | [backend/src/modules/itineraries/itineraries.controller.ts:396](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L396) |
| `DELETE /api/itineraries/:id/days/:dayId` | session | [backend/src/modules/itineraries/itineraries.controller.ts:425](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itineraries.controller.ts#L425) |
| `GET /api/itineraries/:id/budget-summary` | session | [backend/src/modules/itineraries/itinerary-budget.controller.ts:33](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/itinerary-budget.controller.ts#L33) |
| `GET /api/itineraries/public/search` | open | [backend/src/modules/itineraries/public-itineraries.controller.ts:54](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/public-itineraries.controller.ts#L54) |
| `GET /api/itineraries/public/:id` | open, session optional | [backend/src/modules/itineraries/public-itineraries.controller.ts:75](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/public-itineraries.controller.ts#L75) |
| `POST /api/itineraries/:id/clone` | session | [backend/src/modules/itineraries/public-itineraries.controller.ts:94](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/public-itineraries.controller.ts#L94) |
| `PATCH /api/transport-costs/:id` | session | [backend/src/modules/itineraries/transport-costs.controller.ts:43](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/transport-costs.controller.ts#L43) |
| `DELETE /api/transport-costs/:id` | session | [backend/src/modules/itineraries/transport-costs.controller.ts:69](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/itineraries/transport-costs.controller.ts#L69) |
| `GET /api/notifications` | session | [backend/src/modules/notifications/notifications.controller.ts:41](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/notifications/notifications.controller.ts#L41) |
| `GET /api/notifications/unread-count` | session | [backend/src/modules/notifications/notifications.controller.ts:61](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/notifications/notifications.controller.ts#L61) |
| `PATCH /api/notifications/read-all` | session | [backend/src/modules/notifications/notifications.controller.ts:70](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/notifications/notifications.controller.ts#L70) |
| `PATCH /api/notifications/:id/read` | session | [backend/src/modules/notifications/notifications.controller.ts:80](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/notifications/notifications.controller.ts#L80) |
| `GET /api/bookings/:type/:id/policies` | TRAVELER | [backend/src/modules/payments/booking-policies.controller.ts:51](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/booking-policies.controller.ts#L51) |
| `POST /api/bookings/:type/:id/accept-policies` | TRAVELER | [backend/src/modules/payments/booking-policies.controller.ts:77](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/booking-policies.controller.ts#L77) |
| `POST /api/payments` | TRAVELER | [backend/src/modules/payments/payments.controller.ts:55](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.controller.ts#L55) |
| `POST /api/payments/webhook` | open | [backend/src/modules/payments/payments.controller.ts:101](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.controller.ts#L101) |
| `POST /api/payments/:id/retry` | TRAVELER | [backend/src/modules/payments/payments.controller.ts:152](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.controller.ts#L152) |
| `GET /api/payments/:id` | TRAVELER | [backend/src/modules/payments/payments.controller.ts:190](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.controller.ts#L190) |
| `GET /api/refunds/:id` | TRAVELER | [backend/src/modules/payments/refunds.controller.ts:30](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/refunds.controller.ts#L30) |
| `GET /api/airports` | open | [backend/src/modules/reference-data/reference-data.controller.ts:27](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L27) |
| `GET /api/airports/:iataCode` | open | [backend/src/modules/reference-data/reference-data.controller.ts:47](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L47) |
| `GET /api/currencies` | open | [backend/src/modules/reference-data/reference-data.controller.ts:77](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L77) |
| `GET /api/countries` | open | [backend/src/modules/reference-data/reference-data.controller.ts:95](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L95) |
| `GET /api/cities` | open | [backend/src/modules/reference-data/reference-data.controller.ts:122](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L122) |
| `GET /api/users/me` | session | [backend/src/modules/users/users.controller.ts:53](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.controller.ts#L53) |
| `PATCH /api/users/me` | session | [backend/src/modules/users/users.controller.ts:76](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.controller.ts#L76) |
| `DELETE /api/users/me` | TRAVELER, AIRLINE_MODERATOR, HOTEL_MODERATOR | [backend/src/modules/users/users.controller.ts:133](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/users.controller.ts#L133) |

---

## Appendix C: key files

| Path | Purpose | Why it matters |
|---|---|---|
| [backend/src/main.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/main.ts) | Bootstrap | `rawBody` is required by the Stripe webhook |
| [backend/src/app.setup.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.setup.ts) | Global config | Defines the error envelope |
| [backend/src/app.module.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/app.module.ts) | Wiring | Where a new module is registered |
| [backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts) | Limits and timings | Change behaviour in one place |
| [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts) | Env schema | Startup fails fast |
| [backend/src/common/database/with-transaction.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/database/with-transaction.ts) | Transaction helper | Retries transient errors |
| [backend/src/common/dto/pagination-query.dto.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/common/dto/pagination-query.dto.ts) | Paging | Every list extends it |
| [backend/src/modules/auth/guards/jwt-auth.guard.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/auth/guards/jwt-auth.guard.ts) | Sessions | Silent refresh lives here |
| [backend/src/modules/flight-bookings/booking-lifecycle.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/booking-lifecycle.ts) | State table | All status changes obey it |
| [backend/src/modules/flight-bookings/flight-checkout.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/flight-checkout.service.ts) | Flight checkout | Hold, confirm, expire, cancel |
| [backend/src/modules/hotel-bookings/hotel-checkout.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-checkout.service.ts) | Hotel checkout | The hotel equivalent |
| [backend/src/modules/payments/payments.service.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/payments/payments.service.ts) | Stripe | Money correctness |
| [frontend/next.config.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/next.config.ts) | Rewrites | Same-origin API |
| [frontend/proxy.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/proxy.ts) | Signed-in areas | Redirects guests |
| [frontend/src/lib/api.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.ts) | Browser client | Error class and session expiry |
| [frontend/src/lib/api.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/api.server.ts) | Server clients | Cookie forwarding |
| [frontend/src/lib/session.server.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/lib/session.server.ts) | Server session | `requireRole` |
| [frontend/src/config/navigation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/config/navigation.ts) | Navigation | One source for every shell |
| [frontend/src/styles/tokens.css](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/styles/tokens.css) | Design tokens | No hard-coded colours |

---

## Appendix D: quick reference

```powershell
# backend
npm run start:dev
npm run seed
npm test
npm run test:e2e
npm run lint
npm run build

# frontend
npm run dev
npm test
npm run typecheck
npm run lint
npm run build

# payments
stripe listen --forward-to localhost:3000/api/payments/webhook
```

| URL | What |
|---|---|
| `http://localhost:3001` | The site |
| `http://localhost:3000/api/docs` | Swagger |
| `http://localhost:3000/api/health` | Health |
