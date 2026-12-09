# Human review targets and attribution limits

Authorship cannot be established from style. `AI_PROMPTS.txt` describes prompt recording and includes an inventory-concurrency example; it does not attribute particular functions. No history-based authorship investigation was performed.

These sections contain repetition, convention differences or complexity that may indicate AI assistance, generated code, or ordinary team development. Review behavior instead of assuming provenance.

| Evidence | Target | Human check |
|---|---|---|
| Different URL policies | Hotel `hotel-query.ts` preserves malformed values; itinerary `itinerary-query.ts` repairs/drops them | Decide whether intentional before copying patterns |
| Repeated effect/request-key/loading logic | HotelSearch, ItinerarySearch, RoomCalendar | Check stale-response protection and retry/page correction |
| Many responsibilities in a long service | `hotels.service.ts` handles search, inventory, media, policy, audit hooks | Find every caller before altering a shared invariant |
| Frontend constants mirror backend values | Search limits, day bound, reason length | Change both validation and UI affordances together |
| Runtime callbacks hide callers | Payment/deactivation handlers, audit/content-removal registrations | Check startup wiring as well as isolated unit construction |
| Comments/status text lag code | README status; refresh-rotation comment; HotelCard differing-nightly-price comment | Follow implementation/tests before editing |

Substantial existing tests cover these areas. No coverage percentage or exhaustive concurrency assessment was measured. Payment/refund internals remain a map gap, not an assertion of a bug.
