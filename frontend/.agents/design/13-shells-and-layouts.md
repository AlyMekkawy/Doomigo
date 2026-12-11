# 13 · Shells & page archetypes

Every page = **one shell** (navigation & chrome) + **one archetype** (page layout) + shared **components**.
Visual reference: canvas page "Shells & archetypes" (boards L0, S1–S5, A1–A10).

```
src/config/navigation.ts      all nav: consumer nav/tabs/account menu/footer, management nav per Role
src/components/shells/        ConsumerShell · AuthShell · TransactionShell (+TransactionSummary) · ManagementShell · WorkspaceShell
src/components/layouts/       PageHeader · AuthCard · SettingsLayout · SearchLayout · CollectionLayout · DetailLayout ·
                              StepLayout · DataTable(+Pagination) · DataTableLayout · ManagementFormLayout · InboxLayout
```

## 1. Pick the shell by task mode — never by module

| Shell | Task mode | Who | Route group (put the shell in its `layout.tsx`) |
|---|---|---|---|
| **S1 ConsumerShell** | Browse, plan, revisit | Guests, travelers | `app/(consumer)/` — `/`, `/flights`, `/hotels`, `/itineraries`, `/stories`, `/trips`, `/favourites`, `/notifications`, `/bookings`, `/account/*` |
| **S2 AuthShell** | Sign in / recover | Anyone | `app/(auth)/` — `/sign-in`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email` |
| **S3 TransactionShell** | Commit money | Travelers | `app/(checkout)/` — `/book/flight/[id]/*`, `/book/hotel/[id]/*`, `/bookings/[id]/change/*`, `/pay/[bookingId]` |
| **S4 ManagementShell** | Operate the platform | Admin, airline & hotel moderators | `app/(manage)/manage/*` |
| **S5 WorkspaceShell** | Create long-form content | Travelers | `app/(workspace)/` — `/trips/[id]/edit`, `/stories/new`, `/stories/[id]/edit` |

Route groups don't change URLs. Shells are client components; pass server-fetched data as props.
Never mix shells on one page, and never build a sixth shell — propose it first.

### Shell rules
- **S1** — header on sky with horizon strip (`hero` prop only on home/section landings); signed-in travelers
  first get "My trips" and "My bookings" (`TRAVELER_NAV`), then the 4 destinations named as actions (`CONSUMER_NAV`);
  saved, notifications (popover via `notificationsPreview`), account menu (adds "Open management" for
  non-traveler roles); footer band; phones get the 5-item bottom tab bar when signed in.
- **S2** — brand panel + one centred `AuthCard`. No nav, no footer columns. After sign-in, honour `?next=`.
- **S3** — no global nav, footer, promos or Wingo. Stepper + persistent `TransactionSummary`; hold timer via
  `status`; `guardExit` while seats are held; phones: collapsible summary line + sticky total/action bar.
  `wide` for the seat map (rail hidden).
- **S4** — sidebar built from `MANAGEMENT_NAV[role]` (≥1280 full, 1024–1279 icons, <1024 drawer), breadcrumbs in the
  top bar, Ctrl/⌘ K via `onOpenSearch`, compact density. Hiding nav is UX only — the API decides access; render
  A10 "no access" on 403.
- **S5** — doc bar (back, kind, title, save status, actions) + outline | canvas | context; autosave always visible
  (`saveStatus`); phones switch panels with segments.

## 2. Pick the archetype by interaction

| Archetype | Component | Primary shell | Also in | Used for |
|---|---|---|---|---|
| A1 Auth form | `AuthCard` | S2 | dialog re-auth | sign in, register, verify, forgot, reset |
| A2 Settings | `SettingsLayout`, `SettingsSection`, `SettingsSectionList` | S1 | S4 | account settings; airline/hotel profile & policies |
| A3 Search & results | `SearchLayout`, `FilterGroup` | S1 | S4 search | flights, hotels, stories, public itineraries |
| A4 Collections | `CollectionLayout`, `CollectionGrid` | S1 | — | my trips, saved, my bookings, my stories |
| A5 Entity details | `DetailLayout`, `DetailSection` | S1 | S4 record | hotel, flight, itinerary, story, admin record |
| A6 Multistep form | `StepLayout`, `StepGroup`, `ReviewSection` | S3 | S2, S4 | booking, change booking, register, create flight |
| A7 Data table | `DataTableLayout`, `DataTable`, `Pagination` | S4 | — | accounts, bookings, providers, flights, rooms, audit logs |
| A8 Management form | `ManagementFormLayout`, `FormSection` | S4 | — | create/edit flight, hotel, room, policy, moderator |
| A9 Inbox | `InboxLayout`, `InboxItem` | S4 | S1 | content reports, review replies, notifications |
| A10 States | `EmptyState`, `Alert`, `PlaneLoader`, `Skeleton`, toasts | all | — | empty, error, success, processing |

**Same task in two modules = same archetype.** Hotel settings and account settings are both A2; reports and
notifications are both A9. A specialised layout is allowed only when the interaction model genuinely differs
(seat map, itinerary planner canvas, availability calendar, analytics overview) — build it as a region inside an
existing shell and document it here first.

Specialised regions in use:
- **Itinerary planner** (W-01 `/trips/[id]/edit`): inside S5 WorkspaceShell. A city-group canvas sits between
  the day outline and Budget/Bookings panel. Phone panel controls retain every action; outline links return to
  the canvas and focus the selected day. The outline marks the current visible day and shows a short note or
  activity description. Options menus contain edit/delete and Move up/down actions; phone Plan/Details panels
  offer Add activity for the current day, while Days offers a single Add day action. Days also support drag.
  Transport defaults use consecutive city groups, not consecutive days. Transport entries connect city
  groups once; unmatched or legacy costs remain visible in Other transport costs. Shared dialogs edit one
  entity at a time, protect dirty drafts on dismissal, and keep failed-save input. Public previews reuse
  `DayGroups` without editing callbacks or private booking references.
- **Seat map** (T-02 `/book/flight/[bookingId]/seats`): S3 `wide` (no rail). One tab per flight (route + local
  departure). One card per flight: cabin name and legend, then a "Choosing for" row of passenger chips (`aria-pressed`;
  infants shown on a lap, no seat), then the cabin drawn nose-left: one line per seat letter, one column per row
  number, the aisle (carrying the row numbers) between the halves. The cabin scrolls sideways inside the card (a
  "Later rows" button and edge fade say so); the page never does. `role="grid"` with one Tab stop and arrow keys; taken
  seats stay focusable (`aria-disabled`) so they are still named; a party seat's label says selecting it picks that
  passenger. Your party's seats show initials on scarf tints. After a seat is saved the next passenger without one is
  picked; moving someone who already had a seat offers Undo. A sticky bar under the map holds Back (My bookings), the
  compact hold countdown, progress, total and "Continue to review"; the page's scroll padding keeps focus clear of it.
- **Availability calendar** (M-15 `/manage/rooms`): inside A7. Rows are rooms (sticky first column), columns are
  nights (`role="grid"`, one Tab stop, arrow keys); booked, held and blocked nights join into runs. Selected nights
  drive a sticky action bar pinned under the grid, always present so nothing shifts ("Block 4 nights" / "Open 2
  nights"); reversible changes act with an Undo toast. Activating a block or booking opens its details without
  changing inventory: full reason/reference and visible dates, then an explicit Unblock or View reservation action.
  Incompatible range extensions preserve the selection and explain why. Phone date controls use full rows.
  Calendar and Room list are URL views (links with
  `aria-current`) in A7's `views` row, sharing the range and type controls.
- **Analytics overview** (M-02 `/manage/analytics`): page header → filter card (period with "Apply dates" and a
  fixed Clear filters slot on the first row; provider type, booking status and provider in equal columns below, applied at
  once; all in the URL; phones fold the card behind a "Filters" toggle) → five figure tiles (two per row on phones) → one
  stacked bar of paid, pending, cancelled and expired holds told apart by fill and hatch, with a legend of words and counts
  and a text summary as its accessible name → A7's `DataTable` + `Pagination` of providers. Expired is shown as Bookings
  minus the three API counts, so rows add up; each revenue bar is the provider's share of all revenue kept, so bars compare
  across pages. While new figures load, the old ones dim (`aria-busy`) and a status line announces the result; a failed
  load keeps the filters and shows an `Alert` with Try again, which returns focus to the figures.

## 3. Shared page anatomy
`PageHeader`: breadcrumb (depth ≥ 2; S4 shows it in the top bar instead) → h1 → meta → actions (max one primary)
→ views (Tabs/segments). `density="compact"` in S4. States (A10) replace an archetype's content region, never the
shell — navigation always stays.

## 4. Archetype rules (short)
- **A1** title → context → error summary → fields → one primary → secondary links. Max 440px. Paste allowed.
- **A2** one Save per section; dirty state shown; danger (deactivate/suspend) last → ConfirmDialog. <1024: section list → section route.
- **A3** editable summary; 4 visible filter groups + "More filters"; active filter chips; count in `role="status"`;
  filters apply instantly on desktop, sheet on phones; query/filters/sort in the URL.
- **A4** views on top; remove = instant + Undo toast; empty → `EmptyState` with the create action.
- **A5** decision info first; anchors mirror sections; sticky action card; phones get `mobileBar`. No Wingo.
- **A6** step types FORM · CHOOSE · REVIEW · PAY · DONE; one URL per step; Continue validates this step only;
  error summary links to fields; PAY uses `strong` with the amount.
- **A7** header → views → toolbar → bulk bar → table → pagination; row opens a right drawer
  (`Dialog placement="right"`); destructive bulk → ConfirmDialog; phones render rows as cards.
- **A8** section index with status; one 640px column; sticky bar with dirty/problem state; danger zone last.
- **A9** master–detail; decision bar Dismiss · Hide · Delete (backend `ResolutionAction`); next item opens after a
  decision; J/K navigation; consumer notifications use the single-pane variant. Unread rows show a "New"
  `Badge` (a word, never a colour dot alone). A row may carry one `action` control (e.g. "Mark as read")
  beside its link, never inside it; after that action succeeds, focus moves to the next row.
- **A10** see `07-motion.md` (loading) and `08-mascot.md` (where Wingo is allowed). Management uses compact states.
