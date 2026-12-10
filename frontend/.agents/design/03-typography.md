# 03 · Typography

Quiet type, loud pictures. The illustrations carry the personality.

- **Instrument Sans** (`--dg-font-sans`) — everything. Headlines 500 with negative tracking; UI 400–600.
  Width axis available (`font-stretch: 87%`) for dense admin tables.
- **JetBrains Mono** (`--dg-font-mono`, class `dg-mono`) — only for things people copy or read aloud:
  booking references, flight numbers, IATA codes, e-ticket numbers, IDs.
- The **Doomigo wordmark** is an image (`<Wordmark>`). Never set headlines in a look-alike.

## Scale (desktop → mobile < 768px)
| Role | Size/line | Weight · tracking | Use |
|---|---|---|---|
| display-xl | 64/64 → 40/44 | 500 · −0.035em | Public hero, once per page |
| display | 48/52 → 34/38 | 500 · −0.03em | Landing sections, booking confirmed |
| h1 | 36/42 → 28/34 | 500 · −0.025em | Page title (app & admin) |
| h2 | 28/34 → 24/30 | 500 · −0.02em | Section heading |
| h3 | 22/28 | 600 · −0.01em | Card & dialog titles |
| h4 | 18/26 | 600 | Sub-sections |
| body-lg | 18/30 | 400 | Intros, blog posts |
| body | 16/24 | 400/500/600 | Default |
| body-sm | 14/20 | 400/600 | Admin tables, helper text |
| overline | 12/16 | 600 · +0.08em · uppercase (`dg-overline`) | Labels, timestamps |
Tokens: `--dg-fs-*`, `--dg-lh-*`, `--dg-fw-*`.

## Rules
- Sentence case. Uppercase only for 12px overlines.
- Form input text never below 16px. 14px only in admin tables/helper text. 12px only for meta.
- Long text max `--dg-container-prose` (68ch), line-height 1.65.
- Prices, times, durations, table numbers: `font-variant-numeric: tabular-nums` (`dg-tnum`).
- Emphasis = weight 600. Italic only for blog quotes/captions. Never colour alone.
- One `<h1>` per page; heading levels follow document order (semantics ≠ size).
- rem units, no fixed heights on text containers — must survive 200% zoom.
