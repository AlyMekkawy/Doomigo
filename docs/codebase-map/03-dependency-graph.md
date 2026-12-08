# Dependency graph

[Diagram source](./03-dependency-graph.mmd). Edges point from importer/caller to dependency. Solid means import/hard dependency; dashed means registered runtime callback. Common auth, user, media and notification dependencies are omitted from many nodes for readability.

```mermaid
flowchart LR
  subgraph frontend[frontend]
    Routes[app routes]
    Features[src/features]
    API[src/lib API and session]
    UI[src/components]
    Routes --> Features
    Routes --> API
    Routes --> UI
    Features --> API
    Features --> UI
  end
  subgraph backend[backend/src/modules]
    Admin[administration]
    Blog[blog]
    Fav[favourites]
    Itin[itineraries]
    FB[flight-bookings]
    HB[hotel-bookings]
    Flights[flights]
    Hotels[hotels]
    Pay[payments]
    Auth[auth]
    Users[users]
    Ref[reference-data]
    FX[fx]
    Notify[notifications]
    Admin --> Blog
    Admin --> Itin
    Admin --> FB
    Admin --> HB
    Fav --> Itin
    Fav --> Hotels
    Blog --> Itin
    Itin --> FB
    Itin --> HB
    Itin --> Hotels
    Itin --> Flights
    Itin --> FX
    Itin --> Ref
    FB --> Flights
    FB --> Pay
    HB --> Hotels
    HB --> Pay
    Flights --> Ref
    Hotels --> Ref
    Pay --> Auth
    Pay --> Notify
    Notify --> Auth
    Auth --> Users
    Auth --> Ref
    Pay -.->|registered booking callbacks| FB
    Pay -.->|registered booking callbacks| HB
    Hotels -.->|registered audit recorder| Admin
  end
```

## Dependencies that change how you navigate

**CONFIRMED from domain `*.module.ts` files:** administration and itineraries are orchestration hubs; users, auth, reference data, media and notifications are shared foundations. A public service change can cross domains even when its controller belongs to only one route.

Hotel search is an unusual chain: HotelSearchController in **hotel-bookings** calls HotelsService directly. Calendar GET calls HotelBookingsService.viewAvailability, which asks HotelsService.listRoomNights for inventory and adds booking references. Availability PATCH uses HotelsController and remains in hotels.

Runtime control differs from imports. `HotelCheckoutService.onModuleInit` registers itself with PaymentsService; flight checkout/change services register other handlers. `payment-booking-handler.ts` is the contract. UsersService has deactivation-handler registration. ProviderAuditRegistrar registers recorders into flight/hotel services; ContentReportsService registers content-removal handlers. Search these registrations when IDE call hierarchy stops at an interface.

No `forwardRef` cycle appeared in inspected Nest module registrations. An exhaustive TypeScript file-cycle analysis was not run. For example, PublicItinerariesService imports the `toDetail` value from the large owner service, a coupling invisible in a domain-only graph.

Frontend patterns coexist. Consumer hotel search uses colocated UI/query files and direct `api()`. Accounts uses `src/features/accounts/ui/accounts-view.tsx`, application use cases, a port, and an HTTP gateway. That gateway preserves ApiError; the existence of `src/shared/http/map-api-error.ts` does not imply every feature uses it.

| Change | Inspect these affected areas |
|---|---|
| API errors/session redirect | Both HTTP helpers, client/server session helpers, forms |
| `freeNightCondition` | Hotel search, available-room queries, booking hold/expiry |
| Booking states/payment contract | Both booking domains, refunds, linked itinerary budgets, admin lists |
| Reference IDs/currencies | Pickers, DTOs, seed data, inventory and itinerary services |
| Calendar response shape | HotelBookingsService, RoomCalendar, room-calendar helpers and specs |

Use IDE Find All References plus `rg -n '<symbol>' frontend backend/src -g '!*.spec.ts'`. String search also finds URLs and callback registrations.
