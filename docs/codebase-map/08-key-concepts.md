# Key concepts

## Frontend routes and state

Parenthesized App Router groups do not appear in URLs. `app/(consumer)/hotels/page.tsx` serves `/hotels`; `(manage)/manage/rooms/page.tsx` serves `/manage/rooms`. Start at the page and follow imports; not every screen uses `src/features`.

Committed searches/pagination live in the URL; form drafts, dialogs, loading state and server results are separate React state. HotelSearch retains previous results while fetching; itinerary search shows loading instead. Both use effect-local `live` flags to ignore obsolete responses without aborting the HTTP request.

## HTTP and validation

Browser `api()` prepends `/api` and uses the rewrite; `serverApi()` calls BACKEND_URL with forwarded cookies. Errors use `{statusCode, code, message, details?}`; field details map names to arrays. TypeScript generic result types do not validate response bodies. `readResponse` can return undefined for a successful malformed/non-JSON body.

Nest DTOs enforce runtime validation with transformation and rejection of unknown fields. Pagination defaults to page 1/limit 10, maximum 100. Some fixed reference lists intentionally return unpaged arrays despite the broad shared DTO comment.

## Authentication and authorization

Access JWT lifetime is 15 minutes; refresh-cookie/database idle lifetime is 30 minutes after activity. Protected API calls load the current account and touch a live session. tokenVersion invalidates older tokens after relevant account changes. Missing/expired access may refresh silently; malformed/forged access does not fall back. Silent refresh does **not rotate** the refresh token, contrary to a constants comment.

Cookies are secure/httpOnly: access SameSite=Lax, refresh Strict, both path `/`. A separate 10-minute password-change cookie is scoped to `/api/auth/reset-password`. Proxy cookie-presence and frontend role checks support navigation; guards plus service ownership/assignment enforce access. Email verification is separate: an unverified account can log in.

## Inventory and payments

Flights/hotels own inventory; booking modules orchestrate reservations; payments owns Stripe records. `PaymentBookingHandler` covers policies, payable amount, claiming latest payment, synchronization, confirmation and status. Startup callbacks connect them. A browser payment success does not authorize a booking-state change by itself.

Hold constants are 10 minutes. `payment-lifecycle.ts` allows failed attempts to succeed on retry; SUCCEEDED, CANCELED and EXPIRED are final within that helper. This is not the booking lifecycle.

Hotel inventory is one `room_availabilities` row per room/date, enforced by a unique index. Missing row means unavailable. Search accepts AVAILABLE or HELD with an ended heldUntil. Staff calendar GET collapses HELD and BOOKED to BOOKED; the UI distinguishes held using a null reservation reference.

Stays are `[checkInDate, checkOutDate)`; staff availability operations include both endpoints. Hotel-local today governs mutations. Search first rejects dates already past everywhere using UTC−12, then filters hotels using their own time zones.

## Money and budgets

Amounts are integer minor units plus currency. Booking currency defaults to USD through getBookingCurrency; display currency is separate. Hotel search price is the cheapest fully available room's current base price, not a total quote for all requested rooms.

`collectBudgetLines` includes day entries, activity cost, transport costs and linked bookings with a valid day. `buildBudgetSummary` converts/rounds each line once and sums those values. ItineraryBudgetService selects explicit supported currency, else supported user preference, else itinerary currency. Missing FX becomes `503 FX_UNAVAILABLE` with unconverted totals. FX cache is database state; fetch sharing/backoff is process memory.

## Public content

PUBLIC and moderation-hidden are separate conditions. Public search always excludes hidden/private itineraries, even for admins. Optional authentication on detail routes can permit hidden public content to owner/admin. Deactivated owners are excluded from search. List hydration uses `Deleted user` for absent authors; public detail checks are stricter.

## Transactions and schedules

`withTransaction` retries transient transaction failures and unknown commit outcomes, with jitter: default retry deadline 2000ms, base delay 20ms, maximum delay 200ms. This is a retry-decision deadline, not a hard timeout on database I/O. Keep one-time external side effects outside retried callbacks. Schedules run in the API process and are not enabled under NODE_ENV=test.

## Follow one real request

Moderator confirms Block dates in `frontend/app/(manage)/manage/rooms/RoomCalendar.tsx`
→ block/change → `frontend/src/lib/api.ts` → Next rewrite
→ HotelsController.updateRoomAvailability → guards and DTO
→ HotelsService assignment/room checks → withTransaction
→ assertNoReservations → availability updateMany → `{status: BLOCKED, updatedNights}`
→ toast/refresh counter → GET availability
→ HotelBookingsService.viewAvailability → HotelsService.listRoomNights
→ cellsFor → blocked dates on screen. See [the complete trace](./04-data-flows/block-room-dates.md).
