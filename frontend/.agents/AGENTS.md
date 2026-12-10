
# Frontend Project Instructions

## Project
This repository contains the frontend for an existing,
tested backend API.

The frontend must integrate with the established backend
contract. Do not invent endpoints, request fields,
response fields, enums, or authorization rules.

## Sources of truth

The paths in this list are relative to the repository root, not this file or the shell's working directory. Markdown links resolve from this file.

- Product context (before UI planning, design, review or implementation): [frontend/.agents/PRODUCT.md](PRODUCT.md)
- Design context (for the same UI tasks): [frontend/.agents/DESIGN.md](DESIGN.md)
- Design guidelines (then load only relevant modules): [frontend/.agents/design/GUIDELINES.md](design/GUIDELINES.md)
- Backend architecture: [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md)
- Requirements (relevant IDs/sections): [docs/requirements.md](../../docs/requirements.md)
- Shared components: [frontend/src/components/](../src/components/)
- Schema and data types (relevant sections): [docs/SCHEMA.md](../../docs/SCHEMA.md)
- Page plan (assigned page IDs, per-page spec, agent procedure): [docs/FRONTEND_PAGES.md](../../docs/FRONTEND_PAGES.md)

## Impeccable context discovery

Follow the invoked skill's setup, using its actual skill-base directory. The existing context files live in a directory the installed engine does not search automatically. Set its supported `IMPECCABLE_CONTEXT_DIR` fallback to `frontend/.agents` for the invocation, and pass the frontend file you are working on as `--target`. Targeting alone does not locate these documents. For the repository's frontend launcher, these PowerShell examples are equivalent (run only one context load per session):

```powershell
# From the repository root; replace the target with the actual task file.
$env:IMPECCABLE_CONTEXT_DIR = (Resolve-Path './frontend/.agents').Path
& ./frontend/.agents/scripts/impeccable.cmd context --target 'frontend/app/(consumer)/hotels/page.tsx'
# From frontend/:
$env:IMPECCABLE_CONTEXT_DIR = (Resolve-Path './.agents').Path
& ./.agents/scripts/impeccable.cmd context --target 'app/(consumer)/hotels/page.tsx'
```

For a POSIX shell, prefix the launcher invocation with `IMPECCABLE_CONTEXT_DIR="$(pwd)/frontend/.agents"` from the repository root (or `"$(pwd)/.agents"` from `frontend/`). Keep this override local to Doomigo commands; do not set it globally for other projects.

Check the output: it must resolve the existing `frontend/.agents/PRODUCT.md` and `frontend/.agents/DESIGN.md`. Read the product context and the design sections relevant to the task even if the tool returns only an outline. If it reports missing or different context, read those existing files directly and report the discovery mismatch; do not create replacement product/design documents. If the launcher fails, follow the skill's failure instructions, report that automatic loading failed, and read the existing files directly without retrying the failed launcher.

## Implementing an assigned page
When asked to implement a page by ID (e.g. "implement page C-03"), open
[docs/FRONTEND_PAGES.md](../../docs/FRONTEND_PAGES.md), find that ID in section 5, and follow section 2
("Procedure for the AI agent") exactly.

When documentation and implementation disagree,
identify the conflict rather than silently guessing.
Question the user for a solution instead of assuming. 

## Before implementation
1. Inspect nearby code and existing abstractions.
2. Find existing components that satisfy the task.
3. Read the relevant design and API documentation.
4. Identify which files and components will change.
5. For significant changes, propose an implementation
   plan before editing.

## Implementation
- Use TypeScript with strict typing.
- Follow the established project architecture.
- Reuse design tokens and shared components.
- Do not introduce a new dependency if an existing
  dependency adequately solves the problem.
- Do not introduce a new UI pattern without identifying
  why existing patterns are insufficient.
- Keep changes limited to the requested feature.
- Do not change backend contracts to accommodate
  frontend assumptions without explicit approval.
- Respect the existing mascot and visual assets.
- Preserve accessibility and responsive behavior.
- Render each page with the mode listed for it in
  [docs/RENDERING.md](../../docs/RENDERING.md): `serverApi` for
  per-request data, `publicApi` for cached or shared data, and
  never read cookies, headers or `searchParams` on an ISR page.
- Assume the user has no context, nor knowledge of the implementation, Treat him as such.

## Completion
Before declaring work complete:
1. Run the relevant project verification commands.
2. Test modified functionality.
3. Report which checks passed and failed.
4. State any unverified behavior.
5. Summarize changed files and remaining risks.

Never claim a test passed unless it was executed.

## Git
Do not create commits, push branches, or merge pull
requests unless explicitly requested.
Never. Never. Ever. Co-Author a commit under any circumstances.
