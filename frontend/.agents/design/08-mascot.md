# 08 · Mascot — Wingo

An aviator penguin — a bird that can't fly, who travels anyway. Wingo appears at the
**edges** of a journey: arriving, waiting, getting lost, celebrating. Never in the middle of a task.

Components: `<Wingo mood size frame animate>`, `<WingoHero>`, `<Scene>`, `<EmptyState>`, `<PlaneLoader>`.
Assets: `public/brand/wingo/*.png` (print-style, from the official expression sheet).

## Rules
1. **Moments, not decoration** — welcome, empty, waiting, lost, done. Otherwise no Wingo.
2. **One per screen.** Never repeated in lists, never as an icon or bullet.
3. **Wingo doesn't talk.** No speech bubbles or first-person jokes.
4. **Serious moments are Wingo-free:** payment, checkout, passenger forms, cancellations with fees,
   refunds, account suspension, legal text, any dialog, validation errors, permission errors,
   admin tables/dashboards/audit logs.
   One exception inside checkout: the booking-confirmed screen, once payment has succeeded (`happy`).
5. **Lives on paper.** On paper/cards: `frame="none"`. On a sky band: inside a postcard
   (`frame="postcard"` or `<WingoHero>`). Never cut out on sky or midnight.
6. **Sizes:** hero 280–440 (full body, public only) · spot 120–160 · avatar 40 (system notifications).
7. **Alt text:** `alt=""` (default) when adjacent text explains; describe the pose only when meaningful.
8. **Motion:** idle bob (`animate`) only on public hero and empty states; static under reduced motion.
9. **Untouchable:** don't recolour, flip, stretch, crop through the face, add props, or generate new poses.

## Mood → job
| Mood | Use for | Context |
|---|---|---|
| `welcoming` | Home hero, sign-in, first login | Public |
| `happy` | Booking confirmed, itinerary published, post live, saved to wishlist | Traveler |
| `thinking` | Tips panel, empty wishlist, empty blog draft | Traveler |
| `searching` | Zero search results; search taking > 2s | Any |
| `confused` | 404 / not found | Any |
| `sad` | Account deactivated goodbye, free cancellation done | Traveler |
| `confirmed` | E-ticket ready, itinerary PDF cover | Traveler |
| `ready` | Upcoming-trip card, departure reminder, scenic transition | Traveler / public |
| `planning` | No itineraries yet, itinerary onboarding | Traveler |
| `managing` | Empty moderation queue (no open reports) — the ONLY admin use | Admin |
| `busy` | Long waits: PDF export, search > 2s (not inside checkout) | Any |
| `oops` | 500 / offline with a retry. Never payment errors | Any |

`<Scene scene="paymentDeclined">` intentionally renders a card icon, not Wingo.
