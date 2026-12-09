# Use the repository without an agent

Use this as a workbook, not another document to memorize. Complete each task in your IDE, write your prediction before executing, then compare it with the answer. Paths below are relative to the repository root.

## 1. Navigation: find the behavior

Start from the browser URL and Network request, then use Quick Open and Find All References. Parenthesized route groups do not appear in URLs. A text label is often the fastest initial search; an API error code often identifies the business branch.

| Behavior | UI starting point | Backend owner / useful test |
|---|---|---|
| Sign-in/lockout | `frontend/app/(auth)/sign-in/SignInForm.tsx` | auth/auth.service.ts → users/users.service.ts; auth-login.e2e-spec.ts |
| Hotel price/filter/order | `frontend/app/(consumer)/hotels/HotelSearch.tsx`, hotel-query.ts | hotel-bookings/hotel-search.controller.ts → hotels/hotels.service.ts; hotels.search.spec.ts |
| Room calendar/block | `frontend/app/(manage)/manage/rooms/RoomCalendar.tsx`, room-calendar.ts | hotels/hotels.controller.ts PATCH; hotel-bookings/hotel-availability.controller.ts GET; hotels-room-block.e2e-spec.ts |
| Public itinerary results | `frontend/app/(consumer)/itineraries/ItinerarySearch.tsx` | itineraries/public-itineraries.service.ts; itineraries-public.e2e-spec.ts |
| New trip/list/delete | `frontend/app/(consumer)/trips/NewTripDialog.tsx`, MyTrips.tsx | itineraries/itineraries.controller.ts and itineraries.service.ts |
| Budget conversion | No owner budget page located | itineraries/itinerary-budget.service.ts → budget-summary.ts → fx/fx.service.ts |
| Passenger/seat hold | `frontend/app/(checkout)/book/flight/passengers/PassengerStep.tsx` | flight-bookings/flight-bookings.controller.ts and flight-bookings.service.ts |
| Payment status/retry | `frontend/app/(checkout)/pay/[type]/[bookingId]/PayStep.tsx` | payments/payments.controller.ts, payments.service.ts, handler registration in checkout services |
| Admin account suspension | `frontend/src/features/accounts/ui/accounts-view.tsx` | administration/admin-accounts.controller.ts → auth/users services |
| Stories/editing | `frontend/app/(consumer)/stories/`, `(workspace)/stories/StoryEditor.tsx` | blog controllers/services |
| Notification badge | `frontend/src/lib/session.ts` | notifications/notifications.controller.ts and service |

Backend paths in the table are under `backend/src/modules/`; backend e2e names are under `backend/test/`. The detailed traces are stronger evidence than this locator table: rows outside those traces describe entry-point ownership, not complete execution analysis.

Run from repo root in PowerShell:

```powershell
rg -n 'ROOM_HAS_FUTURE_BOOKINGS' backend/src frontend/app
rg -n 'hotels/search|public/search' backend/src frontend/app
rg -n 'registerBookingHandler|registerDeactivationHandler|onAudit|onContentRemoved' backend/src
rg --files frontend/app | Select-String 'page.tsx'
rg --files backend/test | Select-String 'hotel|itinerar|auth'
```

**Drill:** locate what makes a held night show “Held” in the calendar, then locate whether hotel search treats an expired hold as free. Answer: room-calendar.kindOf uses reservationReference; HotelBookingsService.viewAvailability supplies collapsed BOOKED status/null reference; HotelsService.freeNightCondition checks heldUntil. These are three different functions, in two modules and the frontend.

Pass criterion: for an unfamiliar visible behavior, find its page, network call, controller, deciding service method, and nearest relevant spec in roughly five minutes.

## 2. Execution: predict output before running

Use a small value table at breakpoints: input → branch predicate → database filter/update → response → UI state. Follow one flow at a time.

| Scenario | Prediction/answer grounded in source |
|---|---|
| Correct traveler credentials, `next=//outside.example` | Login 200/session cookies, next rejected, role home `/` |
| Fifth sequential wrong password on an unlocked account | Attempt reserved first; failed check locks 15 minutes and returns 423 ACCOUNT_LOCKED |
| UI itinerary URL `?minDays=7&maxDays=3&countryId=eg` | UI parser swaps to 3–7 and uppercases EG, canonicalizes URL; direct API reversed bounds instead give 400 |
| Public itinerary API `?cityId=nonexistent` | Valid string accepted; no match → empty 200, not referential 404 |
| Stay Dec 20–22 | Requires Dec 20 and 21 availability; Dec 22 checkout night excluded |
| Free room capacities [1,4], requested rooms=1 and guests=3 | Capacity predicate true using largest room; price still cheapest fully free room's price, potentially the 1-person room |
| Block Dec 20–22 where Dec 21 is HELD | 409, none of those dates changes; both range endpoints are included |
| Block valid dates without any stored nights | 200 updatedNights=0; current calendar caller still toasts success |

Use future dates relative to your test fixture's clock; do not rely on old Swagger example dates. These are code-derived predictions, not observations from a live server.

Pass criterion: predict one happy path, one validation rejection, one domain conflict, and the resulting UI for a chosen flow before pressing Continue in the debugger.

## 3. Modification: make a small change and explain its effects

This mapping task changes documentation only. Practice the following on your own branch; the examples are exercises, not already-applied changes.

| Exercise | Smallest ownership surface | What else to inspect | Validation |
|---|---|---|---|
| Change skeleton delay for hotel results | HotelSearch effect timer | Plane threshold, effect cleanup, initial versus previous-results state | Browser throttling; no backend changes required |
| Change calendar default span from 14 to 7 | room-calendar.SPAN_NIGHTS | rangeOf, arrow step, hard-coded “two weeks” labels in RoomCalendar, query bounds | room-calendar.spec.ts and keyboard/navigation check |
| Change room-block reason limit | Backend DTO MAX_BLOCKED_REASON_LENGTH | Calendar MAX_REASON, edit-room counterpart, validation tests, HTTP contract | DTO/unit and hotels-room-block e2e, both UIs |
| Change search price semantics | HotelsService.searchHotels / helpers | HotelCard wording, DTO/API docs, available-room/checkout price consistency, itinerary search caller | hotels.search.spec.ts, hotels-search e2e and downstream booking inspection |

The last exercise is deliberately not a safe “tiny edit”: a short function change can alter a product contract. Use it to practice identifying a wider impact before coding.

Before editing: search the symbol and URL, list callers and writes, decide whether the response or persisted shape changes, and choose one focused check. After editing: inspect the diff and explain input/output changes. For inventory, distinguish existing bookings' snapshots from current prices. For callback contracts, inspect registrations as well as interface references.

Pass criterion: identify the owner, direct callers, persisted effects, user-visible effects, and tests **before** changing a line.

## 4. Debugging: isolate the failing layer

1. Reproduce once and capture URL, request method/body/query, status, `code`, and field details in browser Network. A missing request usually points to form validation/isSearchable/role routing. A backend 400 points to DTO/service validation, 403 to guard/assignment, 409 to a business-state conflict. These are starting hypotheses, not proof.
2. Break on the relevant frontend handler and on `api` before fetch. For server-rendered data, break in `serverApi` in the Next process; browser tools will not show a direct backend request made only by that server process.
3. Start the backend in debug mode from `backend/`: `npm.cmd run start:debug`. Attach your IDE's Node debugger to the inspector address printed by Nest (typically port 9229). Use source-mapped TypeScript breakpoints. Do not open an inspector to a public interface.
4. Put breakpoints at the controller and deciding service function. If controller never hits, inspect proxy/rewrite, cookie rejection, guards and DTO validation first. Step Over framework/driver internals; inspect values on either side of awaits.
5. Use a focused existing unit test for logic; use HTTP e2e for guards, DTOs, serialization and Mongo predicates. Add a regression only after the isolated cause is understood.

| Symptom | Breakpoints / watches | Evidence that narrows the cause |
|---|---|---|
| Sign-in succeeds then appears signed out | AuthController.login → cookie headers; JwtAuthGuard.canActivate; session.server.getSession | Cookie accepted/sent? current status/tokenVersion/session expiry? Browser/client useSession can show guest on network failure |
| Hotel missing | HotelSearch effect → HotelsService.searchHotels → resolveSearchCities | countryByCity size, hotelIds, nightCount, freeRooms, qualifying, rating candidates, final pageIds |
| Block fails | RoomCalendar.block/change → HotelsController.updateRoomAvailability → HotelsService.updateRoomAvailability/assertNoReservations | Inclusive range, hotel-local today, assigned provider, reserved dates, error.code |
| Success toast but calendar stale | change.finally → GET effect → viewAvailability → listRoomNights → cellsFor | PATCH commit versus GET failure; effect attempt/request key; source rows versus mapped cells |
| Public plan missing | PublicItinerariesService.search/queryPublicSummaries | visibility, moderation.isHidden, owner status, q OR predicate, day indices and page offset |

Logging: `AllExceptionsFilter` uses logger context **Exceptions** for unexpected 5xx stacks. Expected 4xx failures normally have no filter log; inspect response/error code or break where thrown. FxService warns on failed refresh. Booking/payment-related services have additional contextual logs. There is no request-correlation/access-log middleware configured in app.setup; correlate by request time, route and resource IDs when available. Avoid logging passwords, tokens or card/passport data.

**Debugger exercise:** reproduce a block containing a held night using the existing e2e fixture. Stop in assertNoReservations, inspect the returned localDate/status rows, and predict 409 before continuing. Then show that no AVAILABLE row changed. The test harness starts an isolated replica set and clears Stripe/SMTP configuration; do not substitute a shared database.

## Commands and test scope

Each application has its own manifest/lockfile; run npm commands from the indicated directory. Installed runtime during mapping: Node v26.5.0. The READMEs' Node minima were not compatibility-tested against all current dependencies.

Backend, from `backend/`:

```powershell
npm.cmd test -- --runInBand --runTestsByPath src/modules/auth/auth.service.spec.ts src/modules/itineraries/public-itineraries.service.spec.ts src/modules/hotels/hotels.search.spec.ts
npm.cmd run test:e2e -- --runInBand --runTestsByPath test/hotels-room-block.e2e-spec.ts
```

E2e's Jest root is `backend/test`; invoking from backend with `test/...` supplies the file path. The harness `backend/test/utils/test-app.ts` creates MongoMemoryReplSet, installs real configureApp, synchronizes model indexes and tears down. It may need a MongoDB binary download/network on first run; the e2e command above was documented, not executed for this map.

Frontend, from `frontend/`:

```powershell
node --test 'app/(manage)/manage/rooms/room-calendar.spec.ts'
npm.cmd test
npm.cmd run typecheck
```

**Test discovery trap:** frontend `npm test` only matches `src/**/*.spec.ts`, so it does not execute colocated `app/` specs such as room-calendar. Run that file directly. Backend unit config matches `.spec.ts`; e2e uses a separate `.e2e-spec.ts` config with 120000ms timeout. Tests can call sweep methods directly because ScheduleModule is disabled under NODE_ENV=test.

## Verification record

- Executed: the three backend unit files above — **3 suites, 101 tests passed**.
- Executed: direct room-calendar Node test — **3 tests passed**. Node emitted a package-module-type warning; tests completed successfully.
- Auth unit tests intentionally log a simulated “Stripe down” failure for the deactivation branch; the run still passed. An ERROR log alone is not a failed-test verdict.
- Documentation validation passed: **20 files, 35 local links, 34 source line references**, all four required flow structures, and six matching embedded/standalone diagrams. One deciding-function reference per flow was also spot-checked against its source. Diagram consistency was checked; no Mermaid renderer was run.
- Not executed: full test suite, HTTP e2e, frontend build/lint/typecheck, browser/live services, performance/concurrency runs. No application code was changed.

You are ready to ask for a fix when you can provide: exact reproduction, expected/actual result, failing request/code, last correct value, first incorrect value, relevant method and a focused failing check. That gives you an independently isolated bug, even if the eventual fix needs help.
