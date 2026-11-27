
# Frontend Project Instructions

## Project
This repository contains the frontend for an existing,
tested backend API.

The frontend must integrate with the established backend
contract. Do not invent endpoints, request fields,
response fields, enums, or authorization rules.

## Sources of truth
- Architecture: docs/architecture.md
- Requirements for the backend system: docs/requirements.md
- Design system (load first for any UI work): .agents/design/GUIDELINES.md
- Shared components: src/components/
- Schema and Datatypes: docs/schema.md
- Page plan (assigned page IDs, per-page spec, agent procedure): Doomigo/docs/FRONTEND_PAGES.md (repo root)

## Implementing an assigned page
When asked to implement a page by ID (e.g. "implement page C-03"), open
Doomigo/docs/FRONTEND_PAGES.md (repo root), find that ID in section 5, and follow section 2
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
