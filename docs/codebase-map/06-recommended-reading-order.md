# Recommended reading order

Read source with the linked traces and explain each checkpoint aloud.

| Time | Read | Checkpoint |
|---|---|---|
| 0–5 min | TL;DR, architecture, both package manifests | Identify processes, ports, database, two HTTP paths |
| 5–12 min | `frontend/src/lib/api.ts`, `api.server.ts`, `frontend/next.config.ts`; `backend/src/main.ts`, `app.setup.ts` | Predict a 400 versus a network outage |
| 12–18 min | `backend/src/app.module.ts`, hotels and hotel-bookings `*.module.ts` | Explain search versus inventory ownership |
| 18–27 min | [Sign in](./04-data-flows/sign-in.md); SignInForm, AuthService.login, UsersService.reserveLoginAttempt, AuthSessionsService.create | Predict wrong password number five and session expiry |
| 27–37 min | [Hotel search](./04-data-flows/hotel-search.md); hotel-query, HotelsService.searchHotels and pure helpers | Explain capacity, nightly price, blocked/missing/held nights |
| 37–48 min | [Block room dates](./04-data-flows/block-room-dates.md); RoomCalendar, updateRoomAvailability, withTransaction | Explain write, transaction, then separate readback |
| 48–55 min | [Public itinerary search](./04-data-flows/public-itinerary-search.md); public service and itinerary-query | Predict visibility, unknown cities, reversed bounds |
| 55–60 min | [Practical guide](./10-practical-guide.md) | Do one navigation drill, prediction and breakpoint walkthrough |

## Second pass by task

- Booking/payment: `backend/src/modules/payments/payment-booking-handler.ts`, `payments.service.ts`, matching checkout service, `backend/test/payments.e2e-spec.ts`. The map establishes wiring; inspect the full lifecycle before changing money handling.
- Budget: `backend/src/modules/itineraries/itinerary-budget.controller.ts`, `itinerary-budget.service.ts`, `budget-summary.ts`, `backend/src/modules/fx/fx.service.ts`, `backend/test/itinerary-budget-summary.e2e-spec.ts`.
- Staff features: start in `frontend/app/(manage)/manage/`, then the imported `src/features/` UI/use case/port/gateway where present. Accounts is the sampled example.
- Stories: start in `frontend/app/(consumer)/stories/` or `frontend/app/(workspace)/stories/`, then `backend/src/modules/blog/`.

README status sections reflect earlier stages. Controller decorators and runtime Swagger `/api/docs` are better endpoint inventories.
