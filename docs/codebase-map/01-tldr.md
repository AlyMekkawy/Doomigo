# Doomigo in one page

**CONFIRMED:** Doomigo combines flight/hotel discovery and booking, travel plans and budgets, shared itineraries, community stories, and staff administration. It has two independently scripted npm applications. `frontend/package.json` declares Next.js 16.4.6 and React 19.3.1; `backend/package.json` declares NestJS ^12.0.1 and Mongoose ^9.11.4. These are manifest declarations, not verified installed versions.

**Archetypes:** full-stack web application, with a modular monolith backend and scheduled work in the same process. Evidence: `frontend/app/`, `frontend/next.config.ts`, `backend/src/main.ts`, `backend/src/app.module.ts`, and domain module registrations. The full-stack strategy drives all four traces. There is no root npm workspace manifest in this checkout.

| Boundary | Entry points | Responsibility |
|---|---|---|
| Next.js, port 3001 | `frontend/app/layout.tsx`, route-group pages, `frontend/proxy.ts` | Consumer, auth, checkout, story editing and management UI |
| Browser HTTP | `frontend/src/lib/api.ts` | Same-origin `/api`, credentials, error parsing, expired-session redirect |
| Next server HTTP | `frontend/src/lib/api.server.ts` | Direct backend fetch with forwarded cookies and `cache: no-store` |
| NestJS, port 3000 default | `backend/src/main.ts`, `app.setup.ts`, `app.module.ts` | REST API, DTO validation, guards, services, MongoDB and cron |
| Persistence | Domain `schemas/`, `common/media/storage.service.ts` | MongoDB documents and backend disk image files |

Domains: auth/users; reference data; flights/flight-bookings; hotels/hotel-bookings; payments/refunds; itineraries/budgets/FX; blog; favourites; notifications; administration/audits/reports. FX is imported by itineraries rather than directly by AppModule.

External services: Stripe **test mode**, SMTP or development Ethereal/log fallback, a public FX HTTP API, and configured MongoDB. Transactions require a replica set. No queue or Redis module is configured in inspected wiring; live hosting and storage guarantees are UNKNOWN.

Complexity comes from inventory versus booking ownership, time zones, concurrent state transitions, and callback registrations that reverse runtime control without reversing Nest module imports. Frontend organization varies: consumer screens often call `api()` directly; many management features use `src/features/<feature>/{domain,application,infrastructure,ui}`.

README status text is stale: bookings/payments already have registered controllers, services and tests; the frontend has much more than a landing page. Some links target `/trips/:id/edit`, but no matching page was found in the current tree.

## If you remember only 5 things

1. Find the visible route, inspect its actual HTTP request, then locate the controller; URL names do not guarantee module ownership.
2. `hotel-bookings` serves hotel search/details/calendar reads; `hotels` owns room/night inventory writes.
3. Cookie presence is a routing hint; the API checks the account, database session, roles and ownership.
4. Prices are integer minor units. Hotel stays exclude checkout night; staff date ranges include both ends.
5. Use the [practical guide](./10-practical-guide.md) to predict outcomes and isolate a failing layer before editing.
