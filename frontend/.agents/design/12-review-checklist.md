# 12 · Review checklist (run before reporting done)

Design
- [ ] Page uses exactly one shell (by task mode) and one archetype (by interaction) — 13-shells-and-layouts.md.
- [ ] Navigation comes from `src/config/navigation.ts`, not hard-coded in the page.
- [ ] Only `var(--dg-*)` tokens; no raw hex/px font sizes/font names in feature code.
- [ ] Shared components used; any new variant added to the shared component, not locally.
- [ ] Exactly one `primary` button per view (money steps use `strong`).
- [ ] Text on sky is midnight; no grain/landscape behind forms, tables or body copy.
- [ ] Statuses rendered via `StatusBadge` — no raw enum strings.
- [ ] Wingo only in allowed moments (08-mascot.md), one per screen, never in payment/dialogs/admin data.
- [ ] Copy follows 01-brand-voice.md (verbs on buttons, actionable errors, formats).

States
- [ ] Loading (skeleton/spinner/PlaneLoader by duration), empty, error, success, permission-denied.
- [ ] Destructive/costly actions use `ConfirmDialog`; reversible ones use an Undo toast.

Accessibility
- [ ] Keyboard-only pass: reach, operate, and leave every control; visible focus throughout.
- [ ] Labels on every input; errors linked via `aria-describedby`; icon-only buttons labelled.
- [ ] 320px wide: no horizontal page scroll; 200% zoom readable; targets ≥ 44px.
- [ ] `prefers-reduced-motion` checked.

Responsive
- [ ] Checked at 390, 768, 1280 widths.

Verification (from `frontend/`)
- [ ] `npm run typecheck` · `npm run lint` · `npm run build` — report results honestly (see AGENTS.md).
