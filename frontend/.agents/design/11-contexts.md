# 11 · Three contexts, one system

Same inks, components, radii and badges everywhere. What dials down from public → admin:
landscape, Wingo, white space. Data density goes up.

| | Public (guest) | Traveler | Moderator / Admin |
|---|---|---|---|
| Landscape | Full hero + footer | Header horizon strip only | Sign-in screen only |
| Wingo | Hero, empty, 404 | Empty, milestones, long waits | `managing` on empty queues only |
| Container | 1200 | 1280 | 1440 (fluid) |
| Section gap | 80–96 | 48–64 | 16–24 |
| Card padding | 32 (`comfortable`) | 24 (`standard`) | 16 (`compact`) |
| Body text | 16–18 | 16 | 14 in tables |
| Primary nav | Top nav on sky band | Slim sky header + horizon strip, page tabs | Midnight sidebar 248px (collapsible to 72) |

## Shells (to build in `src/components/layout/`)
- **PublicShell**: `LandscapeBand variant="hero"` header with `Wordmark onSky`, top nav links
  (active = 2px scarf underline, `aria-current="page"`), Sign in (`ghost`) + Create account (`strong`);
  `LandscapeBand variant="footer"`. Optional `ScenicTransitionProvider`.
- **TravelerShell**: `LandscapeBand variant="strip"` header (wordmark, nav, notifications `IconButton`,
  avatar menu); page title (h1) + tabs; main column + summary rail (sand, sticky) that becomes a sticky
  bottom bar with total + primary/strong action under `lg`. No Wingo inside checkout.
- **AdminShell**: midnight sidebar grouped by Oversight (Accounts, Bookings, Content reports) /
  Inventory (moderators: Flights or Hotels) / Insight (Analytics, Audit logs); active item = paper text,
  `#2C3A61` fill, 3px scarf inset bar; top toolbar with filters; tables full width; keyboard-first.
  Sidebar labels/visibility follow backend `Role` — but **never** rely on the UI for authorization.

## Role → shell
| Role | Shell |
|---|---|
| guest | PublicShell |
| `TRAVELER` | TravelerShell (public pages still use PublicShell) |
| `AIRLINE_MODERATOR`, `HOTEL_MODERATOR` | AdminShell (inventory sections for their provider) |
| `ADMIN` | AdminShell (all sections) |
