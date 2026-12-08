# The spine

These 15 reading units connect the system. Grouped companions are best read in the listed order.

| Files/module | Responsibility and why it matters | Connections | Know before reading |
|---|---|---|---|
| `backend/src/main.ts`, `app.setup.ts` | Bootstrap, raw bytes, validation/error boundary | All HTTP routes, Swagger, static files, tests | A request can fail before a handler |
| `backend/src/app.module.ts` | Config, database, scheduler, domain wiring | Every domain | Nest imports make providers available |
| `frontend/next.config.ts`, `proxy.ts` | Rewrites and cookie-presence gate | Browser HTTP, server pages | Routing and authorization differ |
| `frontend/src/lib/api.ts`, `api.server.ts` | Browser/server fetch and errors | Nearly every data screen | Which process runs the code |
| `frontend/src/lib/session.server.ts`, `session.ts` | Server roles, client user/unread state | Layouts, `/auth/me` | httpOnly cookies |
| `backend/src/modules/auth/auth.service.ts`, `guards/jwt-auth.guard.ts` | Login branches and session authentication | UsersService, sessions | status, tokenVersion, sessionId |
| `backend/src/modules/users/users.service.ts` | Atomic account changes/login reservations | Auth, authors, admin | Conditional Mongo updates |
| `backend/src/config/business.constants.ts` | Shared limits/timers/currency | DTOs, schemas, services | Executable values outrank comments |
| `backend/src/modules/hotels/hotels.service.ts` | Inventory, search, room management | Calendar, search, checkout | Missing night unavailable; endpoint date semantics |
| `backend/src/modules/hotel-bookings/hotel-checkout.service.ts` | Holds, registered payment callback, sweeps | Hotels, payments, notifications | Wiring only here; full lifecycle not traced |
| `backend/src/modules/payments/payment-booking-handler.ts`, `payments.module.ts` | Payment/booking contract | Both booking domains | Payment state differs from booking state |
| `backend/src/modules/itineraries/public-itineraries.service.ts` | Public discovery, visibility, clone | Users, reference data, owner service, storage | PUBLIC and hidden are separate |
| `backend/src/modules/itineraries/itineraries.service.ts`, `budget-summary.ts` | Owner plan orchestration/cost aggregation | Linked bookings, media, FX | Nested days; owner service partly inspected |
| `backend/src/common/database/with-transaction.ts` | Retry/commit semantics | Inventory, account, content/admin writes | Callback can execute more than once |
| `frontend/app/(manage)/manage/rooms/RoomCalendar.tsx`, `room-calendar.ts` | Interactive read/write example and pure helpers | Inventory PATCH, decorated calendar GET | URL, local dialog, and server state |

Read the [timed route](./06-recommended-reading-order.md), then one flow. For large services, navigate first to the named function and its callers rather than reading unrelated methods.
