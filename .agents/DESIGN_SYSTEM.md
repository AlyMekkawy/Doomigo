# Doomigo Design System (GEN-17)

Every page in the frontend uses the same colors, type, spacing and components. Values live in [`design-tokens.json`](design-tokens.json); this file says how to use them. Token names below are paths in that file (`color.primary.600`, `space.4`).

## 1. Rules
1. **Tokens only.** No hard-coded colors, font sizes, spacing, radii or shadows in pages or components. Need a new value? Add it to `design-tokens.json` in a reviewed PR.
2. **Build pages from shared components** (section 5), not one-off styles.
3. **One primary action per view.** Other actions use secondary or ghost buttons.
4. **Accessible by default:** WCAG 2.1 AA (section 6).
5. **Same words, same place:** an action has one label everywhere ("Cancel booking", not "Cancel" on one page and "Abort" on another).

## 2. Layout and alignment
- Content sits in a centered container, max `layout.maxContentWidth` (1200), on a `layout.gridColumns` (12) grid with `layout.gutter` gaps.
- Page padding: `layout.pagePadding` per breakpoint (`breakpoint.md`, `breakpoint.lg`). Layouts are mobile first and must work from 320 px up (GEN-16).
- Vertical rhythm: `space.2`/`space.3` inside a component, `space.4`–`space.6` between related blocks, `space.8`–`space.12` between page sections.
- Alignment: text, labels and table text are left-aligned; numbers, money and counts are right-aligned; actions sit at the right end of a form, dialog or card footer, primary action last.
- Page structure, top to bottom: top bar → page title (+ primary action on the right) → optional filters/search → content → pagination.

## 3. Color
| Use | Token |
|---|---|
| Page background | `color.surface.background` |
| Cards, tables, dialogs, inputs | `color.surface.surface` |
| Body text / secondary text | `color.surface.text` / `color.surface.textMuted` |
| Dividers, card borders | `color.surface.border` (decorative), `color.surface.borderStrong` |
| Input and checkbox outlines | `color.surface.inputBorder` (meets 3:1) |
| Primary action, links, selected item | `color.primary.600` (hover `color.primary.700`) |
| Focus ring | `color.surface.focusRing`, 2 px outline + 2 px offset |
| Success / warning / error / info | `color.<kind>.bg` + `.border` + `.text` for alerts and badges, `.solid` for filled buttons |

Color never carries meaning alone: pair it with an icon or text (e.g. "Confirmed" badge, not only green).

## 4. Typography
- Font: `font.family.sans`; booking references and codes: `font.family.mono`.
- Scale: page title `font.size.2xl` / `font.weight.semibold`; section title `font.size.xl` / semibold; card title `font.size.lg` / semibold; body `font.size.base` / regular; labels and table text `font.size.sm` / medium for labels; captions and help text `font.size.xs`–`sm` in `textMuted`. Only `font.size.3xl` for marketing/landing headings.
- Line height: `font.lineHeight.normal` for body, `tight` for headings.
- Sentence case for titles, labels and buttons ("Book flight", not "BOOK FLIGHT").
- Money: amount + currency code from the API (`totalMinor` / 100, e.g. "1,250.00 EGP"), right-aligned, tabular numbers. Dates: "12 Dec 2026"; flight times in the airport's local time (GEN-06).

## 5. Components
All interactive components have default, hover, focus-visible, disabled and (where they trigger a request) loading states. Heights: `layout.controlHeight.md` (40) by default, `sm` in dense tables, `lg` for main calls to action; never below `layout.minTouchTarget` (44) tap area on touch screens.

### Buttons
| Variant | Use | Style |
|---|---|---|
| Primary | the main action of the view | `color.primary.600` fill, `color.surface.textOnSolid` text |
| Secondary | other actions | `color.primary.50` fill, `color.primary.700` text |
| Ghost | low-emphasis (Back, Cancel in dialogs) | no fill, `color.surface.text`, hover `color.gray.100` |
| Destructive | delete, cancel booking | `color.danger.solid` fill, white text |

- Radius `radius.md`, padding `space.2` × `space.4`, label `font.size.sm` semibold.
- Loading: keep the width, show a spinner, disable the button (prevents double submits).
- **Destructive actions (GEN-03)** always open a confirmation dialog first and only then send the request with `?confirm=true`.

### Forms (GEN-02)
- Label above the field (`font.size.sm`, medium), required fields marked with "*" and the text "Required" for screen readers; help text below in `textMuted`.
- Inputs: `layout.controlHeight.md`, `radius.md`, `color.surface.inputBorder`, focus ring on focus.
- **Errors:** after submit, show `details[field][0]` from the `VALIDATION_FAILED` response directly under its field in `color.danger.text`, set the field border to `color.danger.solid`, and focus the first invalid field. `details.body` (whole-form problems) is a danger alert at the top of the form.
- Buttons at the bottom right: primary submit + ghost "Cancel" that leaves without saving (GEN-14).

### Tables
- Header row `color.gray.100` background, `font.size.sm` semibold `textMuted`; rows `layout.tableRowHeight` (48), divider `color.surface.border`, hover `color.gray.50`.
- Text left, numbers/money right, status as badges, row actions in the last column (ghost buttons or a "⋯" menu).
- Pagination bar under the table: "Showing 11–20 of 54", previous/next and page numbers; 10 rows per page (GEN-05).
- **Empty state (GEN-04)** when `total === 0`: icon, one-line title ("No bookings yet" / "No results for these filters"), a hint, and the next action (e.g. "Clear filters"). Never an empty table body.
- On small screens, tables become stacked cards with the same fields.

### Navigation and menus (GEN-14)
- Top bar: logo left, main menu, notifications bell with unread count badge (GEN-01), account menu right.
- Menu items depend on the role returned at login:
  - Traveler: Flights, Hotels, My bookings, Itineraries, Blog.
  - Admin: Accounts, Bookings, Reports, Audit log.
  - Airline moderator: My airline, Flights, Bookings.
  - Hotel moderator: My hotel, Rooms, Bookings.
- Active item: `color.primary.700` text on `color.primary.50`; groups and order follow the API groups shown at `/api/docs` (GEN-14).
- Every inner page shows a back link or breadcrumb to its parent.

### Dialogs
- Centered card on `color.surface.overlay`, max width 480, `radius.lg`, `shadow.lg`, padding `space.6`; closes on Esc and the "×" button; focus is trapped inside.
- Confirmation dialog (GEN-03): title states the action ("Cancel this booking?"), body states the consequence ("Your refund will be 50 %. This cannot be undone."), buttons: ghost "Keep booking" + destructive "Cancel booking".

### Alerts, toasts and errors (GEN-15)
- Inline alert: `color.<kind>.bg` / `.border` / `.text`, icon, `radius.md`.
- Toasts: bottom right (top on mobile), auto-hide after 5 s except errors; `zIndex.toast`.
- Show the API `message` to the user. By `code`: `UNAUTHENTICATED` / `SESSION_EXPIRED` → go to login and return to the page afterwards; `FORBIDDEN` → "You do not have permission" page; `NOT_FOUND` → not-found page with a link home; `INTERNAL_ERROR` → error toast with "Try again".

### Badges
`radius.full`, `font.size.xs` semibold, padding `space.1` × `space.2`.

| Status | Kind |
|---|---|
| `CONFIRMED`, `COMPLETED`, `ACTIVE` | success |
| `PENDING_PAYMENT` | warning |
| `CANCELLED`, `SUSPENDED` | danger |
| `EXPIRED`, `DEACTIVATED` | neutral (`color.gray.100` / `color.gray.700`) |

### Cards, loading and empty states
- Cards: `color.surface.surface`, `color.surface.border`, `radius.lg`, `shadow.sm`, padding `space.4`–`space.6`.
- Loading: skeletons in the final layout shape (no layout shift); spinners only inside buttons.
- Empty states as described under Tables, centered in the card or page.

## 6. Accessibility
- Contrast (WCAG 2.1 AA): text 4.5:1, large text and UI boundaries 3:1. All pairs in this document pass with the current tokens (checked when the tokens were created; re-check after changing a color).
- Visible focus ring on every interactive element; full keyboard use; logical tab order.
- Every input has a label; errors are linked to their field (`aria-describedby`) and announced.
- Touch targets at least `layout.minTouchTarget` (44 px).
- Respect `prefers-reduced-motion` (disable `motion` transitions).

## 7. Review checklist (every page PR)
- [ ] Only tokens; no hard-coded colors, sizes or spacing.
- [ ] Shared components used; one primary action.
- [ ] Alignment rules: text left, numbers right, actions bottom right.
- [ ] Field errors under their fields; form-level errors at the top (GEN-02).
- [ ] Destructive actions confirm first (GEN-03).
- [ ] Empty, loading and error states present (GEN-04, GEN-15).
- [ ] Works at 320 px, 768 px and 1280 px (GEN-16).
- [ ] Keyboard and focus work; contrast checked.
