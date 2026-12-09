# Open questions and coverage boundaries

## Confirmed unknowns

- Hosting topology, real database, durable upload storage, backups, and scheduler timezone were not established. Local disk implementation does not establish deployment persistence.
- Real Stripe/SMTP/FX credentials or service behavior were not inspected. No `.env` secrets were read.
- No `/trips/[id]/edit/page.tsx` was found despite links to that route. Work planned or implemented on another branch is UNKNOWN.
- No `.github/workflows/` directory was found; CI outside this checkout is UNKNOWN.
- README references `.agents/AGENTS.md` and `.agents/ARCHITECTURE.md`, absent here. `docs/ARCHITECTURE.md` exists but contains historical links/layout examples.

## Questions for the developer

- Are the differing hotel/itinerary shared-URL normalization policies intentional?
- Which requirements settle remaining VERIFY/TODO notes, particularly currency and input limits? This map records current executable values.
- Are multiple API instances expected? Local upload files, in-process schedules and FX retry state would need deployment-level consideration.
- Is the missing trip editor an accepted product gap? It affects create/clone destinations.

## What was not explored

The domain module wiring was inspected broadly; detailed tracing concentrates on four user flows. It is not an exhaustive audit.

| Area | Boundary |
|---|---|
| `backend/src/modules/auth/`, `users/` | Login/session/user queries inspected; password reset, registration mail, deactivation/admin actions not end-to-end traced |
| `backend/src/modules/hotels/`, `hotel-bookings/` | HotelsService read in full; search, block and calendar readback traced; checkout/hold/confirmation/cancellation wiring and selected boundaries only |
| `backend/src/modules/itineraries/` | Public search service/controller read in full; budget service/aggregator inspected; owner service, PDF, clone dependencies, activity mutations and live booking hydration not fully traced |
| `backend/src/modules/payments/`, `flights/`, `flight-bookings/` | Module graph, handler contract, lifecycle helper and registrations; full payment/refund/webhook/seat/change lifecycles not traced |
| `backend/src/modules/administration/`, `blog/`, `favourites/`, `notifications/` | Ownership, imports, selected entry points and callbacks; most business branches not traced |
| `backend/src/modules/fx/`, `common/` | FX client/cache, transaction wrapper, storage and HTTP errors inspected; mail/media pipelines not fully traced |
| `frontend/app/` | Route inventory and four primary flow screens; alternative edit-room caller sampled; other screens/styles not deeply inspected |
| `frontend/src/features/` | Accounts layering sampled; other features not individually traced |
| Tests | Relevant specs/test harness sampled, selected tests executed; full suite/coverage not run |
| `backend/src/seed/`, reference CSVs | Located as data source; seed contents/migrations not exhaustively validated or executed |
| `docs/frontend-designs/`, assets/styles/fonts | Low centrality to execution goals; not visually reviewed |
| `.claude/`, `.impeccable/`, `.codex/`, dependencies/build output | Not exhaustively inspected; generated output not architectural evidence |

No browser, live API, MongoDB server, SMTP, Stripe or FX endpoint was exercised. Selected unit tests check current behavior, not deployment assumptions. See [verification record](./10-practical-guide.md#verification-record).
