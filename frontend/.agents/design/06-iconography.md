# 06 · Iconography

Thin pen lines, like notes on a map. `<Icon name="…" />` from `@/src/components/ui`.

- Lucide-style outline set on a 24px grid, round caps/joins, `currentColor`.
- Stroke: 2 at 16px · 1.75 at 20/24px · 1.5 at 32px (handled by `size`).
- Sizes: **16** dense tables/inline meta · **20** buttons, inputs, menus (default) ·
  **24** navigation/toolbars · **32** feature lists only. Bigger than 32 → use Wingo or a `<Scene>`.
- Icon leads the label with an 8px gap.
- Icon-only buttons only for universal actions (close, notifications, more, search, favourite):
  `<IconButton icon="bell" label="Notifications" />` — `label` is required (aria-label + tooltip).
- Decorative icons are `aria-hidden` (default). Pass `label` only if the icon alone carries meaning.
- No emoji as icons, ever.

## One concept, one icon
| Concept | Icon name |
|---|---|
| Flights | `plane` |
| Hotels | `hotel` |
| Itineraries | `itinerary` |
| Blog / stories / comments | `blog` |
| Bookings / e-tickets | `ticket` |
| Content reports | `flag` |
| Audit logs / PDF | `file` |
| Analytics | `chart` |
| Providers | `building` |
| Roles / permissions | `shield` |
| Budget | `wallet` · Payment `card` · Currency `globe` |
Same module → same icon in public nav, traveler app and admin sidebar.
New icon? Add it to `ICON_PATHS` in `Icon.tsx` (Lucide-compatible path), never inline SVG in a feature.
