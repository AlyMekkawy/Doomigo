# 09 · Components

Import from barrels:
```ts
import { Button, TextField, StatusBadge, ConfirmDialog, useToast } from "@/src/components/ui";
import { LandscapeBand, Wingo, EmptyState, PlaneLoader } from "@/src/components/brand";
```
All components are typed — read the prop JSDoc before use. Styling is via co-located CSS Modules
that read tokens. To change a look, change the component (one owner per primitive), not the call site.
Don't pass ad-hoc `style` to restyle shared components.

## Actions
**`Button`** `variant: primary | strong | secondary | ghost | danger`, `size: sm | md | lg`,
`iconStart/iconEnd: IconName`, `loading`, `loadingLabel`, `fullWidth`.
- `primary` (orange): the ONE forward action per view — Search, Book, Save itinerary, Publish.
- `strong` (midnight): money/finality — Pay, Confirm change, Create moderator. Replaces primary on that step.
- `secondary`: alternatives. `ghost`: Cancel/dismiss/low emphasis.
- `danger`: only inside a confirmation step, never as the first click.
- Loading keeps width, shows a present-tense label ("Booking…"), sets `aria-busy`, blocks repeat clicks.
- `size="sm"` (36px) only in dense admin toolbars.
**`ButtonLink`** — same look for navigation (`next/link`). **`IconButton`** — `icon` + required `label`.

## Form controls
- **`TextField` / `TextArea` / `Select`**: `label` (required), `hint`, `help`, `error`, `optional`, `mono`.
  Fields are required by default; mark exceptions with `optional` (renders "(optional)"; no asterisks).
  `error` wires `aria-invalid` + `aria-describedby`. Select for 6+ options.
- **`Checkbox`** independent options. **`RadioGroup`** 2–5 exclusive options (fieldset + legend).
  **`SegmentedControl`** 2–3 options that switch a view. **`Switch`** settings that apply instantly — never
  inside a form with a Save button. **`NumberStepper`** bounded counts (travelers, rooms).

### Validation & error prevention
1. Prevent first: airport autocomplete, date pickers that block past dates / return-before-departure, bounded steppers.
2. Validate on blur; once errored, re-validate on input and clear immediately when fixed.
3. Messages say what to do. Map backend validation messages to these strings.
4. Two or more errors on submit → an `<Alert tone="danger">` summary at the top linking to each field; move focus to it.
5. Never lose input on failed submits. Long forms (passengers, blog posts) save drafts.

## Containers
- **`Card`** `padding: none | compact | standard | comfortable`, `interactive`, `selected`, `as`.
  A card is one link (`<a className={stretchedLink}>` inside) **or** holds buttons — never both.
  Exception: a stretched-link card may hold secondary *links* (author, tags) that lead somewhere
  other than the card itself (BLG-08, C-10). Lift them above the stretched link with
  `position: relative; z-index: 1`, give each its own focus ring, and make tag links 44px targets.
  Never put buttons in a stretched-link card.
  Anatomy: media (16:10, optional) → overline → title → meta → divider → price/actions.
  Truncate titles at 2 lines.
- **`TicketCard`** `stub` slot — confirmed bookings, e-tickets, reservation summaries only.
  Set `--ticket-ground` if it sits on a non-paper surface.
- **`Tabs`** sibling views of one object; arrow keys move focus.
- **`Dialog`** native `<dialog>`: focus trap, Esc, inert background, focus return. `placement="bottom"` = sheet
  (sort/filter). Max 560px. Footer: safe option first, commitment last. No mascot.
- **`ConfirmDialog`** — only for irreversible/costly actions (pay, cancel booking, delete, suspend).
  Title asks the question; `body` states the consequence with numbers; `details` rows; `confirmLabel`
  repeats the verb; `tone="destructive"` → red; `confirmText` for type-to-confirm deletions;
  async `onConfirm` → busy state and blocked dismissal. Cancel is focused first.
  Reversible actions don't confirm — they act and show an Undo toast.

## Feedback & status
- **`Badge`** / **`StatusBadge kind status`** — every backend status goes through `StatusBadge`.
- **`Alert`** `tone`, `title`, `action` — inline, where the problem is. Page banners only for
  account-level states ("Verify your email to book").
- **`useToast().toast({ title, description, tone, action, duration })`** — confirmations and Undo/Retry.
  Danger toasts are sticky and assertive. Toasts with an action (Undo, Retry) are sticky too, so keyboard
  users can reach them (WCAG 2.1.1, 2.2.1). Max 3 visible.
- **`ProgressStepper steps current`** — any flow with 3+ steps (booking: Flights → Passengers → Payment → Confirmed).
- **`RouteLine from to departs arrives summary travelled`** — flight legs.

## Loading & empty
- **`Skeleton` / `SkeletonText` / `SkeletonGroup label`** — 300ms–2s, shaped like the content.
- **`Spinner`** — inline, inside buttons/small areas.
- **`PlaneLoader message mascot`** — > 2s or unknown; `mascot={false}` inside checkout.
- **`EmptyState scene title description detail actions compact`** — empty, error and success states.
  Always offer a way out. `compact` (no illustration) inside admin tables.
  Scenes: `noTrips, noResults, wishlist, notFound, offline, serverError, booked, saved, checkedIn,
  emptyQueue, working, goodbye, welcome, paymentDeclined` (no mascot).

## Brand
- **`Wordmark onSky href height`**. **`LandscapeBand variant: hero | strip | footer`, `art`** —
  `hero` public pages, `strip` traveler header horizon, `footer` closing band.
- **`Wingo` / `WingoHero`** — see `08-mascot.md`.
- **`ScenicTransitionProvider` + `useScenicNavigation().navigate(href, { mood, caption })`** —
  public top-level section switches only (see `07-motion.md`). Mount the provider in the public layout.

## Overlays
- **`Dialog placement`** — `center` dialog · `bottom` sheet (filters, sort) · `left` drawer (S4 phone nav) ·
  `right` drawer (A7 record details).
- **`Popover` + `MenuList`** — account menu, notifications preview. Esc returns focus to the trigger.

## Shells & page layouts
See `13-shells-and-layouts.md`. Shells live in `src/components/shells`, archetypes in `src/components/layouts`.

## Inputs added for page work (F-04)
`DateRangePicker` (native date inputs, past dates and end-before-start blocked), `Combobox` (ARIA combobox, server search) with `AirportPicker` and `CityPicker` on top, `CountrySelect`, `CurrencySelect`, `ImageUploader` (JPG/PNG, 5 MB, previews and remove). All in `src/components/ui`.

## Not built yet (build them here, in this style, before using them in features)
Command palette for Ctrl K, tooltip, map view region.
Follow the rules in this folder; add them to the barrels and this file.
