# Doomigo frontend

Minimal Next.js App Router application with TypeScript. Requires Node.js 20.9+.

From this directory:

```powershell
npm.cmd install
npm.cmd run dev
```

Open http://localhost:3001 to see Hello World. The backend uses port 3000.

```powershell
npm.cmd run lint
npm.cmd run typecheck
npm.cmd run build
npm.cmd start
```

`start` serves the production build on port 3001. Edit `app/page.tsx` to change the home page.
Use `npm ci` for reproducible installs from the lockfile. On systems without PowerShell script restrictions, `npm` works in place of `npm.cmd`.
