# 07 · Motion

**Weather, not fireworks.** Ambient things drift slowly; interface responses are quick and quiet.
Every animation must answer: did that work, where did it go, or what changed? Otherwise cut it.

## Tokens
| Token | ms | Easing | Use |
|---|---|---|---|
| `--dg-dur-instant` | 80 | ease-out | Press, toggle knob, checkbox |
| `--dg-dur-quick` | 140 | ease-out | Hover, focus, colour changes |
| `--dg-dur-base` | 220 | ease-out | Menus, tooltips, accordions, tabs, page content fade |
| `--dg-dur-gentle` | 320 | ease-out | Dialogs, drawers, toasts |
| `--dg-dur-scenic` | 520 | ease-inout | Booking-confirmed moment, hero reveal |
| drift loop | 3.2–9s | `--dg-ease-drift` | Clouds, Wingo idle (public only) |
Enter `--dg-ease-out`; leave `--dg-ease-in` at ~70% of enter duration; move `--dg-ease-inout`.
No bounce/overshoot anywhere.

## Patterns
- Button press: scale .97 / 80ms. Hover: colour 140ms. Card hover: shadow 1→2 (no jump).
- Toast: rise 12px + fade, 320ms; stays 6s, pauses on hover/focus; failures and toasts with an action
  (Undo, Retry) stay until dismissed.
- Page transitions (default): **the horizon never moves** — header/landscape fixed, content
  cross-fades 220ms and rises 8px.
- **Scenic transition** (`useScenicNavigation`, ~1.1s, Wingo postcard crossing a sky band):
  ONLY between top-level public sections (Flights, Hotels, Itineraries, Stories). Never in the
  traveler app or admin.
- Loading: < 300ms nothing · 300ms–2s skeletons shaped like content (`<Skeleton>`) or `<Spinner>` ·
  > 2s / unknown → `<PlaneLoader message="…">` with a sentence saying what's happening.
  Never a full-screen spinner.

## Reduced motion (mandatory, built into tokens.css and components)
Ambient loops off · slides/scales become ≤ 80ms fades · skeletons static · scenic transition skipped.
Nothing flashes > 3×/s; nothing auto-plays > 5s without a pause (WCAG 2.2.2, 2.3.1).
