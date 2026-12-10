---
name: Doomigo
description: Riso Postcard. Flat ink colours on cream paper, layered landscapes, quiet grotesque type, and Wingo at the edges of a journey.
colors:
  scarf: "#F0784A"
  scarf-hover: "#F39468"
  scarf-ink: "#C2410C"
  scarf-wash: "#FCE3D6"
  sky: "#6FA3DA"
  sky-shade: "#5E95D2"
  sky-ink: "#2563A8"
  sky-wash: "#E3EEF8"
  field: "#9DAF6C"
  field-ink: "#4E6B2E"
  beak: "#F5A02A"
  midnight-deep: "#141C33"
  midnight: "#1F2A4A"
  midnight-soft: "#3B4563"
  ink-secondary: "#5B6478"
  ink-control: "#737C90"
  ink-divider: "#C9C8C4"
  ink-hairline: "#E6E0D4"
  ink-wash: "#F1ECE2"
  paper: "#FAF3E7"
  sand: "#F2E8D5"
  card: "#FFFDF8"
  success-ink: "#1B7040"
  success-wash: "#E3F1E6"
  warning-ink: "#9A5B00"
  warning-wash: "#FBEBCB"
  danger-ink: "#B42318"
  danger-wash: "#FBE3DE"
typography:
  display-xl:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "4rem"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.035em"
  display:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "3rem"
    fontWeight: 500
    lineHeight: 1.08
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "2.25rem"
    fontWeight: 500
    lineHeight: 1.17
    letterSpacing: "-0.025em"
  headline-sm:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.75rem"
    fontWeight: 500
    lineHeight: 1.21
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 600
    lineHeight: 1.27
    letterSpacing: "-0.01em"
  title-sm:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.44
  body-lg:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.65
  body:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: 1.5
  body-sm:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.43
  label:
    fontFamily: "Instrument Sans, Helvetica Neue, Arial, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "0.08em"
  code:
    fontFamily: "JetBrains Mono, ui-monospace, Consolas, monospace"
    fontSize: "1rem"
    fontWeight: 500
    lineHeight: 1.4
    fontFeature: "\"tnum\" 1"
rounded:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "18px"
  xl: "28px"
  pill: "999px"
spacing:
  "1": "4px"
  "2": "8px"
  "3": "12px"
  "4": "16px"
  "5": "20px"
  "6": "24px"
  "8": "32px"
  "10": "40px"
  "12": "48px"
  "16": "64px"
  "20": "80px"
  "24": "96px"
components:
  button-primary:
    backgroundColor: "{colors.scarf}"
    textColor: "{colors.midnight}"
    typography: "{typography.body}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-primary-hover:
    backgroundColor: "{colors.scarf-hover}"
  button-strong:
    backgroundColor: "{colors.midnight}"
    textColor: "{colors.paper}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-strong-hover:
    backgroundColor: "{colors.midnight-soft}"
  button-secondary:
    backgroundColor: "transparent"
    textColor: "{colors.midnight}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.midnight}"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-danger:
    backgroundColor: "{colors.danger-ink}"
    textColor: "#FFFFFF"
    rounded: "{rounded.pill}"
    padding: "0 20px"
    height: "44px"
  button-lg:
    typography: "{typography.body-lg}"
    padding: "0 32px"
    height: "52px"
  button-sm:
    typography: "{typography.body-sm}"
    padding: "0 16px"
    height: "36px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.midnight}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: "0 16px"
    height: "48px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    padding: "24px"
  ticket-card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    padding: "24px"
  dialog:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.xl}"
    width: "560px"
  badge-success:
    backgroundColor: "{colors.success-wash}"
    textColor: "{colors.success-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "0 10px"
    height: "26px"
  badge-warning:
    backgroundColor: "{colors.warning-wash}"
    textColor: "{colors.warning-ink}"
    rounded: "{rounded.pill}"
    height: "26px"
  badge-danger:
    backgroundColor: "{colors.danger-wash}"
    textColor: "{colors.danger-ink}"
    rounded: "{rounded.pill}"
    height: "26px"
  badge-info:
    backgroundColor: "{colors.sky-wash}"
    textColor: "{colors.sky-ink}"
    rounded: "{rounded.pill}"
    height: "26px"
  badge-neutral:
    backgroundColor: "{colors.ink-wash}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    height: "26px"
  nav-bar-consumer:
    backgroundColor: "{colors.sky}"
    textColor: "{colors.midnight}"
    height: "72px"
  nav-tabs-mobile:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink-secondary}"
    height: "64px"
---

# Design System: Doomigo

<!-- Authority: this file is the canonical visual spec for Doomigo. The implementation lives in
frontend/src/styles/tokens.css (CSS custom properties `--dg-*`) and frontend/src/components.
frontend/.agents/design/ holds the detailed per-topic modules; where they disagree with this file, this file wins. -->

## Overview

**Creative North Star: "Doomigo, where winds take you"**

Doomigo looks like a travel postcard printed by risograph: flat ink colours laid on cream paper, a little grain, and a landscape stacked in bands (sky, then clouds, then an orange hedgerow, then a green field). The wind is the system's temperament. It carries you through the browsing pages, where the sky band, the landscape and Wingo the aviator penguin set the daydream, and it drops to a still calm inside a task. Booking, paying, managing inventory and moderating happen on plain paper and cards, with quiet type and exact numbers.

The rule that holds this together is **texture outside, clarity inside**. Illustration, grain and sky frame a page at its edges: the hero, the header horizon, the footer, the big empty states. The working area in between is flat and readable. Type stays quiet so the pictures can be loud. One grotesque face does all the talking, and a monospace face is kept for things people copy or read aloud.

Density follows the role. Public pages breathe (section gaps of 80–96px). The traveler app is calm and reassuring (48–64px). Moderator and admin consoles are efficient and exact: 14px tables, a narrower font width, little sky. Dark mode is out of scope for v1. Midnight is used as a section colour, not as a theme.

**Key Characteristics:**
- Flat ink palette on cream paper. Separation comes from colour fields and hairlines, not shadows.
- One orange thing per view: the scarf colour marks the single forward action.
- Text on the sky is always midnight, never cream or white.
- Instrument Sans for everything, with negative tracking on headlines. JetBrains Mono only for codes.
- Four signature devices: the landscape band, paper grain, the dashed flight path, and the ticket stub.
- Wingo appears only at the edges of a journey (arrival, waiting, lost, done), never mid-task.
- Motion is weather, not fireworks: slow ambient drift, quick and quiet interface responses.

## Colors

A riso print's limited inks: one warm action orange, one sky field, deep midnight ink, and cream paper. Illustration greens and yellows stay in the pictures.

### Primary
- **Scarf Orange** (`scarf`): the fill for the single primary action (Search, Book, Save itinerary, Publish) and the marker under the active nav item. Text on it is always midnight. Hover lightens it to **Scarf Glow** (`scarf-hover`). **Scarf Ink** (`scarf-ink`) is the only orange allowed as text on paper. **Scarf Wash** (`scarf-wash`) tints selected or highlighted items.

### Secondary
- **Postcard Sky** (`sky`): the brand field used for hero bands, the consumer header, the footer, feature bands and sign-in. It is a background only. **Sky Shade** (`sky-shade`) is for illustration shadows.
- **Harbour Blue** (`sky-ink`): links, focus rings and info states. It is the only blue that works as text. **Sky Wash** (`sky-wash`) tints info alerts and selected rows.

### Tertiary
- **Hedgerow Field** (`field`): illustration ground only, never a UI colour. **Field Ink** (`field-ink`) is reserved for green text if it is ever needed.
- **Penguin Beak** (`beak`): star ratings and tiny highlights, used as decoration only.

### Neutral
- **Cloud Cream** (`paper`): the page ground in every context.
- **Desert Sand** (`sand`): sunken or alternating sections, summary rails, table headers.
- **Postcard Card** (`card`): raised surfaces such as cards, inputs and dialogs.
- **Midnight Ink** (`midnight`): all text, icons and rules, on paper and on the sky. Also the fill of the "strong" button. **Deep Midnight** (`midnight-deep`) is the deepest ink, and **Soft Midnight** (`midnight-soft`) is the strong button's hover.
- **Slate Ink** (`ink-secondary`): secondary text (5.4:1 on paper).
- **Control Grey** (`ink-control`): form-control borders and meaningful icons (at least 3:1). Never used for text.
- **Warm Divider** (`ink-divider`), **Warm Hairline** (`ink-hairline`), **Warm Wash** (`ink-wash`): decorative dividers; card borders and table rules; disabled fills and zebra rows.
- **Feedback pairs:** success, warning and danger each have an ink and a wash, and info uses Harbour Blue on Sky Wash. All pairs are 4.6:1 or better. Every status also shows an icon and a word.

### Named Rules
**The One Orange Rule.** Each view has exactly one scarf-filled primary button. On a step about money or finality (Pay, Confirm change), the midnight "strong" button takes its place.

**The Midnight-on-Sky Rule.** Text and controls on the sky band are midnight (5.3:1). Cream on sky (2.5:1) and white on scarf (2.8:1) are forbidden.

**The Riso Proportion Rule.** On a public page the colours run roughly paper 50 · sky 25 · midnight 15 · field 6 · scarf at most 4. In the traveler app and admin consoles, sky stays at 5 or below.

**The No-New-Ink Rule.** Never add new hex values. Feature code uses the semantic tokens (`--dg-color-*`, `--dg-text-*`, `--dg-action-*`), not palette tokens and not raw values.

## Typography

**Display Font:** Instrument Sans (with Helvetica Neue, Arial, system-ui)
**Body Font:** Instrument Sans
**Label/Mono Font:** JetBrains Mono (with ui-monospace, Consolas), for codes only

**Character:** A single quiet grotesque, set at weight 500 with negative tracking for headlines and 400–600 for UI. It sounds grown-up next to the playful illustration. The monospace face reads like a ticket printer and appears only on references, flight numbers, IATA codes and IDs.

### Hierarchy
- **Display XL** (500, 64/64 → 40/44 under 768px, −0.035em): the public hero, once per page.
- **Display** (500, 48/52 → 34/38, −0.03em): landing sections and the booking-confirmed moment.
- **Headline** (500, 36/42 → 28/34, −0.025em): the page title (h1) in the app and admin.
- **Headline SM** (500, 28/34 → 24/30, −0.02em): section headings.
- **Title** (600, 22/28, −0.01em): card and dialog titles. **Title SM** (600, 18/26): sub-sections.
- **Body LG** (400, 18/30): intros and blog posts, capped at 68ch with 1.65 line height.
- **Body** (400/500/600, 16/24): the default. Form input text never goes below this.
- **Body SM** (400/600, 14/20): admin tables and helper text only.
- **Label** (600, 12/16, +0.08em, uppercase): overlines, labels and timestamps. This is the only uppercase in the system and the 12px floor.
- **Code** (JetBrains Mono 400–600, tabular): `7K2Q9X`, `MS 799`, `CAI → CDG`.

### Named Rules
**The Quiet Type, Loud Pictures Rule.** Personality comes from illustration, not type. No display faces, no lookalike of the wordmark, no italic except blog quotes and captions. Emphasis is weight 600, never colour alone.

**The Tabular Money Rule.** Prices, times, durations and table numbers use tabular figures. Money is written as the currency code plus a grouped number (`EGP 4,250`). Times are 24-hour, in the airport's local time.

## Layout

The spacing scale has a 4px base (4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96), and proximity does the grouping. A label, its input and its help text sit 4–8px apart. Siblings inside a group sit 16–24px apart, and form fields sit 24px apart. Groups and sections sit 48–64px apart in the app and 80–96px apart on public pages.

**Containers:** public 1200px · traveler app 1280px · admin 1440px · prose 68ch. Side gutters are `clamp(16px, 4vw, 40px)`.

**Breakpoints:** base 0 (4 columns, 12 gutter, 16 margin) · sm 640 (two-up cards, search fields pair up) · md 768 (8 columns, 20 gutter, type steps up to desktop sizes) · lg 1024 (12 columns, 24 gutter; the summary rail and admin sidebar appear; desktop nav replaces the drawer) · xl 1280 (max container, margins grow).

**Responsive behavior:** below 768px the consumer shell swaps its header nav for a fixed 64px bottom tab bar on the card colour, and the summary rail becomes a sticky bottom bar. Traveler lists become stacked cards on phones. Admin tables keep their columns inside an `overflow-x: auto` box with a sticky first column. There is no page-level horizontal scroll at 320px.

**Shells and archetypes:** every page is one shell plus one archetype. The shell is chosen by task mode: Consumer (public and traveler browsing, sky header with a landscape horizon), Transaction (checkout steps, no distractions), Workspace (itinerary editing), Management (moderator and admin consoles), and Auth. The archetype is chosen by interaction: Search, Collection, Detail, Step, Data table, Management form, Inbox, Settings, Auth card. Never create a layout because a page belongs to a different module.

### Named Rules
**The Flush-Left Rule.** Text and headings sit flush left, and numbers are right-aligned in tables. Only short hero copy and empty-state copy is centred.

**The Gap-Not-Margin Rule.** Siblings are spaced with flex or grid `gap`. Grids collapse with `repeat(auto-fit, minmax(min(<min>px, 100%), 1fr))`. Results grids whose item count varies use `auto-fill`, so a lone result keeps its card width.

## Elevation & Depth

The system is flat like ink on paper, with edges as soft as a cloud's. Layers are shown first with colour fields (paper, sand, sky) and 1px warm hairlines. Shadows are low, midnight-tinted and never coloured, and they appear only on things that really float.

### Shadow Vocabulary
- **Ground** (`none`): the page and its sections. Separate sections with paper, sand or sky, not lines.
- **Resting** (`box-shadow: 0 1px 0 rgba(31, 42, 74, .06)`, plus a 1px Warm Hairline border): cards, inputs, table frames.
- **Lifted** (`box-shadow: 0 6px 18px rgba(31, 42, 74, .10)`): hovered cards, menus, popovers, toasts, sticky bars.
- **Floating** (`box-shadow: 0 18px 48px rgba(31, 42, 74, .20)` over a `rgba(20, 28, 51, .45)` scrim): dialogs, drawers and sheets only.

### Named Rules
**The Texture Outside, Clarity Inside Rule.** Paper grain (a 360px tile) and landscape art go only on sky bands, illustrations and sand backdrops. They never go behind cards, inputs, tables or long text.

**The Flat-By-Default Rule.** A card at rest has a hairline, not a lift. It gains the Lifted shadow only on hover, with no movement.

## Shapes

Corners are soft and rounded but never bubbly, and each kind of element has its own radius step: **4px** for checkboxes and tags, **8px** for menu items and tooltips, **12px** for inputs, selects and table frames, **18px** for cards and ticket stubs, **28px** for dialogs and hero media, and **pill** for buttons, chips, badges and avatars. Nested corners follow inner = outer − padding. Pill and square buttons are never mixed in one row.

Borders carry meaning by weight: a 1px Warm Hairline for cards and rules, 1px Control Grey for form controls (3:1), 1px midnight for section rules and the secondary button, 2px midnight for a selected item, and a 2px dash for the perforation and the flight path.

**The four signatures** are the only decorative devices allowed. Use them as given and don't invent new ones:
1. **Landscape band:** layered sky, clouds, hedgerow and field. It appears in the hero, as the header horizon strip, in the footer, on sign-in and in big empty states. Text and controls go only on its flat sky area.
2. **Paper grain:** the riso texture over sky and sand.
3. **Flight path:** a 2px line, dashed for what is ahead and solid for what has been travelled. It is used for route lines, progress steppers and itinerary day timelines. The plane is the only glyph allowed on the line.
4. **Ticket stub:** a card with a dashed perforation and punched half-circle notches. It is used only for confirmed bookings, e-tickets and reservation summaries.

## Components

The components are calm, exact and touchable. Every control has a 44px target, a visible 3px Harbour Blue focus ring with a 2px offset, and real semantic HTML.

### Buttons
- **Shape:** pill (999px), 44px tall (36px only in dense admin toolbars, 52px for large hero actions), 20px horizontal padding, 16px weight 600 type.
- **Primary:** Scarf Orange with midnight text. It is the one forward action per view. On hover it lightens to Scarf Glow.
- **Strong:** a Midnight Ink fill with cream text, for money and finality (Pay, Confirm change, Create moderator). It replaces Primary on that step. On hover it changes to Soft Midnight.
- **Secondary:** transparent with a 1px midnight border. **Ghost:** transparent with no border, for Cancel, dismiss and other low-emphasis actions. Both get a 6% midnight wash on hover.
- **Danger:** a red-ink fill with white text, used only inside a confirmation step and never as the first click.
- **States:** colour transitions take 140ms ease-out. A press scales to 0.97 for 80ms. A loading button keeps its width, shows a present-tense label ("Booking…"), and blocks repeat clicks. Disabled buttons use the Warm Wash fill with Control Grey text.

### Chips / Status badges
- **Style:** pill-shaped, 26px tall, label type at 12px weight 600, a wash background with its matching ink, and a 14px icon plus a word. Colour is never the only signal.
- **State:** every backend status goes through one mapping (for example, Awaiting payment → warning, Confirmed → success, Hold expired → neutral). Raw enums are never shown.

### Cards / Containers
- **Corner Style:** 18px.
- **Background:** Postcard Card on a Cloud Cream page.
- **Shadow Strategy:** Resting, changing to Lifted on hover (see Elevation & Depth). A selected card gets a 2px midnight border.
- **Border:** 1px Warm Hairline.
- **Internal Padding:** compact 16 · standard 24 · comfortable 32.
- **Anatomy:** optional 16:10 media → overline → title (2-line clamp) → meta → divider → price or actions. A card is either one stretched link or a holder of buttons, never both. A stretched-link card may hold secondary links (author, tags) lifted above the stretched link.

### Inputs / Fields
- **Style:** a 48px Postcard Card field with a 1px Control Grey stroke, 12px radius, 16px text and Slate Ink placeholder. The label sits above in 14px weight 600, with help text below in 14px Slate Ink. Fields are required by default, and optional ones say "(optional)". No asterisks.
- **Focus:** the border turns Harbour Blue with a 3px `rgba(37, 99, 168, .35)` ring. On hover the border turns midnight.
- **Error / Disabled:** an error shows a 2px red-ink border and a red-ink message with an icon that says what to do. Disabled fields use the Warm Wash fill with Control Grey text.

### Navigation
- **Consumer header:** a sky band 72px tall (56px on phones) with midnight medium-weight links. Hover adds a 2px midnight underline. The active link is semibold with a 2px Scarf Orange underline. The header sits above a landscape horizon strip.
- **Mobile:** below 1024px the links move into a left drawer. Below 768px a fixed 64px bottom tab bar on Postcard Card takes over. Its tabs use 11px labels in Slate Ink, and the active tab is midnight with a 3px scarf tab marker at the top.
- **Management shell:** a sidebar from 1024px up, a denser 14px type scale, and sky kept at 5% or less.

### Ticket Card (signature)
A confirmed-booking card with an 18px radius and a 160px stub on the right behind a 2px dashed Warm Divider perforation, with half-circle notches cut in the page colour. Below 640px the stub drops underneath and the notches are hidden. Codes in the stub are set in JetBrains Mono.

### Route Line and Progress Stepper (signature)
A flight path between two IATA codes with local times. Completed legs or steps are solid midnight, and upcoming ones are a 2px dash. A small plane glyph marks the current position. Any flow with 3 or more steps shows the stepper (for example, Flights → Passengers → Payment → Confirmed).

### Dialogs
A native dialog, at most 560px wide with a 28px radius, using the Floating shadow over a midnight scrim. The safe option comes first in the footer and the commitment comes last, and Cancel gets focus first. No mascot. On phones, filters and sort open as a bottom sheet.

### Wingo, the mascot
Wingo is official print-style art (12 poses plus a full-body pose). Wingo is used for welcomes, empty states, waiting, being lost and finishing something: one Wingo per screen at most. Sizes are 280–440px for the public hero, 120–160px for spot use, and 40px as a notification avatar. On paper Wingo appears with no frame. On the sky, Wingo always sits inside a postcard frame. Idle bobbing is allowed only on the public hero and in empty states. Don't recolour, flip, stretch or crop Wingo, add props, or generate new poses.

## Do's and Don'ts

### Do:
- **Do** use semantic `--dg-*` tokens for every colour, size, space, radius, shadow and duration. If a value is missing, add it to the system rather than hard-coding it.
- **Do** keep exactly one Scarf Orange primary button per view, and switch to the midnight strong button on money and finality steps.
- **Do** set all text on the sky band in Midnight Ink (#1F2A4A).
- **Do** put grain and landscape art on the frame (hero, header strip, footer, big empty states) and keep forms, tables and body text on flat paper or card.
- **Do** show every status with an icon and a word, through the shared status mapping.
- **Do** design five states for every data view: loading, empty, error, success, and permission-denied or partial.
- **Do** use skeletons shaped like the content for waits of 300ms–2s, and the plane loader with a sentence for waits over 2s.
- **Do** keep 44px targets, a 3px Harbour Blue focus ring that is never hidden under sticky bars, and reflow at 320px.
- **Do** respect reduced motion: no ambient loops, and slides and scales become fades of 80ms or less.

### Don't:
- **Don't** use gradients (except the skeleton shimmer), glows, glassmorphism, coloured drop shadows or heavy shadows.
- **Don't** use coloured left-border "accent" cards.
- **Don't** put cream or white text on the sky (2.5:1), white text on scarf (2.8:1), or Scarf Orange, Postcard Sky or Control Grey as text.
- **Don't** add new hex values, radii outside the scale, or new decorative signatures beyond the four.
- **Don't** put Wingo in payment, checkout, passenger forms, tables, dialogs, admin data views, validation or permission errors, or any error involving money. Wingo never speaks: no speech bubbles.
- **Don't** set headlines in a font that imitates the wordmark. The wordmark is always the image.
- **Don't** use bounce or overshoot easing, or a full-screen spinner.
- **Don't** use the scenic Wingo postcard transition anywhere except between top-level public sections (Flights, Hotels, Itineraries, Stories).
- **Don't** add a dark theme in v1.
