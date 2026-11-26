
---
paths:
  - "src/**/*.tsx"
  - "src/**/*.css"
---

# Design System Rules

Full, modular guidelines: `.agents/design/GUIDELINES.md` (load it, then only the modules your task needs).
Tokens: `src/styles/tokens.css`. Components: `src/components/ui`, `src/components/brand`.

- Use established color, typography, spacing,
  radius, shadow, and motion tokens.
- Reuse existing shared components.
- Do not invent new colors or spacing values.
- Do not use arbitrary Tailwind values unless
  the design system specifically permits them.
- Use established page layouts and navigation patterns.
- Use the existing mascot assets rather than
  generating substitutes.
- Support keyboard navigation and visible focus states.
- Respect reduced-motion preferences.
- Provide loading, empty, error, and success states
  where relevant.
- Validate layouts at mobile and desktop widths.
- Do not introduce decorative animations without a
  documented interaction or design purpose.
