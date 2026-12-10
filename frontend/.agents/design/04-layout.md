# 04 · Layout & spacing

## Spacing scale (4px base) — `--dg-space-N`
1=4 · 2=8 · 3=12 · 4=16 · 5=20 · 6=24 · 8=32 · 10=40 · 12=48 · 16=64 · 20=80 · 24=96

Proximity is the grouping system (Gestalt):
- 4–8: label ↔ input ↔ help (one unit)
- 16–24: siblings inside a group; 24 between form fields
- 48–96: between groups/sections (48–64 app, 80–96 public)

## Grid & breakpoints
| Name | Min | Columns · gutter · margin | Notes |
|---|---|---|---|
| base | 0 | 4 · 12 · 16 | Drawer nav. Summary rail → sticky bottom bar. |
| sm | 640 | — | Two-up cards; search fields pair up. |
| md | 768 | 8 · 20 · 32 | Type steps up to desktop sizes. |
| lg | 1024 | 12 · 24 · 40–72 | Summary rail and admin sidebar appear. |
| xl | 1280 | max container reached | Margins grow. |

Containers: public `--dg-container-public` 1200 · app `--dg-container-app` 1280 ·
admin `--dg-container-admin` 1440 · prose 68ch.

## Rules
- Flex/grid with `gap`; no margin-stacking between siblings.
- Text and headings flush left. Numbers right-aligned in tables. Centre only short hero and empty-state copy.
- Grids collapse with `repeat(auto-fit, minmax(min(<min>px, 100%), 1fr))`.
  Exception: results grids whose item count varies (search results, collections) use `auto-fill`,
  so one or two results keep their card width instead of stretching across the column.
- No page-level horizontal scroll at 320px (WCAG 1.4.10).
- Traveler lists → stacked cards on phones. Admin tables keep columns in an `overflow-x: auto`
  box with a sticky first column.
- Touch targets ≥ 44px (`--dg-tap-min`).
- Page shells and densities per role: `11-contexts.md`.
