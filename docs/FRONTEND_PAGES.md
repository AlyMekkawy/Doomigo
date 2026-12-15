# Doomigo frontend: page plan and workflow

This file is the single source of truth for building the frontend. Every page has an ID (for example `C-03`). The team lead assigns IDs; each member hands their ID to their AI.

- Design system: `frontend/.agents/design/GUIDELINES.md` and `13-shells-and-layouts.md`
- Agent rules: `frontend/.agents/AGENTS.md`
- API contract: Swagger at `http://localhost:3000/api/docs` (backend running), or the `*.controller.ts` files in `backend/src/modules/`
- Reference designs for the four specialised pages: `docs/frontend-designs/*.dc.html`

---

## 1. Workflow for team members

1. **Get your ID.** The lead fills in the Owner column in section 4.
2. **Check the "Depends on" line** of your page. Foundations (`F-xx`) must be merged into `develop` first. If one isn't merged yet, ask the lead or the person who owns it.
3. **Start from a fresh branch:**
   ```
   git checkout develop && git pull
   git checkout -b feat/C-03-flight-details
   ```
4. **Start the backend** (`cd backend && npm run start:dev`) so the AI can read Swagger and test against the real API. Then start the frontend (`cd frontend && npm run dev`, port 3001).
5. **Open your AI in the `Doomigo` folder and say exactly:**
   ```
   Implement page C-03 from docs/FRONTEND_PAGES.md
   ```
   That's all it needs. The AI follows section 2 by itself. It will show you a plan first: read it, answer any questions it asks, then let it build.
6. **Check it yourself** against the "Done when" list in section 2.3. Open the page at desktop and phone width (browser dev tools, 390px).
7. **Log the AI use** in `AI_PROMPTS.txt` (the format is at the top of that file). Commit, push, open a PR into `develop`, and name a reviewer.

**Team rules**
- One page per branch and PR.
- Don't edit a shared component (`src/components/**`, `src/lib/**`, `src/config/**`) for your page without telling the team. If you need a change there, say so in the PR description.
- If the AI reports a backend gap or a contract conflict, stop and tell the lead. Don't let it invent an endpoint or field.

---

## 2. Procedure for the AI agent

When asked to "implement page `<ID>`", do this in order.

### 2.1 Read first
1. Find section `<ID>` in section 5 of this file. If it says "Depends on" an `F-xx` that doesn't exist in the code yet, stop and say so.
2. Read `frontend/.agents/AGENTS.md` and `frontend/AGENTS.md` (Next.js 16 has breaking changes: read the relevant guide in `node_modules/next/dist/docs/`), and find the page's rendering mode in `docs/RENDERING.md`.
3. Read `frontend/.agents/design/GUIDELINES.md`, `13-shells-and-layouts.md`, and the modules the page needs (forms → `09-components.md`, states → `07-motion.md` and `08-mascot.md`, always `10-accessibility.md`).
4. Read the shell and layout components named in the entry (`src/components/shells`, `src/components/layouts`) and `src/components/ui/index.ts`.
5. For every endpoint listed, read its controller and DTO in `backend/src/modules/**` (or Swagger at `/api/docs`). Use the exact field names, enums and error `code`s. Status labels come from `src/lib/status.ts`.
6. If the page is **Specialised**, open its reference design in `docs/frontend-designs/` and match its layout, states and copy. It is HTML for a design tool: copy the structure, not the markup. Use the repo's components and tokens, not its inline styles.

### 2.2 Build
- Present a short plan (files to create or change, components to reuse, endpoints) before editing.
- Use the rendering mode listed for the page in [RENDERING.md](RENDERING.md).
- Put the page in the route group the entry names. The shell comes from that group's `layout.tsx`; never render a second shell.
- Fetch through the API client from F-01 and the session from F-02. Never put tokens in storage (ACC-19).
- Money comes from the API in minor units (`totalMinor`) in EGP. Format with the F-05 helper. Flight times use each airport's local time (GEN-06).
- Every form shows field-level errors from the error envelope `details` (GEN-02). Destructive actions use `ConfirmDialog` (GEN-03). Every list has an `EmptyState` (GEN-04) and pagination at 10 (GEN-05). Every fetch has loading, error and success states (GEN-16).
- Use only design tokens and existing components. Don't add npm dependencies unless the entry says so.
- Copy: sentence case, no emoji, plain and honest (see `01-brand-voice.md`). No made-up data on real pages.

### 2.3 Done when
- `npm run typecheck` and `npm run lint` pass in `frontend/`.
- The page works against the running backend for the main path and at least one error path. Say which ones you ran.
- Keyboard: every action is reachable with Tab and has a visible focus ring. Targets are at least 44px.
- Layout holds at 390px and 1440px.
- Report changed files, what you checked, and anything you couldn't verify. Don't commit unless asked.

---

## 3. Foundations (done: use these, don't rebuild them)

Every `F-xx` is merged, so no page waits on a foundation. This is what each page uses.

### F-01 · API client and proxy
- `next.config.ts` rewrites `/api/:path*` to `BACKEND_URL` (default `http://localhost:3000`). The backend has no CORS, so the browser always calls `/api` on the same origin and the httpOnly cookies travel with it.
- **Client Components:** `api<T>(path, { method, body, query })` from `src/lib/api.ts`. `body` is JSON, or `FormData` for uploads. `query` builds the query string and leaves out empty values. Errors throw `ApiError { status, code, message, details }`. `fieldErrors(err)` maps `details` to `{ field: message }` for the form fields.
- **Server Components:** `serverApi<T>(path, init)` from `src/lib/api.server.ts` forwards the visitor's cookies, so the page renders on every request. `publicApi<T>(path, init, { revalidate? })` sends no cookies: use it on ISR pages and for data that is the same for everyone. Countries and city names are cached through `src/lib/reference.server.ts`. All three are server only; see [RENDERING.md](RENDERING.md).
- `401 SESSION_EXPIRED` from `api()` sends the user to `/sign-in?reason=expired&next=<here>`. Pass `noRedirect: true` on public pages that only want to know whether someone is signed in.

### F-02 · Session, access and redirects
- **Server:** `getSession()` from `src/lib/session.server.ts`. It returns the user or `null`, and is cached per request.
- **Client:** `useSession()` from `src/lib/session.ts`. `user` is `undefined` while loading and `null` for guests. It also exposes `signOut()`. `useUnreadCount(signedIn)` gives the notification count.
- **The user:** `{ id, name, email, role, emailVerified, provider }`. `provider` is `{ type: "HOTEL" | "AIRLINE", id }` for moderators and `null` otherwise. It's the id that `/api/hotels/:id/…` and `/api/airlines/:id/…` need.
- **Guests:** `proxy.ts` sends guests from signed-in areas to `/sign-in?next=<url>`, and sign-in returns them there (ACC-10). The areas are `/trips`, `/bookings`, `/favourites`, `/notifications`, `/account`, `/stories/mine`, `/stories/new`, `/stories/:id/edit`, `/book`, `/pay` and `/manage`. To protect a new area, add it to the matcher.
- **Role checks: layouts are not enough.** Next renders a page even when its layout hides it. A Server Component page that loads role-restricted data starts with `const user = await requireRole(["ADMIN"], "/manage/accounts"); if (!user) return <NoAccess />;`. Client pages rely on the API's `403` and show `<NoAccess />`.
- **States** from `@/src/components/layouts`: `NoAccess`, `LoadingState`, `ErrorState` and `VerifyEmailBanner`. The consumer and checkout layouts already show the banner to unverified users (ACC-02).

### F-03 · Route groups and layouts
| Group | Layout does | The page renders |
|---|---|---|
| `app/(auth)` | AuthShell | `AuthCard` |
| `app/(consumer)` | ConsumerShell with user, unread count, sign-out and the verify banner | content only |
| `app/(manage)/manage` | Staff only. ManagementShell with role, provider name, badge counts, unread count and sign-out. Guests sign in; travelers get `NoAccess` | content only. In a client page, `useStaff()` from `@/app/(manage)/manage/ManageFrame` gives the user, including `provider.id`, with no extra request. Pass breadcrumbs inside the page with `PageHeader` |
| `app/(checkout)` | Signed in only, plus the verify banner | **its own `<TransactionShell steps current summary …>`**, because the steps differ per page |
| `app/(workspace)` | Signed in only | **its own `<WorkspaceShell title saveStatus actions …>`** |

Every group has a `loading.tsx` and an `error.tsx`. Wingo appears in the consumer and workspace areas, not in checkout (except the booking-confirmed screen) or management (except the empty reports queue).

### F-04 · Shared inputs (exported from `@/src/components/ui`)
- `DateRangePicker`: `{ legend, value: {start, end}, onChange, single?, endOptional?, allowPast?, max?, errors? }`. It uses native date inputs. Past dates and an end before the start are blocked unless `allowPast` is set.
- `AirportPicker`: an autocomplete over `/api/airports?q=`. The value is `Airport { iataCode, name, city, country, timeZone }`.
- `CityPicker`: `{ countryCode? }`, an autocomplete over `/api/cities`. `CountrySelect` reads `/api/countries`.
- `CurrencySelect`: reads `/api/currencies`.
- `ImageUploader`: `{ value: File[], onChange, max }`. It accepts JPG or PNG up to 5 MB each and shows previews with a remove button. The page uploads the files with `FormData` to its own endpoint (GEN-08).
- `Combobox<T>`: the generic autocomplete the pickers are built on, for any other server-backed search.

### F-05 · Formatting (`src/lib/format.ts`, checked by `npm run check:lib`)
- `formatMoney(minor, currency)` gives `EGP 4,250`.
- `formatTime(instant, timeZone)` and `formatLocalTime("2026-03-12T07:30")` give `07:30`. Flights already return `departureLocal` and `arrivalLocal`, which `formatLocalTime` reads.
- `formatDate`, `formatDateRange`, `formatDuration(275)` (gives `4h 35m`) and `minutesBetween`.

---

## 4. Assignment board

| ID | Page | Route | Shell · Layout | Depends on | Owner |
|---|---|---|---|---|---|
| F-01 | API client and proxy | — | — | — | done |
| F-02 | Session and access | — | — | F-01 | done |
| F-03 | Route groups and layouts | — | — | F-02 | done |
| F-04 | Missing shared components | — | — | — | done |
| F-05 | Formatting helpers | — | — | — | done |
| A-01 | Sign in | `/sign-in` | S2 · A1 | F-03 | done |
| A-02 | Create account | `/register` | S2 · A1 | F-03 | done |
| A-03 | Verify email | `/verify-email` | S2 · A1 | F-03 | done |
| A-04 | Forgot password | `/forgot-password` | S2 · A1 | F-03 | done |
| A-05 | Set a new password | `/reset-password` | S2 · A1 | F-03 | done |
| C-01 | Home | `/` | S1 · built | — | done |
| C-02 | Flight search and results | `/flights` | S1 · A3 | F-03, F-04, F-05 | |
| C-03 | Flight details | `/flights/[id]` | S1 · A5 | F-03, F-05 | |
| C-04 | Hotel search and results | `/hotels` | S1 · A3 | F-03, F-04, F-05 | |
| C-05 | Hotel details | `/hotels/[id]` | S1 · A5 | F-03, F-05 | |
| C-06 | Public itineraries | `/itineraries` | S1 · A3 | F-03 | |
| C-07 | Public itinerary | `/itineraries/[id]` | S1 · A5 | F-03, W-01 blocks | |
| C-08 | Stories | `/stories` | S1 · A3 | F-03 | |
| C-09 | Story | `/stories/[id]` | S1 · A5 | F-03 | |
| C-10 | Author page | `/authors/[id]` | S1 · A5 | F-03 | |
| C-11 | My trips | `/trips` | S1 · A4 | F-03 | |
| C-12 | My bookings | `/bookings` | S1 · A4 | F-03, F-05 | |
| C-13 | Booking details | `/bookings/flight/[id]`, `/bookings/hotel/[id]` | S1 · A5 | F-03, F-05 | |
| C-14 | My stories | `/stories/mine` | S1 · A4 | F-03 | |
| C-15 | Saved | `/favourites` | S1 · A4 | F-03 | |
| C-16 | Notifications | `/notifications` | S1 · A9 | F-03 | |
| C-17 | Account settings | `/account/settings` | S1 · A2 | F-03, F-04 | |
| T-01 | Passengers and bags | `/book/flight/passengers` | S3 · A6 | F-03, F-05 | |
| T-02 | Choose seats (**Specialised**) | `/book/flight/[bookingId]/seats` | S3 wide · seat map | T-01 | |
| T-03 | Review and policies | `/book/[type]/[bookingId]/review` | S3 · A6 | F-03, F-05 | |
| T-04 | Payment and confirmation | `/pay/[type]/[bookingId]`, `…/done` | S3 · A6 | T-03 | |
| T-05 | Change flight | `/bookings/flight/[id]/change` | S3 · A6 | C-13 | |
| W-01 | Itinerary planner (**Specialised**) | `/trips/[id]/edit` | S5 · planner | F-03, F-04, F-05 | |
| W-02 | Story editor | `/stories/new`, `/stories/[id]/edit` | S5 · doc | F-03, F-04 | |
| M-01 | Overview (all roles) | `/manage` | S4 · analytics layout | M-02 | |
| M-02 | Analytics (**Specialised**) | `/manage/analytics` | S4 · analytics | F-03, F-04, F-05 | |
| M-03 | Accounts | `/manage/accounts` | S4 · A7 | F-03 | |
| M-04 | New moderator | `/manage/accounts/new` | S4 · A8 | F-03 | |
| M-05 | All bookings | `/manage/bookings` | S4 · A7 | F-03, F-05 | |
| M-06 | Providers | `/manage/providers`, `/manage/providers/new` | S4 · A7 + A8 | F-03 | |
| M-07 | Content reports | `/manage/reports` | S4 · A9 | F-03 | |
| M-08 | Audit logs | `/manage/audit-logs` | S4 · A7 | F-03 | |
| M-09 | Staff settings | `/manage/settings` | S4 · A2 | F-03 | |
| M-10 | Flights (airline) | `/manage/flights` | S4 · A7 | F-03 | |
| M-11 | Create or edit flight | `/manage/flights/new`, `/manage/flights/[id]` | S4 · A8 | F-03, F-04 | |
| M-12 | Flight manifest | `/manage/flights/[id]/bookings` | S4 · A7 | M-10 | |
| M-13 | Policies (airline and hotel) | `/manage/policies` | S4 · A2 | F-03 | |
| M-14 | Provider profile (airline and hotel) | `/manage/profile` | S4 · A2 | F-03, F-04 | |
| M-15 | Rooms and availability (**Specialised**) | `/manage/rooms` | S4 · availability calendar | F-03, F-04 | |
| M-16 | Create or edit room | `/manage/rooms/new`, `/manage/rooms/[id]` | S4 · A8 | M-15 | |
| M-17 | Reservations | `/manage/reservations` | S4 · A7 | F-03 | |
| M-18 | Reviews (hotel) | `/manage/reviews` | S4 · A9 | F-03 | |

### Backend gaps (all resolved)
Each gap now has an endpoint with e2e tests. If a page finds a new gap, stop and tell the lead. Don't let the AI invent an endpoint or a field.
- **G-1, resolved:** `GET /api/countries` returns `[{ code, name }]`. `GET /api/cities?countryCode=&q=&page=&limit=` returns `{ items: [{ id, name, countryCode }], page, limit, total }`. Frontend: `CountrySelect` and `CityPicker`.
- **G-2, resolved:** `GET /api/airlines/:id/flights?status=&page=&limit=` lists the airline's flights, newest departure first, as `FlightResponse` items. It's for the airline's own moderator or an admin. `status` filters by the status as shown, so a Scheduled flight past its departure counts as `DEPARTED`.
- **G-3, resolved:** `POST /api/auth/login` and `GET /api/auth/me` return `provider: { type: "HOTEL" | "AIRLINE", id } | null`. `GET /api/users/me` is unchanged.
- **G-4, resolved:** `GET /api/admin/providers?type=airline|hotel&status=ACTIVE|INACTIVE&q=&page=&limit=` returns `{ items: [{ id, type, name, isActive, createdAt }], … }` sorted by name. `type` matches the deactivate and reactivate paths.

---

## 5. Page specs

API paths are written without the `/api` prefix. Confirm request and response shapes in Swagger.

### A-01 · Sign in
- **Route:** `app/(auth)/sign-in/page.tsx` · AuthShell · `AuthCard` (A1)
- **Requirements:** ACC-04, ACC-05, ACC-10
- **API:** `POST /auth/login`, then `GET /auth/me`
- **Build:** email and password fields and a generic error for wrong credentials. Handle these error codes: `ACCOUNT_LOCKED` (show the time from `details.lockedUntil`), `ACCOUNT_SUSPENDED`, `PASSWORD_CHANGE_REQUIRED` (go to `/reset-password?mode=temporary`). On success go to `?next=`, else travelers go to `/` and staff to `/manage`. Links to register and forgot password.

### A-02 · Create account
- **Route:** `app/(auth)/register/page.tsx` · A1
- **Requirements:** ACC-01, ACC-02
- **API:** `POST /auth/register`
- **Build:** name, email, password with its rules shown up front (min 8 characters, a letter and a digit), and a required terms and privacy checkbox. Show field errors from `details`. On success go to `/verify-email` ("check your inbox").

### A-03 · Verify email
- **Route:** `app/(auth)/verify-email/page.tsx` · A1
- **Requirements:** ACC-02
- **API:** `POST /auth/verify-email` (with `?token=`), `POST /auth/verify-email/resend` (logged in; handle `VERIFICATION_RECENTLY_SENT` with `details.retryAfterSeconds`)
- **Build:** three states: with a token, verify and show success; without one, show "check your inbox" with a resend button; on `INVALID_VERIFICATION_TOKEN`, show the error with a resend button.

### A-04 · Forgot password
- **Route:** `app/(auth)/forgot-password/page.tsx` · A1
- **API:** `POST /auth/forgot-password`
- **Build:** email field. Always show the same neutral confirmation message the API returns.

### A-05 · Set a new password
- **Route:** `app/(auth)/reset-password/page.tsx` · A1
- **Requirements:** ACC-07, ACC-07a
- **API:** `POST /auth/reset-password`. With `token` (the emailed link) it resets the password and you must sign in afterwards. Without a token (after `PASSWORD_CHANGE_REQUIRED`) it uses the cookie and starts a session.
- **Build:** new password and confirm fields. Handle `INVALID_PASSWORD_RESET_TOKEN` (link to forgot password) and `UNAUTHENTICATED` (sign in again).

### C-02 · Flight search and results
- **Route:** `app/(consumer)/flights/page.tsx` · ConsumerShell · `SearchLayout` (A3)
- **Requirements:** FLT-11, FLT-12, FLT-15, GEN-05, GEN-06
- **API:** `GET /flights/search`, `GET /airports?q=`
- **Build:** an editable summary form: from and to (`AirportPicker`), dates, one-way or round trip, adults, children and infants (at least 1 adult, infants ≤ adults), optional cabin. Filters: min and max price. A round trip shows the outbound and return lists; picking one of each continues. Each result: `RouteLine`, local times, duration, cabin, price. Continue → C-03, or for a signed-in traveler → T-01 with the selection in the query string. All query state lives in the URL. ITN-26 opens this page prefilled.

### C-03 · Flight details
- **Route:** `app/(consumer)/flights/[id]/page.tsx` · A5 `DetailLayout`
- **Requirements:** FLT-17, GEN-06, ACC-10
- **API:** `GET /flights/:id`, `GET /airlines/:id/baggage-policy`, `GET /airlines/:id/cancellation-policy`
- **Build:** airline, flight number, airports, local departure and arrival, duration, cabins with price and seats left, baggage and cancellation policies. A sticky book card leads to T-01; a guest goes to sign in with `?next=`.

### C-04 · Hotel search and results
- **Route:** `app/(consumer)/hotels/page.tsx` · A3
- **Requirements:** HTL-11, HTL-12, ITN-25
- **API:** `GET /hotels/search`
- **Build:** city or country, check-in, check-out, guests, rooms. Price-per-night filter. Cards with photo, rating, price per night and total. URL query state. ITN-25 opens this page prefilled.
- **Depends on:** G-1 for a city picker (until then, free text if the API accepts it).

### C-05 · Hotel details
- **Route:** `app/(consumer)/hotels/[id]/page.tsx` · A5
- **Requirements:** HTL-02, HTL-15, HTL-24, GEN-09
- **API:** `GET /hotels/:id`, `GET /hotels/:id/rooms/available`, `GET /hotels/:id/reviews`, `POST /reports`, `POST /favourites`
- **Build:** photos, amenities, check-in and check-out times, cancellation policy. Free rooms for the searched dates (type, beds, occupancy, price per night, stay total), with multi-select and a sticky total. "Reserve" → `POST /hotel-bookings` (holds the rooms) → T-03. Rating summary and paginated reviews, newest first, each with a report action.

### C-06 · Public itineraries
- **Route:** `app/(consumer)/itineraries/page.tsx` · A3
- **Requirements:** ITN-21
- **API:** `GET /itineraries/public/search`
- **Build:** keyword; filters for duration (min and max days) and country or city. Cards: title, countries, days, author.

### C-07 · Public itinerary
- **Route:** `app/(consumer)/itineraries/[id]/page.tsx` · A5
- **Requirements:** ITN-21, GEN-09
- **API:** `GET /itineraries/public/:id`, `POST /itineraries/:id/clone`, `POST /reports`, `POST /favourites`
- **Build:** read-only city groups, days, activities and budget, using the day-group blocks from W-01 in read-only mode. Show the author. "Clone to my trips" (registered users; then go to the clone in W-01) and report.

### C-08 · Stories
- **Route:** `app/(consumer)/stories/page.tsx` · A3
- **Requirements:** BLG-02, BLG-09
- **API:** `GET /posts`, `GET /tags/:tag/posts`
- **Build:** keyword search (title, tags, author), tag filter chips, paginated post cards.

### C-09 · Story
- **Route:** `app/(consumer)/stories/[id]/page.tsx` · A5 (prose width)
- **Requirements:** BLG-05, BLG-06, BLG-07, GEN-09
- **API:** `GET /posts/:id`, `POST` and `DELETE /posts/:id/like`, `POST /posts/:id/comments`, `PATCH` and `DELETE /comments/:id`, `POST /reports`
- **Build:** title, author link, date, images, body, tags, linked itinerary card, like toggle with count. Comments in chronological order, max 500 characters with a counter; edit and delete your own (confirm). Report the post or a comment.

### C-10 · Author page
- **Route:** `app/(consumer)/authors/[id]/page.tsx` · A5
- **Requirements:** BLG-12
- **API:** `GET /authors/:id`
- **Build:** name, join date, published posts, public itineraries.

### C-11 · My trips
- **Route:** `app/(consumer)/trips/page.tsx` · `CollectionLayout` (A4) · signed in
- **Requirements:** ITN-01, ITN-03
- **API:** `GET /itineraries`, `POST /itineraries`, `DELETE /itineraries/:id`
- **Build:** cards (title, countries, start date, days, visibility), most recently updated first. A "New trip" dialog with title (max 100), countries and start date → open W-01. Delete with confirmation. Empty state with a create action.
- **Depends on:** G-1 for the country list.

### C-12 · My bookings
- **Route:** `app/(consumer)/bookings/page.tsx` · A4 · signed in
- **Requirements:** FLT-25, HTL-20
- **API:** `GET /flight-bookings?group=`, `GET /hotel-bookings?group=`
- **Build:** tabs Upcoming, Past and Cancelled, plus a type filter (all, flights, hotels). Upcoming opens with a "Next up" card for the soonest departure or check-in. Rows show reference, what, dates, total and status badge, and open C-13.

### C-13 · Booking details
- **Route:** `app/(consumer)/bookings/flight/[id]/page.tsx` and `…/hotel/[id]/page.tsx` · A5 · signed in
- **Requirements:** FLT-23, FLT-26, FLT-28, HTL-21, HTL-23, PAY-03, GEN-11
- **API (flight):** `GET /flight-bookings/:id`, `GET /flight-bookings/:id/e-ticket` (PDF download), `GET /flight-bookings/:id/cancellation`, then `POST /flight-bookings/:id/cancel` with `{ confirm: true, expectedRefundMinor }`. Links to change seats (T-02) and change flight (T-05).
- **API (hotel):** `GET /hotel-bookings/:id`, `GET` and `POST …/cancellation`, `…/cancel`, `POST /hotel-bookings/:id/review` (Completed only)
- **Shared:** `GET /refunds/:id`; `POST /itineraries/:id/bookings` (link to a trip)
- **Build:** status, reference, segments or rooms, passengers, total. The cancel dialog shows the exact refund and tier before confirming. Handle `REFUND_CHANGED` by showing the new quote. A Pending Payment booking shows "Continue to payment" (T-04).

### C-14 · My stories
- **Route:** `app/(consumer)/stories/mine/page.tsx` · A4 · signed in
- **Requirements:** BLG-03
- **API:** `GET /posts/mine`, `DELETE /posts/:id`
- **Build:** drafts and published posts with date, like count and comment count. Edit → W-02.

### C-15 · Saved
- **Route:** `app/(consumer)/favourites/page.tsx` · A4 · signed in
- **API:** `GET /favourites`, `DELETE /favourites/:targetType/:targetId`
- **Build:** filter by type. Remove is instant, with an Undo toast that re-adds via `POST /favourites`.

### C-16 · Notifications
- **Route:** `app/(consumer)/notifications/page.tsx` · `InboxLayout` single pane (A9) · signed in
- **Requirements:** GEN-01
- **API:** `GET /notifications`, `PATCH /notifications/:id/read`, `PATCH /notifications/read-all`
- **Build:** unread first-class, links to the related booking, mark one or all as read, paginated.

### C-17 · Account settings
- **Route:** `app/(consumer)/account/settings/page.tsx` · `SettingsLayout` (A2) · signed in
- **Requirements:** ACC-08, ACC-09, ACC-12
- **API:** `GET` and `PATCH /users/me`, `PATCH /auth/change-password`, `DELETE /users/me`
- **Build:** sections for Profile (name, E.164 phone, preferred currency; one Save), Password (current and new), and Deactivate account last (ConfirmDialog; explain it is blocked while bookings are upcoming).

### T-01 · Passengers and bags
- **Route:** `app/(checkout)/book/flight/passengers/page.tsx` (flight, cabin and passenger counts in the query) · TransactionShell · `StepLayout` FORM (A6)
- **Requirements:** FLT-19, FLT-12, FLT-08, FLT-21, FLT-22
- **API:** `POST /flight-bookings/summary` (validates and prices; reserves nothing), then `POST /flight-bookings` (holds seats, creates the Pending Payment booking, returns `id` and `holdExpiresAt`)
- **Build:** per passenger: full name, date of birth, passport or ID number, type checked against date of birth; extra bags within the airline limit. The persistent summary shows the price lines from `summary`. Continue → hold → T-02. Handle `INSUFFICIENT_INVENTORY` and `FLIGHT_NOT_BOOKABLE`. Stepper: Passengers · Seats · Review · Payment.

### T-02 · Choose seats (Specialised)
- **Route:** `app/(checkout)/book/flight/[bookingId]/seats/page.tsx`; the same component is reused at `app/(checkout)/bookings/flight/[id]/seats/page.tsx` for confirmed bookings · TransactionShell `wide`
- **Design:** `docs/frontend-designs/Seats.dc.html`
- **Requirements:** FLT-28
- **API:** `GET /flight-bookings/:id/seats`, `PATCH /flight-bookings/:id/seat` (`{ passengerId, direction, seat }`)
- **Build:** one tab per flight (outbound and return), with local times in the tab header. Passenger list on the left: pick a passenger, then a seat. Infants are listed with no seat. The seat map is generated from cabin class and capacity: rows of `ABCDEF` (economy and premium) or `ABCD` (business and first), and the last row may be partial. There is an aisle between C and D, and the map scrolls horizontally on phones. Taken seats are disabled and show ✕; your party's seats show the passenger's initials. Every seat has an `aria-label` such as "Seat 14A, window, free". Handle `SEAT_TAKEN` (refresh the map and toast), `HOLD_EXPIRED` (A10 expired state), and `CONFLICT` (retry). Hold timer in the shell status. A sticky bar holds the progress text, total, Back and "Continue to review". Seats are free and optional.

### T-03 · Review and policies
- **Route:** `app/(checkout)/book/[type]/[bookingId]/review/page.tsx` (`type` = `flight` or `hotel`) · A6 REVIEW
- **Requirements:** FLT-21, HTL-16, PAY-02
- **API:** `GET /flight-bookings/:id` or `GET /hotel-bookings/:id`, `GET /bookings/:type/:id/policies`, `POST /bookings/:type/:id/accept-policies` (`{ accepted: true }`)
- **Build:** review sections (flight or rooms, passengers or guests, total). Policies: cancellation tiers, baggage, check-in and check-out times. A required acceptance checkbox; payment is blocked until it's checked. Continue → T-04. Hold timer.

### T-04 · Payment and confirmation
- **Route:** `app/(checkout)/pay/[type]/[bookingId]/page.tsx` and `…/done/page.tsx` · A6 PAY and DONE
- **Requirements:** PAY-01, FLT-23, HTL-17, GEN-11
- **API:** `POST /payments` (`{ bookingType, bookingId }` → `clientSecret`, `publishableKey`), `POST /payments/:id/retry`, `GET /payments/:id`
- **Build:** Stripe Payment Element. **This needs `@stripe/stripe-js` and `@stripe/react-stripe-js`; agree it with the lead before adding.** The button shows the exact amount, and a hold countdown is shown. After the Stripe redirect, `done` polls `GET /payments/:id` until the booking is `CONFIRMED`, because the webhook is the source of truth. Then show the reference and links to the booking and e-ticket. Handle `HOLD_EXPIRED`, `PAYMENT_IN_PROGRESS`, `PAYMENT_PROVIDER_ERROR` and a failed attempt (retry).

### T-05 · Change flight
- **Route:** `app/(checkout)/bookings/flight/[id]/change/page.tsx` · A6
- **API:** `GET /flight-bookings/:id/change-flight`, `PATCH /flight-bookings/:id/change-flight`
- **Build:** choose the segment and new flight, show the old and new price and the difference, then confirm. If a payment is due, go to T-04.

### W-01 · Itinerary planner (Specialised)
- **Route:** `app/(workspace)/trips/[id]/edit/page.tsx` · WorkspaceShell
- **Design:** `docs/frontend-designs/Planner.dc.html`
- **Requirements:** ITN-01, ITN-05, ITN-07, ITN-08, ITN-09, ITN-10, ITN-12, ITN-14, ITN-16, ITN-18, ITN-20, ITN-25, ITN-26
- **API:** `GET` and `PATCH` and `DELETE /itineraries/:id`; days: `POST /itineraries/:id/days`, `PATCH` and `DELETE /itineraries/:id/days/:dayId`, `PATCH /itineraries/:id/days/reorder`; activities: `POST /itineraries/:id/days/:dayId/activities`, `PATCH` and `DELETE /activities/:id`, `POST` and `DELETE /activities/:id/images…`; budget: `POST /itineraries/:id/days/:dayId/budgets`, `PATCH` and `DELETE /budgets/:id`, `GET /itineraries/:id/budget-summary`; transport: `POST /itineraries/:id/transport-costs`, `PATCH` and `DELETE /transport-costs/:id`; bookings: `POST` and `DELETE /itineraries/:id/bookings…`; `GET /itineraries/:id/hotels`, `GET /itineraries/:id/flights`, `GET /itineraries/:id/pdf`
- **Build:**
  - The doc bar has back to My trips, the title, save status ("Saved · just now", "Saving…", "Couldn't save · Retry"), a Private/Public toggle (public shows an info banner), Export PDF and Preview.
  - Left column: an outline of days grouped by city, a click scrolls to the day, plus Add day. Days are reordered by drag with a keyboard alternative ("Move up" and "Move down" in the day menu).
  - Centre column: a card per city group with a header (city, date range, day count, subtotal), the linked hotel as a ticket stub, or "Find hotels · <dates>" (ITN-25 → C-04 prefilled). Intercity transport shows as a dashed connector between groups. Each day has its number, date, note, ordered activities (time, name, description, cost, images), budget-entry chips, and add-activity and add-budget-entry actions. Delete a day with confirmation.
  - Right column: tabs for Budget (total in the preferred currency, rate date, currency select, by category, by day; note that booking prices stay in EGP) and Bookings (linked bookings, link an existing one, "Flights to <first city>" for ITN-26 → C-02 prefilled).
  - On phones, the three columns stack (the shell's segments switch panels).
  - Export the day-group block as a read-only component for C-07.
- **Depends on:** G-1 (city picker).

### W-02 · Story editor
- **Route:** `app/(workspace)/stories/new/page.tsx` and `…/[id]/edit/page.tsx` · WorkspaceShell doc
- **Requirements:** BLG-01, BLG-04, BLG-08, BLG-10
- **API:** `POST /posts`, `GET /posts/mine/:id`, `PATCH /posts/:id`, `DELETE /posts/:id`, `POST` and `DELETE /posts/:id/images…`, `PATCH /posts/:id/itinerary`
- **Build:** title, body, up to 5 tags (max 30 characters each), up to 5 images, a linked itinerary picker. Save draft and Publish. Delete in the doc bar menu with confirmation.

### M-01 · Overview
- **Route:** `app/(manage)/manage/page.tsx` · ManagementShell · reuses the M-02 blocks
- **Build:** admin: the M-02 summary tiles for the last 30 days, open reports count and the newest bookings (`GET /admin/bookings`). Airline and hotel moderators: their own upcoming bookings and reservations (needs G-3). Keep it to existing endpoints.

### M-02 · Analytics (Specialised)
- **Route:** `app/(manage)/manage/analytics/page.tsx` · admin
- **Design:** `docs/frontend-designs/Analytics.dc.html`
- **API:** `GET /admin/analytics` (`from`, `to`, `type`, `status`, `providerId`, `page`)
- **Build:** filter bar (dates, provider type, status, provider); five tiles (revenue kept, bookings, paid, pending, cancelled) from `summary`. A stacked bar of paid, pending and cancelled that uses hatch and colour, not colour alone, with a text label. A provider table sorted by revenue with inline revenue bars, paginated. Revenue is "money kept" (total minus refunds). Don't add metrics the API doesn't return.

### M-03 · Accounts
- **Route:** `app/(manage)/manage/accounts/page.tsx` · `DataTableLayout` (A7) · admin
- **Requirements:** ACC-14, ACC-15, ACC-16, ACC-07a
- **API:** `GET /admin/accounts`, `PATCH /admin/accounts/:id/suspend`, `PATCH /admin/accounts/:id/reactivate`, `POST /admin/users/:id/reset-password`
- **Build:** search by name or email, role and status filters. A row opens a right-hand drawer with the details and actions (confirm each). Reset password shows the temporary password once. "New moderator" → M-04.

### M-04 · New moderator
- **Route:** `app/(manage)/manage/accounts/new/page.tsx` · `ManagementFormLayout` (A8)
- **Requirements:** ACC-13
- **API:** `POST /admin/moderators`
- **Build:** name, email, role (hotel or airline), linked provider picker (see G-4).

### M-05 · All bookings
- **Route:** `app/(manage)/manage/bookings/page.tsx` · A7 · admin, read only
- **Requirements:** ACC-17
- **API:** `GET /admin/bookings`; a row opens `GET /flight-bookings/:id` or `GET /hotel-bookings/:id` (admins may read any)
- **Build:** filters for type, status and date range; columns for reference, user, provider, dates, amount and status.

### M-06 · Providers
- **Route:** `app/(manage)/manage/providers/page.tsx` (A7) and `…/new/page.tsx` (A8) · admin
- **Requirements:** FLT-01, HTL-01, ACC-15
- **API:** `POST /airlines`, `POST /hotels`, `PATCH /admin/providers/:type/:id/deactivate`, `PATCH /admin/providers/:type/:id/reactivate`; list per G-4
- **Build:** table with type and status; deactivate or reactivate with a confirmation that explains the effect. The create form switches its fields by type.

### M-07 · Content reports
- **Route:** `app/(manage)/manage/reports/page.tsx` · `InboxLayout` (A9) · admin
- **Requirements:** GEN-09, GEN-10
- **API:** `GET /admin/reports`, `PATCH /admin/reports/:id`, `PATCH /admin/content/:type/:id/hide`, `DELETE /admin/content/:type/:id`
- **Build:** master-detail. The decision bar has Dismiss · Hide · Delete (confirm delete). The next item opens after a decision. J/K navigation.

### M-08 · Audit logs
- **Route:** `app/(manage)/manage/audit-logs/page.tsx` · A7 · admin
- **Requirements:** GEN-07
- **API:** `GET /admin/audit-logs`
- **Build:** filters from the query DTO; columns for actor, action, target and time.

### M-09 · Staff settings
- **Route:** `app/(manage)/manage/settings/page.tsx` · A2
- **API:** as C-17 (`/users/me`, `/auth/change-password`), without deactivation.

### M-10 · Flights (airline)
- **Route:** `app/(manage)/manage/flights/page.tsx` · A7 · airline moderator
- **Requirements:** FLT-03, FLT-30
- **API:** needs G-2
- **Build:** columns for number, route, local departure, status badge and seats left per cabin. The row opens M-11; a "Bookings" action opens M-12.
- **Order:** an operations view. Scheduled is the default tab, soonest departure first (the API orders `status=SCHEDULED` that way); Departed, Cancelled and All are newest departure first.

### M-11 · Create or edit flight
- **Route:** `app/(manage)/manage/flights/new/page.tsx` and `…/[id]/page.tsx` · A8
- **Requirements:** FLT-03, FLT-04, FLT-05, FLT-06
- **API:** `POST /flights`, `GET` and `PATCH /flights/:id`, `POST /flights/:id/cabins`, `PATCH /flights/:id/cabins/:cabinId`, `POST /flights/:id/cancel`
- **Build:** a form for number, airports and local times, and a cabins section (class from the fixed set, price, seats). Only Scheduled flights are editable. Cancel flight sits in the danger zone with confirmation.

### M-12 · Flight manifest
- **Route:** `app/(manage)/manage/flights/[id]/bookings/page.tsx` · A7
- **Requirements:** FLT-29
- **API:** `GET /flights/:id/bookings`, `GET /flights/:id/passengers/export` (CSV download)
- **Build:** seats remaining per cabin at the top; bookings table (reference, passengers, cabin, seats, status).

### M-13 · Policies
- **Route:** `app/(manage)/manage/policies/page.tsx` · A2 · content by role
- **Requirements:** FLT-08, FLT-09, HTL-09, HTL-10
- **API (airline):** `GET` and `PUT /airlines/:id/baggage-policy`, `GET` and `PUT /airlines/:id/cancellation-policy`
- **API (hotel):** `PUT /hotels/:id/policies` (read via `GET /hotels/:id`)
- **Build:** a tier editor (days-before threshold, refund %, unique thresholds) with inline validation. Airline: extra bag price and max bags. Hotel: check-in and check-out times.

### M-14 · Provider profile
- **Route:** `app/(manage)/manage/profile/page.tsx` · A2 · content by role
- **Requirements:** FLT-01, HTL-01, GEN-08
- **API:** `GET` and `PATCH /airlines/:id` or `GET` and `PATCH /hotels/:id`
- **Build:** airline (name, code, logo) or hotel (name, address, city, amenities, photos via `ImageUploader`).

### M-15 · Rooms and availability (Specialised)
- **Route:** `app/(manage)/manage/rooms/page.tsx` · hotel moderator
- **Design:** `docs/frontend-designs/RoomCalendar.dc.html`
- **Requirements:** HTL-04, HTL-06, HTL-08
- **API:** `GET /hotels/:id/availability?startDate&endDate&roomType&page` (`roomTypes` lists the hotel's active room types for the filter; rooms × nights with `status` AVAILABLE, BOOKED with `reservationReference` (null while pending), or BLOCKED with `blockedReason`; nights with no availability are omitted), `POST` and `PATCH /hotels/:id/rooms/:roomId/availability`, `DELETE /hotels/:id/rooms/:roomId`
- **Build:** tabs for Calendar and Room list. A date-range control with previous and next two weeks, and a room-type filter. The grid has a sticky room column and one column per night, with weekends tinted. Booked runs show the reference on their first night and link to the reservation. Held (pending payment) runs are amber-striped, blocked runs are hatched with the reason, and nights with no availability are dashed. There is a legend, and every cell has a text `aria-label`. Select free nights, then "Block dates" in a dialog; show the API's overlap error inline. 10 rooms per page. "Add room" → M-16. The grid scrolls horizontally on small screens.

### M-16 · Create or edit room
- **Route:** `app/(manage)/manage/rooms/new/page.tsx` and `…/[id]/page.tsx` · A8
- **Requirements:** HTL-03, HTL-04, HTL-05, HTL-06
- **API:** `POST /hotels/:id/rooms` (multipart with optional `photos`, GEN-08), `PATCH /hotels/:id/rooms/:roomId`, availability endpoints as M-15, `DELETE /hotels/:id/rooms/:roomId`
- **Build:** a form for number or name (unique), type, beds, occupancy, price, photos (create only), and bookable date ranges (non-overlapping). The danger zone has deactivate, and delete (only if the room has never been reserved).

### M-17 · Reservations
- **Route:** `app/(manage)/manage/reservations/page.tsx` · A7 · hotel moderator
- **Requirements:** HTL-22
- **API:** `GET /hotels/:id/reservations` (`?reference=` finds one reservation; M-15 links booked nights to it)
- **Build:** guest, dates, rooms, status; filters from the query DTO.

### M-18 · Reviews
- **Route:** `app/(manage)/manage/reviews/page.tsx` · A9 · hotel moderator
- **Requirements:** HTL-24
- **API:** `GET /hotels/:id/reviews`, `POST /reviews/:id/reply`
- **Build:** unanswered first; the detail pane has the review and a reply box.
