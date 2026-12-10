# Flow 4 — Block room dates and refresh the calendar

Archetype strategy: full-stack mutation and readback. This demonstrates permissions, validation, transactions, shared inventory effects and UI state. Diagram: [source](./block-room-dates.mmd).

## Trigger

At `/manage/rooms`, select an open night or a contiguous open range in one room, choose Block dates, then confirm the dialog. `RoomCalendar.block` is the primary caller traced here. The room-edit screen's `changeRun` also PATCHes the same endpoint for remove/block/unblock/reprice actions, splitting long runs into pieces; its wider UI is only sampled. Swagger/direct authenticated HTTP clients can call it too. No timer invokes the block mutation. Mount, query changes, retries and post-mutation refresh trigger the separate availability read.

## Path — CONFIRMED unless labelled

1. RoomsPage (`frontend/app/(manage)/manage/rooms/page.tsx`) reads query and requires HOTEL_MODERATOR through `requireRole`, `frontend/src/lib/session.server.ts:33`. Missing provider returns NoAccess. It fetches hotel's timezone; failure is caught and today falls back through todayIn to the viewer's zone. RoomCalendar receives provider hotelId and today.
2. `RoomCalendar` in `frontend/app/(manage)/manage/rooms/RoomCalendar.tsx:64` fetches availability in its effect (`:82`). room-calendar helpers default to **14 nights**, **10 room rows/page**, frontend maximum **62 displayed nights**. Backend range maximum is **366 inclusive nights**. `cellsFor` makes missing nights “none”, AVAILABLE “open”, BLOCKED “blocked”, and BOOKED with no reference “held”.
3. `nextSelection` in `frontend/app/(manage)/manage/rooms/room-calendar.ts` only spans cells of one kind and one room. Calendar renders past open/missing cells without action buttons. `block`, `RoomCalendar.tsx:167`, returns silently without selection/selectedRoom, trims optional reason, then calls `change` (`:148`) with PATCH `{startDate, endDate, status: 'BLOCKED', blockedReason?}`. Reason text control caps length at **500**.
4. `api`, `frontend/src/lib/api.ts:67`, sends JSON through the rewrite. `HotelsController.updateRoomAvailability`, `backend/src/modules/hotels/hotels.controller.ts:343`, runs behind JwtAuthGuard and RolesGuard for HOTEL_MODERATOR; the validated DTO is UpdateRoomAvailabilityDto. Its dates must be real and ordered, total at most 366, exactly one action of remove/priceMinor/status; reason only with BLOCKED, trimmed nonblank max 500. Unknown fields are rejected globally.
5. `HotelsService.updateRoomAvailability`, `backend/src/modules/hotels/hotels.service.ts:1119`, independently checks action count/reason relationship. `findManagedHotel` (`:1257`) reads the moderator's assigned HOTEL provider via UsersService and compares IDs; other hotel gives 403, own inactive hotel 404. `findManagedRoom` (`:1240`) requires active/nondeleted room in that hotel; otherwise 404. Start before today in **hotel timezone** is 400.
6. For BLOCKED, `withTransaction`, `backend/src/common/database/with-transaction.ts:51`, runs `assertNoReservations`, `backend/src/modules/hotels/hotels.service.ts:929`, querying every HELD/BOOKED row in inclusive [startDate,endDate]. Any such row throws 409 ROOM_HAS_FUTURE_BOOKINGS with dates in the message; transaction aborts. This check does not special-case ended HELD deadlines.
7. With no reservation, updateMany selects only AVAILABLE/BLOCKED rows in the range and sets BLOCKED plus reason/null, in the same transaction. Missing dates are ignored, existing blocks can change reason. It returns `{hotelId, roomId, startDate, endDate, status, updatedNights}` where updatedNights is Mongo modifiedCount. Unblocking uses a distinct branch touching only BLOCKED rows and clearing reason; no reservation check is needed there.
8. `change` awaits the response, sets focus target, closes dialog/clears selection and shows success toast. Catch keeps the dialog with changeFailure copy and clears selection. Finally clears busy and increments attempt to re-fetch **on success or failure**. No PATCH result is directly merged into the grid; refresh is a new GET.
9. `HotelAvailabilityController.viewAvailability`, `backend/src/modules/hotel-bookings/hotel-availability.controller.ts:53`, validates GET query and enforces moderator role. `HotelBookingsService.viewAvailability`, `backend/src/modules/hotel-bookings/hotel-bookings.service.ts:773`, calls `HotelsService.listRoomNights` (`backend/src/modules/hotels/hotels.service.ts:972`). It authorizes assignment again, gathers active/nondeleted rooms, applies exact case-sensitive roomType before paging, sorts natural room numbers, and reads only page rooms' nights. Type options come from all active rooms.
10. HotelBookingsService reads references for bookingIds and maps HELD/BOOKED to BOOKED; absent reference is null, blockedReason is only exposed for blocked nights. `cellsFor` maps it back into UI cells/runs. Calendar GET corrects page past last, ignores obsolete fetch responses, and restores focus where possible. Empty data or access failures have dedicated states.

```mermaid
sequenceDiagram
  actor Moderator
  participant UI as RoomCalendar
  participant API as HotelsController
  participant Service as HotelsService
  participant TX as withTransaction
  participant DB as MongoDB
  participant Read as HotelAvailabilityController and HotelBookingsService
  Moderator->>UI: Select open nights and confirm Block dates
  UI->>API: await PATCH availability with inclusive dates
  API->>Service: updateRoomAvailability after guards and DTO
  Service->>DB: check assignment, active hotel and room
  Service->>TX: await transaction
  TX->>DB: check HELD or BOOKED in range
  alt any reserved night
    TX-->>UI: 409 ROOM_HAS_FUTURE_BOOKINGS
  else no reserved night
    TX->>DB: update AVAILABLE or BLOCKED to BLOCKED
    TX->>DB: commit
    Service-->>UI: status and updatedNights
    UI-->>Moderator: success toast
  end
  UI->>Read: await GET hotel availability after refresh
  Read->>Service: listRoomNights
  Service->>DB: page rooms and read stored nights
  Read->>DB: read reservation references
  Read-->>UI: decorated nights
  UI-->>Moderator: cellsFor renders current state
```

## Data touched

| Value | Where stored | Which flow writes it |
|---|---|---|
| Range/type/view/page | URL; optimistic navigation memory | Calendar navigation |
| Selection/reason/dialog/busy/error/focus/attempt | React memory | Block/open/unblock handlers and refresh |
| Assignment/status | users/hotels/rooms | Admin/provider/room management; this flow reads |
| Night status/blockedReason/updatedAt | room_availabilities | Block transaction; holds/reservations also own transitions |
| Room number/type/options | rooms | Room management; calendar reads |
| Reservation reference | hotel_bookings (schema-owned collection) | Confirmation workflow; readback adds it |
| Database session | Driver transaction lifecycle | withTransaction creates/ends it |

## Failure modes — CONFIRMED from code, not observed

| Failure | Code behavior | User sees |
|---|---|---|
| No selection/room | block returns silently | No request/change |
| No login/expired session | Server page redirect or guard 401 | Sign-in; api redirects SESSION_EXPIRED |
| Wrong role/provider | Frontend NoAccess or backend 403 | NoAccess/permission error |
| Own hotel inactive / room missing,inactive,deleted,other hotel | 404 | Read can show inactive-hotel state; write dialog shows error |
| Hotel timezone lookup fails on page | Swallowed to null | Calendar renders using fallback today; backend still checks hotel-local date |
| Invalid dates/action/reason/unknown field | 400 VALIDATION_FAILED | Dialog error; calendar refresh attempted |
| Range contains HELD/BOOKED, including at endpoints | Transaction rejects all changes, 409 | Conflict copy; choose other dates |
| No stored nights in valid range | updateMany matches none | 200 updatedNights 0; current UI still shows success toast |
| Concurrent inventory conflict | Transaction retries under 2-second retry deadline | Eventually success, domain conflict, or propagated failure |
| Database/start/commit failure | Propagates; wrapper ends session, aborts relevant work | Generic 500 dialog error; underlying exception logged |
| Mutation network failure | ApiError; no UI success | Dialog error; GET refresh may reveal server did commit |
| Readback fails after successful PATCH | Mutation already committed; GET result stores error | Success toast followed by load error/retry |
| GET 401/SESSION_EXPIRED/403/404 | Redirect or dedicated access/inactive state | Screen's corresponding state |
| Old GET response arrives | live=false ignores it | Newer view remains |
| No active rooms / exact room type has none | Empty successful page | Add-room prompt or show-all-types action |

## What is NOT in this flow

Blocking does not create missing availability, cancel reservations, reprice rooms, accept payments, or write an audit entry/notification in this branch. Opening missing dates uses POST, not this PATCH. The transaction applies to **one** request; alternative edit-room callers splitting >366-night runs are not atomic across requests.

## Observations — INFERRED, not verified at runtime

The transaction check and write share the inventory rows with booking holds, so write conflicts should serialize competing writers; an existing e2e race case targets this invariant. No live race was run here. Calendar distinguishes held/booked by reference presence, so a booked row with missing reference can look held. Search treats expired HELD rows as free, whereas block checks all HELD rows: a moderator can be refused until cleanup even when search considers a night free. These follow directly from different predicates.

## Where the trace stops

Trace reaches inventory mutation and the complete calendar readback. Mongo isolation/commit behavior, actual concurrent bookings, browser focus and toast rendering were not runtime-tested. Tests to investigate: `backend/test/hotels-room-block.e2e-spec.ts` (including race/zero-change cases), `backend/test/hotels-availability-view.e2e-spec.ts`, `frontend/app/(manage)/manage/rooms/room-calendar.spec.ts`.
