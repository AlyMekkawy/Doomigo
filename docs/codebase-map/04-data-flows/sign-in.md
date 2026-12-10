# Flow 1 — Sign in

Archetype strategy: full-stack user action → HTTP → account/session persistence → navigation. Diagram: [source](./sign-in.mmd).

## Trigger

SignInForm submit (button or Enter). Sign-in links and proxy/session-expiry redirects can bring the user to the form; they do not submit credentials automatically. Other callers of session creation include forced-password-reset completion; those credential flows are outside this trace. `/auth/me` is a subsequent session check, not login.

## Path — CONFIRMED unless labelled

1. `SignInForm.onSubmit`, `frontend/app/(auth)/sign-in/SignInForm.tsx:36`, prevents default submit and checks nonblank password and email shape. Invalid controls get focus; no request is sent. On valid input it sets busy and calls `api('/auth/login', {body: values})`.
2. `api`, `frontend/src/lib/api.ts:67`, uses requestInit to JSON-encode POST and fetch `/api/auth/login` with credentials. `frontend/next.config.ts` rewrites to BACKEND_URL, default localhost:3000. `configureApp`, `backend/src/app.setup.ts:172`, parses cookies and validates LoginDto. The DTO trims/lowercases email; it deliberately does not reject malformed email shape as a separate credential category.
3. `AuthController.login`, `backend/src/modules/auth/auth.controller.ts:166`, awaits `AuthService.login`, `backend/src/modules/auth/auth.service.ts:239`. `UsersService.findByEmailForLogin`, `backend/src/modules/users/users.service.ts:380`, includes the normally hidden passwordHash.
4. AuthService rejects absent/deactivated accounts after dummy bcrypt work; it rejects an active lock before comparing. `reserveLoginAttempt`, `backend/src/modules/users/users.service.ts:730`, atomically reserves an attempt **before** bcrypt. The bound is **5** attempts and lock duration **15 minutes**. Exhausted concurrent reservations can lock even a request with the correct password.
5. A wrong bcrypt result calls `recordFailedLogin`, `backend/src/modules/users/users.service.ts:766`: attempts below five return generic 401, the fifth locks and returns 423. A correct result calls `recordSuccessfulLogin`, `backend/src/modules/users/users.service.ts:780`, conditionally resetting attempts; failure to match after a concurrent lock is still 423. A suspended account with correct credentials gets 403 and no new last-login timestamp.
6. A mustChangePassword account receives a signed **10-minute** password-change token. The controller sets the scoped change cookie and throws `403 PASSWORD_CHANGE_REQUIRED`. The form navigates to `/reset-password?mode=temporary`; it receives no normal session from this request.
7. Normal success calls `startSession`, `backend/src/modules/auth/auth.service.ts:607`, then `AuthSessionsService.create`, `backend/src/modules/auth/auth-sessions.service.ts:34`. This generates 32 random refresh-token bytes, stores SHA-256 hash, user/tokenVersion, lastActivityAt, and a **30-minute** expiresAt. signAccessToken signs sub/role/tv/sid; AuthModule configures **15-minute** access expiry.
8. The controller calls setSessionCookies and returns the mapped user, never token JSON. `auth.cookies.ts` makes secure/httpOnly access Lax and refresh Strict, path `/`. `SignInForm` uses safeNext or role home (traveler `/`, staff `/manage`), router.replace and router.refresh. safeNext rejects external destinations and sign-in loops.
9. On the next protected request, `JwtAuthGuard.canActivate`, `backend/src/modules/auth/guards/jwt-auth.guard.ts:48`, validates account/tokenVersion and touches the live session. Missing/expired access can renew from refresh; malformed access cannot. The idle deadline slides with activity. Browser `api` redirects only for code SESSION_EXPIRED, not every 401.

```mermaid
sequenceDiagram
  actor User
  participant Form as SignInForm
  participant API as api and Next rewrite
  participant Auth as AuthController and AuthService
  participant Users as UsersService
  participant Sessions as AuthSessionsService
  participant DB as MongoDB
  User->>Form: Submit credentials
  Form->>API: await POST /api/auth/login
  API->>Auth: JSON credentials
  Auth->>Users: findByEmailForLogin
  Users->>DB: read user with passwordHash
  Auth->>Users: reserveLoginAttempt before bcrypt compare
  Users->>DB: conditional atomic update
  alt wrong password or locked
    Auth-->>API: 401 or 423 error envelope
    API-->>Form: ApiError and visible message
  else temporary password
    Auth-->>API: change cookie and 403 PASSWORD_CHANGE_REQUIRED
    API-->>Form: redirect to reset-password
  else normal success
    Auth->>Users: recordSuccessfulLogin
    Auth->>Sessions: create session
    Sessions->>DB: insert hashed refresh token and deadline
    Auth-->>API: user JSON and session cookies
    API-->>Form: SessionUser
    Form-->>User: safe next URL or role home
  end
```

## Data touched

| Value | Where stored | Which flow writes it |
|---|---|---|
| Credentials/errors/busy | Form React memory | This submit; password not persisted by form |
| Password hash, role, status, tokenVersion | users | Registration/admin/password flows; login reads |
| failedLoginAttempts, lockedUntil, lastLoginAt | users | Login attempt reservation/result |
| Session hash/deadline/revocation | auth_sessions | Login creates; authenticated requests slide; logout/reset revokes |
| Raw tokens | httpOnly browser cookies | Login controller; later guard refresh |
| Dummy hash promise | AuthService process memory | Service construction; reused across attempts |

## Failure modes — CONFIRMED from code, not observed

| Failure | Code behavior | User sees |
|---|---|---|
| Blank/invalid form | Early return before fetch | Field errors/focus |
| Missing body fields/extra fields | 400 VALIDATION_FAILED | Field details |
| Unknown/deactivated user or wrong password | Generic 401 UNAUTHENTICATED | Incorrect email/password message |
| Locked, fifth failed check, concurrent reservation exhaustion | 423 ACCOUNT_LOCKED with lockedUntil | Retry time |
| Correct password for suspended account | 403 ACCOUNT_SUSPENDED | Suspended message |
| Temporary password | Change cookie and 403 | Reset-password navigation |
| Fetch/rewrite unavailable | NETWORK_ERROR or parsed HTTP error | Form error; busy resets |
| Mongo/bcrypt/signing/session creation fails | Propagates to global 500 filter | Generic message; backend stack logged |
| Browser refuses session cookie | Server can have returned success | Subsequent auth fails; inspect cookie storage/rejection reason |
| Later session revoked/idle-expired | Guard clears cookies on relevant branches, returns SESSION_EXPIRED | Browser API redirects to sign-in |
| Non-ApiError in form catch | Rethrown | Route/error boundary behavior, not an inline form message |

## What is NOT in this flow

No registration, email sending, payment, or booking. No token in localStorage or response JSON. No refresh-token rotation during silent refresh. Email verification does not gate this login; booking routes separately enforce it.

## Observations — INFERRED, not verified at runtime

Login attempt/account updates and session insertion are separate writes: an error creating/signing a session can occur after lastLoginAt changes. The code does not wrap those steps in one transaction. Secure-cookie acceptance depends on the browser/origin; source inspection cannot establish whether a given development origin accepted them.

## Where the trace stops

The repository trace reaches JSON/cookie construction and frontend navigation. Browser cookie enforcement, network delivery, and actual database state were not exercised. Tests: `backend/src/modules/auth/auth.service.spec.ts`; HTTP/session coverage lives in `backend/test/auth-login.e2e-spec.ts` and `auth-session.e2e-spec.ts`.
