# Doomigo frontend

For the repository documentation index, see the [root README](../README.md#documentation). Agents start with [frontend/AGENTS.md](AGENTS.md), which points to the existing product, design and working instructions.

Next.js App Router application with TypeScript. Requires Node.js 20.9+.

From this directory:

```powershell
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3001 to see the Doomigo landing page. The backend uses port 3000.

The homepage uses the approved Riso Postcard design system, official Wingo assets,
and shared consumer shell. It renders without the backend. Feature, account, and
help links use the established navigation destinations; those pages are not
implemented by this landing-page task. The main Explore Doomigo action jumps to
the homepage's feature section.

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd start
```

`start` serves the production build on port 3001. The homepage is `app/(consumer)/page.tsx`,
with its shell and hero in `app/(consumer)/layout.tsx`. Shared UI, brand assets,
and tokens live under `src/` and `public/brand/`; read `.agents/design/GUIDELINES.md`
before making UI changes. The existing Google Fonts setup needs network access
on a build without cached fonts.
Use `npm ci` for reproducible installs from the lockfile. On systems without PowerShell script restrictions, `npm` works in place of `npm.cmd`.
