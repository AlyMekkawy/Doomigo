# 02 · Colour

Use **semantic tokens** in components. Palette tokens exist only to define them.

## Brand inks
| Name | Token | Hex | Use |
|---|---|---|---|
| Sky | `--dg-color-bg-brand` (`--dg-sky-500`) | #6FA3DA | Hero, footer, feature bands, sign-in. Text on it = midnight only. |
| Paper | `--dg-color-bg` | #FAF3E7 | Page ground in every context. |
| Card | `--dg-color-surface` | #FFFDF8 | Cards, inputs, dialogs. |
| Sand | `--dg-color-bg-sunken` | #F2E8D5 | Alternate sections, summary rails, table headers. |
| Midnight | `--dg-text-primary` | #1F2A4A | All text, icons, rules, the "strong" button. |
| Scarf | `--dg-action-primary` | #F0784A | Primary button fill, active nav marker. Text on it = midnight. |
| Field | `--dg-field-500` | #9DAF6C | Illustration only. Not a UI colour. |
| Beak | `--dg-beak-400` | #F5A02A | Star ratings, tiny highlights. |

Proportion on a public page ≈ paper 50 · sky 25 · midnight 15 · field 6 · scarf ≤ 4.
App/admin: sky ≤ 5.

## Text tokens
`--dg-text-primary` #1F2A4A · `--dg-text-secondary` #5B6478 · `--dg-text-link` #2563A8 ·
`--dg-text-accent` #C2410C (orange as text) · `--dg-text-on-brand` #1F2A4A · `--dg-text-disabled`.

## Feedback
| Tone | fg | bg | Ratio |
|---|---|---|---|
| success | #1B7040 | #E3F1E6 | 5.2 |
| warning | #9A5B00 | #FBEBCB | 4.6 |
| danger | #B42318 | #FBE3DE | 5.4 |
| info | #2563A8 | #E3EEF8 | 5.2 |
| neutral | #5B6478 | #F1ECE2 | 5.0 |
Every state also carries an icon and a word (WCAG 1.4.1).

## Status mapping (one source: `src/lib/status.ts`)
| API value | Label | Tone |
|---|---|---|
| booking `PENDING_PAYMENT` | Awaiting payment | warning |
| booking `CONFIRMED` | Confirmed | success |
| booking `COMPLETED` | Completed | neutral |
| booking `CANCELLED` | Cancelled | danger |
| booking `EXPIRED` | Hold expired | neutral |
| payment `PROCESSING` / `SUCCEEDED` / `FAILED` | Processing / Paid / Payment failed | info / success / danger |
| account `SUSPENDED` | Suspended | danger |
| report `OPEN` / `RESOLVED` | Open / Resolved | warning / success |
Add new backend values to `STATUS_DISPLAY` — TypeScript will flag gaps.

## Allowed / forbidden pairs
✓ Midnight on Scarf 5.0 · Midnight on Sky 5.3 · Scarf-700 text on Paper 4.7 · Link on Paper 5.6 ·
Ink-600 on Paper 5.4 · Paper on Midnight 12.8 · White on Danger 6.6
✕ White on Scarf 2.8 · Cream on Sky 2.5 · Scarf-500 as text 2.5 · Sky-500/600 as text 2.8 ·
Ink-500 (#737C90) as text — borders/icons only (≥3:1).

## Never
Gradients (except skeleton shimmer), glows, glassmorphism, coloured drop shadows, coloured left-border cards,
new hex values. Dark mode is out of scope for v1 — midnight is a section colour, not a theme.
