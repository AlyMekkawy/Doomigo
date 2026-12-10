# 05 · Shape, depth & signatures

Flat like ink on paper; soft like a cloud's edge. Layers are shown with colour and hairlines
first; shadow only for things that truly float.

## Radius — `--dg-radius-*`
xs 4 (checkbox, tags) · sm 8 (menu items, tooltips) · md 12 (inputs, selects, table frames) ·
lg 18 (cards, ticket stubs) · xl 28 (dialogs, hero media) · pill (buttons, chips, badges, avatars).
Nested corners: inner = outer − padding. Don't mix pill and square buttons in one row.

## Elevation
| Level | Token | Use |
|---|---|---|
| 0 Ground | none | Page and sections; separate with paper/sand/sky colour, not lines. |
| 1 Resting | `--dg-shadow-1` + 1px `--dg-border-subtle` | Cards, inputs, tables. |
| 2 Lifted | `--dg-shadow-2` | Hovered cards, menus, popovers, toasts, sticky bars. |
| 3 Floating | `--dg-shadow-3` over scrim rgba(20,28,51,.45) | Dialogs, drawers, sheets. |

## Borders
1px #E6E0D4 cards/rules · 1px #737C90 form controls (3:1) · 1px midnight section rules & secondary
button · 2px midnight selected · 2px dashed perforation / flight path.

## Focus
3px `--dg-focus` (#2563A8) outline, 2px offset, `:focus-visible` only, never removed,
never hidden under sticky bars (WCAG 2.4.11).

## The four signatures (use them; don't invent new ones)
1. **Landscape band** — `<LandscapeBand>`. Hero, footer, sign-in, big empty states.
   Text/controls only on the flat sky area.
2. **Paper grain** — `var(--dg-grain-url)` at 360px on sky bands, illustrations and sand
   backdrops. Never on cards, inputs, tables or long text.
3. **Flight path** — 2px dashed = ahead, solid = travelled. `<RouteLine>`, `<ProgressStepper>`,
   itinerary day timelines. The plane is the only glyph on the line.
4. **Ticket stub** — `<TicketCard>`. Only confirmed bookings, e-tickets, reservation summaries.

## Never
Gradients, glass blur, glows, heavy or coloured shadows, coloured left-border "accent" cards,
grain behind forms/tables/text, outlines on everything, radii outside the scale.
