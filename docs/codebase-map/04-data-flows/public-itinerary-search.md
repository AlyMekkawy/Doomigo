# Flow 2 — Discover public itineraries

Archetype strategy: full-stack render/read path, starting at the displayed cards and tracing their values through URL state, API and MongoDB. Diagram: [source](./public-itinerary-search.mmd).

## Trigger

Open `/itineraries`, submit keyword/Enter, change country/city/day filters, remove chips, clear filters, paginate, navigate Back/Forward, or click Try again. Mount/query-key changes run the fetching effect. Repeating the same search increments a reload counter. Loading timers at 300ms/2000ms change presentation, not search inputs. Author-page/favourites calls reuse the summary helper through other public-service methods; they do not invoke this screen's search.

## Path — CONFIRMED unless labelled

1. `ItinerariesPage` in `frontend/app/(consumer)/itineraries/page.tsx` awaits searchParams. `parseQuery`, `frontend/app/(consumer)/itineraries/itinerary-query.ts:60`, trims/clips keyword to 100 UTF-16 units, accepts day bounds 1–60, swaps reversed valid bounds, uppercases country, lowercases city, and defaults page to 1 (frontend maximum 100000). Repeated params use their first value; unknowns are omitted.
2. Page loadCountries/findCity uses serverApi for countries and optional city-name lookup (up to 100 candidates). Country not in a successfully loaded list is dropped. A found city in the wrong chosen country is dropped; a missing/unresolved city is retained by ID. Lookup failures return null/failed rather than blocking the search. A noncanonical URL becomes rewriteTo.
3. `ItinerarySearch` useEffect, `frontend/app/(consumer)/itineraries/ItinerarySearch.tsx:97`, calls api with `apiQuery`, `frontend/app/(consumer)/itineraries/itinerary-query.ts:104`: page plus **limit 10**. Canonicalization uses router.replace; keyword/page changes push history, filters replace it, and changes reset page to 1 unless explicitly supplied. Obsolete effect results are ignored using live=false.
4. `PublicItinerariesController.search`, `backend/src/modules/itineraries/public-itineraries.controller.ts:69`, accepts public GET without an auth guard. SearchPublicItinerariesQueryDto normalizes/validates bounds and strings; inherited pagination allows limit up to 100 for direct API callers. Unlike the UI, directly reversed bounds are rejected with 400.
5. `PublicItinerariesService.search`, `backend/src/modules/itineraries/public-itineraries.service.ts:109`, awaits UsersService.findDeactivatedUserIds (`backend/src/modules/users/users.service.ts:908`). It always filters PUBLIC, not hidden, owner not in those IDs. With q it concurrently resolves country/city names, using ReferenceDataService.findCountryIdsByName/findCityIdsByName (`backend/src/modules/reference-data/reference-data.service.ts:402` and `:422`). A literal escaped case-insensitive title match is ORed with place-ID matches.
6. The service ANDs remaining filters: country membership, days.cityId, minimum day at array index minDays−1 exists, maximum day at index maxDays absent. It does not require country/city filter IDs to exist in reference data; a syntactically valid unknown ID simply matches nothing.
7. `queryPublicSummaries`, `backend/src/modules/itineraries/public-itineraries.service.ts:188`, concurrently aggregates page and counts the same filter. Sort: publishedAt descending, then _id descending. It projects only summary fields and dayCount=$size(days); skip=(page−1)×limit.
8. `UsersService.findPublicAuthorsByIds`, `backend/src/modules/users/users.service.ts:876`, reads only name/status. Summary mapping returns author id/name and defaults absent author to `Deleted user`; no email is exposed. The UI displays ItineraryCard title, countries/day count and author links.
9. The fetching effect corrects empty pages with total>0 and page>1 to the last page or page 1. Otherwise it sets a keyed ready outcome. Validation gets field errors, network errors get offline copy, and other failures get retry UI. 300ms skeleton/2-second plane timers are cleared on effect cleanup.

```mermaid
sequenceDiagram
  actor Traveler
  participant Page as ItinerariesPage
  participant UI as ItinerarySearch
  participant API as PublicItinerariesController
  participant Service as PublicItinerariesService
  participant Ref as Users and ReferenceData services
  participant DB as MongoDB
  Traveler->>Page: /itineraries with query
  Page->>Page: parseQuery and reference lookups
  Page-->>UI: normalized query and optional canonical URL
  UI->>API: await GET /api/itineraries/public/search
  API->>Service: search validated query
  Service->>Ref: deactivated IDs and keyword place IDs
  Service->>DB: aggregate page and count filter
  Service->>Ref: author names for page
  Service-->>UI: items, page, limit, total
  alt empty obsolete page with results elsewhere
    UI->>Page: router.replace corrected page
  else ready, invalid or error
    UI-->>Traveler: cards or corresponding state
  end
```

## Data touched

| Value | Where stored | Which flow writes it |
|---|---|---|
| Committed query | URL/history | Search/filter/page actions |
| Draft keyword, picked city, result key/reload/slow | React memory | This screen |
| Countries/city lookup | Server-render result | Reference API reads; failures handled locally |
| PUBLIC/hidden/days/title/publishedAt | itineraries | Owner creation/edit/publish/moderation; this flow reads |
| Name/status/deactivated IDs | users | Account/admin flows; search reads |
| Country/city names | Reference collections | Seed/import flows; search reads |

## Failure modes — CONFIRMED from code, not observed

| Failure | Code behavior | User sees |
|---|---|---|
| Malformed frontend query | Repairs/drops values and replaces canonical URL | Corrected search, usually no validation error |
| Country/city lookup failure | Swallowed into null/failed lookup | Fallback labels/ID; search still runs |
| Syntactically valid unknown city/country on direct API | No referential validation in search | Empty result rather than 404 |
| Invalid direct API bounds/unknown parameter | DTO 400 VALIDATION_FAILED | Field errors if returned to screen |
| Private/hidden/deactivated-owner plan | Excluded from page and total | No card, even for an admin search |
| Missing author during hydration | Name fallback | `Deleted user` |
| Any users/reference/aggregate/count query rejects | No local service catch; global 500 | Retry/error state, underlying server error logged |
| Network fetch rejects | NETWORK_ERROR | Offline state with Try again |
| Page becomes empty while total remains positive | Correct page and re-fetch | Navigation to current last/first page |
| Response arrives after query changed/unmount | Ignored by live flag | No stale result overwrite; request itself still runs |
| No matches/no shared plans | 200 empty page | Filtered no-match or unfiltered no-shared-itineraries state |

## What is NOT in this flow

No authentication requirement, owner editing, cloning, live booking hydration, FX conversion or itinerary mutation. Search does not use the schema text index: it builds literal regex/reference-ID predicates. Public detail's hidden-owner/admin exception does not apply to this search.

## Observations — INFERRED, not verified at runtime

Page/count/author/deactivation reads are not in a snapshot transaction; concurrent visibility/account changes can produce temporarily inconsistent totals or author state. Fetching all deactivated user IDs can grow with the account collection. These follow from the observed query structure; no load test was run.

## Where the trace stops

Trace reaches the rendered card data. Opening a card, the city-picker interaction, cloning files and the owner planner are separate paths. Mongo query performance and live content were not measured. Relevant tests: `backend/src/modules/itineraries/public-itineraries.service.spec.ts`, `backend/test/itineraries-public.e2e-spec.ts`.
