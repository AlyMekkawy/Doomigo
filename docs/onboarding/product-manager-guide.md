# Product Manager Guide

What Doomigo does and where its limits are, in plain language. Based on the `main` version of the product.

## 1. What this system does

Doomigo helps a traveller turn "someday" into a dated, day-by-day trip with flights and hotels booked and the costs known. The plan comes first; booking grows out of it. Travellers can share trips and stories, and hotels and airlines manage what they sell. The main audience is people in Egypt planning a trip ([frontend/.agents/PRODUCT.md](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/.agents/PRODUCT.md)).

## 2. User journeys

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
graph LR
  G[Visitor] --> S[Search flights or hotels]
  G --> R[Read trips and stories]
  S --> REG[Create account]
  REG --> V[Confirm email]
  V --> H[Reserve for 10 minutes]
  H --> P[Accept policies and pay]
  P --> C[Booking confirmed]
  C --> M[Manage, change or cancel]
  C --> REV[Review a finished stay]
  V --> T[Plan a trip]
  T --> S
  T --> PUB[Publish the trip]
  PUB --> CL[Others copy it]
```
<!-- Sources: docs/requirements.md, docs/FRONTEND_PAGES.md -->

| Who | Main journey |
|---|---|
| Visitor | Search and read, then sign up when they want to book, review or post |
| Traveller | Plan, search, reserve, pay, travel, review |
| Airline staff | Set up the airline, add flights, set rules, see who is booked |
| Hotel staff | Set up the hotel, add rooms and prices, block dates, reply to reviews |
| Administrator | Manage accounts and partners, handle reports, check the record of actions |

## 3. Feature capability map

| Feature | Status | What users experience | Limitations |
|---|---|---|---|
| Sign up and sign in | Live | Email and password, email confirmation | No sign-in with Google or similar |
| Forgotten password | Live | A link sent by email | Link lasts 30 minutes |
| Flight search | Live | One-way or return, filters and sorting | Only flights added by partner airlines |
| Flight booking | Live | Passenger details, extra bags, ticket to download | Up to 9 passengers |
| Seat choice | Live | Pick seats on a seat map | Depends on the booking |
| Change a flight | Live | See the price difference first | One flight at a time |
| Cancel a flight | Live | Refund amount shown before confirming | Refund follows the airline's rules |
| Hotel search | Live | By city or country, dates and guests | Only partner hotels |
| Hotel booking | Live | Several rooms in one reservation | Up to 9 rooms |
| Reviews | Live | One rating and note after a stay; hotel can reply | Only after a completed stay |
| Payment | Live in test mode | Card payment | No real money moves |
| Trip planner | Live | Days, activities with photos, budgets, transport costs | Up to 60 days, 30 activities a day |
| Currency conversion | Live | Trip budgets shown in the chosen currency | Rates update once a day |
| Trip export | Live | Download or print | |
| Public trips | Live | Browse and copy other people's trips | Private by default |
| Stories | Live | Write, tag, comment, like | Comments up to 500 characters |
| Saved list | Live | Save hotels and public trips | Flights and stories cannot be saved |
| Reporting content | Live | Report once per item | An administrator decides |
| Notifications | Live | A list inside the site, plus email for important events | No phone push messages |
| Admin console | Live | Accounts, partners, bookings, reports, activity record, figures | Bookings are view only |
| Real payments | Not possible | | Test mode only |
| Mobile app | Not possible | The website works on phones | |

## 4. What users work with

```mermaid
%%{init: {'theme':'base','themeVariables':{'primaryColor':'#2d333b','primaryBorderColor':'#6d5dfc','primaryTextColor':'#e6edf3','lineColor':'#8b949e','clusterBkg':'#161b22','clusterBorder':'#30363d'}}}%%
erDiagram
  TRAVELLER ||--o{ TRIP : plans
  TRIP ||--o{ DAY : contains
  DAY ||--o{ ACTIVITY : contains
  TRAVELLER ||--o{ FLIGHT_BOOKING : makes
  TRAVELLER ||--o{ HOTEL_STAY : makes
  TRIP ||--o{ FLIGHT_BOOKING : links
  TRIP ||--o{ HOTEL_STAY : links
  AIRLINE ||--o{ FLIGHT : offers
  FLIGHT ||--o{ FLIGHT_BOOKING : receives
  HOTEL ||--o{ ROOM : offers
  HOTEL ||--o{ HOTEL_STAY : receives
  HOTEL_STAY ||--o| REVIEW : earns
  TRAVELLER ||--o{ STORY : writes
  STORY ||--o{ COMMENT : receives
```
<!-- Sources: docs/SCHEMA.md -->

In words: a traveller has many trips, each trip has days, and each day has things to do. Bookings can be attached to a trip. Airlines offer flights and hotels offer rooms. A finished hotel stay can earn one review.

### A booking's life

| Status | Meaning for the user |
|---|---|
| Pending Payment | Reserved for 10 minutes, waiting for payment |
| Confirmed | Paid; a booking reference is issued |
| Completed | The trip has happened |
| Expired | Not paid in time; the reservation was released |
| Cancelled | Cancelled by the traveller or the provider |

## 5. Settings that can change behaviour

There are no on/off switches for features. These are set by whoever runs the server, or fixed in the product and changed only by engineers.

| Setting | What it controls | Default | Who can change it |
|---|---|---|---|
| Booking currency | Currency of all prices | US dollars, although the product intends Egyptian pounds | Operator |
| Email server | Whether real email is sent | Test inbox | Operator |
| Payment keys | Whether payment works | Off until set | Operator |
| Exchange-rate source | Where rates come from | A free public service | Operator |
| Airline cancellation and baggage rules | Refunds and extra bag prices | None until set | Airline staff, in the site |
| Hotel cancellation rules and check-in times | Refunds and stay times | Check-out 12:00 | Hotel staff, in the site |
| Reservation time limit | How long a hold lasts | 10 minutes | Engineers |
| Sign-in lock | Attempts before lockout | 5 attempts, 15 minutes | Engineers |
| Idle sign-out | Time before signing out | 30 minutes | Engineers |

Sources: [backend/src/config/env.validation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/env.validation.ts), [backend/src/config/business.constants.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/config/business.constants.ts).

## 6. Integration possibilities

The website talks to the server through a documented interface that a partner could also use. There are no partner keys: access is by signing in as a person.

| Capability | Address | Sign-in needed | Rate limits |
|---|---|---|---|
| Search flights | `GET /api/flights/search` | No | None |
| Search hotels | `GET /api/hotels/search` | No | None |
| Airports, cities, countries, currencies | `GET /api/airports` and similar | No | None |
| Public trips | `GET /api/itineraries/public/search` | No | None |
| Published stories | `GET /api/posts` | No | None |
| Own trips | `/api/itineraries` | Traveller | None |
| Bookings and payments | `/api/flight-bookings`, `/api/hotel-bookings`, `/api/payments` | Traveller | None |
| Partner inventory | `/api/flights`, `/api/hotels` | Partner staff | None |
| Administration | `/api/admin/...` | Administrator | None |

Sources: [backend/src/modules/flights/flights.controller.ts:90](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flights/flights.controller.ts#L90), [backend/src/modules/hotel-bookings/hotel-search.controller.ts:27](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/hotel-bookings/hotel-search.controller.ts#L27), [backend/src/modules/reference-data/reference-data.controller.ts:27](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/reference-data/reference-data.controller.ts#L27).

## 7. Speed and service levels

No response-time, capacity or uptime targets are defined, and none are measured.

| Operation | Expected time | Volume limit | Promise |
|---|---|---|---|
| Search | Not defined | Not defined | None |
| Booking and payment | Not defined; the user has 10 minutes | Not defined | None |
| Email | Not defined | Verification resend once a minute | None |

## 8. Known limitations

| Limitation | User impact | Workaround | Planned fix |
|---|---|---|---|
| Payments are test only | Cannot take real money | None | Not planned |
| Currency setting may not match the product | Prices could show in dollars | Operator sets pounds | Not recorded |
| Search covers only partner inventory | Results can be empty | Try other dates or places | Not planned |
| Staff menu has a bookings and manifests entry with no page behind it | Airline staff reach a dead end | None in the site | Not recorded |
| No push messages | Users must open the site or email | Email for key events | Not planned |
| Website only | No offline use | Export a trip before travelling | Not planned |
| English interface | Arabic speakers read English | None | Not recorded |
| Some story tag suggestions come only from results already seen | Tag list can look incomplete | Search again | Recorded as a shortcut |

Sources: [frontend/src/config/navigation.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/src/config/navigation.ts), [frontend/app/(consumer)/stories/StoriesSearch.tsx:63](https://github.com/AlyMekkawy/Doomigo/blob/main/frontend/app/%28consumer%29/stories/StoriesSearch.tsx#L63).

## 9. Data and privacy

| Data | Stored where | Kept how long | Compliance |
|---|---|---|---|
| Name, email, phone, country | Database | Not defined; deactivation does not mean erasure | Terms consent is recorded |
| Password | Database, scrambled so it cannot be read back | With the account | |
| Passenger names, birth dates, passport or ID numbers | Database, on the booking | Not defined | Not assessed |
| Card details | Stripe only | Set by Stripe | Card data never reaches Doomigo |
| Trips and stories | Database | Until deleted | Private trips visible to the owner only |
| Uploaded photos | Server disk | Until removed | Not assessed |
| Sign-in sessions | Database | Removed automatically after expiry | |
| Record of staff actions | Database | Not defined | |

Sources: [backend/src/modules/users/schemas/user.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/users/schemas/user.schema.ts), [backend/src/modules/flight-bookings/schemas/flight-booking.schema.ts](https://github.com/AlyMekkawy/Doomigo/blob/main/backend/src/modules/flight-bookings/schemas/flight-booking.schema.ts), [docs/requirements.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/requirements.md).

## 10. Glossary

| Term | Meaning |
|---|---|
| Traveller | A signed-up person who plans and books |
| Provider | A partner airline or hotel |
| Partner staff | Someone who manages one provider |
| Administrator | Someone who runs the platform |
| Trip (itinerary) | A day-by-day plan |
| Activity | Something to do on a day |
| Hold | A short reservation while you pay |
| Booking reference | The code that identifies a confirmed booking |
| Cabin | Class of seat, such as Economy or Business |
| Cancellation rule | How much comes back, depending on notice |
| Refund | Money returned to the original card |
| Story | A blog post |
| Report | A flag that content breaks the rules |
| Hidden content | Removed from public view by an administrator |
| Suspended | Cannot sign in until restored |
| Deactivated | Account or provider switched off |
| Saved | A personal shortlist of hotels and trips |

## 11. Questions a product manager might ask

**Can a visitor book without an account?** No. They can search, but booking needs an account with a confirmed email.

**How long is a seat or room held?** Ten minutes.

**What if payment arrives after the time limit?** The booking is not confirmed and the money is returned.

**Can a traveller cancel part of a hotel booking?** No. A reservation is cancelled as a whole.

**Who decides the refund?** The provider's rules that applied when the booking was made.

**What happens when an airline cancels a flight?** Confirmed bookings are cancelled with a full refund and the traveller is told.

**Are trips public?** No, unless the owner makes them public.

**If someone copies my trip and I change mine, does theirs change?** No. A copy is separate and credits the original.

**Can staff edit a traveller's booking?** Administrators can view bookings but not change them.

**Can one person manage several hotels?** No. Each staff account is linked to exactly one airline or hotel.

**How do new partners join?** An administrator creates the provider and a staff account with a temporary password.

**Can a user delete their account?** They can deactivate it, unless they still have upcoming confirmed bookings.

**Which images are accepted?** JPG or PNG, up to 5 MB each, up to five per item.

Source for these answers: [docs/requirements.md](https://github.com/AlyMekkawy/Doomigo/blob/main/docs/requirements.md).

See also the [Executive Guide](./executive-guide.md).
