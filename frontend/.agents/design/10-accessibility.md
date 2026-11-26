# 10 · Accessibility & usability (WCAG 2.2 AA + HCI)

## WCAG checklist — every PR
| SC | Requirement |
|---|---|
| 1.4.3 | Text contrast ≥ 4.5:1 (3:1 at 24px+ / 18.66px bold). Use only pairs in `02-color.md`. |
| 1.4.11 | Control borders, focus rings, meaningful icons ≥ 3:1. |
| 1.4.1 | Never colour alone — icon + word on every status. |
| 1.4.4 · 1.4.10 · 1.4.12 | 200% zoom, reflow at 320px, text spacing — rem units, no fixed text heights. |
| 2.1.1 · 2.1.2 | Everything by keyboard, no traps (dialogs trap intentionally and release on close). |
| 2.4.3 · 2.4.7 · 2.4.11 | Logical focus order; visible focus; focus never hidden under sticky UI. |
| 2.4.6 | Descriptive headings and labels. One h1 per page. |
| 2.5.8 | Targets ≥ 24px (we use 44px). |
| 3.3.1 · 3.3.3 | Errors identified in text with a suggestion. |
| 3.3.4 | Legal/financial actions are reversible, checked, or confirmed (`ConfirmDialog`). |
| 3.3.7 | No re-entering data already given in the same flow. |
| 3.3.8 | Auth allows paste and password managers; no cognitive puzzles. |
| 4.1.2 | Real elements: `<button>`, `<a href>`, `<input>` + `<label>`. Never `onClick` on a div. |
| 4.1.3 | Async results announced: toasts and `Alert` use live regions (polite; assertive for failures). |
| 2.2.2 · 2.3.3 | Reduced motion respected; no auto-play > 5s; no flashing. |
Also: `<html lang="en">`, page `<title>` per route, landmarks (`header`, `nav`, `main`, `footer`),
skip link to `main` in each shell, `alt=""` on decorative images.

## Nielsen heuristics → our rules
| Heuristic | Doomigo rule |
|---|---|
| H1 Visibility of status | Show the route: steppers, seat-hold timer, payment state, upload progress. |
| H2 Match the real world | Airport codes, local times, cabin names, user's currency. No raw enums. |
| H3 User control | Undo toasts for reversible actions; Back always works; drafts saved. |
| H4 Consistency | Tokens and shared components only; same status looks identical everywhere. |
| H5 Error prevention | Constrained inputs; confirm only the irreversible. |
| H6 Recognition over recall | Show options and recent searches; keep filters visible. |
| H7 Flexibility | Keyboard shortcuts and dense mode in admin only. |
| H8 Minimal design | One orange thing; texture outside, clarity inside. |
| H9 Recover from errors | Plain cause + next step + nothing lost. |
| H10 Help | Inline help text and tips panels, not separate docs. |

## Cognitive load & progressive disclosure
- Show the 4 most-used filters; fold the rest behind "More filters".
- Fare rules, baggage, cancellation tiers open on demand (disclosure or dialog).
- Long flows are steps (`ProgressStepper`), ≤ 7 fields per step where possible.
- Group with proximity and common region (Gestalt); one idea per section.
