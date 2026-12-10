# 01 · Brand & voice

## Personality
A seasoned travel buddy, not a tour guide. Illustrations bring the daydream; the interface
stays calm, quiet and exact.

| Trait | …not | In practice |
|---|---|---|
| Warm | childish | Cream, sky, grain, a friendly penguin — next to plain, grown-up sentences. |
| Unhurried | slow | Generous space when browsing; tasks (book, pay, moderate) stay fast and direct. |
| Honest | salesy | Full prices, real times, plain policies. No fake urgency or dark patterns. |
| Crafted | decorated | Texture lives in bands and Wingo moments; data stays clean and flat. |

## How each role should feel (backend `Role` enum)
- Guest / public: **inspired & unhurried**.
- `TRAVELER`: **in control & reassured**.
- `AIRLINE_MODERATOR`, `HOTEL_MODERATOR`, `ADMIN`: **efficient & trusted**.

## Voice rules
- Plain words, active verbs, a specific next step.
- Playfulness drops to zero when money, identity, permissions or errors are involved.
- Wingo never speaks. No speech bubbles; copy is in Doomigo's voice.
- Sentence case everywhere. No exclamation marks on errors. No emoji.
- Buttons repeat the verb: "Book this flight", "Cancel and refund" — never "Submit", "OK", "Yes".

| Moment | Say | Don't say |
|---|---|---|
| Payment error | "Your card was declined. Nothing was charged — try another card or contact your bank." | "Oopsie! Payment failed :(" · "Error 402" |
| Seat hold | "We're holding your seats for 14:59. Complete payment to keep them." | "Hurry!! Seats are going fast!!" |
| Empty | "No trips yet. Start an itinerary and plan it day by day." | "No data found." |
| Admin confirm | "Suspend account? They're signed out and can't book until reinstated." | "Are you sure?" |
| Validation | "Add the part after @, like aly@example.com" | "Invalid email" |

## Formats
- Dates: `Tue 3 Mar` · times: 24h local airport time `14:35` · `2h 35m` · `1 stop`
- Money: currency code + grouped number, `EGP 4,250` (tabular figures)
- Codes: mono, uppercase: `7K2Q9X`, `MS 799`, `CAI → CDG`
