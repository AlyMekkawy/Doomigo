# Frontend rendering modes

How each page in the [page plan](FRONTEND_PAGES.md) renders. This is the one place that records it; page specs point here.

## The modes

| Mode | Use it when | How, in this app |
|---|---|---|
| **ISR** (cached, refreshed in the background) | Many visitors get the same page, and we know when it changes | `export const revalidate = <seconds>` and `generateStaticParams() { return [] }` (each page is built on its first visit). Fetch with `publicApi` from `src/lib/api.server.ts`, which sends no cookies. Reading cookies, headers or `searchParams` makes the page dynamic again. When the content changes, call the matching server action in `src/lib/revalidate.ts` (for example `storyChanged(id)`) so the next visit gets a fresh page. |
| **Dynamic SSR** (rendered on every request) | The page depends on the URL query or on who is signed in, or a stale copy would show something its owner has hidden (a private or hidden itinerary) | Fetch the page's data in the Server Component with `serverApi` (forwards the visitor's cookies) and pass it to the client view. Navigation re-renders the server page; client views use `router.push` / `router.refresh()` instead of refetching themselves. |
| **Streamed search** (dynamic SSR, results later) | A search can be slow, and the form shouldn't wait for it | `page.tsx` starts the search without awaiting it and passes the promise (which never rejects: failures are outcome data) to the client view. The view reads it with React `use()` inside `<Suspense>`, so the form renders at once. Later searches run in `useTransition`, keeping the last results on screen until the new ones arrive. Examples: `/flights`, `/hotels`. |
| **Cached reference data** (inside any mode) | Data is the same for every visitor and rarely changes (countries, cities) | Use `getCountries()` / `getCityNames()` from `src/lib/reference.server.ts` (`publicApi` with `revalidate`, cached for a day), even on pages that render per request. |
| **Client Components** | The part is interactive, or its state differs per visitor inside a cached page | `"use client"` with `api()` from `src/lib/api.ts`. Inside an ISR page, load per-user state (liked by me, can I edit) after mount. Anything that must be current at the moment of an action (a cancellation quote, a payment) is fetched when the action runs. Text in the viewer's time zone uses `useViewerZone()` (`src/lib/useViewerZone.ts`) so server and browser render the same first. |

## Pages

**Now** is what the code does (from `npm run build` and each `page.tsx`). **Target** is the mode to reach. Status: **done** means Now matches Target; **decided** means the target is agreed but not built; **proposed** means a suggestion nobody has agreed to yet, so ask the lead before relying on it.

Shorthand: **SSR** fetches the page's data on the server per request; **SSR shell** renders per request but loads the data in the browser; **+ CC** means interactive parts are Client Components.

### Blog

| ID | Route | Now | Target | Status |
|---|---|---|---|---|
| C-08 | `/stories` | SSR | SSR | done |
| C-09 | `/stories/[id]` | ISR + CC | ISR (`revalidate = 300`, refreshed by `storyChanged` on edit, publish, unpublish and delete, and when content reports (M-07) hides or deletes it; hiding or deleting a comment there refreshes every story page with `allStoriesChanged`). Likes and comments are Client Components that load fresh after mount. A hidden story is "not found" here for everyone, its author and admins included | done |
| C-10 | `/authors/[id]` | SSR | SSR: its lists page through the URL query (`?stories=&trips=`), which a cached page can't read | done |
| C-14 | `/stories/mine` | SSR + CC | SSR + CC | done |
| W-02 | `/stories/new`, `/stories/[id]/edit` | SSR + CC | SSR (session check, draft load) + CC; calls `storyChanged` after saving or deleting | done |

### Itineraries

| ID | Route | Now | Target | Status |
|---|---|---|---|---|
| C-06 | `/itineraries` | SSR, countries cached | SSR | done |
| C-07 | `/itineraries/[id]` | SSR + CC, countries and city names cached | SSR + CC, **not ISR**: with a cache, keeping private trips private would depend on every change path refreshing it, and a missed refresh leaks a private trip. The backend checks visibility on every request instead; only the reference data is cached | done |
| W-01 | `/trips/[id]/edit` | SSR + CC (trip and city names load on the server; edits save and refetch in the browser) | SSR + CC | done |
| C-11 | `/trips` | SSR shell | SSR + CC | proposed |

A private itinerary has no read-only page: it opens in the planner (W-01), and `/itineraries/[id]` shows only public trips.

### Flights, hotels and bookings

| ID | Route | Now | Target | Status |
|---|---|---|---|---|
| C-02 | `/flights` | SSR, results streamed | SSR, results streamed | done |
| C-03 | `/flights/[id]` | SSR (flight and baggage policy per request, not cached) | SSR (seats left and prices change constantly) | done |
| C-04 | `/hotels` | SSR, results streamed | SSR, results streamed | done |
| C-05 | `/hotels/[id]` | SSR + CC | SSR + CC (availability depends on the searched dates) | done |
| C-12 | `/bookings` | SSR | SSR | done |
| C-13 | `/bookings/flight/[id]`, `/bookings/hotel/[id]` | SSR + CC | SSR + CC; the cancellation quote is fetched when Cancel is pressed (`REFUND_CHANGED`) | done |
| T-01–T-05 | `/book/…`, `/pay/…`, `/bookings/flight/[id]/change` | Server role check + CC | Server role check + Client Components, **deliberately**: the hold timer, Stripe's Payment Element, payment polling and refetch-after-every-action all live in the browser, so a server first load would add little | done |

### Account

| ID | Route | Now | Target | Status |
|---|---|---|---|---|
| A-01–A-05 | `/sign-in`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` | Static + CC | Static + CC: forms only, no data. The query (`?next=`, `?token=`, `?mode=`) is read in the browser (`useSearchParams` inside `<Suspense>`). Sign-in's static HTML holds the form; verify-email and reset-password show a loading state until the token is read, since a guess could show the wrong screen | done |
| C-01 | `/` | Static | Static. An animation or onboarding flow keeps it static (they run in the browser); only per-user content would change that | done |
| C-15 | `/favourites` | SSR + CC | SSR + CC, **not ISR**: ISR keeps one copy per URL for every visitor, and this URL is the same for everyone while the list is each traveler's own, so a cached copy would show one traveler's list to the next. Removing and undoing run in the browser | done |
| C-16 | `/notifications` | SSR + CC | SSR + CC, not ISR (same reason; the system also adds notifications at any time). Marking as read runs in the browser; times use `useViewerZone()` | done |
| C-17 | `/account/settings` | SSR + CC | SSR + CC | done |

### Project documentation

| Page | Route | Now | Target | Status |
|---|---|---|---|---|
| (none) | `/ai-prompts` | Static | Static: reads `AI_PROMPTS.txt` at build time (read on each request in development). The first 10 prompts are in the HTML; search, filters and sort run in the browser and live in the address bar | done |

### Management

Every page checks the role on the server (`requireRole`) before rendering; the backend checks it again on every call.

| ID | Route | Now | Target | Status |
|---|---|---|---|---|
| M-01 | `/manage` | SSR | SSR | done |
| M-02 | `/manage/analytics` | SSR + CC | SSR + CC | done |
| M-09, M-10, M-11, M-15, M-17 | settings, flights, flight edit, rooms calendar, reservations | SSR + CC | SSR + CC | done |
| M-12 | `/manage/flights/[id]/bookings` | SSR + CC | SSR + CC: the server loads each status and page from the URL | done |
| M-03, M-05, M-06, M-07, M-08, M-13, M-14, M-16, M-18 | accounts, all bookings, providers, content reports, audit logs, policies, provider profile, room edit, reviews | Server role check + CC | Server role check + Client Components, **deliberately**: internal, low-traffic tools that are highly interactive (drawers, keyboard navigation, inline confirms), several built on browser-side use-cases in `src/features/*`. A server first load would only remove a spinner | done |
| M-04, M-06 new, M-11 new, M-16 new | new moderator, new provider, new flight, new room | Server role check + CC | Server role check + CC: forms with little or no data | done |

"Now" for pages with only a role check comes from what `page.tsx` imports; a page that loads data through a helper file may already fetch on the server. Check before changing it.

## Known gaps

- Any new code path that changes or removes a published story or comment must call `storyChanged(id)` (or `allStoriesChanged()` when the story isn't known), or the cached page keeps the old content for up to 5 minutes.
- `next dev` renders every page on each request. Check caching with `npm run build && npm run start`: the build's route table shows ● for ISR pages and ƒ for dynamic ones.
