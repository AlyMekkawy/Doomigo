# Doomigo Design Guidelines — for implementing agents

Design language: **"Riso Postcard"** — flat ink colours on cream paper, paper grain, layered
landscapes (sky → clouds → orange hedgerow → green field), one quiet grotesque typeface, and
Wingo the aviator penguin at the edges of a journey.

Visual reference: the Design canvas "Doomigo Design Language" — page "Foundations & components" (boards 01–11,
C1–C7) and page "Shells & archetypes" (L0, S1–S5, A1–A10).
This folder is the written source of truth. If the canvas and these files disagree, these files win —
raise the conflict with the user instead of guessing (see `../AGENTS.md`).

## How to use this folder

Load **this file first**, then only the modules your task needs.

| If your task involves… | Load |
|---|---|
| Copy, labels, error/empty text | `01-brand-voice.md` |
| Any colour, status, background | `02-color.md` |
| Headings, text sizes, numbers, codes | `03-typography.md` |
| Building or changing ANY page | `13-shells-and-layouts.md` (always) |
| Page structure, spacing, grids, responsive | `04-layout.md`, `11-contexts.md` |
| Borders, radius, shadows, landscape/grain/ticket visuals | `05-shape-depth.md` |
| Icons | `06-iconography.md` |
| Animation, transitions, loading | `07-motion.md` |
| The mascot (Wingo) or illustrations | `08-mascot.md` |
| Building a screen with UI parts | `09-components.md` (always) |
| Anything interactive | `10-accessibility.md` (always) |
| Before you report a task as done | `12-review-checklist.md` |

## Non-negotiables (apply to every task)

1. **Tokens only.** Colours, sizes, spacing, radii, shadows, durations come from
   `src/styles/tokens.css` (`var(--dg-*)`). No raw hex, px font sizes, font names or ad-hoc
   values in feature code. If a value is missing, ask — don't invent it.
2. **Shared components first.** Import from `@/src/components/ui` and `@/src/components/brand`.
   Extend a shared component (new prop/variant) instead of re-creating it locally.
3. **One orange thing per view.** Exactly one `variant="primary"` button per view.
4. **Text on the sky band is midnight**, never cream/white (2.5:1 fails).
5. **Texture outside, clarity inside.** Grain and landscapes frame pages; never behind forms,
   tables or body text.
6. **No Wingo** in payment, forms, tables, dialogs, admin data views, or any error involving money.
7. **Never render raw enums.** Use `<StatusBadge kind=… status=…>` / `src/lib/status.ts`.
8. **WCAG 2.2 AA** — real `<button>`/`<a>`/`<input>`, visible focus, 44px targets,
   reduced-motion respected.
9. **Every data view has five states:** loading, empty, error, success, permission-denied/partial.
10. **Every page = one shell + one archetype.** Choose the shell by task mode and the archetype by interaction
    (`13-shells-and-layouts.md`). Never create a layout because a page belongs to a different module.

## Setup (already wired)

- `app/layout.tsx` imports `src/styles/tokens.css`, applies `fontVariables` from
  `src/styles/fonts.ts` to `<html>`, sets `className="dg-root"` on `<body>`, and wraps the
  app in `<ToastProvider>`.
- Brand assets: `public/brand/` — `grain.png`, `landscape.jpg`, `wordmark.png`,
  `wingo/<mood>.png` (12 poses + `fullbody.png`).
- No UI dependencies were added. Icons are in `src/components/ui/Icon.tsx`.

## File map

```
src/styles/tokens.css        tokens + base (.dg-root, .dg-mono, .dg-tnum, .dg-overline, .dg-sr-only)
src/styles/fonts.ts          next/font: Instrument Sans + JetBrains Mono
src/lib/status.ts            backend enum → label/tone/icon
src/lib/cx.ts                className joiner
src/components/ui/*          Button, IconButton, ButtonLink, TextField, TextArea, Select, Checkbox,
                             RadioGroup, SegmentedControl, Switch, NumberStepper, Card, TicketCard,
                             Badge, StatusBadge, Alert, Tabs, ProgressStepper, RouteLine, Skeleton*,
                             Spinner, Dialog (center/bottom/left/right), ConfirmDialog, Popover/MenuList,
                             ToastProvider/useToast, Icon
src/config/navigation.ts     all navigation (consumer, management per Role)
src/components/shells/*      ConsumerShell, AuthShell, TransactionShell, ManagementShell, WorkspaceShell
src/components/layouts/*     page archetypes: PageHeader, AuthCard, SettingsLayout, SearchLayout, CollectionLayout,
                             DetailLayout, StepLayout, DataTable, DataTableLayout, ManagementFormLayout, InboxLayout
src/components/brand/*       Wordmark, LandscapeBand, Wingo, WingoHero, Scene, EmptyState,
                             PlaneLoader, ScenicTransitionProvider/useScenicNavigation
```
