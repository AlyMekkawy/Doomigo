# Doomigo — MongoDB Schema Contract (v1)

> **Rule for agents:** implement exactly what is written here. Do not add collections or fields that are not listed. Items marked **[VERIFY-n]** are defaults chosen because the workbook was not available. Implement the default, add a `// TODO(VERIFY-n)` comment at that spot, and put every such constant in `src/config/business.constants.ts` so it can be changed in one place.

## 0. Global conventions

### 0.1 Mongoose
- Every top-level schema: `@Schema({ timestamps: true, collection: '<name>' })`. Exceptions: `audit_logs` and `stripe_events`, where `timestamps` is `{ createdAt: true, updatedAt: false }`.
- References: `Types.ObjectId` with `ref: '<ModelName>'`.
- Embedded subdocuments that are addressed by id in an API route keep `_id`. Pure snapshot subdocs use `{ _id: false }`.
- `toJSON` transform removes `__v` and `passwordHash`. `passwordHash` also has `select: false`.
- Enums are TypeScript string enums. Their values are `UPPER_SNAKE_CASE`.
- Validate on both sides: DTO (`class-validator`) **and** schema. Never trust the client for amounts, ownership, status, or role.

### 0.2 Value types
| Kind                | Representation                                       | Validation                                             |                   |
| ------------------- | ---------------------------------------------------- | ------------------------------------------------------ | ----------------- |
| Money               | `amountMinor: number` (integer) + `currency: string` | `Number.isInteger`, `>= 0`; currency `^[A-Z]{3}$`      |                   |
| Instant             | `Date` (UTC)                                         | —                                                      |                   |
| Calendar date       | `string` `YYYY-MM-DD`                                | regex + real-date check                                |                   |
| Local time          | `string` `HH:mm`                                     | regex `^([01]\d                                        | 2[0-3]):[0-5]\d$` |
| Time zone           | IATA string, e.g. `Africa/Cairo`                     | must be valid per `Intl.supportedValuesOf('timeZone')` |                   |
| Official dataset id | `string`                                             | preserved verbatim from the dataset                    |                   |

### 0.3 Booking currency
- All flight and hotel inventory prices are stored in **one platform booking currency**, `BOOKING_CURRENCY` (env, default `EGP`). **[VERIFY-1]**
- The service rejects any inventory price in a different currency.
- Itinerary budgets may use any currency; they are converted when displayed (§8).
- Minor-unit exponent: use a lookup `CURRENCY_EXPONENT` (default 2; JPY = 0; KWD/BHD/OMR/JOD/TND = 3). This matters for Stripe amounts and display.

### 0.4 Shared embedded subschemas

**`Image`** (keeps `_id`, because routes delete images by `:imageId`)
| Field | Type | Req | Notes |
|---|---|---|---|
| `_id` | ObjectId | ✓ | |
| `url` | string | ✓ | public URL |
| `storageKey` | string | ✓ | key used by `StorageService` to delete the file |
| `mimeType` | enum `image/jpeg \| image/png` | ✓ | |
| `sizeBytes` | number | ✓ | `<= MAX_IMAGE_BYTES` (5 MB, GEN-08) |
| `uploadedAt` | Date | ✓ | |

Image files are **never** stored in MongoDB. They go through `StorageService` (local disk or a cloud bucket). Upload validation: MIME sniffing on the actual bytes (not the extension) plus a size check (GEN-08). Posts, activities, hotels and rooms may each have at most `MAX_IMAGES_PER_ENTITY` images; airline logos are limited to 1 image.

**`Moderation`** (`_id: false`), used on BlogPost, Comment, Review
| Field | Type | Default |
|---|---|---|
| `isHidden` | boolean | `false` |
| `hiddenAt` | Date \| null | null |
| `hiddenBy` | ObjectId(User) \| null | null |
| `reason` | string \| null | null |

Every **public** read query must include `'moderation.isHidden': false`. The owner and admins can still see hidden items (GEN-10: "visible only to its author and admins"): the detail pages take an optional session (`OptionalJwtAuthGuard`: no session, or an expired, revoked or forged one, reads as a guest, never a 401) and, for the author or an admin, include the hidden item flagged `isHidden: true`: `GET /api/posts/:id` (a hidden post; on any post, admins see every hidden comment and a signed-in reader their own), `GET /api/itineraries/public/:id` (a hidden itinerary, owner and admins), and the reviews of `GET /api/hotels/:id` and `GET /api/hotels/:id/reviews` (admins every hidden review, a reviewer their own). Rule in `common/moderation/hidden-visibility.ts` (`seesHidden`, `hiddenItemsFilter`; guests keep the plain filter). Lists, search, tag and author pages, and every write (comment, like, clone, report) still treat hidden content as absent for everyone; counts and ratings (`commentCount`, `avgRating`, `reviewCount`) count visible content only.

**`CancellationPolicy`** (`_id: false`) **[VERIFY-3: shape and rules]**
| Field | Type | Req | Notes |
|---|---|---|---|
| `version` | number | ✓ | starts at 1, `+1` on every PUT |
| `updatedAt` | Date | ✓ | |
| `refundable` | boolean | ✓ | if false, the refund is always 0 |
| `tiers` | `[{ minHoursBefore: number, refundPercent: number(0–100), flatFeeMinor: number }]` | ✓ | may be empty; sorted descending by `minHoursBefore` |
| `description` | string | | human-readable text shown before payment |

Refund rule:
1. `h` = hours between "now" and departure (flights) or check-in (hotels: `checkInDate` + `checkInTime` in `hotel.timeZone`).
2. Pick the tier with the largest `minHoursBefore <= h`. If there is none, refund = 0.
3. `refund = max(0, floor(paidMinor * refundPercent / 100) - flatFeeMinor)`.

**`BaggagePolicy`** (`_id: false`): the FLT-08 extra-bag policy
| Field | Type | Req |
|---|---|---|
| `version` | int ≥ 1 | ✓ |
| `updatedAt` | Date | ✓ |
| `extraBag` | `{ priceMinor: int > 0, maxExtraBagsPerPassenger: int ≥ 0 }` | ✓ |

FLT-08: "Each extra bag has the same maximum weight as the cabin's free baggage allowance", so there is no weight here: an extra bag's limit is the cabin's `maxWeightKgPerBag` (FLT-04). The free allowance itself is per cabin (`freeBagCount`, `maxWeightKgPerBag`), not part of this policy.

### 0.5 Business constants (`business.constants.ts`)
| Constant | Default | Tag |
|---|---|---|
| `FLIGHT_HOLD_MINUTES` | 10 | FLT-22 |
| `HOTEL_HOLD_MINUTES` | 10 | HTL-18 ("for 10 minutes"; VERIFY-5 resolved) |
| `MAX_ROOMS_PER_RESERVATION` | 9 | input bound for HTL-11 `rooms` and HTL-16 rooms per reservation |
| `MAX_GUESTS_PER_SEARCH` | 36 | input bound for HTL-11 `guests` |
| `MAX_CHILD_AGE` | 17 | HTL-16: "children (ages 0-17)" |
| `MAX_FAILED_LOGINS` | 5 | ACC-06 (VERIFY-6 resolved) |
| `LOCKOUT_MINUTES` | 15 | ACC-06 (VERIFY-6 resolved) |
| `ACCESS_TOKEN_TTL_MINUTES` | 15 | VERIFY-7 resolved |
| `SESSION_IDLE_MINUTES` | 30 | session expires after 30 min without an authenticated request (VERIFY-7 resolved) |
| `PASSWORD_RULE` | min 8, at least one letter and one digit | ACC-01 (VERIFY-8 resolved) |
| `MAX_PASSENGERS_PER_BOOKING` | 9 | [VERIFY-9] |
| `INFANTS_OCCUPY_SEAT` | `false` | FLT-12(b): "infants ... occupy no seat" (search and booking both use it) |
| `CABIN_SEAT_LETTERS` | `{ FIRST: 'ABCD', BUSINESS: 'ABCD', PREMIUM_ECONOMY: 'ABCDEF', ECONOMY: 'ABCDEF' }` | FLT-28 seat map (§5.8); fixed before go-live, since changing it re-labels chosen seats |
| `MAX_AVAILABILITY_RANGE_DAYS` | 366 | |
| `MAX_ITINERARY_DAYS` | 60 | ITN-05 (VERIFY-11 resolved) |
| `MAX_ACTIVITIES_PER_DAY` | 30 | |
| `MAX_BUDGET_ENTRIES_PER_DAY` | 30 | ITN-14 |
| `MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH` | 500 | ITN-14 |
| `MAX_IMAGES_PER_ENTITY` | 5 | GEN-08 (VERIFY-2 resolved) |
| `MAX_TAGS_PER_POST` | 5 | BLG-08; distinct tags, each ≤ `MAX_TAG_LENGTH` (30 chars) |
| `FX_FETCH_CRON` | daily, 00:05 UTC | ITN-18: "fetched once per day" |
| `FX_BASE_CURRENCY` | `USD` | ITN-18: every rate is stored relative to it; other pairs are cross rates |
| `FX_REFRESH_AFTER_HOURS` | 24 | ITN-18: older cached rates are fetched again on the next request (a daily run was missed) |
| `FX_RETRY_MINUTES` | 60 | ITN-18: after a failed fetch, no new attempt before this |
| `FX_STALE_AFTER_HOURS` | 36 | ITN-18: older cached rates are still used but flagged `stale` |
| `MAX_LINKED_BOOKINGS` | 30 | ITN-27: bookings linked to one itinerary |
| `HOLD_SWEEP_CRON` | every minute | |
| `COMPLETION_SWEEP_CRON` | every 15 minutes | GEN-11: Confirmed bookings whose trip or stay has ended become Completed |
| `DEFAULT_CHECK_OUT_TIME` | `12:00` (UTC) | GEN-11: check-out time for a reservation with no policy snapshot |
| `STATUS_HISTORY_MAX` | 20 | |
| `EMAIL_VERIFICATION_TTL_HOURS` | 24 | ACC-02 [VERIFY-24] |
| `EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS` | 60 | ACC-02 [VERIFY-24] |

---

## 1. Module → collection ownership (28 collections)

| Module | Collections owned | Notes |
|---|---|---|
| `auth` | `auth_sessions` | uses `UsersService` for accounts; owns sessions and refresh tokens (§2.1a) |
| `users` | `users` | |
| `administration` | `content_reports`, `audit_logs` | `AuditService` is exported for every module |
| `notifications` | `notifications` | `NotificationsService` is exported |
| `reference-data` | `countries`, `cities`, `airports`, `attractions` | seeded, read-only through the API; `GET /api/airports` is served here |
| `flights` | `airlines`, `flights` | cabin inventory is **embedded** in `flights` |
| `flight-bookings` | `flight_bookings`, `flight_seat_assignments`, `flight_booking_changes` | FLT-22: the seat hold is the Pending Payment booking itself (`holdExpiresAt`); there is no separate holds collection. FLT-28: `flight_seat_assignments` records which seat label a passenger chose (§5.8); the seat *count* stays in the flight's cabin counters. FLT-27: `flight_booking_changes` records each change of a booked flight; a change waiting for its fare difference holds the new seats itself (§5.9) |
| `hotels` | `hotels`, `rooms`, `room_availabilities` | |
| `hotel-bookings` | `hotel_bookings`, `reviews` | |
| `payments` | `payments`, `refunds`, `stripe_events` | |
| `itineraries` | `itineraries` | ITN-27 reads linked bookings through `FlightBookingsService` / `HotelBookingsService`; ITN-18 converts through `FxService` |
| `fx` | `exchange_rates` | ITN-18: `FxService` (daily fetch, database cache, conversion); imports no feature module (§8.2) |
| `blog` | `blog_posts`, `comments`, `likes` | |
| `favourites` | `favourites` | BON-02 (bonus); approved new module; reads hotels and public itineraries through `HotelsService` and `PublicItinerariesService` |

Only the owning module's service writes to a collection. Other modules call that service; they do **not** inject another module's model.

**Not collections, by decision:** Tag (inline strings), Admin/Moderator (they are User roles), FlightCabinInventory (embedded in Flight), AirlinePolicy/HotelPolicy (embedded current-policy subdocs).

---

## 2. Identity, administration, notifications

### 2.1 `users` — model `User`
| Field | Type | Req | Default | Constraints / notes |
|---|---|---|---|---|
| `name` | string | ✓ | | 1–100 chars, trimmed |
| `email` | string | ✓ | | lowercased + trimmed before save; unique |
| `passwordHash` | string | ✓ | | bcrypt/argon2; `select: false` |
| `role` | enum `Role` | ✓ | `TRAVELER` | `TRAVELER \| ADMIN \| AIRLINE_MODERATOR \| HOTEL_MODERATOR` |
| `status` | enum `AccountStatus` | ✓ | `ACTIVE` | `ACTIVE \| SUSPENDED \| DEACTIVATED` |
| `moderatorAssignment` | subdoc \| null | | null | see below |
| `profile` | `{ phone?: string, country?: ObjectId(Country), bio?: string }` | | `{}` | **[VERIFY-12]** align with ACC-09 |
| `preferences` | `{ displayCurrency?: string }` | | `{}` | ISO 4217 |
| `termsConsent` | `{ acceptedAt: Date, revokedAt: Date \| null }` \| null | | null | ACC-01; set at registration; null only for seeded accounts |
| `emailVerifiedAt` | Date | null | | null | ACC-02; set when the emailed link is used. Booking requires it. Missing (accounts created before ACC-02) counts as unverified |
| `emailVerification` | `{ tokenHash, expiresAt, sentAt }` | null | | null | ACC-02; the pending link. Only the SHA-256 hash of the token is stored; `select: false` |
| `passwordReset` | `{ tokenHash, expiresAt, sentAt }` \| null | | null | ACC-07; the pending forgotten-password link. Only the SHA-256 hash of the token is stored; `select: false`. Overwritten by a newer request; cleared when used and by every password change (ACC-07a, ACC-08) |
| `failedLoginAttempts` | number | ✓ | 0 | |
| `lockedUntil` | Date \| null | | null | lockout is separate from `status` |
| `tokenVersion` | number | ✓ | 0 | incremented on password change, admin reset (ACC-07a), reset by email link (ACC-07), suspension; **not** on logout (per-device sessions) |
| `passwordChangedAt` | Date \| null | | null | |
| `mustChangePassword` | boolean | ✓ | false | set true by an admin reset (ACC-07a); cleared by `POST /api/auth/reset-password` and by `POST /api/auth/password-reset` (ACC-07) |
| `lastLoginAt` | Date \| null | | null | |
| `deactivatedAt` | Date \| null | | null | |

**`ModeratorAssignment`** (`_id: false`): `{ providerType: 'AIRLINE' | 'HOTEL', providerId: ObjectId, assignedAt: Date, assignedBy: ObjectId(User) }`

**Invariants**
- `role ∈ {AIRLINE_MODERATOR, HOTEL_MODERATOR}` ⇔ `moderatorAssignment != null` (pre-validate hook).
- `AIRLINE_MODERATOR` ⇒ `providerType = AIRLINE`, and `providerId` must exist in `airlines`. Same for hotels.
- One moderator manages exactly one provider. A provider **may** have several moderators (do not add a unique index).
- `ADMIN` accounts are created only by the seed script (env `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD`). Registration DTOs never accept `role`.
- Revoking terms consent sets `termsConsent.revokedAt` and soft-deletes the account (`DEACTIVATED`, as below). **Not implemented yet** (no route revokes consent).
- `DEACTIVATED` (ACC-12) is a soft delete. Set `deactivatedAt`, increment `tokenVersion`, and keep the email reserved. **[VERIFY-13]**: whether the email can be reused.

**`DELETE /api/users/me`** (ACC-12 "deactivate their own account after confirmation"), `JwtAuthGuard`, `RolesGuard`: travelers and hotel / airline moderators; an admin → 403 (admins come from the seed, ACC-18); no session → 401. Body `{ password }`: the current password, checked exactly as ACC-08 (`AuthService.verifyCurrentPassword`, shared with change-password): wrong → 400 `VALIDATION_FAILED` on `password`, counted toward the ACC-05 lockout (locked → 423 `ACCOUNT_LOCKED`, every session ended). Then one transaction (`AuthService.deactivateOwnAccount`):
1. "Deactivation is blocked while the user has upcoming Confirmed bookings": each booking module counts them through the `AccountDeactivationHandler` it registers with `UsersService` (`registerDeactivationHandler`; `users` / `auth` never import the booking modules, the same callback pattern as `PaymentsService.registerBookingHandler`). Upcoming = the lists' Upcoming groups: a `CONFIRMED` flight booking with a flight still to depart (FLT-25), a `CONFIRMED` hotel reservation with check-out today or later in its hotel's zone, a stay in progress included (HTL-20). Any → 409 `ACCOUNT_HAS_UPCOMING_BOOKINGS`, `details: { flightBookings, hotelReservations }`, nothing changed. Completed, Cancelled, Expired and finished-but-not-swept bookings never block.
2. A payment still in progress is cancelled: every `PENDING_PAYMENT` booking of the user (inside its hold or not) → `EXPIRED`, its seats / rooms released (the same conditional expiry as the hold sweep). A confirmation racing this writes the same booking, so the two are serialized: if it commits first, step 1 (retried) sees a Confirmed booking → 409; otherwise the payment is `NOT_CONFIRMABLE` and refunded in full (§7.4 step 6).
3. `UsersService.deactivateOwnAccount`: conditional on `{ status: ACTIVE, role ≠ ADMIN }`, sets `DEACTIVATED`, `deactivatedAt`, `passwordReset: null` and increments `tokenVersion` (every access token stops working at once). No match (another request changed the account first) → 401.

After the commit: the expired bookings' PaymentIntents are cancelled (`PaymentsService.onBookingExpired`; best effort, a failure is logged), every session is revoked, and the response clears the auth cookies → 204. Login then answers as for an unknown account. Bookings, payments, refunds, reviews and comments are kept; posts and public itineraries are hidden and comments / reviews show "Deleted user" through the existing public reads (§11). There is no reactivation.

**Auth contract**
- Two httpOnly, `Secure` cookies:
  - `access_token`: JWT with claims `{ sub, role, tv, sid }`, `SameSite=Lax`, `Path=/`, lifetime `ACCESS_TOKEN_TTL_MINUTES`.
  - `refresh_token`: opaque random token, `SameSite=Strict`, `Path=/`, Max-Age `SESSION_IDLE_MINUTES`. Only its SHA-256 hash is stored, in `auth_sessions`. It is **not rotated**: it stays fixed for the session's life and dies on logout, idle expiry or a `tokenVersion` bump.
- The guard loads the user on every request and rejects the token unless `status === ACTIVE` and `tv === tokenVersion`. It then atomically checks that session `sid` is live and slides its `expiresAt` to now + `SESSION_IDLE_MINUTES`. 30 minutes without an authenticated request expires the session: 401 `SESSION_EXPIRED`, a new login is required.
- **Silent refresh** (no separate endpoint): when the access JWT is missing or expired and a `refresh_token` cookie is present, the guard finds the live session by token hash (sliding it), checks the user (ACTIVE, `tokenVersion` equals the session's), signs a new access JWT and re-sets both cookies on the same response. A forged or malformed access JWT never falls back to the refresh cookie. Parallel requests are safe because the refresh token is not rotated.
- 401 codes: `UNAUTHENTICATED` (no or invalid token), `SESSION_EXPIRED` (log in again; cookies are cleared).
- **Change password (ACC-08)**, `PATCH /api/auth/change-password { currentPassword, newPassword }`, any logged-in user:
  - Account locked (`lockedUntil > now`) → 423 without checking the password.
  - Wrong `currentPassword` → counts as a failed login on the **same** ACC-06 counter as login. Below the limit: 400 `details.currentPassword`. On the `MAX_FAILED_LOGINS`-th consecutive failure: the account is locked, every session is revoked, cookies are cleared, 423.
  - `newPassword` must meet `PASSWORD_RULE` and differ from the current password (400 `details.newPassword`).
  - Success: one conditional update on `{ _id, tokenVersion, status: ACTIVE }` sets the hash and `passwordChangedAt`, resets `failedLoginAttempts` and increments `tokenVersion`. The **current** session is moved to the new `tokenVersion` and gets a new access cookie; every **other** session is revoked. 204.
- **Admin password reset (ACC-07a)**, `POST /api/admin/users/:id/reset-password`, ADMIN only:
  - Targets TRAVELER and moderators only (an ADMIN target → 403; unknown, malformed or DEACTIVATED → 404).
  - One conditional update: new hash of a server-generated temporary password (`TEMP_PASSWORD_LENGTH`, meets `PASSWORD_RULE`), `mustChangePassword = true`, lockout cleared, `tokenVersion` incremented. Then every session of the user is revoked.
  - Response 200 `{ userId, temporaryPassword, mustChangePassword }` with `Cache-Control: no-store`. AuditLog `ADMIN_PASSWORD_RESET` with `metadata.targetRole`; the password is never logged or audited.
- **Login with `mustChangePassword = true`** (correct credentials, ACTIVE): no session. 403 `PASSWORD_CHANGE_REQUIRED` and a `password_change_token` cookie: a JWT `{ sub, tv }` with `aud: 'password-change'`, `PASSWORD_CHANGE_TOKEN_TTL_MINUTES` (10), httpOnly, Secure, SameSite=Strict, `Path=/api/auth/reset-password`.
- **`POST /api/auth/reset-password { newPassword }`**: verifies the change token (audience, expiry, `tv === tokenVersion`, `mustChangePassword`). `newPassword` must meet `PASSWORD_RULE` and differ from the temporary password. One conditional update on `{ _id, tokenVersion: tv, mustChangePassword: true }` sets the hash, clears the flag, sets `passwordChangedAt` and increments `tokenVersion`, so each change token works once. It then starts a normal session and clears the change cookie.
- Login: if `lockedUntil > now`, return 423. A wrong password increments `failedLoginAttempts`; when it reaches `MAX_FAILED_LOGINS`, set `lockedUntil` and reset the counter. On success, reset the counter and set `lastLoginAt`.
- Logout (`POST /api/auth/logout`, 204, idempotent): revoke the **current** session and clear both cookies. Other devices stay logged in; `tokenVersion` is **not** incremented. `tokenVersion` still logs out every device on password change, admin reset and suspension.
- Ownership guard for moderators: the resource's provider id must equal `moderatorAssignment.providerId`.

**Access rules (ACC-11)**: bookings and private itineraries belong to their owner. Enforced per service (there is no shared guard); `test/access-control.e2e-spec.ts` pins the matrix.
- **Owner resources** (flight and hotel bookings, payments, booking policies, seats, e-tickets, cancellation quotes and cancellations, itineraries with their days, activities, transport costs and PDF, notifications): the query itself filters on the owner (`{ _id, userId }` / `{ _id, ownerUserId }`). Another user, an unknown id and a malformed id all get the same 404 body, decided before any side effect (e.g. hold expiry). A private itinerary is also 404 on `GET /api/itineraries/public/:id`.
- **Wrong role → 403** (`RolesGuard`): every booking and payment route is for travelers, except the two admin exceptions below.
- **Moderators** see bookings only through their provider's lists: HTL-22 `GET /api/hotels/:id/reservations` and FLT-29 `GET /api/flights/:id/bookings`. Another provider → 403 `FORBIDDEN`; their own deactivated provider → 404.
- **Admins** may view all bookings: the ACC-17 list (`GET /api/admin/bookings`) and, read only, any booking's details (`GET /api/flight-bookings/:id`, `GET /api/hotel-bookings/:id`: the owner's view). Every other booking route (e-ticket, seats, cancellation, policies, payments) stays the traveler's: 403. Admins never read or act on a private itinerary: the owner routes give them the same 404 as anyone, and GEN-10 moderation applies to public itineraries only (§2.2).
- **`/api/users/me`** always acts on the session user; there is no route that takes another user's id outside `/api/admin/...`.
- **`GET /api/users/me`** (ACC-11, ACC-09; Project Description §8.1): the session user's own profile `{ id, name, email, role, phone, displayCurrency }` (unset → null), the same view `PATCH /api/users/me` returns. `JwtAuthGuard` only: any role. An account that is gone or no longer ACTIVE → 401 (`UsersService.findProfile` filters on ACTIVE; the guard already rejects such sessions). `GET /api/auth/me` stays the short session check (ACC-19).

**Email verification (ACC-02)**
- Registration stores the first link with the new account and emails `<APP_URL>/verify-email?token=<token>`: 32 random bytes, base64url, valid `EMAIL_VERIFICATION_TTL_HOURS`. A mail failure is logged and does not undo the registration; the user can resend.
- Mail goes through `MailService` (`common/mail`, nodemailer over SMTP: env `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM`; `SMTP_HOST` is required in production). Without `SMTP_HOST`: in development the mail goes to an Ethereal test inbox created on the first send, and each mail's preview link is written to the server log (GEN-01-b); if Ethereal cannot be reached, and always in tests, the mail is only written to the server log. E2E tests never send mail.
- **`POST /api/auth/verify-email { token }`** and **`GET /api/auth/verify-email?token=`** (the Project Description §8.1 route), public, 204: one operation (the same `VerifyEmailDto` rules, from the body or the query string, and the same `EmailVerificationService.verify`). The emailed link opens the frontend page, never the API, which then calls either route; so a mail scanner that prefetches the link cannot use the token up. One conditional update on `{ emailVerification.tokenHash, emailVerification.expiresAt > now, emailVerifiedAt: null, status: ACTIVE }` sets `emailVerifiedAt` and clears `emailVerification`, so each link works once. Unknown, expired, replaced or used → 400 `INVALID_VERIFICATION_TOKEN`; malformed → 400 `VALIDATION_FAILED` on `details.token`.
- **`POST /api/auth/verify-email/resend`**, 204. Signed out, send `{ email }`: always 204, so it never reveals whether an account exists (registering does not sign in). For a logged-in user: Issues a new link, which makes the previous one invalid. Already verified → 409 `EMAIL_ALREADY_VERIFIED`. Within `EMAIL_VERIFICATION_RESEND_COOLDOWN_SECONDS` of the last link → 429 `VERIFICATION_RECENTLY_SENT` with `details.retryAfterSeconds`. The cooldown is part of the conditional update, so parallel requests send at most one mail.
- `GET /api/auth/me`, login, reset-password and register responses include `emailVerified: boolean`. `JwtAuthGuard` loads it on every request, so a verification takes effect without a new login.
- **Booking is blocked until verified:** every endpoint that creates a flight hold, a flight booking, a hotel reservation or a payment uses `@UseGuards(JwtAuthGuard, RolesGuard, EmailVerifiedGuard)` → 403 `EMAIL_NOT_VERIFIED`.
- Seeded accounts (admin, demo traveler, moderators) are created verified, and re-seeding marks them verified if they were seeded before ACC-02.

**Forgotten password (ACC-07)**
- **`POST /api/auth/forgot-password { email }`**, public, always 202 `{ message }`. The body is the same whether the email is registered, unknown, `SUSPENDED` or `DEACTIVATED`. Only a malformed email gets 400 `VALIDATION_FAILED` (`details.email`). For an ACTIVE account it stores a new `passwordReset` (32 random bytes, base64url, valid `PASSWORD_RESET_TOKEN_TTL_MINUTES` = 30), which replaces any earlier link, and emails `<APP_URL>/reset-password?token=<token>`. The mail is not awaited and a failure is only logged, so neither the response nor its timing depends on SMTP.
- **`POST /api/auth/password-reset { token, newPassword }`**, public, 200 `{ message }`.
  - `newPassword` must meet `PASSWORD_RULE` (400 `details.newPassword`; the link stays usable).
  - One conditional update on `{ passwordReset.tokenHash, passwordReset.expiresAt > now, status: ACTIVE }`:
    - sets the hash and `passwordChangedAt`;
    - clears `passwordReset`, `mustChangePassword` and the lockout (`failedLoginAttempts`, `lockedUntil`);
    - increments `tokenVersion`.

    So each link works once.
  - Then every session of the user is revoked and the auth cookies are cleared. **No session is started**: the user logs in with the new password.
  - Unknown, expired, replaced or used link, or an account no longer ACTIVE → 400 `INVALID_PASSWORD_RESET_TOKEN`. Malformed → 400 `VALIDATION_FAILED` on `details.token`.
- The route is not `/api/auth/reset-password`, because that route and its cookie path belong to ACC-07a.
- No rate limit yet (the project has no throttler). A per-account cooldown would have to stay silent to keep the answer identical.

**Indexes**
- `{ email: 1 }` unique
- `{ role: 1, status: 1, createdAt: -1 }` — admin account listing (ACC-14)
- `{ 'emailVerification.tokenHash': 1 }` partial (string) — verification link lookup (ACC-02)
- `{ 'passwordReset.tokenHash': 1 }` partial (string) — reset link lookup (ACC-07)
- `{ 'moderatorAssignment.providerId': 1 }`

### 2.1a `auth_sessions` — model `AuthSession` (owned by `auth`)
One document per logged-in device. A session is **live** when `revokedAt = null` and `expiresAt > now`.

| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `userId` | ObjectId(User) | ✓ | | |
| `refreshTokenHash` | string | ✓ | | SHA-256 hex of the refresh token; the raw token is never stored |
| `tokenVersion` | number | ✓ | | `User.tokenVersion` at login; a later bump invalidates the session on silent refresh |
| `lastActivityAt` | Date | ✓ | | |
| `expiresAt` | Date | ✓ | | `lastActivityAt + SESSION_IDLE_MINUTES`; slid by every authenticated request, including silent refreshes |
| `revokedAt` | Date \| null | | null | set by logout, together with `expiresAt = now` |

Every check-and-extend (guard `touch` by session id, silent refresh by token hash) is one conditional update on the live filter, so a revoked or expired session cannot be revived concurrently. An admin password reset (ACC-07a) and a reset by email link (ACC-07) revoke all of a user's sessions.

**Indexes:** `{ refreshTokenHash: 1 }` unique, `{ userId: 1 }`, `{ expiresAt: 1 }` TTL (`expireAfterSeconds: 0`) to delete dead sessions.

### 2.2 `content_reports` — model `ContentReport`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `reporterUserId` | ObjectId(User) | ✓ | | |
| `targetType` | enum `ReportTargetType` | ✓ | | default set `BLOG_POST \| COMMENT \| REVIEW` **[VERIFY-14]** (possibly `ITINERARY`) |
| `targetId` | ObjectId | ✓ | | must exist when the report is created |
| `targetOwnerId` | ObjectId(User) | ✓ | | copied from the target |
| `targetExcerpt` | string | ✓ | | first 500 chars of the target text, taken at report time |
| `reason` | enum `SPAM \| HARASSMENT \| HATE \| INAPPROPRIATE \| MISINFORMATION \| OTHER` | ✓ | | **[VERIFY-14]** |
| `details` | string | | | max 1000 |
| `status` | enum `OPEN \| RESOLVED` | ✓ | `OPEN` | |
| `resolutionAction` | enum `DISMISSED \| HIDDEN \| DELETED` \| null | | null | required when `RESOLVED` |
| `resolutionNote` | string \| null | | null | |
| `reviewedBy` | ObjectId(User) \| null | | null | |
| `reviewedAt` | Date \| null | | null | |

Rules: users cannot report their own content, and report an item at most once (GEN-09), also after that report was resolved (409 `ALREADY_REPORTED`). Resolving a report writes an AuditLog entry (`REPORT_RESOLVED`), one per report resolved. When the target is hidden or deleted, all other `OPEN` reports on the same target are resolved with the same action. Content deleted by its author (a post, a comment, an itinerary), or along with a deleted post (its comments), resolves its `OPEN` reports as `DELETED` in the same transaction, audited with actor role `SYSTEM`.

ACC-11: admins moderate only what other users can see. A **private itinerary** is its owner's alone: `PATCH /api/admin/content/ITINERARY/:id/hide` and `DELETE /api/admin/content/ITINERARY/:id` give the same 404 as an unknown id (nothing hidden, deleted or audited). A report filed while the itinerary was public, after its owner made it private, can only be `DISMISSED`; `HIDDEN` / `DELETED` → 409 `INVALID_STATE_TRANSITION`. The itinerary adapter flags it (`ModerationTarget.isPrivate`), and its hide/delete writes also require `visibility: PUBLIC`, so a visibility change racing the admin cannot slip through.

**Indexes**
- `{ status: 1, createdAt: -1 }`
- `{ targetType: 1, targetId: 1 }`
- `{ reporterUserId: 1, targetType: 1, targetId: 1 }` unique (name `one_report_per_user_and_item`; any status)

### 2.3 `audit_logs` — model `AuditLog` (append-only; no updates, no deletes)
| Field | Type | Req | Notes |
|---|---|---|---|
| `actorUserId` | ObjectId(User) \| null | | null when the actor is the system |
| `actorRole` | enum `Role \| 'SYSTEM'` | ✓ | snapshot at write time |
| `action` | enum `AuditAction` | ✓ | list below |
| `targetType` | string | ✓ | collection-level name, e.g. `USER`, `BLOG_POST` |
| `targetId` | ObjectId \| null | | |
| `metadata` | object | | bounded; include a `before`/`after` summary or a deleted-content excerpt |
| `ip` | string \| null | | |
| `createdAt` | Date | ✓ | |

`AuditAction`: `MODERATOR_CREATED, ACCOUNT_SUSPENDED, ACCOUNT_REACTIVATED, PROVIDER_DEACTIVATED, PROVIDER_REACTIVATED, ADMIN_PASSWORD_RESET, REPORT_RESOLVED, CONTENT_HIDDEN, CONTENT_UNHIDDEN, CONTENT_DELETED, BOOKING_CANCELLED_BY_ADMIN, FLIGHT_CANCELLED, FLIGHT_SCHEDULE_CHANGED, POLICY_UPDATED, REFUND_ISSUED, LATE_PAYMENT_AUTO_REFUND, PROVIDER_CREATED`. **[VERIFY-15]**: extend this list if the workbook names more actions.

**Indexes:** `{ createdAt: -1 }`, `{ actorUserId: 1, createdAt: -1 }`, `{ targetType: 1, targetId: 1, createdAt: -1 }`, `{ action: 1, createdAt: -1 }`

Read via `GET /api/admin/audit-logs` (ADMIN only; filters `action`, `actorUserId`, `targetType`, `targetId`, inclusive UTC days `from`/`to`; newest first). No route edits or deletes entries, and the model rejects every update and delete (GEN-07). Flights and hotels, which the administration module imports, write theirs (`PROVIDER_CREATED` when an admin creates an airline or hotel; GEN-07 covers admin actions, so moderator edits such as FLT-05 schedule changes are not audited) through a recorder that module registers on their services, in the action's transaction.

**Admin Analytics (BON-01):**
`GET /api/admin/analytics` (ADMIN only; filters `from`, `to` (inclusive UTC days: a booking is dated by the day it was paid, `confirmedAt`, or, if it never was, the day it was made, `createdAt`), `type` (`AIRLINE` | `HOTEL`), `status` (`BookingStatus`), `providerId`, `page`, `limit`; sorted by revenue descending).
Returns `{ period: { from, to }, summary: { totalBookings, paidBookings, cancelledBookings, pendingBookings, totalRevenue: { totalMinor, currency } }, items: [{ providerId, providerName, providerType, totalBookings, paidBookings, cancelledBookings, pendingBookings, revenue: { totalMinor, currency } }], page, limit, total }`.
- Encapsulation: `AdministrationService` orchestrates `FlightBookingsService.getAnalytics` and `HotelBookingsService.getAnalytics` without direct model injection. Both count in the database (one `aggregate` with `$facet` each, `common/booking/booking-analytics.ts`); no booking is loaded into memory. Indexes `{ confirmedAt: 1 }` and `{ createdAt: 1 }` on both booking collections serve the period.
- Revenue = the money paid and kept, the same rule as ITN-27's `countedAmount`: `CONFIRMED` / `COMPLETED` → `priceSnapshot.totalMinor`; `CANCELLED` → `totalMinor − refundDueMinor` (never below 0; 0 when the refund is unknown), so a FLT-26 tier, an FLT-06 full refund or an HTL-21 cancellation count what was kept; `PENDING_PAYMENT` / `EXPIRED` → 0. A `status` filter only narrows which bookings are counted, never how revenue is computed.
- A flight booking on two airlines (a round trip) counts once for each airline, each with the price lines of its own directions (scaled by what was kept when cancelled, rounded per airline). The `summary` counts every matching booking once (with `providerId`, it is that provider's row), so per-airline rows may differ from it by a minor unit.
- Provider inclusivity: Active providers with 0 bookings in the period are included with 0 revenue; inactive/historical providers with bookings are preserved and resolved.

### 2.4 `notifications` — model `Notification`
| Field | Type | Req | Notes |
|---|---|---|---|
| `userId` | ObjectId(User) | ✓ | recipient |
| `type` | enum `NotificationType` | ✓ | list below |
| `title` | string | ✓ | max 150 |
| `message` | string | ✓ | max 1000 |
| `payload` | object | | e.g. `{ bookingType, bookingId }`; bounded |
| `readAt` | Date \| null | | null |

`NotificationType`: `BOOKING_CONFIRMED, BOOKING_CANCELLED, BOOKING_EXPIRED, PAYMENT_FAILED, REFUND_ISSUED, FLIGHT_SCHEDULE_CHANGED, FLIGHT_CANCELLED, ACCOUNT_SUSPENDED, ACCOUNT_REACTIVATED, PASSWORD_RESET_BY_ADMIN, CONTENT_MODERATED, REVIEW_ELIGIBLE`. **[VERIFY-16]**

Endpoints to add (PDF §8.10 allows extra endpoints): `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`.

**Email (GEN-01-b).** The GEN-01 notifications are also emailed to the recipient's account email, through `MailService`, once the in-app notification is stored: `BOOKING_CONFIRMED`, `BOOKING_CANCELLED`, `FLIGHT_CANCELLED`, `REFUND_ISSUED`, `FLIGHT_SCHEDULE_CHANGED`, `ACCOUNT_SUSPENDED`, `PROVIDER_DEACTIVATED` (`EMAILED_NOTIFICATION_TYPES`). The other types stay in-app only. Subject = `title`; the body holds `message` and a link to `<APP_URL>/notifications`. Sending is best effort: a mail that cannot be sent is logged and never fails or undoes the notification. Moderator invitations (GEN-01-b) are sent by the ACC-13 moderator creation, as a login link without the temporary password.

**Indexes:** `{ userId: 1, readAt: 1, createdAt: -1 }`

---

## 3. Reference data (seeded, read-only)

### 3.0 Source and seeding
- Commit the official reference file(s) **unmodified** under `backend/seed/reference/`. The seed script parses them by **header name**, never by column position, and reads them as UTF-8 (names contain non-ASCII characters, e.g. `Römerberg`).
- Expected headers (exact):
  | Sheet | Headers |
  |---|---|
  | Countries | `code`, `name`, `currency` |
  | Cities | `city_id`, `name`, `country_code` |
  | Airports | `iata_code`, `name`, `city_id`, `country_code`, `time_zone` |
  | Attractions | `attraction_id`, `name`, `city_id` |
- A missing expected header → seeding fails. An unexpected extra header → a warning is logged and the column is ignored.
- Every value is trimmed before validation.
- **Official IDs are the `_id`** of these four collections (type `String`). The API exposes them as `id`. Every other collection references them with `type: String, ref: '<Model>'`.
- Order: countries → cities → airports → attractions, then derive the city time zones (§3.2).
- Idempotent: `bulkWrite` with `updateOne({ _id }, { $set }, { upsert: true })`. Records present in the database but absent from the file are **not** deleted; log them as a warning.
- **Fail loudly (exit non-zero, write nothing for that sheet)** on any of:
  - a duplicate id within a sheet;
  - an empty required value;
  - an invalid format (see the per-collection rules);
  - a child whose parent id does not exist;
  - an airport whose `country_code` differs from its city's `country_code`;
  - an invalid IANA zone.
- The seed command (`npm run seed`) also seeds the admin account (§2.1). It is safe to run repeatedly.

### 3.1 `countries` — `Country`
| Field | Source column | Type | Req | Validation |
|---|---|---|---|---|
| `_id` | `code` | string | ✓ | `^[A-Z]{2}$` (ISO 3166-1 alpha-2) |
| `name` | `name` | string | ✓ | non-empty |
| `currency` | `currency` | string | ✓ | `^[A-Z]{3}$` (ISO 4217) |

`currency` is the country's local currency. It is used as a **suggested** itinerary display currency and in the minor-unit exponent lookup (§0.3; e.g. `JPY` = 0 decimals). It does **not** change `BOOKING_CURRENCY`.
Indexes: `{ name: 1 }`

### 3.2 `cities` — `City`
| Field | Source column | Type | Req | Validation |
|---|---|---|---|---|
| `_id` | `city_id` | string | ✓ | non-empty, no whitespace (dataset uses slugs like `new_york`) |
| `name` | `name` | string | ✓ | non-empty |
| `countryCode` | `country_code` | string, ref `Country` | ✓ | must exist in `countries` |
| `timeZone` | *derived* | string \| null | | see below |

**Time-zone derivation (after the airports are seeded):**
- If all of the city's airports share one IANA zone, set `timeZone` to it.
- If the city has no airports, or its airports disagree, set it to `null` and log a warning.
- The sample data gives every city exactly one airport, so every city receives a zone.

Indexes: `{ countryCode: 1, name: 1 }`, `{ name: 'text' }`

### 3.3 `airports` — `Airport`
| Field | Source column | Type | Req | Validation |
|---|---|---|---|---|
| `_id` | `iata_code` | string | ✓ | `^[A-Z]{3}$` |
| `name` | `name` | string | ✓ | non-empty |
| `cityId` | `city_id` | string, ref `City` | ✓ | must exist in `cities` |
| `countryCode` | `country_code` | string, ref `Country` | ✓ | must equal `city.countryCode` |
| `timeZone` | `time_zone` | string | ✓ | valid IANA zone (`Intl.supportedValuesOf('timeZone')`) |

`countryCode` is kept, although it is redundant with the city's country, because it is in the official file and makes country filtering possible without a join. The seed enforces that the two agree.

Indexes: `{ cityId: 1 }`, `{ countryCode: 1 }`, `{ name: 1 }`

**API (FLT-02, public, read-only)**
- `GET /api/airports?q=&countryCode=&cityId=` returns one page (GEN-05, §10.4) `{ items: [{ iataCode, name, city: { id, name }, country: { code, name }, timeZone }], page, limit, total }` sorted by name (`page`, `limit`: default 1 and 10, at most 100). `q` is a case-insensitive substring of the code or the name; `countryCode` must be 2 letters; unknown parameters → 400. Internal callers (ITN-26) read the whole list through `ReferenceDataService.findAllAirports`, unpaged.
- `GET /api/airports/:iataCode` returns one airport (code case-insensitive); unknown or malformed → 404 `NOT_FOUND`.
- Flight creation (FLT-03) and flight search (FLT-11) check airport codes with `ReferenceDataService.validateAirportsExist({ field: code })`; an unknown code → 400 `VALIDATION_FAILED` on that field.

### 3.4 `attractions` — `Attraction`
| Field | Source column | Type | Req | Validation |
|---|---|---|---|---|
| `_id` | `attraction_id` | string | ✓ | non-empty, no whitespace (dataset uses `att-N`) |
| `name` | `name` | string | ✓ | non-empty |
| `cityId` | `city_id` | string, ref `City` | ✓ | must exist in `cities` |

Indexes: `{ cityId: 1, name: 1 }`
## 4. Flights

### 4.1 `airlines` — `Airline`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `name` | string | ✓ | | |
| `code` | string | ✓ | | 2 chars, uppercase alphanumeric, unique |
| `description` | string | | | |
| `logo` | Image \| null | | null | |
| `baggagePolicy` | BaggagePolicy \| null | | null | FLT-08 extra-bag price and maximum; set by `PUT /api/airlines/:id/baggage-policy` |
| `cancellationPolicy` | CancellationPolicy \| null | | null | FLT-09 tiers; set by `PUT /api/airlines/:id/cancellation-policy` |
| `isActive` | boolean | ✓ | true | |

- A policy PUT replaces the subdoc and increments `version` in one update, so parallel PUTs never lose a version.
- There is no version-history array. Historical policies live in the booking snapshots (`policySnapshots`).
- An airline without a `baggagePolicy` allows **no extra bags** (FLT-19). It is still bookable: no requirement makes a missing policy block booking.

**API (FLT-08)**
- `PUT /api/airlines/:id/baggage-policy` (the airline moderator assigned to this airline; other roles and other airlines' moderators 403; guest 401): body `{ extraBagPriceMinor: int > 0 (≤ MAX_AMOUNT_MINOR), maxExtraBagsPerPassenger: int ≥ 0 (≤ MAX_FREE_BAGS) }`, both required; unknown fields (e.g. a weight) → 400. Unknown, malformed or inactive airline → 404. Returns `{ version, updatedAt, extraBagPriceMinor, maxExtraBagsPerPassenger }`.
- `GET /api/airlines/:id/baggage-policy` (public): the same shape, or an empty body (200) when the airline has none. Unknown, malformed or inactive airline → 404.

**API (FLT-09)**
- `PUT /api/airlines/:id/cancellation-policy` (the airline's own moderator; others 403; guest 401): body `{ cancellationTiers: [{ daysBeforeDeparture: int ≥ 0, unique, refundPercent: int 0-100 }] }` (at most 20 tiers; unknown fields → 400). Replaces the whole policy. Stored like hotel tiers (HTL-10): `minHoursBefore = days × 24` sorted descending, `flatFeeMinor: 0`, `refundable = tiers.length > 0`, `version` +1 and `updatedAt` in the same update. An empty list means no refunds. Unknown, malformed or inactive airline → 404. Returns `{ version, updatedAt, cancellationTiers: [{ daysBeforeDeparture, refundPercent }] }`, highest threshold first.
- `GET /api/airlines/:id/cancellation-policy` (public): the same shape, or an empty body (200) when none is set.
- An airline without a `cancellationPolicy` is **non-refundable** (FLT-09: "if no tier applies, the refund is 0%") and still bookable. New bookings snapshot the policy (`policySnapshots`), and `bookingRefund` (FLT-12(a), FLT-26) reads that snapshot.

Indexes: `{ code: 1 }` unique, `{ name: 1 }`

**API (FLT-01)**
- `POST /api/airlines` (admin): JSON or multipart `{ name, code, description?, logo? }`; the code is stored uppercase.
- `GET /api/airlines/:id` (public): unknown, malformed or inactive → 404 `NOT_FOUND`.
- `PATCH /api/airlines/:id` (the airline moderator assigned to this airline; others 403): any of `name`, `code`, `description`, `logo`; nothing sent → 400. A new logo replaces the old one, whose file is deleted only after the update succeeds.
- Response: `{ id, name, code, description, logo: { id, url, mimeType, sizeBytes, uploadedAt } | null, createdAt, updatedAt }` (no `storageKey`; policies are returned by their own endpoints).
- The logo follows GEN-08 (JPG/PNG by content, 5 MB); errors name the `logo` field.
- A code used by another airline → 409 `AIRLINE_CODE_TAKEN` (error code added for FLT-01; also returned when two requests race for one code).
- A logo replacement applies only if the logo is still the one the request started from; when a parallel request replaced it first → 409 `AIRLINE_LOGO_CHANGED` (retry), and this request's uploaded file is deleted.

### 4.2 `flights` — `Flight` (cabin inventory embedded)
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `airlineId` | ObjectId(Airline) | ✓ | | |
| `flightNumber` | string | ✓ | | uppercase, e.g. `MS777` |
| `originAirportId` | string (IATA code, ref Airport) | ✓ | | must be in the airport list (FLT-02) |
| `destinationAirportId` | string (IATA code, ref Airport) | ✓ | | ≠ origin; must be in the airport list (FLT-02) |
| `departureLocal` | string `YYYY-MM-DDTHH:mm` | ✓ | | as entered, in the origin airport's local time (FLT-03) |
| `arrivalLocal` | string `YYYY-MM-DDTHH:mm` | ✓ | | as entered, in the destination airport's local time (FLT-03) |
| `departureLocalDate` | string `YYYY-MM-DD` | ✓ | | date part of `departureLocal`; the flight-number uniqueness key |
| `departureUtc` | Date | ✓ | | `departureLocal` in the origin airport's zone |
| `arrivalUtc` | Date | ✓ | | `arrivalLocal` in the destination airport's zone; > `departureUtc` |
| `status` | enum `FlightStatus` | ✓ | `SCHEDULED` | `SCHEDULED \| CANCELLED \| DEPARTED` (FLT-30) |
| `cabins` | `CabinInventory[]` | ✓ | `[]` | at most one entry per `cabinClass` (validated in a pre-validate hook) |
| `cancelledAt` | Date \| null | | null | |
| `cancellationReason` | string \| null | | null | |
| `lastScheduleChangeAt` | Date \| null | | null | |

**`CabinInventory`** (keeps `_id`; that id is `:cabinId` in the routes)
| Field | Type | Req | Notes |
|---|---|---|---|
| `_id` | ObjectId | ✓ | |
| `cabinClass` | enum `ECONOMY \| PREMIUM_ECONOMY \| BUSINESS \| FIRST` | ✓ | |
| `capacity` | int | ✓ | seat count, 1 to `MAX_CABIN_SEATS` (1000) |
| `seatsAvailable` | int | ✓ | starts equal to `capacity` |
| `heldCount` | int | ✓ | starts at 0 |
| `confirmedCount` | int | ✓ | starts at 0 |
| `priceMinor` | int | ✓ | the cabin price (> 0, ≤ `MAX_AMOUNT_MINOR`) set by the moderator (FLT-04/05) |
| `fares` | `{ adultMinor: int, childMinor: int, infantMinor: int }` | ✓ | per-passenger price derived from `priceMinor`: adult = child = price, infant = ⌊10% of price⌋ **[VERIFY-18]** |
| `currency` | string | ✓ | must equal `BOOKING_CURRENCY` |
| `freeBagCount` | int | ✓ | free baggage allowance: bags per passenger, 0 to 10 (FLT-04) |
| `maxWeightKgPerBag` | number | ✓ | maximum kg per bag, > 0 and ≤ 100 (FLT-04) |

**Invariant (must hold after every write):** `capacity === seatsAvailable + heldCount + confirmedCount`, and every counter is ≥ 0.

**Inventory operations.** All of them are single conditional updates on one flight document:
- **Reserve n:**
  `updateOne({ _id, status: 'SCHEDULED', departureUtc: { $gt: now }, cabins: { $elemMatch: { _id: cabinId, seatsAvailable: { $gte: n } } } }, { $inc: { 'cabins.$.seatsAvailable': -n, 'cabins.$.heldCount': n } })`
  If `modifiedCount === 0`, return 409 `INSUFFICIENT_INVENTORY`.
- **Release hold n:** `heldCount -= n`, `seatsAvailable += n`.
- **Confirm n:** `heldCount -= n`, `confirmedCount += n`.
- **Cancel confirmed n** (`FlightsService.cancelConfirmedSeats`, FLT-06 and FLT-26): `confirmedCount -= n`, `seatsAvailable += n`, conditional on `confirmedCount >= n`. The seats always go back to `seatsAvailable`, so the invariant holds; a `CANCELLED` or departed flight can't be booked anyway (Reserve requires `SCHEDULED` and a future departure).
- **Moderator capacity change (FLT-05):** conditional on `newCapacity >= heldCount + confirmedCount`. Set `capacity = new` and `seatsAvailable = new - held - confirmed`.

**API (FLT-03, FLT-04, FLT-05, FLT-30)**
- Only the airline moderator assigned to the flight's airline creates and edits it; anyone else (admins included) → 403. A moderator with no airline → 403.
- `POST /api/flights`: `{ flightNumber, originAirportId, destinationAirportId, departureLocal, arrivalLocal }`; the airline is the moderator's own (an `airlineId` in the body → 400). Rejected with 400 on the named field: an airport not in the list, identical airports (`destinationAirportId`), a local time that does not exist (a calendar date that does not exist, or a time the clocks skip on a DST change), a departure in the past (`departureLocal`), an arrival not after the departure in UTC (`arrivalLocal`). A local time that occurs twice (DST overlap) is the earlier instant. A flight number the airline already uses on the same local departure date → 409 `FLIGHT_NUMBER_TAKEN` (also when two requests race).
- `GET /api/flights/:id` (public; FLT-17 flight details page): a Scheduled flight past its departure time is recorded and returned as `DEPARTED`. Any status opens (a Cancelled or Departed flight shows its status); a flight whose airline is deactivated → 404 (ACC-15, like a missing one). Returns the flight response below plus `airline: { id, name, code, logoUrl }`, `originAirport` / `destinationAirport: { code, name, city: { id, name }, country: { code, name } }` (one airport-list lookup, `ReferenceDataService.findAirportsByCodes`, which also gives the zones), `durationMinutes` (from the UTC instants, so right across zones and DST) and `cancellationPolicy: { refundable, tiers: [{ daysBeforeDeparture, refundPercent }] }`: the airline's **current** FLT-09 policy, highest threshold first; none or no tiers → `{ refundable: false, tiers: [] }` (as PAY-02 shows it; a booking keeps its own snapshot). Every cabin category is listed, sold-out ones included, with `priceMinor`, `seatsAvailable` (seats remaining) and its free baggage. The moderator routes keep returning the plain flight response.
- `POST /api/flights/:id/cabins` (FLT-04): `{ cabinClass, capacity, priceMinor, freeBagCount, maxWeightKgPerBag }`, all required. A class the flight already has → 409 `CABIN_CLASS_TAKEN`; the push is conditional on the class being absent, so parallel requests add it once.
- `PATCH /api/flights/:id` (FLT-05): any of `departureLocal`, `arrivalLocal`, `originAirportId`, `destinationAirportId`, `cabins: [{ cabinId, capacity?, priceMinor? }]`; anything else (flight number, baggage, cabin class) → 400; nothing to change → 400. The merged schedule is validated as on creation. Changing an airport while any cabin has a held or confirmed seat → 409 `FLIGHT_HAS_BOOKINGS`. A seat count below the cabin's held + confirmed seats → 409 `INSUFFICIENT_INVENTORY` on `capacity`. A price change updates `priceMinor` and `fares` only; bookings keep their own snapshot. A time change sets `lastScheduleChangeAt` and, in the same transaction, moves the times the bookings copied (GEN-06: `departureUtc` / `arrivalUtc` of the moved flight's segment in `flightSnapshot` on every Pending Payment and Confirmed booking, and in `to.flightSnapshot` of every pending FLT-27 change to it; cancelled, expired and completed bookings keep theirs), through the hook `FlightCheckoutService` registers (`applyScheduleChange`; a booking being made at the same time writes the flight too, so the two conflict and one retries). Once that has committed it calls the booking notifier that `FlightCheckoutService` registers on `FlightsService` in `onModuleInit` (`registerBookingNotifier`, the same pattern as the PAY-01 and ACC-12 hooks; a failure is logged and never undoes the change). A price, seat-count or airport-only edit notifies nobody.
- `PATCH /api/flights/:id/cabins/:cabinId`: `{ capacity?, priceMinor? }`, the same as one `cabins` entry.
- Every edit is one conditional update (Scheduled, departure in the future, seat-count and no-booking guards evaluated at write time), so it cannot overwrite a parallel hold. A flight that is not Scheduled, or is past its departure time → 409 `INVALID_STATE_TRANSITION`.
- Response: `{ id, airlineId, flightNumber, originAirportId, destinationAirportId, departureLocal, arrivalLocal, originTimeZone, destinationTimeZone, departureUtcOffset, arrivalUtcOffset, departureLocalDate, departureUtc, arrivalUtc, status, cabins: [{ id, cabinClass, capacity, seatsAvailable, priceMinor, fares, currency, freeBagCount, maxWeightKgPerBag }], lastScheduleChangeAt, createdAt, updatedAt }` (no held/confirmed counters).
- **GEN-06 (times in each airport's local time zone):** `departureLocal` is in `originTimeZone`, `arrivalLocal` in `destinationTimeZone` (IANA zones from the airport list, FLT-02, looked up at response time with `ReferenceDataService.findAirportTimeZones`; not stored on the flight). `departureUtcOffset` / `arrivalUtcOffset` are the zone's offset at that instant (`±HH:mm`), so `local + offset = UTC` and a local time the clocks repeat is unambiguous. An airport missing from the list → 500 `INTERNAL_ERROR` (never guessed). The schedule-change notifier payload carries `previous/newDepartureLocal`, `previous/newArrivalLocal`, `originTimeZone` and `destinationTimeZone` next to the UTC instants. The admin booking list (ACC-17) adds, on flight items, `travelStartLocal/TimeZone/UtcOffset` (first departure, its origin's zone) and `travelEndLocal/TimeZone/UtcOffset` (last arrival, its destination's zone), from the segment snapshots.

**Schedule change (FLT-05, GEN-01):** `FlightCheckoutService.notifyScheduleChange` finds the **Confirmed** bookings with a segment on the flight (`flight_bookings` `{ 'segments.flightId': id, status: 'CONFIRMED' }`, index `{ 'segments.flightId': 1, status: 1 }`) and sends each owner one `FLIGHT_SCHEDULE_CHANGED` notification (emailed, GEN-01-b): title `Flight <number> schedule changed`, a message with the previous → new departure and arrival in each airport's local time and zone (GEN-06), payload `{ bookingType: 'FLIGHT', bookingId, flightId }`. Pending Payment, Cancelled, Expired and Completed bookings are not notified. One booking failing is logged and does not stop the others.

**Cancellation (FLT-06, implemented):** `POST /api/flights/:id/cancel`, the flight's airline moderator only (same ownership rule as FLT-05; anyone else 403, guest 401, unknown or malformed id 404). Served by **flight-bookings** (`FlightCancellationController`, as hotel-bookings serves `/hotels/search`), because it cancels the flight's bookings, which that module owns.
- Body `{ confirm: true, reason? }`: FLT-06 "after confirmation"; `confirm` must be `true`, `reason` is trimmed (blank = none), at most 500 characters; unknown fields → 400 `VALIDATION_FAILED`.
- **The flight** (`FlightsService.cancelFlight`): one conditional update, `SCHEDULED` with a future departure → `CANCELLED` with `cancelledAt` and `cancellationReason`. Of two requests at once, one wins and the other gets 409. Already cancelled, or departed (FLT-30, recorded as `DEPARTED` on the way) → 409 `INVALID_STATE_TRANSITION`. From then on the flight is out of search and Reserve (both require `SCHEDULED`).
- **Its bookings** (`FlightCheckoutService.settleBookingsOfCancelledFlights`): every booking `PENDING_PAYMENT` or `CONFIRMED` with a segment on it, each in **its own transaction** that re-reads it (a payment confirming at the same moment is serialized with it):
  - `CONFIRMED → CANCELLED` (GEN-11) with `cancelledAt`, `cancelledBy: 'AIRLINE'`, `cancellationReason`, `refundDueMinor` = the total paid (**100%**: FLT-06 and PAY-03 "provider-initiated cancellations at 100%"; VERIFY-19 resolved). A round trip is cancelled as a whole: Cancel confirmed n on **every** segment (the other flight gets its seats back), its seat assignments deleted (§5.8), and the refund recorded in the same transaction (`RefundsService.recordRefunds`, `PROVIDER_CANCELLATION`, `appliedPolicy: null`, from every payment that paid for it: FLT-27's paid changes too, §7.5). A FLT-27 change of it waiting for payment is released in the same transaction. After the commit each refund is sent to Stripe (`submitRefund`; on failure the refund sweep sends it).
  - `PENDING_PAYMENT → EXPIRED` (GEN-11 has no `PENDING_PAYMENT → CANCELLED`): its holds are released (Release hold n + seat assignments), and after the commit its PaymentIntent is cancelled (`onBookingExpired`). A charge Stripe still reports later is refunded in full (§7.4 step 6).
  - After the commit, the owner gets `FLIGHT_CANCELLED` (also emailed) naming the cancelled flight, the reason and, for a confirmed booking, the refunded amount; payload `{ bookingType: FLIGHT, bookingId, flightId }`. The refund sends its own `REFUND_ISSUED`. A re-sent payment success for a cancelled booking is `ALREADY_CONFIRMED` (`confirmedAt` set), so it is never refunded twice.
  - One booking failing is logged and doesn't stop the others. **Recovery:** the every-minute flight sweep (`runScheduledSweep`) first settles any booking still Pending or Confirmed on a `CANCELLED` flight (`FlightsService.findCancelledFlights`), so an interrupted cancellation finishes within a minute; every step is conditional, so nothing runs twice.
- **FLT-27 changes onto it** (§5.9): first, every change waiting for payment whose new flight this is becomes `EXPIRED` in its own transaction (Release hold n: "pending seat holds are released"); after the commit its PaymentIntent is cancelled and its owner told (`BOOKING_EXPIRED`, "Flight change not completed"). The booking it would have changed is untouched.
- Returns 200 `{ flight, cancelledBookings, expiredBookings }`: the flight response (status `CANCELLED`) and the bookings this request settled.
- No AuditLog entry: GEN-07 logs admin actions, and this is a moderator's.

**Search (FLT-11, FLT-12, FLT-15)**
- **API (FLT-11, public):** `GET /api/flights/search?originAirportId=&destinationAirportId=&departureDate=YYYY-MM-DD&returnDate=&adults=&children=0&infants=0&cabinClass=&minPriceMinor=&maxPriceMinor=&sortBy=DEPARTURE_TIME&sortOrder=ASC&page=&limit=`. The passenger counts follow the booking rules (§5: adults ≥ 1, infants ≤ adults, total ≤ `MAX_PASSENGERS_PER_BOOKING`), so the user can book a result with the same counts. An impossible date, an airport not in the list (FLT-02) or identical airports (`destinationAirportId`) → 400 `VALIDATION_FAILED`. The endpoint returns `Paginated` flights, sorted as in FLT-15 below (default `departureUtc` ascending). Each item has the flight response shape above plus `airline: { id, name, code, logoUrl }`, and its `cabins` holds only the cabins with enough seats (the user picks one for the booking, §5). `items: []` (total 0) means "no flights found". It lists only `SCHEDULED` flights whose departure has not passed and whose airline is active (ACC-15). Airline policies are not checked.
- Each requested date is a calendar date at the **origin airport**. FLT-11 matches it against `departureLocalDate`, the date part of `departureLocal`, which is entered in the origin airport's local time (FLT-03). This is the same set of flights as converting `[date 00:00, date+1 00:00)` in `originAirport.timeZone` to a UTC range, but it never converts a local midnight that a DST change skips.
- **FLT-15 (filter and sort):** `minPriceMinor` / `maxPriceMinor` are optional, inclusive bounds on the per-person cabin fare (`fares.adultMinor`, shown as `priceMinor`), integers `0..MAX_AMOUNT_MINOR`; either may be given alone. With a range, a flight matches only if **one cabin** has both enough seats and a fare inside it (one `$elemMatch`), its `cabins` lists only those cabins, and `total` counts only those flights; every other criterion above still applies. `minPriceMinor > maxPriceMinor` → 400 `VALIDATION_FAILED` on `maxPriceMinor` (`min == max` is allowed). `sortBy`: `DEPARTURE_TIME` (default, `departureUtc`), `DURATION` (`arrivalUtc - departureUtc`, so time zones and DST do not distort it) or `PRICE` (the lowest fare among the cabins the result lists); `sortOrder`: `ASC` (default) or `DESC`. Ties are ordered by `departureUtc` ascending, then `_id`, so pages never overlap. Any other value → 400.
- Seats needed = adults + children (FLT-12(b): "infants ... occupy no seat").
- The query keeps the cabins with `seatsAvailable >= seats`.
- **FLT-12(c) cabin class:** optional `cabinClass` (`ECONOMY | PREMIUM_ECONOMY | BUSINESS | FIRST`, case-insensitive; anything else → 400 on `cabinClass`). It joins the same cabin `$elemMatch` as the seats and the FLT-15 price range, so **one cabin** must be of that class, have enough seats and (with a range) a fare inside it. The result lists only that cabin, and the PRICE sort key uses only it.
- **FLT-12(a) round trip:** optional `returnDate` (YYYY-MM-DD, a real date, on or after `departureDate`, else 400 on `returnDate`). It is the local date at the **arrival** airport, where the return departs. Without it, the response is the one-way `Paginated` page above, unchanged. With it, the response is `{ outbound: Paginated, return: Paginated }`: two independent queries with the same passengers, cabin class, price range, sort, `page` and `limit`. `outbound` is origin → destination on `departureDate` and `return` is destination → origin on `returnDate`, with each list's zones as its own airports. The airports are validated once. The lists are not paired: the user picks one of each and books them as one ROUND_TRIP booking (§5.3), which checks that the return departs after the outbound arrives.
- Every time in the response is returned as the UTC instant **plus** the airport's IANA zone.

**Indexes**
- `{ originAirportId: 1, destinationAirportId: 1, status: 1, departureUtc: 1 }`
- `{ airlineId: 1, departureUtc: -1 }`
- `{ airlineId: 1, flightNumber: 1, departureLocalDate: 1 }` unique (FLT-03)
- `{ status: 1, departureUtc: 1 }` (marking Scheduled flights Departed, FLT-30)

---

## 5. Flight booking

> requirements.md is the source of truth; where this section and requirements.md differ, requirements.md wins. This section follows FLT-19, FLT-21, FLT-22 and GEN-11.

### 5.1 Flow (requirements order)
FLT-11 search → FLT-19 passenger details → FLT-21 summary → **proceed to payment** (FLT-22) → PAY-01 payment → FLT-23 confirmation.

FLT-22: "When a user proceeds to payment, the system shall atomically reserve the requested seats only if enough remain, creating a booking in Pending Payment status held for 10 minutes. If payment does not succeed within the hold, the booking becomes Expired and the seats are released. Concurrent requests shall never result in more seats booked than available." So there is **no separate hold record**: the reservation and the Pending Payment booking are created together, and the booking's `holdExpiresAt` is the hold.

### 5.2 Lifecycle (GEN-11)
`flight-bookings/booking-lifecycle.ts` holds the only list of allowed transitions:
- `PENDING_PAYMENT → CONFIRMED`: **implemented**, FLT-23 (`FlightCheckoutService.confirm`) and HTL-17 (`HotelCheckoutService.confirm`), called by the PAY-01 webhook only after Stripe verified the payment (§5.6, §7.4).
- `CONFIRMED → COMPLETED` (GEN-11): once the booking's **last flight has landed** (for a round trip, the return), decided on each flight's **current** arrival (`FlightsService.findFlightTimes`): the flight is the source of truth (FLT-05 moves the snapshots of Confirmed bookings with it, but a booking completed on a stale arrival could no longer be cancelled (FLT-26) nor refunded if the airline then cancels the flight (FLT-06)). A flight the airline cancelled never completes its bookings (FLT-06 cancels and refunds them). The snapshot arrivals (`flightSnapshot.arrivalUtc <= now` on every segment) are only the indexed pre-filter, so a flight moved earlier completes at its snapshot time at the latest (late, never early). `FlightCheckoutService.completeFinishedBookings`, every 15 minutes (`COMPLETION_SWEEP_CRON`; not scheduled in tests): one conditional `updateMany` on the ready ids with `status: CONFIRMED`, setting `COMPLETED` and `completedAt`, so a booking cancelled meanwhile is never completed. No notification.
- `PENDING_PAYMENT → EXPIRED`: **implemented**, the hold timeout (FLT-22).
- `CONFIRMED → CANCELLED`: **implemented** for FLT-06 airline cancellation (§4, `FlightCheckoutService.settleBookingsOfCancelledFlights`) and FLT-26 user cancellation (§5.7, `FlightCheckoutService.cancelByUser`).
- A FLT-27 change of flight (§5.9) is **not** a transition: the booking stays `CONFIRMED` with the same reference and ticket numbers. The change has its own small lifecycle.

Nothing else is allowed. Every transition is a conditional update on the current status, so parallel workers cannot apply the same transition twice. A Pending Payment booking cannot be cancelled; it can only expire.

### 5.3 Request (FLT-19), shared by the summary and the booking
```
{ tripType: ONE_WAY | ROUND_TRIP,
  segments: [{ direction: OUTBOUND | RETURN, flightId, cabinId }],
  passengers: [{ fullName, dateOfBirth: YYYY-MM-DD, documentNumber, passengerType: ADULT | CHILD | INFANT,
                 extraBags?: [{ direction, count: 1-10, weightKgPerBag: > 0 }] }] }
```
- **Segments.** ONE_WAY: exactly one OUTBOUND. ROUND_TRIP: one OUTBOUND and one RETURN. The return goes from the outbound's destination back to its origin and departs after the outbound arrives. A `tripType` that is not one of the two (including prototype keys such as `constructor`) → 400.
- **Passenger details (FLT-19).** `fullName` (1-100 characters), `dateOfBirth` (a real date), and `documentNumber` (passport/ID: 4-20 letters, digits or hyphens, stored uppercase) are all required.
- **Passenger types (FLT-12(b)).**
  - `passengerType` must match the age on the departure date, i.e. the local date at the first flight's departure airport: adult 12+, child 2-11, infant under 2. The birthday counts on the day itself. A mismatch → 400 on `passengers.<i>.passengerType`.
  - `dateOfBirth` in the future, or after the departure date → 400.
  - At least one adult; no more infants than adults; at most `MAX_PASSENGERS_PER_BOOKING`.
- **Extra bags (FLT-19, FLT-08).** At most one entry per direction, and only for a direction the trip has.
  - `count` ≤ that flight's airline `maxExtraBagsPerPassenger`; an airline without a policy allows 0.
  - `weightKgPerBag` ≤ that flight's cabin `maxWeightKgPerBag`.
  - Errors are on `passengers.<i>.extraBags`.
- **Pricing.** Computed by the server only; prices are never sent.
  - Per segment: adults and children pay the cabin's `fares.adultMinor` / `childMinor`; infants pay `infantMinor` (10% of the fare, FLT-04).
  - Extra bags cost `count × airline.baggagePolicy.extraBag.priceMinor`, per segment.
  - `price = { currency, lines: [{ kind: FARE | EXTRA_BAG, direction, passengerType?, unitMinor, quantity, totalMinor }], totalMinor }`, where `totalMinor` is the sum of the lines.
- **Seats needed:** adults + children ("infants ... occupy no seat").

### 5.4 Routes (travelers only; moderators and admins 403, guests 401)
- **`POST /api/flight-bookings/summary` (FLT-21).** Validates and prices against the flights as they are now and returns the summary:
  - `{ tripType, segments: [{ direction, flight: { id, flightNumber, airline: { id, name, code }, originAirportId, destinationAirportId, departure, arrival }, cabin: { id, cabinClass } }], passengers, passengerCounts, price }`;
  - `departure` and `arrival` are `{ utc, local, timeZone, utcOffset }` (GEN-06).
  - It **reserves and writes nothing**. 409 `INSUFFICIENT_INVENTORY` if seats are short right now.
- **`POST /api/flight-bookings` and `POST /api/flight-bookings/hold` (FLT-22, "proceed to payment"; the PDF also lists FLT-19/FLT-21 on the first and FLT-22 on `/hold`, §8.4).** One operation behind two routes: the same handler decorators (guards, roles, 201, Swagger) and the same `FlightCheckoutService.book` call, so they cannot diverge. Same body as the summary. It requires a verified email (ACC-02: 403 `EMAIL_NOT_VERIFIED`). One transaction:
  1. **claim** each segment's airline with a conditional write on `{ _id, isActive: true }`, so a deactivation racing the booking conflicts with it (ACC-15: "cannot be booked");
  2. re-read the flights: each must be `SCHEDULED` with its departure in the future (FLT-30);
  3. reserve the seats of every segment with §4.2 "Reserve n" (only if enough remain);
  4. insert the booking: `PENDING_PAYMENT`, with the snapshots, and `holdExpiresAt = min(now + FLIGHT_HOLD_MINUTES, first departure)`.

  If any step fails the whole transaction aborts: no partial booking. A transaction that keeps conflicting until the retry deadline → 409 `CONFLICT` (retry). Returns the summary plus `{ id, status, holdExpiresAt, createdAt }`.
- **`GET /api/flight-bookings/:id`** (FLT-25 "open full details"). The owner's booking, or for an admin any booking, read only (ACC-11, ACC-17); another traveler's, unknown or malformed → 404 (ACC-11); a moderator → 403. It expires the booking first if its hold has ended. It also returns `cancelledAt`, `cancelledBy` (`USER | AIRLINE | ADMIN | SYSTEM`), `cancellationReason` and `refundDueMinor` (all null unless `CANCELLED`, e.g. by FLT-06). PAY-03 / FLT-27: `refunds` lists every refund of the booking, newest first (`refund` is the latest, or null); `pendingChange` is the FLT-27 change waiting for payment, or null (§5.9). A change whose hold has ended is released first.
- **`GET /api/flight-bookings?group=&page=&limit=`** (FLT-25), traveler only (`JwtAuthGuard`, `RolesGuard`; no verified email needed), declared before `:id`. `group` = `UPCOMING` (default) | `PAST` | `CANCELLED`, paginated (GEN-05), the signed-in user's bookings only (`FlightCheckoutService.listForUser`). As HTL-20, only booked bookings are listed: `PENDING_PAYMENT` and `EXPIRED` never are (an in-progress checkout is opened by id), so the list is read only and expires nothing. A flight counts as flown once its departure has passed (FLT-30), compared as UTC instants:
  - `UPCOMING`: `CONFIRMED` with some flight still to depart (a round trip whose return is ahead included); first departure ascending.
  - `PAST`: `COMPLETED`, or `CONFIRMED` with every flight departed (a flown booking stays Confirmed until the completion sweep, after its last flight lands); last departure descending.
  - `CANCELLED`: `CANCELLED`; `cancelledAt` descending.
  - Sorting on `segments.flightSnapshot.departureUtc` uses the array's smallest value ascending and its largest descending, so a plain `find` orders by first and last departure; `_id` breaks ties; the `{ userId: 1, createdAt: -1 }` index narrows to the user.
  - Items: `{ id, status, bookingReference, tripType, segments: [{ direction, flight: { id, flightNumber, airline: { id, name, code }, originAirportId, destinationAirportId, departure, arrival }, cabin: { id, cabinClass } }], passengers: [{ fullName, passengerType }], passengerCounts, price: { currency, totalMinor }, createdAt, confirmedAt, cancelledAt }`, times as in the details (GEN-06). Documents and dates of birth stay on the details.
- **Airline view of a flight (FLT-29)**, the flight's airline moderator only (ownership as FLT-05: `FlightsService.getOwnedFlight`; another airline or a traveler → 403, unknown or malformed flight → 404), any flight status. Served by flight-bookings (`FlightManifestController`, `FlightManifestService`), because the bookings and seats belong to it.
  - **`GET /api/flights/:id/bookings?status=&page=&limit=`**: bookings with a leg on this flight, `CONFIRMED`, `COMPLETED` (flown) and `CANCELLED` ("status: Confirmed or Cancelled"; `PENDING_PAYMENT` and `EXPIRED` holds never), optionally one status, oldest first, paginated (GEN-05; index `{ 'segments.flightId': 1, status: 1 }`). Returns `{ flight (as GET /api/flights/:id), seatsRemaining: [{ cabinId, cabinClass, capacity, seatsRemaining }], items: [{ id, bookingReference, status, direction, cabin: { id, cabinClass }, passengers: [{ id, fullName, passengerType, seat, ticketNumber }], confirmedAt, cancelledAt, cancelledBy }], page, limit, total }`. A round trip shows its leg on this flight. `seat` is the passenger's FLT-28 seat on this flight; null when none was chosen, for an infant, or once cancelled (a cancellation deletes the assignments, §5.8). `seatsRemaining` is each cabin's `seatsAvailable`. No documents or dates of birth.
  - **`GET /api/flights/:id/passengers/export`**: the passenger list as CSV (`text/csv; charset=utf-8`, attachment `passengers-<flightNumber>-<departureLocalDate>.csv`, `Cache-Control: no-store`). Every passenger of the `CONFIRMED` and `COMPLETED` bookings (who flies; never cancelled ones), in seat order (no seat last), then reference and name. Columns: Booking reference, Passenger name, Passenger type, Cabin, Seat, Ticket number. UTF-8 with a BOM, RFC 4180 quoting, CRLF lines; a cell starting with `=`, `+`, `-`, `@`, tab or CR is prefixed with `'` (CSV injection: names are typed by travelers). Not paginated: a flight's list is bounded by its seats. Built on each request (`passenger-list-csv.ts`), never stored.

Errors:
- 400 `VALIDATION_FAILED` (details on the field).
- 404 `NOT_FOUND`: an unknown flight, or a deactivated airline (ACC-15); a cabin not on the flight; a booking.
- 409 `FLIGHT_NOT_BOOKABLE`: not Scheduled or departed.
- 409 `INSUFFICIENT_INVENTORY`.
- 409 `CONFLICT`.

### 5.5 Expiry (FLT-22: "the booking becomes Expired and the seats are released")
- `expireBooking(id)` runs one transaction: a conditional update `{ _id, status: PENDING_PAYMENT, holdExpiresAt: { $lte: now } } → EXPIRED`. Only if that matched, it releases the seats of every segment (§4.2 "Release hold n") and deletes the booking's seat assignments (§5.8). So a booking is released **at most once**, however many sweeps or reads race.
- After the commit: the `BOOKING_EXPIRED` notification, and `PaymentsService.onBookingExpired` (PAY-01: "when the hold expires the PaymentIntent is cancelled"; §5.6). A failure in either is logged and never undoes the expiry.
- The sweep runs every minute (cron `HOLD_SWEEP_CRON`, `@nestjs/schedule`; not scheduled in tests). It handles each due booking in its own transaction. Reading a booking also expires it.
- **For FLT-23 / PAY-01:** every payment or confirmation write must include `pendingAndUnexpired(now)` (`{ status: PENDING_PAYMENT, holdExpiresAt: { $gt: now } }`). Then the 10 minutes is exact even between sweep runs.

### 5.6 PAY-01 (payments, in progress)
Payments are implemented in `payments/` (§7.3). The booking modules import `PaymentsModule`, so payments never imports them back (ARCHITECTURE §5): each of `FlightCheckoutService` and `HotelCheckoutService` registers itself as a `PaymentBookingHandler` (`payments/payment-booking-handler.ts`) in `onModuleInit`:
- `getPayable(bookingId, userId, now)`: the caller's own booking, `PENDING_PAYMENT` and inside its hold → `{ amountMinor, currency, holdExpiresAt, latestPaymentId }` (from `priceSnapshot`). Otherwise 404 `NOT_FOUND`, 409 `HOLD_EXPIRED` (also for an `EXPIRED` booking), 409 `INVALID_STATE_TRANSITION`, or (PAY-02: "Payment is blocked until accepted") 409 `POLICIES_NOT_ACCEPTED` while `policyAcceptedAt` is null.
- `getPolicies(bookingId, userId)` / `acceptPolicies(bookingId, userId, now)`: PAY-02 (§7.2a).
- `claimPayment(bookingId, expectedLatestPaymentId, newPaymentId, now)`: compare-and-set on `latestPaymentId` under `pendingAndUnexpired(now)` (§5.5), so of two parallel starts exactly one wins.
- `syncPaymentStatus(bookingId, paymentId, status)`: mirrors the latest payment's status on `booking.paymentStatus`.
- `getStatus(bookingId)`: `{ status, bookingReference }`.

`PaymentsService.onBookingExpired` (called after the expiry commits): every `PENDING`/`FAILED` payment of the booking has its PaymentIntent cancelled and becomes `EXPIRED` (source `SWEEP`); one Stripe can no longer cancel keeps the status Stripe reports.

**Confirmation (FLT-23)**, `confirm(bookingId, paymentId, succeededAt)`, called by the webhook only after Stripe verified the payment; `succeededAt` is when Stripe recorded it (the charge's creation time), never the webhook's arrival. One transaction:
1. Read the booking. Already confirmed by this payment (it is the latest and `confirmedAt` is set, or the booking is `CONFIRMED`/`COMPLETED`) → `ALREADY_CONFIRMED` (webhooks repeat). This includes a booking cancelled since: its refund is the cancellation's, per the tiers, so a re-sent success never refunds it in full. Not `PENDING_PAYMENT`, another payment is the latest, or `succeededAt > holdExpiresAt` → `NOT_CONFIRMABLE`: nothing changes. A success after the hold ended, or after the sweep already expired the booking (its seats released, perhaps sold again), is never confirmed: no overselling, and GEN-11 has no `EXPIRED → CONFIRMED`. The payment is then refunded in full (§7.4 step 6, PAY-03).
2. Conditional update `{ _id, status: PENDING_PAYMENT, latestPaymentId }` → `CONFIRMED`, `confirmedAt`, `paymentStatus: SUCCEEDED`, `bookingReference` (6 × `[A-Z0-9]` from `crypto.randomInt`, `common/booking/booking-reference.ts`) and `passengers.<i>.ticketNumber = <reference>-<i+1>`. A duplicate-key error on either index → a new reference, up to 5 times.
3. Every segment: §4.2 **Confirm n** (`FlightsService.confirmSeats`: `heldCount -= n`, `confirmedCount += n`, conditional on `heldCount >= n`, otherwise the transaction aborts). FLT-28 seat assignments are kept.
4. After the commit: the `BOOKING_CONFIRMED` notification with the reference and the flights (a failure is logged, never undoes the confirmation).

`GET /api/flight-bookings/:id` also returns `bookingReference`, `confirmedAt`, `paymentStatus` and each passenger's `ticketNumber` (the confirmation page).

**E-ticket (FLT-23: "offer a downloadable e-ticket (PDF)")**, `GET /api/flight-bookings/:id/e-ticket`, traveler, owner only (anyone else's, unknown or malformed → 404, ACC-11), once `CONFIRMED`, and still after the trip once `COMPLETED` (GEN-11; otherwise 409 `INVALID_STATE_TRANSITION`). Generated on each request with pdfkit from the booking's snapshots and never stored (`flight-bookings/e-ticket-pdf.ts`: a pure content builder plus a renderer). It shows the reference, every flight with its airports (names from reference data, by code) and its departure and arrival in each airport's local time (GEN-06; a line on the ticket says so, and `+1` marks a next-day arrival), each passenger with ticket number, document, FLT-28 seat (or "on lap" for an infant) and extra bags, and the total paid. It is laid out in the frontend's design system (ticket stubs, Wingo), in A4, and continues on further pages when the passengers do not fit. It reuses the ITN-28 Arabic/bidi helpers and font folder, so Arabic names print correctly; its images are in `flight-bookings/e-ticket-images/` (both copied to `dist` through `nest-cli.json` assets). `application/pdf`, `Content-Disposition: attachment; filename="e-ticket-<reference>.pdf"`, `Cache-Control: no-store`.

### 5.7 `flight_bookings` — `FlightBooking`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `userId` | ObjectId(User) | ✓ | | the session user |
| `holdExpiresAt` | Date \| null | ✓ while `PENDING_PAYMENT` | null | end of the 10-minute hold (FLT-22) |
| `tripType` | enum `ONE_WAY \| ROUND_TRIP` | ✓ | | |
| `segments` | `Segment[]` | ✓ | | 1 or 2, OUTBOUND first |
| `passengers` | `Passenger[]` | ✓ | | FLT-19 |
| `passengerCounts` | `{ adults ≥ 1, children, infants ≤ adults }` | ✓ | | derived from the passengers |
| `priceSnapshot` | `PriceSnapshot` | ✓ | | §5.3 pricing |
| `policySnapshots` | `[{ airlineId, airlineName, baggagePolicy?, cancellationPolicy? }]` | | `[]` | one per distinct airline, written at booking |
| `policyAcceptedAt` | Date \| null | | null | PAY-02: when the traveler accepted the snapshotted policies (§7.2a); required before payment |
| `status` | enum `BookingStatus`: `PENDING_PAYMENT \| CONFIRMED \| COMPLETED \| EXPIRED \| CANCELLED` | ✓ | `PENDING_PAYMENT` | GEN-11 |
| `bookingReference` | string \| null | | null | 6 chars `[A-Z0-9]`; assigned only at confirmation (FLT-23) |
| `confirmedAt` | Date \| null | | null | |
| `completedAt` | Date \| null | | null | GEN-11: when it became `COMPLETED` (its last flight landed) |
| `paymentStatus` | enum `PaymentStatus` \| null | | null | PAY-01 |
| `latestPaymentId` | ObjectId(Payment) \| null | | null | PAY-01 |
| `cancelledAt` | Date \| null | | null | FLT-26 / FLT-06 |
| `cancelledBy` | enum `USER \| AIRLINE \| ADMIN \| SYSTEM` \| null | | null | |
| `cancellationReason` | string \| null | | null | |
| `refundDueMinor` | int \| null | | null | PAY-03 |

**`Segment`** (`_id: false`)
- `direction` (`OUTBOUND | RETURN`), `flightId`, `cabinId`, `cabinClass`.
- `flightSnapshot: { airlineId, airlineName, airlineCode, flightNumber, originAirportId, originCode, originTimeZone, destinationAirportId, destinationCode, destinationTimeZone, departureUtc, arrivalUtc }`. The times follow the flight: a FLT-05 time change moves them on Pending Payment and Confirmed bookings (§4, GEN-06), so the details, the FLT-25 list and its groups, and the e-ticket show the current times.
- `fareSnapshot: { adultMinor, childMinor, infantMinor, currency }`.

**`Passenger`** (keeps `_id`)
| Field | Type | Req | Notes |
|---|---|---|---|
| `fullName` | string | ✓ | FLT-19 "full name" |
| `passengerType` | enum `ADULT \| CHILD \| INFANT` | ✓ | agrees with `dateOfBirth` on the first departure's local date (also enforced by the schema) |
| `dateOfBirth` | string `YYYY-MM-DD` | ✓ | |
| `documentNumber` | string | ✓ | FLT-19 "passport/ID number" |
| `extraBags` | `[{ direction, count: int ≥ 1, weightKgPerBag: > 0 }]` (`_id: false`) | ✓ (may be `[]`) | FLT-19; limits in §5.3 |
| `ticketNumber` | string \| null | | assigned at confirmation (FLT-23); unique |

**`PriceSnapshot`** (`_id: false`): `currency`, `lines`, `totalMinor` (§5.3). The schema checks that `totalMinor` is the sum of the lines.

**E-ticket (FLT-23):** generated on request from the snapshot data. Only available when `status = CONFIRMED`. Nothing extra is stored.

**Cancellation (FLT-26, FLT-06):** only `CONFIRMED → CANCELLED` (GEN-11). FLT-12(a): a booking is cancelled **as a whole** (both segments of a round trip) using the **outbound segment's** tier. `bookingRefund` in `flight-bookings/booking-rules.ts` takes the OUTBOUND segment's airline snapshot from `policySnapshots`, measures the hours to the outbound departure and applies the §0.4 rule to the whole amount paid. The return airline's policy is never used; a departed outbound refunds 0. The refund is computed this way from the snapshotted `cancellationPolicy`; then the confirmed inventory is cancelled, the Refund is created (§7.5), and the user is notified.

**User cancellation (FLT-26, implemented)**, traveler, own booking only (anyone else's, unknown or malformed → 404, ACC-11):
- **`GET /api/flight-bookings/:id/cancellation`** ("after viewing the refund amount"), read only: `{ bookingId, cancellable, reason: null | NOT_CONFIRMED | DEPARTED | FLIGHT_CANCELLED, paidMinor, currency, refundMinor, refundPercent, flatFeeMinor, hoursBeforeDeparture, policy: { airlineId, airlineName, refundable, tiers: [{ daysBeforeDeparture, refundPercent }] } }`. `bookingRefund` on the booking's snapshot, with the outbound departure taken from the **live flight** (a FLT-05 schedule change counts; the snapshot only if the flight can't be read). Blocked (refund 0): not `CONFIRMED` (GEN-11: Pending Payment only expires), a flight of it cancelled by the airline (FLT-06 refunds it in full), the outbound departed ("cancellation after departure is blocked").
- **`POST /api/flight-bookings/:id/cancel`** `{ confirm: true, expectedRefundMinor }` ("and confirming"; 400 otherwise, unknown fields included). One transaction re-reads the booking and its live flights and recomputes the quote; blocked → 409 `INVALID_STATE_TRANSITION` / `FLIGHT_DEPARTED` / `FLIGHT_CANCELLED_BY_AIRLINE`; an amount other than `expectedRefundMinor` (a tier boundary passed) → 409 `REFUND_CHANGED` with the new quote in `details`, nothing changed. Otherwise: conditional `CONFIRMED → CANCELLED` with `cancelledAt`, `cancelledBy: USER`, `refundDueMinor`; Cancel confirmed n on **every** segment; seat assignments deleted (§5.8); `recordRefunds(USER_CANCELLATION, appliedPolicy: { policyVersion, hoursBefore, matchedTierMinHours, refundPercent, flatFeeMinor })` in the same transaction, from every payment that paid for the booking (FLT-27: its paid changes too, §7.5; a refund of 0 records none), and a FLT-27 change waiting for payment released. After the commit: `submitRefund` for each refund (failure logged; the refund sweep resends it) and `BOOKING_CANCELLED` (emailed; sent even with no refund), the refund sending its own `REFUND_ISSUED`. Returns the booking details. Two cancels at once, or one racing the FLT-06 settlement or a confirmation, are serialized by the transaction: one wins, the other gets 409; a re-sent payment success stays `ALREADY_CONFIRMED`, so nothing is refunded twice.

**Indexes**
- `{ bookingReference: 1 }` unique, `partialFilterExpression: { bookingReference: { $type: 'string' } }`
- `{ 'passengers.ticketNumber': 1 }` unique, `partialFilterExpression: { 'passengers.ticketNumber': { $type: 'string' } }`
- `{ userId: 1, createdAt: -1 }`
- `{ 'segments.flightId': 1, status: 1 }` (FLT-29 bookings and passenger export, flight cancellation)
- `{ status: 1, holdExpiresAt: 1 }` (the FLT-22 expiry sweep)
- `{ status: 1, 'segments.flightSnapshot.arrivalUtc': 1 }` (the GEN-11 completion sweep)
- `{ status: 1, createdAt: -1 }` (admin listing, ACC-17)

### 5.8 Seat selection (FLT-28, optional bonus)
FLT-28: "The system shall allow seat selection." A booking already holds a **count** of seats (§4.2 counters, FLT-22); seat selection only records **which** seat label each passenger has. It never changes the counters and costs nothing.

**Seat map (generated, not configured).** Each cabin's seats are generated from its `cabinClass` and `capacity`: every row has the class's letters (`CABIN_SEAT_LETTERS`, §0.5), rows start at **1 in every cabin**, and the last row may be partial. Seat *i* (0-based) is row `floor(i / width) + 1` plus letter `letters[i % width]`. For example, Economy capacity 180 is 1A–30F, and capacity 8 is 1A–1F, 2A, 2B. A label (`^[1-9]\d{0,2}[A-Z]$`) is therefore unique within a cabin, not within a flight; responses always show the cabin class with it. After an FLT-05 capacity cut, a seat already chosen beyond the new capacity stays valid; new choices must be within the current capacity.

**`flight_seat_assignments` — `FlightSeatAssignment`**
| Field | Type | Req | Notes |
|---|---|---|---|
| `flightId` | ObjectId(Flight) | ✓ | |
| `cabinId` | ObjectId | ✓ | the booking segment's cabin (never sent by the client) |
| `seat` | string | ✓ | the label; in the cabin's seat map and capacity when chosen |
| `bookingId` | ObjectId(FlightBooking) | ✓ | |
| `passengerId` | ObjectId | ✓ | the booking passenger's `_id` |
| `createdAt`, `updatedAt` | Date | ✓ | timestamps |

Indexes:
- `{ flightId: 1, cabinId: 1, seat: 1 }` unique ← the database-level guarantee that a seat has at most one holder; also serves the seat map.
- `{ bookingId: 1, passengerId: 1, flightId: 1 }` unique: one seat per passenger per flight; also serves the release by `bookingId`.

**Routes (travelers only; moderators and admins 403, guests 401; the booking's owner only, anyone else's, unknown or malformed booking → 404, ACC-11)**
- **`GET /api/flight-bookings/:id/seats`**, any status. It expires the booking first if its hold has ended (as `GET /api/flight-bookings/:id`). Returns `{ bookingId, status, segments: [{ direction, flightId, flightNumber, cabin: { id, cabinClass, capacity, seatLetters, rowCount }, takenSeats }], passengers: [{ id, fullName, passengerType, seats: [{ direction, seat }] }] }`. `takenSeats` lists every seat held in that cabin (this booking's included), in map order.
- **`PATCH /api/flight-bookings/:id/seat`** (also `EmailVerifiedGuard`, ACC-02): `{ passengerId, direction: OUTBOUND | RETURN, seat }`, all required; `seat` is trimmed and uppercased. One seat for one passenger on one flight; the cabin is that segment's. Choosing the seat the passenger already has changes nothing. Returns the GET body (200).
  - Allowed on a `PENDING_PAYMENT` booking inside its hold, or a `CONFIRMED` one, before **that** flight departs (the live flight must be `SCHEDULED` with `departureUtc > now`, FLT-30). On a round trip, the return seat can still be chosen after the outbound departed. Infants (`INFANTS_OCCUPY_SEAT = false`) cannot choose a seat. A deactivated airline's existing bookings may still choose (ACC-15).
  - It expires the booking first if its hold has ended. Then one transaction:
    1. read the booking and check the status, `direction`, passenger and passenger type;
    2. read the live flight and check the seat against the cabin's map and capacity;
    3. **claim** the booking: `updateOne({ _id, userId, $or: [pendingAndUnexpired(now), { status: CONFIRMED }] }, { $set: { updatedAt: now } })`. This is a real write, so a parallel expiry, which also writes the booking, conflicts with it, and one of the two is retried and sees the other's result. A choice therefore never survives the booking's expiry;
    4. upsert `{ bookingId, passengerId, flightId } → { $set: { cabinId, seat } }`. A change takes the new seat and frees the old one **in the same write**. If someone holds the new seat, the unique index rejects it and the transaction aborts, so the passenger keeps the old seat.
  - A duplicate key on the seat index → 409 `SEAT_TAKEN` (no retry; an ended hold elsewhere is freed by the sweep within a minute). Swapping two passengers' seats needs a free seat in between.

Errors:
- 400 `VALIDATION_FAILED`: a body field, an unknown field, a `direction` the booking does not have (`direction`), an infant (`passengerId`), a seat not in the cabin's map or beyond its capacity (`seat`).
- 404 `NOT_FOUND`: the booking (ACC-11), or a passenger not on it.
- 409 `SEAT_TAKEN`.
- 409 `HOLD_EXPIRED`: the Pending Payment hold has ended (the booking is expired).
- 409 `INVALID_STATE_TRANSITION`: the booking is `CANCELLED` or `COMPLETED`.
- 409 `FLIGHT_NOT_BOOKABLE`: that flight is not Scheduled or has departed.
- 409 `CONFLICT`: the transaction kept conflicting; nothing changed; retry.

**Release.** Every transition that releases a booking's seats deletes its assignments (`deleteMany({ bookingId })`) **in the same transaction**:
- `PENDING_PAYMENT → EXPIRED`: implemented (§5.5).
- `CONFIRMED → CANCELLED`: implemented for FLT-06 (§4) and FLT-26 (§5.7): the assignments are deleted in the cancellation transaction.
- FLT-27 change-flight: implemented (§5.9): only the **replaced flight's** assignments (`deleteMany({ bookingId, flightId: <old flight> })`), in the transaction that applies the change; the other flight's stay.

`PENDING_PAYMENT → CONFIRMED` keeps the seats; `COMPLETED` and departed flights keep them as history.

### 5.9 Change flight (FLT-27)
FLT-27: "The system shall allow a registered user to change a Confirmed flight booking's date or flight (same route and cabin), paying any fare difference via Stripe or receiving a refund of a lower fare, subject to seat availability." Decided with the student: **any airline** on the route (its policies accepted with the change), **one flight per request**, a higher fare paid through the **existing PAY-01 flow** with a 10-minute hold, and a **quote + confirmed amount** (as FLT-26).

**Rules** (`flight-bookings/flight-change-rules.ts`, `planFlightChange`; checked by the quote and again inside the change's transaction, on the flights as they are now):
- The booking is the traveler's (anyone else's, unknown or malformed → 404, ACC-11) and `CONFIRMED` (else 409 `INVALID_STATE_TRANSITION`). `direction` must be on it (400 `direction`).
- The flight being replaced has not departed (live departure; 409 `FLIGHT_DEPARTED`) and no flight of the booking was cancelled by the airline (409 `FLIGHT_CANCELLED_BY_AIRLINE`: FLT-06 refunds it).
- The new flight: known and its airline active (else 404, ACC-15), `SCHEDULED` with a future departure (409 `FLIGHT_NOT_BOOKABLE`), not the current one, the **same origin and destination**, a cabin of the **same `cabinClass`** (400 on `flightId` otherwise). Any date and any airline.
- A round trip keeps its order: the return departs after the outbound arrives (live times; 400 `flightId`).
- A new outbound date must not make a passenger another type by age (FLT-12(b): e.g. an infant turning 2 would need a seat): 400 `flightId`, book again.
- The extra bags on that flight must fit the new airline's maximum (none without a policy) and the new cabin's weight per bag (400 `flightId`); bags are never dropped silently.
- **Price:** the new flight is priced as a new booking of it (`priceBooking`: its cabin's fares now, bags at its airline's extra-bag price now). `oldLegMinor` = the booking's price lines for that direction; `differenceMinor = newLegMinor - oldLegMinor`. The other flight's lines are kept; the new `priceSnapshot` is both.
- **Policies:** one snapshot per airline still on the booking; an airline it already had keeps its snapshot, a new one is snapshotted as it is now. When the airline changes, the PATCH needs `acceptPolicies: true` (PAY-02; else 409 `POLICIES_NOT_ACCEPTED`). FLT-26 then follows the (new) outbound airline's tiers.
- **Seats:** §4.2 Reserve n on the new cabin (409 `INSUFFICIENT_INVENTORY`; the quote checks it too, counting the traveler's own pending hold on that cabin as theirs).

**`flight_booking_changes` — `FlightBookingChange`**
| Field | Type | Req | Notes |
|---|---|---|---|
| `userId`, `bookingId` | ObjectId | ✓ | |
| `direction` | `OUTBOUND \| RETURN` | ✓ | |
| `from` | `{ flightId, cabinId }` | ✓ | the flight it replaces |
| `to` | `Segment` (§5.7) | ✓ | the new flight, snapshotted |
| `seats` | int ≥ 1 | ✓ | adults + children |
| `newPrice` | `PriceSnapshot` | ✓ | the booking's whole price once applied |
| `newPolicySnapshots` | as `policySnapshots` | | |
| `oldLegMinor`, `newLegMinor` | int ≥ 0 | ✓ | |
| `differenceMinor` | int | ✓ | `newLegMinor - oldLegMinor` (schema-checked) |
| `currency` | string | ✓ | |
| `status` | `PENDING_PAYMENT \| APPLIED \| EXPIRED` | ✓ | |
| `holdExpiresAt` | Date \| null | ✓ while `PENDING_PAYMENT` | `min(now + FLIGHT_HOLD_MINUTES, new departure, old departure)` |
| `policyAcceptedAt` | Date \| null | | when the airline changed |
| `latestPaymentId`, `paymentStatus` | | | PAY-01, as on a booking |
| `appliedAt`, `expiredAt` | Date \| null | | |

Lifecycle: `PENDING_PAYMENT → APPLIED | EXPIRED`, every write conditional on the status; a change costing the same or less is inserted `APPLIED`. Changes are never deleted.

Indexes: `{ bookingId: 1 }` unique partial `{ status: 'PENDING_PAYMENT' }` (one change waiting per booking), `{ bookingId: 1, status: 1, createdAt: -1 }`, `{ status: 1, holdExpiresAt: 1 }` (the sweep), `{ 'to.flightId': 1, status: 1 }` (FLT-06).

**Routes** (travelers only, `JwtAuthGuard`, `RolesGuard`; moderators and admins 403, guests 401):
- **`GET /api/flight-bookings/:id/change-flight?direction=&flightId=`**: read only (a change whose hold has ended is released first). Returns `{ bookingId, direction, from, to: { ...flight, seatsAvailable }, oldLegMinor, newLegMinor, differenceMinor, newTotalMinor, currency, airlineChanged, policies, pendingChange }`; `from`/`to` as the booking's segments (GEN-06 times); `policies` = the new airline's `{ airlineId, airlineName, cancellation: { refundable, tiers }, baggage: { extraBagPriceMinor, maxExtraBagsPerPassenger } }` when the airline changes, else null.
- **`PATCH /api/flight-bookings/:id/change-flight`** (also `EmailVerifiedGuard`, ACC-02): `{ direction, flightId, expectedDifferenceMinor: int, acceptPolicies?: boolean }`; unknown fields → 400. Returns 200 `{ change: { id, bookingId, status, direction, flight, differenceMinor, amountDueMinor, refundMinor, currency, holdExpiresAt, paymentStatus, appliedAt, createdAt }, booking }` (`booking` as `GET /api/flight-bookings/:id`).

**The change** (`FlightChangeService.change`), one transaction:
1. Re-read the booking and the flights, recompute the plan. `differenceMinor ≠ expectedDifferenceMinor` → 409 `PRICE_CHANGED` with the new quote in `details.quote`; nothing changed.
2. **Claim the booking** (a real write, conditional on `CONFIRMED` and the old flight still on that segment; else 409 `INVALID_STATE_TRANSITION`), so a cancellation, the FLT-06 settlement, a payment applying another change or a parallel change is serialized with it. Claim the new airline active (ACC-15).
3. Release the booking's change still waiting for payment, if any (this one replaces it; Release hold n), then Reserve n on the new cabin.
4. **`differenceMinor > 0`**: insert the change `PENDING_PAYMENT` (the seats stay held). The traveler pays `amountDueMinor` with `POST /api/payments { bookingType: FLIGHT_CHANGE, bookingId: <change id> }` (§7.3; retry as usual).
5. **Otherwise**: Confirm n on the new cabin, **apply** the change, insert it `APPLIED`, and for a negative difference record the refund (`recordRefunds`, `FLIGHT_CHANGE`, `changeId`, from the booking's payments, §7.5).

After the commit: each refund is sent to Stripe, a replaced change's PaymentIntent is cancelled, and an applied change sends `BOOKING_CHANGED` (in-app only: GEN-01 does not list it). A transaction that keeps conflicting → 409 `CONFLICT`.

**Applying a change** (also by the payment, below): conditional on the booking still `CONFIRMED` on the old flight, `segments.<i>` becomes `to` and `priceSnapshot` / `policySnapshots` the new ones; §4.2 **Cancel confirmed n** on the old flight; the old flight's seat assignments deleted (FLT-28, §5.8). Same reference and ticket numbers.

**Paying a higher fare** (`FlightChangeService` is PAY-01's `PaymentBookingHandler` for `FLIGHT_CHANGE`, registered in `onModuleInit`): `getPayable` is the traveler's change waiting for payment inside its hold, for `differenceMinor` (409 `HOLD_EXPIRED` once expired, `INVALID_STATE_TRANSITION` once applied; no PAY-02 step: accepted in the PATCH; `/api/bookings/FLIGHT_CHANGE/...` policies routes → 404); `claimPayment` / `syncPaymentStatus` on the change; `getStatus` reports `APPLIED` as `CONFIRMED` with the booking's reference. `confirm` (webhook), one transaction:
- this payment already applied it → `ALREADY_CONFIRMED`; another payment is the latest, or the change no longer waits → `NOT_CONFIRMABLE`;
- the success came after the hold, or the booking is no longer `CONFIRMED` on the old flight → the change is released now and `NOT_CONFIRMABLE` (refunded in full, §7.4 step 6);
- otherwise `APPLIED`, Confirm n on the new cabin, and the change applied.

**Expiry** (`FlightChangeHolds`, kept apart from `FlightChangeService` so `FlightCheckoutService` can release changes without a cycle): a change's `PENDING_PAYMENT → EXPIRED` is conditional and only then releases its held seats, so a hold is released once. Due changes are expired by the sweep (`HOLD_SWEEP_CRON`, `expireDue`; not scheduled in tests) and on reading the booking or the quote; after the commit `onBookingExpired(FLIGHT_CHANGE, id)` cancels the PaymentIntent and the traveler is told the booking is unchanged. FLT-26 and FLT-06 release the booking's pending change in their own transaction (§5.7, §4).

Errors: 400 `VALIDATION_FAILED`; 404 `NOT_FOUND`; 409 `INVALID_STATE_TRANSITION`, `FLIGHT_DEPARTED`, `FLIGHT_CANCELLED_BY_AIRLINE`, `FLIGHT_NOT_BOOKABLE`, `INSUFFICIENT_INVENTORY`, `PRICE_CHANGED`, `POLICIES_NOT_ACCEPTED`, `CONFLICT`.

---

## 6. Hotels

### 6.1 `hotels` — `Hotel`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `name` | string | ✓ | | |
| `cityId` | ObjectId(City) | ✓ | | |
| `address` | string | ✓ | | |
| `description` | string | | | |
| `starRating` | int 1–5 | | | |
| `amenities` | string[] | | `[]` | lowercase normalized; used for filtering (HTL-12) **[VERIFY-22]** |
| `images` | Image[] | | `[]` | |
| `timeZone` | IANA string | ✓ | | used for check-in instants, cancellation deadlines and stay completion |
| `checkInTime` | `HH:mm` | ✓ | | set at creation and by `PUT /hotels/:id/policies { checkInTime, checkOutTime }` (HTL-09, sent together, moderator only); shown on the hotel page and snapshotted on bookings |
| `checkOutTime` | `HH:mm` | ✓ | | |
| `cancellationPolicy` | CancellationPolicy \| null | | null | set by `PUT /hotels/:id/policies { cancellationTiers: [{ daysBeforeCheckIn, refundPercent }] }` (HTL-10): unique thresholds, stored as `minHoursBefore = days × 24` with `flatFeeMinor = 0`, `refundable = tiers.length > 0`, replaced as a whole, `version` +1 atomically per PUT. Refund selection is the shared rule above |
| `houseRules` | string | | | |
| `avgRating` | number | ✓ | 0 | kept in sync on review create, edit and delete |
| `reviewCount` | int | ✓ | 0 | |
| `isActive` | boolean | ✓ | true | |

A hotel with no `cancellationPolicy` stays bookable (no requirement blocks it): it is **non-refundable**, and PAY-02 shows exactly that before payment.

**Search (HTL-11, HTL-12, public):** `GET /api/hotels/search?cityId= | countryCode=&checkInDate=&checkOutDate=&guests=&rooms=1&minPriceMinor=&maxPriceMinor=&minRating=&sortBy=NAME&sortOrder=ASC&page=&limit=`. Exactly one of `cityId` (a seeded city) or `countryCode` (a seeded country; every city of it); unknown → 400 `VALIDATION_FAILED` on that field. `guests` 1..`MAX_GUESTS_PER_SEARCH`, `rooms` 1..`MAX_ROOMS_PER_RESERVATION` and ≤ `guests`. Check-out must be after check-in; check-in cannot be in the past in the hotel's time zone (a date past in every zone is a 400; a hotel where it has already passed locally is left out). Lists active hotels with at least `rooms` rooms **free for every night** `[checkInDate, checkOutDate)` — a night is free when `AVAILABLE`, or `HELD` with `heldUntil <= now` (a hold that has ended but is not swept yet; HTL-18: only "an unexpired hold" blocks) — that are `ACTIVE` with `deletedAt = null`, and whose `rooms` largest `maxOccupancy` values sum to ≥ `guests`. One aggregation on `room_availabilities` (`{ hotelId, localDate, status }` index). Returns `Paginated` `{ id, name, address, cityId, countryCode, starRating, amenities, image (first photo or null), checkInTime, checkOutTime, avgRating, reviewCount, freeRoomCount, pricePerNightMinor, currency }`. Served by `hotel-bookings` (`HotelSearchController`, registered before `GET /hotels/:id`).

**Filters and sorting (HTL-12):** a hotel's price per night (`pricePerNightMinor`) is the lowest current `basePriceMinor` (as HTL-15 shows it and HTL-16 charges it) among its **qualifying rooms**, the rooms free for the whole stay above; one `BOOKING_CURRENCY`, so minor units compare directly. All optional:
- `minPriceMinor` / `maxPriceMinor`: integers 0..`MAX_AMOUNT_MINOR`, inclusive, either alone; `maxPriceMinor < minPriceMinor` → 400 on `maxPriceMinor`. Applied to that price only (a dearer free room inside the range does not qualify the hotel).
- `minRating`: a number `MIN_REVIEW_RATING`..`MAX_REVIEW_RATING` (decimals allowed, averages have one decimal); keeps hotels with `reviewCount > 0` and `avgRating >= minRating`, so unrated hotels are left out.
- `sortBy`: `NAME` (default, the HTL-11 order), `PRICE` (`pricePerNightMinor`) or `RATING` (`avgRating`; unrated hotels count as 0); `sortOrder`: `ASC` (default) or `DESC` (`SortOrder`, `common/enums`). Ties go by `name`, then `_id`, ascending, so paging is stable.
- The price is not stored on the hotel, so the candidates (already bounded by place and free rooms) are ordered in memory (`orderSearchResults`) and only the requested page's hotels are loaded; `total` counts the hotels left after every filter.

**Free rooms (HTL-02, HTL-15):** `GET /api/hotels/:id?checkInDate&checkOutDate` lists `availableRooms`, one page of them (GEN-05): `{ items, page, limit, total }` paged by `roomsPage` and `roomsLimit` (default 1 and 10, at most 100; `page` and `limit` keep paging the reviews), `null` without dates. The rooms are the hotel's `ACTIVE`, non-deleted rooms free for every night of the stay (same rule as the search), each item with `{ id, roomNumber, roomType, bedCount, maxOccupancy, bedConfiguration, amenities, images, currency, pricePerNightMinor, nightCount, totalMinor, nights: [{ localDate, priceMinor }] }`. `pricePerNightMinor` is the room's current `basePriceMinor`, and `totalMinor = nightCount × pricePerNightMinor`, exactly what HTL-16 would charge now.

**`GET /api/hotels/:id/rooms/available?checkInDate&checkOutDate&page&limit`** (HTL-15, Project Description §8.5), public: the same rooms as `availableRooms` above (`HotelsService.listAvailableRooms` → `findAvailableRooms`, after the same hotel and date checks as the details), paged (GEN-05). Both dates are required here (400 otherwise; check-out after check-in; check-in not before today in the hotel's zone). Unknown, malformed or deactivated hotel → 404 (ACC-15). Returns `{ hotelId, checkInDate, checkOutDate, nightCount, items, page, limit, total }`; nothing free → `items: []`, `total: 0`.

`POST /hotels` (HTL-01), admin only, and `PATCH /hotels/:id` (HTL-01), by the assigned hotel moderator only. `PATCH` edits `name`, `address`, `cityId`, `description`, `starRating` and `amenities`, adds `photos` and removes `removePhotoIds`. A new city also sets `timeZone` from the city, or from an optional `timeZone` sent with it. Photos go through the shared GEN-08 pipeline (JPG/PNG, ≤ 5 MB, ≤ `MAX_IMAGES_PER_ENTITY` per hotel). Removed photos have their stored files deleted after the update. If the hotel's photos changed during the request, return 409 `HOTEL_PHOTOS_CHANGED` and apply nothing.
Indexes: `{ cityId: 1, isActive: 1 }`, `{ name: 'text', description: 'text' }`, `{ cityId: 1, avgRating: -1 }`

### 6.2 `rooms` — `Room` (individually bookable)
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `hotelId` | ObjectId(Hotel) | ✓ | | |
| `roomNumber` | string | ✓ | | unique within the hotel |
| `roomType` | string | ✓ | | e.g. `DOUBLE`, `SUITE` |
| `maxOccupancy` | int ≥1 | ✓ | | |
| `bedCount` | int ≥1 | | | number of beds; required by `POST /hotels/:id/rooms` |
| `bedConfiguration` | string | | | |
| `amenities` | string[] | | `[]` | |
| `images` | Image[] | | `[]` | |
| `basePriceMinor` | int | ✓ | | default nightly price when availability rows are created; `POST /hotels/:id/rooms` requires > 0 |
| `currency` | string | ✓ | | equals `BOOKING_CURRENCY` |
| `status` | enum `ACTIVE \| INACTIVE` | ✓ | `ACTIVE` | |
| `deletedAt` | Date \| null | | null | |

`POST /hotels/:id/rooms` (HTL-03) takes JSON, or multipart/form-data with optional `photos` (GEN-08: JPG/PNG, ≤ 5 MB, ≤ `MAX_IMAGES_PER_ENTITY`) stored in `images`; numeric fields sent as multipart strings are converted. Stored files are deleted again if the room can't be saved (e.g. `ROOM_NUMBER_TAKEN`). The response includes `images`.

`GET /hotels/:id/rooms/:roomId` (HTL-05, HTL-06), hotel moderator of that hotel only (ACC-11 as for the other room routes): the room as `POST` returns it, `INACTIVE` rooms included and deleted ones a 404, plus `today` (the hotel's local date) and `dateRanges: [{ startDate, endDate, nightCount, status, blockedReason }]`, its nights from `today` onward as runs of consecutive dates with the same `status` (`AVAILABLE | BLOCKED | HELD | BOOKED`) and `blockedReason`. Declared after `GET /hotels/:id/rooms/available`, so that segment is never read as a room id. Feeds the M-16 edit page.

`PATCH /hotels/:id/rooms/:roomId` (HTL-05) edits `bedCount`, `maxOccupancy` and `basePriceMinor` (at least one). A new price is also applied to the room's `AVAILABLE`/`BLOCKED` nights from today onward; `HELD`/`BOOKED` and past nights keep their price, so existing reservations are unaffected.

`PATCH /hotels/:id/rooms/:roomId { status: 'INACTIVE' }` (HTL-06, sent alone) deactivates a room: 409 `ROOM_HAS_FUTURE_BOOKINGS` if it has `HELD`/`BOOKED` nights from today onward, otherwise `status = INACTIVE` (availability rows are kept). Inactive rooms are excluded from search and can no longer be edited or given availability. There is no reactivation route yet.

`DELETE /hotels/:id/rooms/:roomId` (HTL-06), served by `hotel-bookings` because it owns the booking history:
- Allowed only for a room that has **never been reserved**: if any `hotel_bookings` document in any status references the room, or a night is `HELD`/`BOOKED` or has a `bookingId`, return 409 `ROOM_HAS_BEEN_RESERVED` (deactivate it instead).
- Otherwise soft delete: set `status = INACTIVE` and `deletedAt`, and delete all of its remaining `AVAILABLE`/`BLOCKED` rows. The room number stays taken because the `{ hotelId, roomNumber }` unique index still covers it.

Indexes: `{ hotelId: 1, roomNumber: 1 }` unique, `{ hotelId: 1, status: 1 }`

### 6.3 `room_availabilities` — `RoomAvailability` (one document per room per night)
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `roomId` | ObjectId(Room) | ✓ | | |
| `hotelId` | ObjectId(Hotel) | ✓ | | copied from the room |
| `localDate` | `YYYY-MM-DD` | ✓ | | the night that starts on this date |
| `status` | enum `AVAILABLE \| BLOCKED \| HELD \| BOOKED` | ✓ | `AVAILABLE` | |
| `priceMinor` | int | ✓ | | nightly price |
| `currency` | string | ✓ | | |
| `bookingId` | ObjectId(HotelBooking) \| null | | null | set when `HELD`/`BOOKED` |
| `heldUntil` | Date \| null | | null | set when `HELD` |
| `blockedReason` | string \| null | | null | set when `BLOCKED` |

**Semantics**
- A night is bookable **only if** a row exists with status `AVAILABLE`.
- A stay covers the nights `[checkInDate, checkOutDate)`; the check-out date is exclusive.
- `POST …/availability` (HTL-04) bulk-inserts a date range (both ends included), at most `MAX_AVAILABILITY_RANGE_DAYS` nights. Ranges must not overlap: if any date already has a row, the whole request fails with 409 `AVAILABILITY_OVERLAP` and nothing is inserted.
- `GET /hotels/:id/availability?startDate&endDate` (HTL-08), moderator only, served by `hotel-bookings` because it reads booking references: lists the active rooms, one page at a time (GEN-05: `page`, `limit`, default 1 and 10; rooms in natural room-number order, then id; nights read only for that page's rooms), each with its nights in the range (both ends included, at most `MAX_AVAILABILITY_RANGE_DAYS`) as `AVAILABLE`, `BOOKED` (with the booking's `bookingReference`) or `BLOCKED` (with `blockedReason`). `HELD` nights are shown as `BOOKED` with a null reference until confirmation; dates without a row are omitted. Response `{ hotelId, startDate, endDate, items: [{ roomId, roomNumber, roomType, nights }], page, limit, total }`.
- `PATCH …/availability` (HTL-05): body `{ startDate, endDate, remove: true }` removes the nights in the range, or `{ startDate, endDate, priceMinor }` reprices them (exactly one of `remove`, `priceMinor` and `status`). `PATCH …/availability` (HTL-06) with `{ startDate, endDate, status: 'BLOCKED', blockedReason? }` blocks the `AVAILABLE` nights in the range, and `status: 'AVAILABLE'` unblocks the `BLOCKED` ones and clears the reason; a reason is only allowed when blocking. It must never modify `HELD`/`BOOKED` rows; filter with `status: { $in: ['AVAILABLE','BLOCKED'] }`. Removing or blocking a range that contains a `HELD` (Pending Payment) or `BOOKED` (Confirmed) night returns 409 `ROOM_HAS_FUTURE_BOOKINGS` and changes nothing; repricing and unblocking skip those nights.

**Indexes**
- `{ roomId: 1, localDate: 1 }` unique ← the database-level guarantee against double booking
- `{ hotelId: 1, localDate: 1, status: 1 }` (hotel availability view, HTL-08; search)
- `{ status: 1, heldUntil: 1 }` (sweep)
- `{ bookingId: 1 }`

---

## 7. Hotel booking, reviews, payments

### 7.1 `hotel_bookings` — `HotelBooking`
Creating a reservation requires a verified email (ACC-02: `EmailVerifiedGuard`, 403 `EMAIL_NOT_VERIFIED`).

State machine (GEN-11, shared `booking-lifecycle.ts`): `PENDING_PAYMENT → CONFIRMED | EXPIRED`; `CONFIRMED → COMPLETED | CANCELLED`. There is no `PENDING_PAYMENT → CANCELLED`.

| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `userId` | ObjectId(User) | ✓ | | |
| `hotelId` | ObjectId(Hotel) | ✓ | | every room must belong to this hotel |
| `rooms` | `[{ roomId, roomNumber, roomType, maxOccupancy, adults, childAges, pricePerNightMinor, nights: [{ localDate, priceMinor }], subtotalMinor }]` (`_id: false`) | ✓ | | 1..`MAX_ROOMS_PER_RESERVATION` rooms, no duplicates. HTL-16: each room has ≥1 guest and `adults + childAges.length ≤ maxOccupancy`; each child age 0..17; `subtotalMinor = nights × pricePerNightMinor` (the room's price at booking time) |
| `checkInDate` | `YYYY-MM-DD` | ✓ | | ≥ today in `hotel.timeZone` |
| `checkOutDate` | `YYYY-MM-DD` | ✓ | | > `checkInDate` |
| `nightCount` | int | ✓ | | |
| `guestCount` | int ≥1 | ✓ | | the sum of every room's adults and children; at least one adult per reservation (HTL-16) |
| `status` | enum `BookingStatus` | ✓ | `PENDING_PAYMENT` | |
| `holdExpiresAt` | Date | ✓ | | `now + HOTEL_HOLD_MINUTES` |
| `priceSnapshot` | `{ currency, totalMinor }` | ✓ | | sum of the room subtotals |
| `policySnapshot` | `{ cancellationPolicy \| null, houseRules, checkInTime, checkOutTime, timeZone }` \| null | | null | PAY-02: written **at the hold** (HTL-18 `book()`), from the hotel as it is then; a null `cancellationPolicy` means non-refundable. GET policies shows it and accepting stamps `policyAcceptedAt`, so a later moderator change never alters what the guest accepted |
| `policyAcceptedAt` | Date \| null | | null | |
| `bookingReference` | string \| null | | null | assigned at confirmation |
| `confirmedAt` / `completedAt` | Date \| null | | null | |
| `paymentStatus` / `latestPaymentId` | as in FlightBooking | | null | |
| `cancelledAt` / `cancelledBy` / `cancellationReason` / `refundDueMinor` | as in FlightBooking (`cancelledBy`: `USER \| HOTEL \| ADMIN \| SYSTEM`) | | null | |

**`POST /api/hotel-bookings` (HTL-16, HTL-18)**, traveler only (`JwtAuthGuard`, `RolesGuard`, `EmailVerifiedGuard`). Body `{ hotelId, checkInDate, checkOutDate, rooms: [{ roomId, adults, childAges? }] }`; prices are never sent. An unknown or inactive hotel → 404; check-in in the past in the hotel's zone → 400. First, reservations whose hold has ended but still hold one of the requested nights are expired (so only an unexpired hold blocks). Then one **transaction** (`HotelCheckoutService.book`):
1. `claimActiveHotel` (a write, so an ACC-15 deactivation racing this conflicts) — inactive → 404.
2. Read the rooms in the transaction: a room not in this hotel → 404 `NOT_FOUND` on `rooms.<i>.roomId`; a room not `ACTIVE` or with `deletedAt` → 409 `ROOMS_UNAVAILABLE` (HTL-06). Room deactivation, room deletion and the availability block/remove PATCH write the room's AVAILABLE nights in their own transaction, so a hold racing any of them always loses or wins cleanly.
3. Each room's guests ≤ its `maxOccupancy`, and ≥1 guest → else 400 on `rooms.<i>`.
4. Per room, `updateMany({ roomId, localDate: { $in: nights }, status: 'AVAILABLE' }, { $set: { status: 'HELD', bookingId, heldUntil, priceMinor: room.basePriceMinor } })`. If the total `modifiedCount !== rooms × nights`, abort and return 409 `ROOMS_UNAVAILABLE`: nothing stays held.
5. Insert the booking: `PENDING_PAYMENT`, `holdExpiresAt = now + HOTEL_HOLD_MINUTES`, each room priced `nights × basePriceMinor` read in the transaction.

A transient error that outlasts `withTransaction`'s retries → 409 `CONFLICT` (nothing held). (Atlas runs a replica set, so transactions are available.)

**`GET /api/hotel-bookings/:id`** (HTL-18; HTL-20 "open full details"): the owner's reservation, or for an admin any reservation, read only (ACC-11, ACC-17); another traveler's, unknown or malformed → 404 (ACC-11); a moderator → 403. A Pending Payment reservation whose hold has ended is expired first. Also returns `review`: the reservation's review (§7.2 view, hidden or not) or null (HTL-23), so the guest can edit or delete it by its id, and `cancelledAt`, `cancelledBy` (`USER | HOTEL | ADMIN | SYSTEM`), `cancellationReason` and `refundDueMinor` (all null unless `CANCELLED`, HTL-21).

**`GET /api/hotel-bookings`** (HTL-20), traveler only (`JwtAuthGuard`, `RolesGuard`; no verified email needed). Query `group` = `UPCOMING` (default) | `PAST` | `CANCELLED`, plus `page` / `limit` (GEN-05); returns `Paginated<{ id, status, bookingReference, hotel: { id, name }, rooms: [{ roomId, roomNumber, roomType, adults, childAges }], checkInDate, checkOutDate, nightCount, guestCount, price: { currency, totalMinor }, createdAt, cancelledAt }>` of the signed-in user's reservations only (`HotelCheckoutService.listForUser`). Only booked reservations are listed: `PENDING_PAYMENT` and `EXPIRED` never are (an in-progress checkout is opened by id), so the list is read only and expires nothing. "Today" is the date in the reservation's hotel zone (`policySnapshot.timeZone`, UTC if none), computed in the query (`$dateToString` with that zone), so grouping is exact per hotel and still paginates in MongoDB.
- `UPCOMING`: `CONFIRMED` and `checkOutDate >= today` (a stay in progress included); `checkInDate` ascending.
- `PAST`: `COMPLETED`, or `CONFIRMED` with `checkOutDate < today` (a finished stay stays Confirmed until the completion sweep, after check-out time); `checkOutDate` descending.
- `CANCELLED`: `CANCELLED`; `cancelledAt` descending.

Ties are broken by `_id`. The `{ userId: 1, createdAt: -1 }` index narrows each query to the user's reservations.

**`GET /api/hotels/:id/reservations`** (HTL-22), hotel moderator only (`JwtAuthGuard`, `RolesGuard`, `HOTEL_MODERATOR`), served by `hotel-bookings` (`HotelReservationsController`, `HotelBookingsService.listForHotel`) because the reservations belong to it. ACC-11 through `HotelsService.assertManagedHotel`: a hotel other than the assigned one (or a malformed id) → 403 `FORBIDDEN`; the assigned hotel deactivated → 404 `NOT_FOUND`. Query `status?` (`CONFIRMED | COMPLETED | CANCELLED`), `from?` / `to?` (`YYYY-MM-DD`, `to >= from`), `checkInDate?` (`YYYY-MM-DD`: only the stays that check in that day, the arrivals; it combines with the other filters), `page` / `limit` (GEN-05). Only booked reservations are shown: `PENDING_PAYMENT` and `EXPIRED` never are. `from` / `to` keep stays with a night in the range: `checkInDate <= to` and `checkOutDate > from`. Sorted by `checkInDate`, then `_id`, ascending (the `{ hotelId, checkInDate }` index). Returns `Paginated<{ id, bookingReference, status, guest: { id, name }, guestCount, rooms: [{ roomId, roomNumber, roomType, adults, childAges }], checkInDate, checkOutDate, nightCount, createdAt, confirmedAt, cancelledAt }>`. The guest is the booker's name only (`UsersService.findPublicAuthorsByIds`), never the email; a deactivated guest keeps their name since the stay is real.

**Transitions**
- **Expiry sweep** (HTL-18, `HOLD_SWEEP_CRON`; also on read and before a new hold): for each booking `PENDING_PAYMENT` with `holdExpiresAt <= now`, run a transaction: conditional status → `EXPIRED`, then set its `HELD` rows (by `bookingId`) back to `AVAILABLE` with `bookingId = null` and `heldUntil = null`. Only the call whose conditional update matched releases, so a reservation is released once. After commit, `PaymentsService.onBookingExpired(HOTEL, id)` (PAY-01 placeholder: cancel the PaymentIntent). No notification (GEN-01 does not list expiry).
- **Confirm (HTL-17, `HotelCheckoutService.confirm`):** the same rules as flights (§5.6 "Confirmation"): only after Stripe verified the payment, only if Stripe recorded it within the hold, the reservation is still `PENDING_PAYMENT` and this is its latest payment (otherwise `NOT_CONFIRMABLE`, refunded in full, §7.4 step 6). One transaction: conditional update → `CONFIRMED`, `confirmedAt`, `paymentStatus: SUCCEEDED`, a new `bookingReference`; then `HotelsService.bookHeldNights`: the reservation's rows `HELD → BOOKED` with `heldUntil = null`, which must be all rooms × nights or the transaction aborts. After the commit, `BOOKING_CONFIRMED` with the hotel, dates, rooms, guests and total. `GET /api/hotel-bookings/:id` also returns `bookingReference`, `confirmedAt`, `paymentStatus` and `refund` (§7.5).
- **Cancel (HTL-21, implemented):** see "User cancellation (HTL-21)" below.

**User cancellation (HTL-21)**, traveler, own reservation only (`JwtAuthGuard`, `RolesGuard`, `TRAVELER`; no verified email needed; anyone else's, unknown or malformed → 404, ACC-11; a moderator or admin → 403). Cancelled **as a whole**: no partial cancellation.
- Refund (SCHEMA §0.4, the shared `tierRefund` in `flight-bookings/booking-rules.ts`): the hotel's tiers from `policySnapshot.cancellationPolicy` (HTL-10, as accepted at the hold, PAY-02), on the **full total** `priceSnapshot.totalMinor`, by the hours left before check-in = `checkInDate` at `policySnapshot.checkInTime` in `policySnapshot.timeZone` (`checkInAt`). No policy, non-refundable or no tier → 0. A reservation without a snapshot uses the hotel's current policy (as GET policies shows it); a hotel that can't be read gives 0.
- "Before the check-in date": allowed only while today in the hotel's zone `< checkInDate`; on the check-in date itself it is blocked. So every night is still ahead when a reservation is cancelled.
- **`GET /api/hotel-bookings/:id/cancellation`** ("after viewing the refund"), read only: `{ bookingId, cancellable, reason: null | NOT_CONFIRMED | CHECK_IN_REACHED, paidMinor, currency, refundMinor, refundPercent, flatFeeMinor, hoursBeforeCheckIn, policy: { hotelId, hotelName, refundable, tiers: [{ daysBeforeCheckIn, refundPercent }] } }` (`quoteHotelCancellation`). A blocked quote shows refund 0.
- **`POST /api/hotel-bookings/:id/cancel`** `{ confirm: true, expectedRefundMinor }` (400 otherwise, unknown fields included). One transaction (`HotelCheckoutService.cancelByUser`) re-reads the reservation and recomputes the quote; blocked → 409 `INVALID_STATE_TRANSITION` (not `CONFIRMED`: pending, expired, completed or cancelled) / `CHECK_IN_REACHED`; an amount other than `expectedRefundMinor` (a tier boundary passed) → 409 `REFUND_CHANGED` with the new quote in `details`, nothing changed. Otherwise: conditional `CONFIRMED → CANCELLED` with `cancelledAt`, `cancelledBy: USER`, `cancellationReason: null`, `refundDueMinor`; `HotelsService.releaseBookedNights`: every `BOOKED` night of every room → `AVAILABLE`, `bookingId: null` (a count other than rooms × nights is logged, never blocks the cancellation); `recordRefund(USER_CANCELLATION, appliedPolicy: { policyVersion, hoursBefore, matchedTierMinHours, refundPercent, flatFeeMinor })` in the same transaction (a refund of 0 records none). After the commit: `submitRefund` (failure logged; the refund sweep resends it) and `BOOKING_CANCELLED` (emailed; sent even with no refund), the refund sending its own `REFUND_ISSUED`. Returns the reservation details. Two cancels at once are serialized by the transaction: one wins, the other gets 409, and only one refund exists (unique `paymentId`).
- **Complete (GEN-11; HTL-23 "a Confirmed reservation becomes Completed once its check-out date has passed"):** `HotelCheckoutService.completeFinishedStays`, every 15 minutes (`COMPLETION_SWEEP_CRON`; not scheduled in tests). A reservation completes once `checkOutDate` at `policySnapshot.checkOutTime`, in `policySnapshot.timeZone`, has passed (no snapshot: `DEFAULT_CHECK_OUT_TIME` in UTC; a check-out time skipped by a clock change means one hour later). Candidates are `CONFIRMED` with `checkOutDate <=` tomorrow in UTC (the `{ status, checkOutDate }` index); each is one conditional update on `status: CONFIRMED` setting `COMPLETED` and `completedAt`, so a cancelled reservation is never completed and parallel sweeps complete it once. Each one completed then gets one in-app `REVIEW_ELIGIBLE` notification (not emailed; best effort): "How was your stay at <hotel>?", payload `{ bookingType: HOTEL, bookingId }`.

**Indexes**
- `{ bookingReference: 1 }` unique, partial `$type: 'string'`
- `{ userId: 1, createdAt: -1 }`
- `{ hotelId: 1, checkInDate: 1 }` (HTL-22)
- `{ status: 1, holdExpiresAt: 1 }`
- `{ status: 1, checkOutDate: 1 }`

### 7.2 `reviews` — `Review`
| Field | Type | Req | Notes |
|---|---|---|---|
| `hotelBookingId` | ObjectId(HotelBooking) | ✓ | unique |
| `hotelId` | ObjectId(Hotel) | ✓ | |
| `authorUserId` | ObjectId(User) | ✓ | must be the booking owner |
| `rating` | int 1–5 | ✓ | |
| `text` | string \| null | | default null; trimmed, max `MAX_REVIEW_TEXT_LENGTH` (1000, HTL-23); null = rating only ("an optional review") |
| `moderation` | Moderation | ✓ | |
| `editedAt` | Date \| null | | |

- Eligibility (HTL-23): booking `status = COMPLETED` and owned by the author. **[VERIFY-23]**: any submission window (none is enforced: the requirement names none).
- One review per reservation, whatever its number of rooms (unique `hotelBookingId`).
- Create, edit and delete recompute `hotel.avgRating` (rounded to 1 decimal; 0 with no review) and `hotel.reviewCount` **in the same transaction** as the write (`HotelBookingsService.recomputeHotelRating`). A hidden review is excluded from the aggregate. Parallel writes for one hotel all write the hotel document, so they conflict and `withTransaction` retries them: the stats always match the reviews.
- Moderator replies (HTL-26, bonus, implemented): `replies: [{ _id, moderatorUserId, text, createdAt }]` on the review, oldest first, at most `MAX_REPLIES_PER_REVIEW` (50; an input bound, since the thread lives in the review document). See **`POST /api/reviews/:id/reply`** below.

View (POST, PATCH, booking details): `{ id, hotelBookingId, hotelId, rating, text, isHidden, createdAt, editedAt, replies: [{ id, text, createdAt }] }`. All three routes are traveler only (`JwtAuthGuard`, `RolesGuard`, `TRAVELER`; no verified email needed): no session → 401, a moderator or admin → 403.

**`POST /api/hotel-bookings/:id/review`** (HTL-23). Body `{ rating, text? }`: `rating` an integer 1..5; `text` a string, trimmed, at most 1000 characters, `""` / whitespace / null = no text; unknown fields → 400 (the hotel comes from the reservation). One transaction: the reservation `{ _id, userId }` (unknown, malformed or someone else's → 404 `NOT_FOUND`, ACC-11); not `COMPLETED` → 409 `RESERVATION_NOT_COMPLETED`; a review already exists → 409 `REVIEW_ALREADY_EXISTS`; insert; recompute. A duplicate key from a parallel submission (thrown out of the aborted transaction) is also `REVIEW_ALREADY_EXISTS`, so exactly one of many parallel submissions wins. → 201 with the view.

**`PATCH /api/reviews/:id`** (HTL-23 "later edit"). Body: any non-empty subset of `{ rating, text }` with the same rules (none → 400; `text: null` or `""` removes the text, the rating stays). One transaction: read the review (unknown, malformed or someone else's **hidden** review → 404; someone else's → 403 `FORBIDDEN`, as for comments BLG-07); hidden by an admin → 403 (it can still be deleted); conditional update on `moderation.isHidden != true` setting the fields and `editedAt` (no match → 404); recompute. → 200 with the view.

**`DELETE /api/reviews/:id`** (HTL-23 "or delete it"). Hard delete, hidden or not; the same 404 / 403 rules. One transaction: delete (already deleted → 404), resolve its OPEN reports as `DELETED` through the `onContentRemoved` handler registered by administration (§9, as for comments), recompute. → 204. The reservation can then be reviewed again.

**`GET /api/hotels/:id/reviews?page=&limit=`** (HTL-24 "view a hotel's average rating, number of ratings and reviews (newest first, paginated)"), public (guests and registered users), served by `hotel-bookings` (`HotelDetailsController`, `HotelBookingsService.listHotelReviews`), which owns reviews. An unknown, malformed or deactivated hotel → 404 `NOT_FOUND`, as `GET /api/hotels/:id` (ACC-15); invalid `page` / `limit` or an unknown parameter → 400. Returns `{ hotelId, avgRating, reviewCount, items: [{ id, rating, text, authorName, createdAt, editedAt, replies: [{ id, text, createdAt }] }], page, limit, total }`:
- `avgRating` / `reviewCount` are the hotel's stored stats (recomputed with every review write, above; `HotelsService.findActiveSummariesByIds`).
- `items` are the visible reviews (`moderation.isHidden: false`; a hidden one is in neither the list nor the stats, so for guests and other users `total = reviewCount`; GEN-10: an admin also gets every hidden review and a reviewer their own, each flagged `isHidden: true`, so their `total` can be higher, see §0 `Moderation`), sorted `createdAt` then `_id`, descending (the `{ hotelId, 'moderation.isHidden', createdAt }` index). A rating-only review has `text: null`. The author is shown by name only, "Deleted user" when deactivated (ACC-12); never the email.
- `unanswered=true` (optional, `true` / `false` only, else 400) keeps only the reviews the hotel has not replied to (`'replies.0': { $exists: false }`, so a missing and an empty `replies` both count), for the moderator's reviews inbox (HTL-26, M-18). `total` then counts those reviews; `avgRating` and `reviewCount` stay the hotel's.
- The same reviews (the same private `listVisibleReviews`) are also embedded in `GET /api/hotels/:id` as `reviews`.

**`POST /api/reviews/:id/reply`** (HTL-26 "allow a hotel moderator to reply to a review"), hotel moderator only (`JwtAuthGuard`, `RolesGuard`, `HOTEL_MODERATOR`): no session → 401, a traveler or admin → 403. Body `{ text }`: trimmed, 1..`MAX_REVIEW_REPLY_LENGTH` (1000) characters; unknown fields → 400. Rules (`HotelBookingsService.replyToReview`):
- An unknown, malformed or hidden review → 404 (a hidden review is not public, GEN-10). Then `HotelsService.assertManagedHotel(review.hotelId)` (ACC-11): a review of another hotel → 403 `FORBIDDEN`; the moderator's hotel deactivated → 404.
- Each call **adds one reply** to the review's thread (a thread, not one editable reply). The append is one conditional `updateOne({ _id, 'moderation.isHidden': { $ne: true }, 'replies.<MAX-1>': { $exists: false } }, { $push })`, so parallel replies never pass the cap → 409 `REPLY_LIMIT_REACHED`; a review deleted or hidden meanwhile → 404.
- Replies don't change `avgRating` / `reviewCount`. They are shown under the review, oldest first, as the hotel's (`{ id, text, createdAt }`; the moderator is never named) in `GET /api/hotels/:id` `reviews.items[].replies`, in `GET /api/hotels/:id/reviews` `items[].replies` (HTL-24) and in the author's review view; they are kept when the author edits the review and removed with it.
- After the write, the reviewer gets an in-app `REVIEW_REPLIED` notification (not emailed; best effort), "<hotel> replied to your review", payload `{ providerType: HOTEL, providerId: hotelId }`.
- → 201 `{ id, reviewId, hotelId, text, createdAt }`.
- An admin can't hide a single reply: hiding the review (GEN-10) hides its thread with it.

Indexes: `{ hotelBookingId: 1 }` unique, `{ hotelId: 1, 'moderation.isHidden': 1, createdAt: -1 }`, `{ authorUserId: 1 }`

### 7.2a PAY-02: provider policies before payment
PAY-02: "Before payment, the system shall show the provider's policies (airline: cancellation and baggage policies; hotel: cancellation policy and check-in/check-out times) and require an acceptance checkbox. Payment is blocked until accepted, and acceptance is stored with a timestamp."

Routes in `payments/booking-policies.controller.ts`; each booking module answers through its registered `PaymentBookingHandler` (§5.6). `:type` is `FLIGHT` or `HOTEL` in any case; anything else → 404. Traveler only; the caller's own booking only (anyone else's, unknown or malformed → 404, ACC-11).

**`GET /api/bookings/:type/:id/policies`** (`JwtAuthGuard`, `RolesGuard`). The booking is expired first if its hold has ended. The policies are those **in force when the seats or rooms were held** (flights: `policySnapshots`, FLT-22; hotels: `policySnapshot`, §7.1), never the provider's current ones. No cancellation policy, or no tiers → `{ refundable: false, tiers: [] }` (non-refundable: "if no tier applies, the refund is 0%").
- FLIGHT: `{ bookingType, bookingId, status, holdExpiresAt, accepted, policyAcceptedAt, airlines: [{ airlineId, airlineName, cancellation: { refundable, tiers: [{ daysBeforeDeparture, refundPercent }] }, baggage: { extraBagPriceMinor (null = no policy), maxExtraBagsPerPassenger (0 = no extra bags) } }], freeBaggage: [{ direction, flightNumber, cabinClass, freeBagCount, maxWeightKgPerBag }] }`. `freeBaggage` is each flight's cabin allowance (FLT-04; its weight is also each extra bag's limit, FLT-08), read from the flight because bookings do not snapshot it.
- HOTEL: `{ bookingType, bookingId, status, holdExpiresAt, accepted, policyAcceptedAt, hotel: { id, name, checkInTime, checkOutTime, timeZone, houseRules, cancellation: { refundable, tiers: [{ daysBeforeCheckIn, refundPercent }] } } }`. A reservation made before snapshots existed shows the hotel's current policies.

**`POST /api/bookings/:type/:id/accept-policies`** (also `EmailVerifiedGuard`: part of booking, ACC-02). Body `{ accepted: true }`, the checkbox; anything else (false, missing, other fields) → 400.
- The booking is expired first if its hold has ended. Then one conditional update `{ _id, userId, status: PENDING_PAYMENT, holdExpiresAt > now, policyAcceptedAt: null }` → `policyAcceptedAt = now` ("acceptance is stored with a timestamp").
- Accepting again returns the stored acceptance unchanged (parallel accepts keep one timestamp). Never accepted and the hold ended → 409 `HOLD_EXPIRED`; not Pending Payment → 409 `INVALID_STATE_TRANSITION`.
- Returns the policies view with `accepted: true` and `policyAcceptedAt`.
- It **never changes the booking's status**: a booking is confirmed only after Stripe verified its payment (PAY-01 webhook, §7.4). `POST /api/payments` and its retry return 409 `POLICIES_NOT_ACCEPTED` until this is done.

### 7.3 `payments` — `Payment`
Starting a payment requires a verified email (ACC-02: `EmailVerifiedGuard`, 403 `EMAIL_NOT_VERIFIED`).

State machine (`payments/payment-lifecycle.ts`; every write is conditional on the allowed `from` statuses):
- `PENDING → PROCESSING | SUCCEEDED | FAILED | CANCELED | EXPIRED`
- `PROCESSING → SUCCEEDED | FAILED | CANCELED`
- `FAILED → PROCESSING | SUCCEEDED | CANCELED | EXPIRED` (a card decline skips PROCESSING, and Stripe Elements may confirm the same PaymentIntent again after a decline)
- `SUCCEEDED`, `CANCELED` and `EXPIRED` are final.

Stripe → ours: `requires_payment_method` / `requires_confirmation` / `requires_action` → `PENDING`; `requires_payment_method` with `last_payment_error` → `FAILED`; `processing` → `PROCESSING`; `succeeded` → `SUCCEEDED`; `canceled` → `CANCELED`.

**Stripe (test mode only).** `STRIPE_SECRET_KEY` (must start `sk_test_`), `STRIPE_WEBHOOK_SECRET` (`whsec_`), `STRIPE_PUBLISHABLE_KEY` (`pk_test_`, returned to the frontend). Without the secret key the client (`STRIPE_CLIENT`, `payments/stripe.provider.ts`) is null and every payment route answers 503 `PAYMENTS_UNAVAILABLE`.

**`POST /api/payments` (PAY-01)**, traveler, verified email (`JwtAuthGuard`, `RolesGuard`, `EmailVerifiedGuard`). Body `{ bookingType: FLIGHT | HOTEL | FLIGHT_CHANGE, bookingId }`; nothing else (an amount → 400). `FLIGHT_CHANGE` pays a FLT-27 change's fare difference: `bookingId` is the change id (§5.9).
1. `getPayable` (above). If the booking's latest payment is `PENDING`, `PROCESSING` or `SUCCEEDED` (paid, not confirmed yet) → 409 `PAYMENT_IN_PROGRESS` with `details.paymentId`. A `FAILED` latest payment has its PaymentIntent cancelled first; if Stripe reports it processing or succeeded → 409 `PAYMENT_IN_PROGRESS` (never charge twice).
2. Insert the Payment (`PENDING`, `attemptNumber` = attempts so far + 1, `idempotencyKey = randomUUID()`), **then** `claimPayment`. Inserting first means a parallel start that reads the new `latestPaymentId` always finds an open payment. The loser's payment becomes `CANCELED` → 409 `PAYMENT_IN_PROGRESS`.
3. `paymentIntents.create({ amount, currency (lowercase), automatic_payment_methods, metadata: { paymentId, bookingType, bookingId } }, { idempotencyKey })`. If Stripe fails: the payment → `FAILED` and 502 `PAYMENT_PROVIDER_ERROR`.
4. Store `stripePaymentIntentId`; `booking.paymentStatus = PENDING`.
5. 201 `{ id, bookingType, bookingId, attemptNumber, amountMinor, currency, status, holdExpiresAt, clientSecret, publishableKey }`.

| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `userId` | ObjectId(User) | ✓ | | the booking owner |
| `bookingType` | enum `FLIGHT \| HOTEL \| FLIGHT_CHANGE` | ✓ | | matches `:type` in `/api/bookings/:type/:id` (FLIGHT and HOTEL only; FLT-27 changes accept their policies in the change request) |
| `bookingId` | ObjectId | ✓ | | refers to `flight_bookings` or `hotel_bookings` depending on `bookingType` |
| `attemptNumber` | int | ✓ | | 1, 2, … per booking |
| `amountMinor` | int | ✓ | | **always** taken from the booking's `priceSnapshot.totalMinor` (for `FLIGHT_CHANGE`, the change's `differenceMinor`); never from the client |
| `currency` | string | ✓ | | |
| `status` | enum `PaymentStatus` | ✓ | `PENDING` | |
| `stripePaymentIntentId` | string \| null | | null | |
| `idempotencyKey` | string | ✓ | | generated by the server per attempt, also sent to Stripe |
| `failureReason` | string \| null | | null | |
| `verifiedAt` | Date \| null | | null | |
| `statusHistory` | `[{ status, at, source: 'API' \| 'WEBHOOK' \| 'SWEEP' }]` (`_id: false`) | ✓ | `[]` | capped at `STATUS_HISTORY_MAX` with `$push` + `$slice` |

Never store card data or the Stripe `client_secret`. Return the client secret in the response only.

**`POST /api/payments` preconditions**
- The caller owns the booking.
- The booking is `PENDING_PAYMENT`.
- `policyAcceptedAt != null` (PAY-02; otherwise 409 `POLICIES_NOT_ACCEPTED`, also for a retry).
- The hold (flight) or `holdExpiresAt` (hotel) has not expired.
- No other payment for the booking is `PENDING` or `PROCESSING`.

**`POST /api/payments/:id/retry` (PAY-01: "the user may retry until the hold expires")**, same guards. Creates a **new** Payment with the next `attemptNumber`.
- The payment must be the caller's (otherwise 404) and the booking's latest (`latestPaymentId`; otherwise 409 `INVALID_STATE_TRANSITION`), and the booking must still be payable (`getPayable`: 409 `HOLD_EXPIRED` / `INVALID_STATE_TRANSITION`).
- `FAILED` or `CANCELED`: retried. `PENDING` (an abandoned checkout): retried after cancelling its PaymentIntent. `PROCESSING` → 409 `PAYMENT_IN_PROGRESS`. `SUCCEEDED` or `EXPIRED` → 409 `INVALID_STATE_TRANSITION`.
- The old PaymentIntent is cancelled first so it can never succeed later. If Stripe reports it processing or succeeded, that status is recorded and 409 `PAYMENT_IN_PROGRESS` (never charge twice).
- Then the same creation path as `POST /api/payments` (insert, compare-and-set from the old payment's id, PaymentIntent). Of parallel retries exactly one gets 201.

**`GET /api/payments/:id` (PAY-01)**, traveler only (`JwtAuthGuard`, `RolesGuard`; an admin or moderator → 403, ACC-11); the caller's own payment only (anyone else's, unknown or malformed → 404, ACC-11). Returns `{ id, bookingType, bookingId, attemptNumber, amountMinor, currency, status, failureReason, verifiedAt, createdAt, updatedAt, booking: { status, bookingReference } }` from stored state (never calls Stripe). The checkout polls it after Stripe Elements confirms the card, until the webhook has recorded the outcome.

**Indexes**
- `{ idempotencyKey: 1 }` unique
- `{ stripePaymentIntentId: 1 }` unique, `partialFilterExpression: { stripePaymentIntentId: { $type: 'string' } }` (do **not** use `sparse`: Mongoose may write explicit `null`)
- `{ bookingType: 1, bookingId: 1, status: 1 }` unique, `partialFilterExpression: { status: 'SUCCEEDED' }` (at most one successful payment per booking, or per FLT-27 change)
- `{ bookingType: 1, bookingId: 1, createdAt: -1 }`
- `{ userId: 1, createdAt: -1 }`

### 7.4 `stripe_events` — `StripeEvent`
| Field | Type | Req | Notes |
|---|---|---|---|
| `eventId` | string | ✓ | Stripe `evt_…`; unique |
| `type` | string | ✓ | |
| `status` | enum `RECEIVED \| PROCESSED \| FAILED` | ✓ | |
| `error` | string \| null | | |
| `processedAt` | Date \| null | | |
| `createdAt` | Date | ✓ | |

**Webhook (`POST /api/payments/webhook`)**, public (no session; Stripe authenticates by signature). The app is created with `rawBody: true` (`main.ts` and the e2e `createTestApp`). Without the Stripe client or `STRIPE_WEBHOOK_SECRET` → 503 `PAYMENTS_UNAVAILABLE`.
1. Verify the Stripe signature against the **raw body**. Missing or wrong → 400 `INVALID_STRIPE_SIGNATURE`, nothing recorded.
2. Insert the `StripeEvent` (`RECEIVED`). On a duplicate-key error: if the stored event is `PROCESSED`, return 200 `{ received: true, duplicate: true }` and stop; if it is `FAILED` or still `RECEIVED`, process it again (everything below is idempotent).
3. **Re-retrieve the PaymentIntent from Stripe** (with `expand: ['latest_charge']`). Do not trust the event payload. A PaymentIntent with no Payment is ignored. Refund events (`refund.created`, `refund.updated`, `refund.failed`, `charge.refund.updated`, whose object is a refund) go to `RefundsService.syncRefund` instead (§7.5); every other event is recorded and ignored.
4. Update the Payment with a conditional status transition (§7.3; the decline message becomes `failureReason`, `SUCCEEDED` sets `verifiedAt`) and sync `booking.paymentStatus`. A succeeded PaymentIntent whose amount or currency differs from the Payment is never confirmed (error).
5. On `SUCCEEDED`, the booking module's `confirm` (FLT-23 §5.6, HTL-17 §7.1), also on a repeated success (it is idempotent). Payments never set booking status.
6. **Late success** (`NOT_CONFIRMABLE`: Stripe recorded it after the hold ended, or the booking already expired and its inventory was released): never confirmed and inventory is never taken back. The payment stays `SUCCEEDED` and `RefundsService.refundLatePayment` refunds it in full (`reason: LATE_PAYMENT_NO_INVENTORY`, `appliedPolicy: null`), sends it to Stripe and notifies the user (`REFUND_ISSUED`). A second success for a booking that already has one (the unique index rejects it as `SUCCEEDED`) is refunded the same way by `refundDuplicatePayment` (`reason: DUPLICATE_PAYMENT`, its own notification text: the booking was already paid). A refund that cannot be recorded throws, so the event is `FAILED` and Stripe delivers it again; one refund per payment and the idempotency key make that safe. No AuditLog entry: GEN-07 logs admin actions only.
7. On `FAILED`: the booking stays `PENDING_PAYMENT` until its hold expires, so the user can retry; the `PAYMENT_FAILED` notification is sent once per transition.
8. The event becomes `PROCESSED`. Any error → `FAILED` (with the message) and 500, so Stripe delivers it again.

Indexes: `{ eventId: 1 }` unique

### 7.5 `refunds` — `Refund`
PAY-03: "issue a refund through the Stripe Refunds API, record it, and show its status (Pending, Refunded, Failed) on the booking details. The user receives an in-app notification." The statuses use the requirement's names.

State machine (`payments/refund-lifecycle.ts`): `PENDING → REFUNDED | FAILED`; `REFUNDED → FAILED` (Stripe can still fail a refund after reporting it succeeded). `FAILED` is final. Every write is conditional on the allowed `from` statuses. Stripe → ours: `pending` / `requires_action` → `PENDING`, `succeeded` → `REFUNDED`, `failed` / `canceled` → `FAILED`.

| Field | Type | Req | Notes |
|---|---|---|---|
| `paymentId` | ObjectId(Payment) | ✓ | a payment Stripe verified as succeeded; **unique with `changeId`** |
| `userId` | ObjectId(User) | ✓ | |
| `bookingType` / `bookingId` | the booking it is shown on | ✓ | as in Payment, except that a flight booking's refund taken from a FLT-27 change's payment is stored on the booking (`FLIGHT`) |
| `amountMinor` | int > 0 | ✓ | a payment's refunds (FAILED ones aside) never add up to more than `payment.amountMinor` |
| `currency` | string | ✓ | the payment's |
| `status` | enum `RefundStatus`: `PENDING \| REFUNDED \| FAILED` | ✓ | default `PENDING` |
| `stripeRefundId` | string \| null | | null until Stripe accepted it |
| `reason` | enum `USER_CANCELLATION \| PROVIDER_CANCELLATION \| ADMIN \| LATE_PAYMENT_NO_INVENTORY \| DUPLICATE_PAYMENT \| FLIGHT_CHANGE` | ✓ | |
| `appliedPolicy` | `{ policyVersion, hoursBefore, matchedTierMinHours, refundPercent, flatFeeMinor }` \| null | | null only for full refunds caused by the provider or a late payment, and FLT-27 lower fares |
| `changeId` | ObjectId \| null | | FLT-27: the change whose lower fare it refunds; null otherwise |
| `failureReason` | string \| null | | set when `FAILED` |
| `checkedAt` | Date \| null | | when the sweep last asked Stripe about it (reconciliation); written without touching `updatedAt` |

**One refund per payment and change.** A booking is cancelled at most once and as a whole (GEN-11; HTL-21: "partial cancellation is not supported"), so a payment gets at most one refund with `changeId: null`; FLT-27 adds at most one per change (a lower fare). The unique `{ paymentId, changeId }` index makes a repeated webhook or a retried cancellation find the existing refund instead of refunding twice. It replaced the unique `{ paymentId: 1 }` index; Mongoose never drops an index, so `RefundsService.onModuleInit` drops `paymentId_1` when a database still has it (idempotent; nothing to do on a new database).

**Several payments per flight booking (FLT-27).** A changed booking was paid by its own payment and each change's fare difference (`FLIGHT_CHANGE` payments), and a lower fare already took part of a payment back. `recordRefunds` therefore allocates a refund over the booking's `SUCCEEDED` payments plus `extraPayers` (its `APPLIED` changes with a positive difference), **newest first**, each giving at most its amount minus its earlier non-FAILED refunds; it refuses (and records nothing) when they cannot cover the amount. Each part is its own Refund (Stripe refunds one PaymentIntent at a time).

If the computed refund is 0, **no Refund document is created**. The booking records `refundDueMinor: 0`.

**`RefundsService`** (payments module, exported; how FLT-26, HTL-21 and FLT-06 refund):
1. Inside the cancellation transaction: `CONFIRMED → CANCELLED`, release the inventory, store `refundDueMinor`, and `recordRefunds({ bookingType, bookingId, amountMinor, reason, appliedPolicy, changeId?, extraPayers? }, session)` (flights; `recordRefund` returns the first id or null, unchanged for hotels). It allocates over the payments as above and inserts each part as `PENDING` with no `stripeRefundId`; an amount of 0 inserts nothing. It first looks for this request's refunds (same payments, `reason` and `changeId`) **in the session** and returns them: inside a transaction a duplicate-key error aborts the whole transaction, so it cannot be caught there (it is rethrown; a parallel transaction meets a write conflict, which `withTransaction` retries, and the retry finds the refund). Only outside a session is a duplicate key caught and the existing refund read. The amount is computed by the booking module, never sent by a client.
2. After the commit: `submitRefund(refundId)` for each. A Stripe call never runs inside a transaction. It calls `stripe.refunds.create({ payment_intent, amount, metadata: { refundId, bookingType, bookingId } })` with the idempotency key `refund-<refundId>`, stores `stripeRefundId` (conditional on it still being null) and Stripe's status, and sends the `REFUND_ISSUED` notification (also emailed, GEN-01-b).
   - Stripe rejects it (`StripeInvalidRequestError`, `StripeCardError`, e.g. already refunded) → `FAILED` with `failureReason`, and a "Refund failed" notification (same type).
   - Stripe cannot be reached (any other error) or is not configured → stays `PENDING`.
3. The sweep (`HOLD_SWEEP_CRON`, not scheduled in tests) sends every `PENDING` refund that has no `stripeRefundId`, e.g. when the process stopped between the commit and the Stripe call. The idempotency key makes that safe.
4. **Status updates** (`syncRefund(stripeRefundId)`): on a refund webhook (§7.4 step 3), the refund is read again from Stripe (the event body is never trusted), mapped as above and applied conditionally. A change to `FAILED`, also after `REFUNDED`, sends the "Refund failed" notification once. Unknown refunds, and ours not yet stored as sent, are ignored (the sweep catches up).
5. **Reconciliation** (`reconcilePending`, in the same sweep): refunds with a `stripeRefundId` still `PENDING` and unchanged for a minute are re-checked with `syncRefund`, never-checked first and then least recently checked (`checkedAt`, stamped after every check), at most 100 a run, so refunds Stripe keeps pending never starve the others, so statuses settle without webhooks (a missed delivery, local development).
6. `getForBooking(bookingType, bookingId)` returns the latest refund for the booking details: `GET /api/hotel-bookings/:id` carries `refund: { id, amountMinor, currency, status, reason, failureReason, createdAt, updatedAt } | null`. `listForBooking` returns all of them, newest first: `GET /api/flight-bookings/:id` carries `refunds` and `refund` (the first of them).
7. **`GET /api/refunds/:id`** (PAY-03, ACC-11; Project Description §8.7): one of the traveler's refunds, `getForUser(refundId, userId)` filtering on `{ _id, userId }`: the refund view above plus `bookingType`, `bookingId`, `paymentId`. Stored state only, never calls Stripe (the webhook and the sweep keep it current). Guards as `GET /api/payments/:id`: `JwtAuthGuard`, `RolesGuard`, `TRAVELER` (admins and moderators 403, guests 401); someone else's, unknown or malformed → 404.

**Callers today:** the late-payment refund (§7.4 step 6), the FLT-06 airline cancellation (§4, 100%, `PROVIDER_CANCELLATION`), the FLT-26 user cancellation (§5.7, the outbound tier, `USER_CANCELLATION` with `appliedPolicy`), the HTL-21 user cancellation (§7.1, the hotel's tier on the full total, `USER_CANCELLATION` with `appliedPolicy`) and the FLT-27 lower fare (§5.9, `FLIGHT_CHANGE` with its `changeId`).

A `FAILED` refund is not retried automatically: PAY-03 asks only to show the status.

Indexes: `{ stripeRefundId: 1 }` unique partial `$type: 'string'`, `{ paymentId: 1, changeId: 1 }` unique, `{ userId: 1, createdAt: -1 }`, `{ bookingType: 1, bookingId: 1, createdAt: -1 }` (booking details), `{ status: 1, checkedAt: 1 }` (the sweep)

---

## 8. Itineraries

### 8.1 `itineraries` — `Itinerary`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `ownerUserId` | ObjectId(User) | ✓ | | |
| `title` | string | ✓ | | max 100 (ITN-01) |
| `description` | string | | | max 5000 |
| `countryIds` | ObjectId(Country)[] | ✓ | | ≥1 |
| `startDate` | `YYYY-MM-DD` | ✓ | | a string, **not** a `Date` |
| `visibility` | enum `PRIVATE \| PUBLIC` | ✓ | `PRIVATE` | |
| `publishedAt` | Date \| null | | null | set when it first becomes PUBLIC |
| `displayCurrency` | string | ✓ | `BOOKING_CURRENCY` | |
| `days` | `ItineraryDay[]` | ✓ | `[]` | ≤ `MAX_ITINERARY_DAYS` (60, ITN-05); **array position is the order** |
| `transportCosts` | `TransportCost[]` | ✓ | `[]` | |
| `clonedFrom` | `{ itineraryId, authorUserId, authorName, title, clonedAt }` (`_id: false`) \| null | | null | an attribution snapshot that survives deletion of the source |
| `linkedBookings` | `LinkedBooking[]` | | `[]` | ITN-27; ≤ `MAX_LINKED_BOOKINGS` (30); owner only |

**`ItineraryDay`** (keeps `_id` = `:dayId`): `cityId` (ObjectId(City), ✓; must be in one of `countryIds`) · `notes` · `activities: Activity[]` (≤ `MAX_ACTIVITIES_PER_DAY`; array order) · `budgetEntries: BudgetEntry[]`
**Do not store** `order`, `dayNumber`, or `date`. They are computed when the itinerary is read:
- `dayNumber = index + 1`
- `date = startDate + index days`
- **city groups** = runs of consecutive days with the same `cityId`

Adding, deleting or reordering days (ITN-05, ITN-07, ITN-08) therefore needs no recalculation writes. `PATCH /days/reorder` takes the complete ordered list of `dayId`s; it must be a permutation of the existing ids.

**`Activity`** (keeps `_id`): `title` (✓; the activity's name; max `MAX_ACTIVITY_TITLE_LENGTH` (100)) · `description` (max `MAX_ACTIVITY_DESCRIPTION_LENGTH` (2000)) · `attractionId` (ObjectId(Attraction) \| null; must be in the day's city) · `startTime` (`HH:mm` \| null) · `cost` (`{ amountMinor, currency }` \| null, `_id: false`; ITN-10 optional cost, counted in city-group budget subtotals; `amountMinor` integer 0 – `MAX_AMOUNT_MINOR` (10^12), `currency` must be supported (GEN-12)) · `images: Image[]`

**`BudgetEntry`** (keeps `_id`): `category` (enum `FOOD \| ACCOMMODATION \| LOCAL_TRANSPORT \| ACTIVITY`, ✓) · `description` (≤ `MAX_BUDGET_ENTRY_DESCRIPTION_LENGTH`, 500) · `amountMinor` (✓; integer 0 to `MAX_AMOUNT_MINOR`) · `currency` (✓; a supported code, GEN-12). The schema enforces the description and amount limits and caps each day at `MAX_BUDGET_ENTRIES_PER_DAY` (30). `POST /api/itineraries/:id/days/:dayId/budgets` also enforces the day cap atomically. POST accepts `null` or `""` for no description, and PATCH accepts either to clear it. Edit and delete entries with `PATCH|DELETE /api/budgets/:id`. The budget summary counts them under their category.

**`TransportCost`** (keeps `_id`): `fromCityId` (✓) · `toCityId` (✓, ≠ from) · `dayId` (ObjectId of one of `days`; required by the ITN-16 routes, optional on older documents) · `mode` (enum `FLIGHT \| TRAIN \| BUS \| CAR \| FERRY \| OTHER`) · `description` · `amountMinor` (✓) · `currency` (✓). Both cities must appear in `days`.

**Top-level subdocument routes** (`PATCH|DELETE /api/activities/:id`, `/api/budgets/:id`, `/api/transport-costs/:id`)
- Locate the parent with `{ 'days.activities._id': id }` (and the equivalents).
- Update with `arrayFilters`, e.g. `{ $set: { 'days.$[d].activities.$[a].title': … } }` with `arrayFilters: [{ 'd.activities._id': id }, { 'a._id': id }]`.
- Always add `ownerUserId: currentUser` to the filter. A non-owner gets 404 (do not reveal that the item exists).

**`LinkedBooking`** (ITN-27, keeps `_id` = `:linkId`): `bookingType` (enum `FLIGHT \| HOTEL`, ✓) · `bookingId` (ObjectId of the flight booking or hotel reservation, ✓) · `linkedAt` (✓). **No day is stored**: on every read the booking sits on the day whose date is its own (a flight: its outbound departure date at the origin airport, from the **live** flight when it still exists, as FLT-05 may have moved it; a hotel: its check-in date). After a reorder (ITN-08), a start-date change (ITN-01) or a day deletion (ITN-07) the link follows its date, or stays listed with `dayId: null` and is not counted until the dates match again.

**Linked bookings (ITN-27, bonus)** — owner only (anyone else's itinerary → 404, ACC-11):
- `POST /api/itineraries/:id/bookings` `{ bookingType, bookingId }` → 201, the owner view. The booking must be the caller's (anyone else's, unknown → 404; malformed → 400) and `CONFIRMED` or `COMPLETED` (else 409 `BOOKING_NOT_LINKABLE`); its date must be a day of the itinerary (else 400 on `bookingId`). Once per itinerary (409 `ALREADY_LINKED`), at most 30 (400 on `linkedBookings`). One conditional `$push` (start date and that day unchanged, not yet linked, below the cap), so parallel links of the same booking add one.
- `DELETE /api/itineraries/:id/bookings/:linkId` → 200, the owner view; the booking itself is untouched; unknown link → 404.
- Every owner response that returns the itinerary carries `linkedBookings: [{ id, bookingType, bookingId, bookingReference, status, label, date, dayId, category: ACCOMMODATION | TRANSPORT, totalMinor, refundDueMinor, countedMinor, currency, linkedAt }]`, read live from the booking modules (a booking that no longer exists is left out). `countedMinor` = what was paid net of refunds: the total while Confirmed / Completed; once Cancelled, `max(0, total - refundDueMinor)`, 0 when the refund is unknown. It is added to its day's city-group `budgetSubtotals` in the platform currency.
- Never on the public view (ITN-21), the BLG-13 link or a clone (a clone's response has `linkedBookings: []`); the PDF (ITN-28) does not list them.

**Budget summary (ITN-14, ITN-18): `GET /api/itineraries/:id/budget-summary?currency=`**
- Owner only, same not-found rules as `GET /api/itineraries/:id` (ACC-11). Built from that owner view, so linked bookings count with their live status.
- Currency: `?currency=` (3 letters, case-insensitive; must be supported, GEN-12, else 400 `INVALID_CURRENCY`), otherwise the user's preferred currency (ACC-09, `preferences.displayCurrency`), otherwise the itinerary's `displayCurrency`.
- Lines that count (ITN-14): budget entries under their category; activity costs under `ACTIVITY`; ITN-16 transport costs and linked flights under `TRANSPORT`; linked hotels under `ACCOMMODATION` (their `countedMinor`). A linked booking on no day is not counted; a transport cost on no day (older documents) counts in the total but in no day (`unassignedMinor`).
- Each line is converted once (cross rate through `FX_BASE_CURRENCY`, each currency's decimals from `Intl`, rounded half up to the target's minor unit) and every total is a sum of converted lines, so the totals add up exactly.
- Returns `{ itineraryId, currency, rateDate, ratesFetchedAt, stale, totalMinor, byCategory: [{ category: FOOD | ACCOMMODATION | LOCAL_TRANSPORT | ACTIVITY | TRANSPORT, amountMinor }], byDay: [{ dayId, dayNumber, date, cityId, totalMinor, byCategory }], byCityGroup: [{ cityId, fromDay, toDay, dayCount, totalMinor }], unassignedMinor, lines: [{ source: BUDGET_ENTRY | ACTIVITY | TRANSPORT_COST | BOOKING, id, dayId, category, amountMinor, currency, convertedMinor }], rates: [{ currency, rate }] }`.
- PAY-04 "Booking prices are not converted": bookings, payments and refunds keep the platform currency everywhere; only a linked booking's share of this budget is converted (its line keeps the original amount and currency). `GET :id` keeps its per-currency subtotals and the PDF is not converted.
- 503 `FX_UNAVAILABLE` when there are no rates at all (never fetched and the API is down) or a currency is missing from them; `details: { totalsByCurrency, missingCurrencies }` carries the unconverted totals.

**Clone (ITN-21)**
- Only for PUBLIC itineraries owned by someone else.
- Deep copy with **new** `_id`s for every subdoc. The copy is `visibility: PRIVATE` and owned by the caller, with the `clonedFrom` snapshot filled in.
- Images are **copied** in storage (new `storageKey`), so deleting the source never breaks the clone.

**Hotels for a city group (ITN-25)**
- `GET /api/itineraries/:id/hotels?fromDay=&guests=&rooms=1&page=&limit=`: owner only, with the same not-found rules as `GET /api/itineraries/:id` (ITN-03).
- `fromDay` picks the city group (ITN-09) that starts on that day number (a group's `fromDay` in `cityGroups`); any other day → 400 `VALIDATION_FAILED` on `fromDay`. `guests` and `rooms` follow the HTL-11 rules (`guests` 1..`MAX_GUESTS_PER_SEARCH`, `rooms` 1..`MAX_ROOMS_PER_RESERVATION`, default 1, ≤ `guests`).
- The city and the dates come from the itinerary, never from the client: `cityId` = the group's city, `checkInDate` = the date of the group's first day, `checkOutDate` = the day after its last day.
- Runs the hotel search itself (`HotelsService.searchHotels`, HTL-11), so the free-room, occupancy and active-hotel rules are identical. A group whose first day is in the past → 400 `VALIDATION_FAILED` on `checkInDate` (from HTL-11).
- Returns `{ cityId, fromDay, toDay, checkInDate, checkOutDate, items, page, limit, total }`; `items` are as in `GET /api/hotels/search`. Open a result with `GET /api/hotels/:id?checkInDate&checkOutDate` (HTL-15).

**Flights from the itinerary (ITN-26)**
- `GET /api/itineraries/:id/flights` is owner-only and follows the not-found rules of `GET /api/itineraries/:id` (ACC-11).
- Reuses the FLT-11/FLT-12 search from the chosen origin to the selected airport of the first day's city. If that city has exactly one airport, the search can select it automatically. A round trip returns from that airport to the origin. The outbound date defaults to `startDate` and the return date defaults to the last day's date.
- A departure after the default return date gives 400 `VALIDATION_FAILED` on `departureDate`. A supplied return date before departure, or one supplied for a one-way search, gives the error on `returnDate`.
- If the automatic destination matches the origin, the error is on `originAirportId`. A matching explicit destination, an airport outside the first day's city, or a missing airport choice when the city has several gives the error on `destinationAirportId`. A city with no airport also reports `destinationAirportId`.

**PDF export (ITN-28, bonus)**
- `GET /api/itineraries/:id/pdf`: owner only, with the same not-found rules as `GET /api/itineraries/:id` (ITN-03). Other users' public itineraries cannot be exported.
- Generated on each request with pdfkit and never stored. The response is `application/pdf` with `Content-Disposition: inline; filename="<title slug>.pdf"` and `Cache-Control: no-store`.
- The PDF contains the title, country names, dates, every day (city, notes, activities, budget entries), the transport costs, and a budget summary per currency. Amounts are not converted, so there is no FxService call.
- Text uses embedded OFL fonts in `itineraries/fonts/` (copied to `dist` through `nest-cli.json` assets): Noto Sans for Latin, Greek and Cyrillic, and Tajawal for Arabic. Tajawal is used instead of Noto Sans Arabic because Noto shares one glyph between several letters, so copied or searched Arabic came out wrong.
- Arabic is shaped (joined letters) and laid out right to left with the Unicode bidi algorithm (bidi-js). Paragraphs that start with Arabic are right-aligned, and Latin words and numbers inside them stay left to right. Only control characters are removed; nothing is replaced with `?`.
- Not covered: scripts outside these fonts (CJK, emoji, the Persian/Urdu-only letters چ ژ گ ک ی) show the font's empty glyph. Images are not included.

**Indexes**
- `{ ownerUserId: 1, updatedAt: -1 }`
- `{ visibility: 1, countryIds: 1, publishedAt: -1 }`
- `{ title: 'text', description: 'text' }`
- `{ 'days.activities._id': 1 }`, `{ 'days.budgetEntries._id': 1 }`, `{ 'transportCosts._id': 1 }`, `{ 'days._id': 1 }`

### 8.2 `fx` — `ExchangeRate` (ITN-18)
"Exchange rates fetched once per day from a configured public exchange-rate API and cached in the database ... If the API is unavailable, the last cached rates are used." (requirements.md; this replaces the earlier in-memory cache design.)

| Field | Type | Req | Notes |
|---|---|---|---|
| `_id` | string | ✓ | the base currency (`FX_BASE_CURRENCY`, `USD`); one document |
| `rates` | `{ [code]: number }` | ✓ | units of each currency per 1 base unit; the base itself is 1 |
| `rateDate` | `YYYY-MM-DD` | ✓ | the provider's last update (UTC date), shown to users |
| `providerUpdatedAt` | Date | ✓ | |
| `fetchedAt` | Date | ✓ | when this server stored them |

- **API:** open.er-api.com (ExchangeRate-API open access: free, no key, daily, covers every supported currency), `GET {FX_RATES_URL}/USD`; `FX_RATES_URL` (env, optional) defaults to `https://open.er-api.com/v6/latest`. 10 s timeout; an error result, a wrong base or missing rates count as a failure. Behind the `FX_RATES_CLIENT` token (tests use a fake).
- **Once per day:** the `FX_FETCH_CRON` job (where ScheduleModule runs, not in tests). A request finding no rates, or rates older than `FX_REFRESH_AFTER_HOURS`, tries one fetch, not again within `FX_RETRY_MINUTES` of a failure; concurrent requests share one fetch.
- A successful fetch replaces the document (upsert); a failed one never touches it, so the last cached rates stay in use (`stale: true` once older than `FX_STALE_AFTER_HOURS`).

---

## 9. Blog

### 9.1 `blog_posts` — `BlogPost`
| Field | Type | Req | Default | Notes |
|---|---|---|---|---|
| `authorUserId` | ObjectId(User) | ✓ | | |
| `title` | string | ✓ | | max 200 |
| `slug` | string | ✓ | | generated from the title plus a short id; unique |
| `body` | string | ✓ | | max 50 000 |
| `status` | enum `DRAFT \| PUBLISHED` | ✓ | `DRAFT` | |
| `publishedAt` | Date \| null | | null | set on the first publish |
| `tags` | string[] | | `[]` | trimmed, lowercased, de-duplicated, ≤ `MAX_TAGS_PER_POST` (5), each ≤ 30 chars |
| `images` | Image[] | | `[]` | |
| `likeCount` | int | ✓ | 0 | `$inc` in the same transaction as the Like insert/delete |
| `commentCount` | int | ✓ | 0 | same, for comments |
| `itineraryId` | ObjectId(Itinerary) \| null | | null | bonus BLG-13; see below |
| `moderation` | Moderation | ✓ | | |

- Public visibility: `status = PUBLISHED` and not hidden. Drafts are visible only to their author. A hidden post opens on `GET /api/posts/:id` for its author and admins only, flagged `isHidden: true` (GEN-10, §0 `Moderation`); it still cannot be liked or commented.
- **List items** (`GET /api/posts`, `GET /api/tags/:tag/posts`, the BLG-12 author page) carry `excerpt`: the start of the body with whitespace collapsed, at most `BLOG_EXCERPT_LENGTH` (200) characters (code points), cut at a word when that keeps at least half, "…" when shortened. Only the start of the body is read (`$substrCP`); the full body is on the post page only.
- **Search (BLG-09, public):** `GET /api/posts?q=` (with the BLG-02 `tag`, `page`, `limit`). `q` is trimmed, blank counts as not sent, at most `MAX_POST_SEARCH_LENGTH` (100) characters (longer or repeated → 400 `VALIDATION_FAILED`). A post matches when its title, one of its tags, or its author's name contains `q`, literally and case-insensitively (regex metacharacters escaped, as ITN-21); the body is never searched. Author names are turned into ids first (`UsersService.findIdsByName`, deactivated accounts left out). Same visibility as the list (published, not hidden, author not deactivated). Ordered by interaction score `likeCount + commentCount` descending, then `publishedAt` descending, then `_id`. No match → `items: []`, `total: 0` ("no results"). The list (with or without `q`) is one aggregation: `$match`, the score, `$sort`, and a `$facet` for the page and the total. A substring regex cannot use an index; acceptable at this scale (the text index below matches whole words and the body, so it does not fit BLG-09).
- Deleting a post (by the author or an admin) deletes its comments and likes and resolves its open reports. An admin delete also writes AuditLog `CONTENT_DELETED` with an excerpt in the metadata.
- Linking an itinerary (BLG-13) is a bonus, outside `requirements.md`. The author sets `itineraryId` through `PATCH /api/posts/:id` or **`PATCH /api/posts/:id/itinerary { itineraryId }`** (the Project Description §8.9 route: the same `BlogService.update` with only `itineraryId`; the field is required there, an id or null; same response) (BLG-04 ownership: non-author 403); `null` unlinks it. Linkable: one of the author's own itineraries (private included), or a PUBLIC one whose owner is not DEACTIVATED. Anything else is 404 `NOT_FOUND`, the same as a missing itinerary (ACC-11).
- The public post page returns `itinerary: { id, title }` only while the itinerary is PUBLIC and its owner is not DEACTIVATED (ITN-20, ACC-12), checked on every read; otherwise `null`. The stored link is kept, so it reappears if the itinerary becomes public again. A deleted itinerary also shows `null`.

**Indexes**
- `{ slug: 1 }` unique
- `{ status: 1, 'moderation.isHidden': 1, publishedAt: -1 }`
- `{ tags: 1, status: 1, publishedAt: -1 }`
- `{ authorUserId: 1, status: 1, publishedAt: -1 }`
- `{ title: 'text', body: 'text', tags: 'text' }`

### 9.2 `comments` — `Comment`
`postId` (ObjectId(BlogPost), ✓; the post must be PUBLISHED and visible) · `authorUserId` (✓) · `body` (✓, max 500) · `moderation` (✓) · `editedAt` (Date \| null)
Only the author may edit their comment. The author or an admin may delete it.
Indexes: `{ postId: 1, createdAt: 1 }`, `{ authorUserId: 1 }`

### 9.3 `likes` — `Like`
`postId` (✓) · `userId` (✓) · `createdAt`
- `POST /posts/:id/like` is idempotent. On a duplicate key, return 200 with the current state and do **not** increment `likeCount`.
- `DELETE` decrements the count only if a document was actually deleted.
- `GET /posts/:id` returns `likedByMe`: whether the signed-in viewer has a like on the post (one lookup on the unique `{ postId, userId }` index), `false` for guests. The post page uses it to start the like toggle in the right state (BLG-06).

Indexes: `{ postId: 1, userId: 1 }` unique, `{ userId: 1, createdAt: -1 }`

---

### 9.4 `favourites` — `Favourite` (BON-02, module `favourites`)
`userId` (✓) · `targetType` (✓ `HOTEL` | `ITINERARY`) · `targetId` (✓) · `createdAt`
- `POST /api/favourites` is idempotent (200, existing entry unchanged). The target must be an active hotel or a PUBLIC, not hidden itinerary whose author is not deactivated, else 404. Travelers only.
- `GET /api/favourites?type=&page=&limit=` lists the caller's entries newest first with a summary `item`; an entry whose target is no longer available stays in the list with `item: null`.
- `DELETE /api/favourites/:targetType/:targetId` is idempotent (204).

Indexes: `{ userId: 1, targetType: 1, targetId: 1 }` unique, `{ userId: 1, createdAt: -1 }`

---

## 10. Cross-cutting rules

### 10.1 Transactions required
| Operation | Documents touched |
|---|---|
| Flight booking create (seat reservation) / expire (seat release), FLT-22 | `airlines` (claim), `flights` (1–2), `flight_bookings`; expire also `flight_seat_assignments` |
| Seat selection, FLT-28 | `flight_bookings` (claim), `flight_seat_assignments` |
| Flight booking confirm / cancel (FLT-23, FLT-26, FLT-06) | `flight_bookings`, `flights`, `refunds`; cancel also `flight_booking_changes` (a pending change released) |
| Flight change, FLT-27: request, payment confirmation, expiry | `flight_bookings` (claim, apply), `airlines` (claim), `flights` (2), `flight_seat_assignments`, `flight_booking_changes`, `refunds` |
| Hotel booking create / expire / confirm / cancel | `room_availabilities` (many), `hotel_bookings`, `refunds` |
| Like / comment add or remove | `likes` or `comments` + `blog_posts` counter |
| Report resolution with hide/delete | `content_reports`, target collection, `audit_logs` |

Every transaction is wrapped in `withTransaction` (`src/common/database/with-transaction.ts`), which retries on `TransientTransactionError` (whole transaction) and `UnknownTransactionCommitResult` (commit only) with jittered exponential backoff until `TRANSACTION_RETRY_DEADLINE_MS` (2 s) has passed. A fixed cap of 3 retries let concurrent writers to the same document (e.g. a post's `commentCount`) fail with a `WriteConflict` (BLG-05).

### 10.2 Deletion policy
| Entity | Policy |
|---|---|
| User (ACC-12) | soft delete (`DEACTIVATED`); bookings, payments, refunds, reviews and audit logs are kept; posts stay stored but are hidden from public reads (post list, post page) while the author is deactivated; their comments and reviews stay visible with the author shown as "Deleted user" and no id (ACC-12) **[VERIFY-13]** |
| Booking, Payment, Refund, AuditLog, StripeEvent | never deleted |
| Room | soft delete (§6.2) |
| Airline / Hotel | never hard-deleted while flights, rooms or bookings exist; use `isActive: false`, set by an admin via `PATCH /api/admin/providers/:type/:id/deactivate` and `/reactivate` (ACC-15: audited, notifies its moderators and, on deactivation, travelers with upcoming Confirmed bookings; existing bookings are untouched) |
| BlogPost | hard delete, cascading to comments and likes |
| Comment, Review | hard delete; a review delete recomputes the hotel's rating |
| Itinerary | hard delete; clones are unaffected (attribution snapshot, copied images) |
| Image | deleting the subdoc also deletes the stored file via `storageKey` |

### 10.3 Error codes (used in the consistent error envelope `{ statusCode, code, message, details? }`)
`VALIDATION_FAILED, UNAUTHENTICATED, FORBIDDEN, NOT_FOUND, ACCOUNT_LOCKED, ACCOUNT_SUSPENDED, EMAIL_TAKEN, INSUFFICIENT_INVENTORY, FLIGHT_NOT_BOOKABLE, CONFLICT, NOT_IMPLEMENTED, ROOMS_UNAVAILABLE, HOLD_EXPIRED, INVALID_STATE_TRANSITION, POLICIES_NOT_ACCEPTED, PRICE_CHANGED, PAYMENT_IN_PROGRESS, ROOM_HAS_FUTURE_BOOKINGS, ROOM_NUMBER_TAKEN, ROOM_HAS_BEEN_RESERVED, FLIGHT_NUMBER_TAKEN, CABIN_CLASS_TAKEN, FLIGHT_HAS_BOOKINGS, AVAILABILITY_OVERLAP, INVALID_CURRENCY, FX_UNAVAILABLE, ALREADY_REVIEWED, NOT_ELIGIBLE_FOR_REVIEW, CANNOT_REPORT_OWN_CONTENT, IMAGE_LIMIT_REACHED, FILE_TOO_LARGE, HOTEL_PHOTOS_CHANGED, EMAIL_NOT_VERIFIED, INVALID_VERIFICATION_TOKEN, EMAIL_ALREADY_VERIFIED, VERIFICATION_RECENTLY_SENT, SEAT_TAKEN, PAYMENTS_UNAVAILABLE (503), PAYMENT_PROVIDER_ERROR (502), INVALID_STRIPE_SIGNATURE (400), BOOKING_NOT_LINKABLE (409, ITN-27), ALREADY_LINKED (409, ITN-27)`

### 10.4 Pagination
- Every list endpoint takes `page` (default 1) and `limit` (default 10, max 100).
- Responses use `{ items, page, limit, total }`.
- Sorting is restricted to an allowlist per endpoint.

### 10.5 API documentation (Swagger)
- Served at **`/api/docs`** (UI) and **`/api/docs-json`** (OpenAPI document), set up once in `src/swagger.ts`
  (`setupSwagger`, used by `main.ts` and the docs test). The page explains how to try the API: log in with
  `POST /api/auth/login` from the page; the httpOnly cookies are then sent on every call (same origin, ACC-19).
- Security schemes are named after their cookies (`access_token`, `refresh_token`, `password_change_token`), which is
  what `@ApiCookieAuth(ACCESS_COOKIE_NAME)` refers to.
- The Swagger CLI plugin is not enabled: every DTO field needs its `@ApiProperty` / `@ApiPropertyOptional`, every route
  an `@ApiOperation` summary and its responses.
- **Enforced by `test/swagger-docs.e2e-spec.ts`**, which walks every registered route: it must be in the document, with
  a summary and a tag, a described 2xx and error responses (logout and currencies have none), declared path params, a
  cookie scheme that exists on every `JwtAuthGuard` route, every class-validator field of its `@Body` / `@Query` DTO
  documented, and uploads as `multipart/form-data` with a binary field. A new endpoint without docs fails it.

---

## 11. Open items ([VERIFY] index)
| Tag | Topic                                                                            |
| --- | -------------------------------------------------------------------------------- |
| 1   | Booking currency                                                                 |
| 2   | Image size and count limits — **resolved**: 5 MB each; 5 per post, activity, hotel or room; 1 airline logo (GEN-08) |
| 3   | Cancellation-policy shape and refund rule                                        |
| 4   | Baggage-policy shape: per cabin or per airline                                   |
| 5   | Hold durations (flight, hotel)                                                   |
| 6   | Lockout threshold and duration                                                   |
| 7   | Session expiry semantics — **resolved**: 30-min idle expiry, per-device logout, `auth_sessions` (§2.1a) |
| 8   | Password rules                                                                   |
| 9   | Maximum passengers per booking                                                   |
| 10  | Whether infants occupy seats                                                     |
| 11  | Maximum itinerary days — **resolved**: 60 (ITN-05)                               |
| 12  | Profile fields (ACC-09)                                                          |
| 13  | Whether a deactivated email can be reused; content display after deactivation    |
| 14  | Reportable content types and reasons                                             |
| 15  | Audit action list                                                                |
| 16  | Notification types                                                               |
| 17  | Dataset column mapping and airport time zones                                    |
| 18  | Fares by passenger type                                                          |
| 20  | Passenger age thresholds                                                         |
| 21  | Passenger document fields                                                        |
| 22  | Hotel search filters and amenities list                                          |
| 23  | Review submission window                                                         |
| 24  | Email verification link lifetime (24 h) and resend cooldown (60 s) (ACC-02)     |

