# Flow 3 — Find a hotel with available rooms

Archetype strategy: full-stack travel-discovery action → inventory read → visible price/result. Diagram: [source](./hotel-search.mmd).

## Trigger

Open a prefilled `/hotels` URL, submit Search/Enter, change price/rating/sort/page, clear chips, Back/Forward, or Try again. The fetching effect runs only with location and both dates. A repeated identical search increments reload. An itinerary-origin link can supply tripId for a back link; it is not sent to this API. Another service caller is ItinerariesService's hotel search wrapper; its construction of criteria is not traced here.

## Path — CONFIRMED unless labelled

1. HotelsPage in `frontend/app/(consumer)/hotels/page.tsx` uses hotel-query.parseQuery to retain known nonblank strings, including malformed values. It optionally resolves city label and own-trip title with serverApi; failures return null. Found city labels are cached in a process-level Map capped at **500** entries.
2. SearchForm in `frontend/app/(consumer)/hotels/SearchForm.tsx` checks location and dates before calling onSearch. Controls bound guests **1–36**, rooms **1–min(9, guests)**; defaults **2 guests / 1 room**. Browser-local today constrains the form. `HotelSearch.go`, `frontend/app/(consumer)/hotels/HotelSearch.tsx:132`, updates URL/history, resets page unless supplied, or reloads identical criteria.
3. HotelSearch's effect (`frontend/app/(consumer)/hotels/HotelSearch.tsx:90`) calls api('/hotels/search') with query defaults and **limit 10**. It strips tripId. No search is sent with incomplete required location/date context. Old results remain dimmed while updates run; live=false ignores obsolete results. Loading timers are 300ms and 2000ms.
4. `HotelSearchController` in `backend/src/modules/hotel-bookings/hotel-search.controller.ts` delegates to HotelsService.searchHotels. SearchHotelsQueryDto requires exactly one of cityId/countryCode, valid calendar dates and checkout>checkin, guests 1–36, rooms 1–9 not above guests, integer price bounds 0–10^12, rating 1–5, valid sort and pagination. Global validation rejects unknown parameters.
5. `searchHotels`, `backend/src/modules/hotels/hotels.service.ts:1625`, rejects check-in earlier than today in UTC−12 (past everywhere). `resolveSearchCities`, same file `:1793`, validates actual city/country existence through ReferenceDataService. A known country with zero cities returns empty. Active hotels are then filtered by each hotel's local today.
6. The aggregation selects nights in **[checkInDate, checkOutDate)**. `freeNightCondition`, same file `:488`, permits AVAILABLE or HELD with heldUntil<=now. Nights are grouped per room and must equal the full stay's night count; room lookup keeps ACTIVE, nondeleted rooms. Unique room/date indexing supports that count assumption. Then group by hotel, collecting occupancies, cheapest **room.basePriceMinor**, currency.
7. `freeRoomsCoverGuests`, same file `:497`, requires at least the requested rooms, sums the largest requested number of capacities and compares with guests. `priceWithinBounds`, `:509`, applies inclusive bounds to the cheapest fully available room. A 1-person cheap room can set displayed price even when a larger room is needed to meet capacity; this is discovery pricing, not a room-combination quote.
8. A second hotel query applies rating: if minRating is supplied, reviewCount>0 and avgRating>=minimum. `orderSearchResults`, same file `:524`, sorts NAME/PRICE/RATING, default NAME ASC. Numeric ties use name then id ascending; NAME DESC reverses its name/id comparator. Pagination happens **after** filtering/sorting in memory.
9. The service fetches page documents, excluding any now-inactive hotels, maps first image or null, freeRoomCount, cheapest price/currency, and returns items/page/limit/total. No image is an ordinary result, not an error.
10. UI shows cards with nightly price. Multiple rooms add “from” / “per room, per night”. Detail links keep dates/guests/rooms. Empty items with total>0 cause a last-page correction; total zero gets no-free-rooms UI. API validation maps to fields/alert; fetch/network failures show retry states. No inventory is held by this flow.

```mermaid
sequenceDiagram
  actor Traveler
  participant UI as HotelsPage and HotelSearch
  participant API as HotelSearchController
  participant Service as HotelsService
  participant Ref as ReferenceDataService
  participant DB as MongoDB
  Traveler->>UI: Submit location, dates, guests, rooms
  UI->>API: await GET /api/hotels/search
  API->>Service: searchHotels validated criteria
  Service->>Ref: resolve city or country
  Service->>DB: active hotels and qualifying night aggregation
  Service->>Service: capacity and inclusive price filters
  Service->>DB: rating/name candidates
  Service->>Service: order then page
  Service->>DB: page hotel documents
  Service-->>UI: items, pricePerNightMinor, freeRoomCount, total
  UI-->>Traveler: cards or validation/empty/error state
```

## Data touched

| Value | Where stored | Which flow writes it |
|---|---|---|
| Search/filters/page/trip context | URL | Search actions or incoming links |
| Form drafts, knownCurrency, results/key/reload | React memory | This screen |
| knownCities | Next process Map, cap 500 | Successful label lookup; no runtime invalidation |
| Hotels, base room prices, occupancy | hotels/rooms | Staff/admin management |
| Night state and hold deadline | room_availabilities | Staff availability and reservation flows |
| Location existence | cities/countries | Seed/import |
| Rating/count | Hotel fields | Review/moderation workflows |

## Failure modes — CONFIRMED from code, not observed

| Failure | Code behavior | User sees |
|---|---|---|
| Incomplete search context | isSearchable false | Form-only prompt, no results request |
| Form validation fails | Early return and focus/summary | Location/date errors |
| Hand-edited bad values | Strings reach API DTO; 400 | Friendly field errors/alert |
| City/trip label request fails or invalid tripId | Swallowed to null | ID label or absent back-to-trip context |
| Unknown city/country | Service 400 VALIDATION_FAILED | Choose city/country message |
| Check-in past everywhere | 400 on checkInDate | Date error |
| Check-in past for a particular hotel | That hotel omitted | Fewer/no results |
| No cities, active hotels, complete rooms, capacity, price/rating matches | 200 empty | No hotels with free rooms |
| Any reference/hotel/aggregate/page query rejects | Propagates to global filter | Generic error/retry; 500 stack logged |
| Network rejects | NETWORK_ERROR | Offline retry state |
| Older response arrives | Ignored using live flag | No stale overwrite |
| Missing/broken image | Null/React broken flag fallback | Neutral hotel placeholder |
| Positive total but empty page | router.replace to last page | Corrected URL and another search |

## What is NOT in this flow

No booking, payment, inventory write or price lock. It does not sum per-night stored prices for search cards: it uses current room base price. The HotelCard comment about nightly prices differing does not describe the inspected current available-room pricing implementation. The base search response includes no stay-total quote for all requested rooms.

## Observations — INFERRED, not verified at runtime

Multiple queries are not one snapshot: rooms/ratings/provider state may change during search. Final page rows can shrink after total was calculated. Sorting loads all qualifying candidate keys into process memory before slicing; broad-country scale was not measured. The city-label Map can remain stale until process restart if reference data changes.

## Where the trace stops

Trace reaches rendered hotel cards and detail URLs. Opening details, selecting rooms, creating holds and payment are separate paths. Live inventory and query plans were not inspected. Tests: `backend/src/modules/hotels/hotels.search.spec.ts`, `backend/test/hotels-search.e2e-spec.ts`.
