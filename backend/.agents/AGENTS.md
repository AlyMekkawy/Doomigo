# Doomigo Agent Guide

**Before backend planning or editing, read the relevant sections of [backend architecture](../../docs/ARCHITECTURE.md) and check your work against them.** It defines module ownership, dependency rules, API contracts, security rules, booking and payment invariants, and the design decisions still open. This file covers how to work in the repository: process, testing, and Git. Paths in prose are repository-relative; Markdown links resolve from this file. See the [root agent guide](../../AGENTS.md) for other areas.

## Project rules

- **Milestone 1:** backend and Swagger API, **20 November 2026**. **Milestone 2:** frontend and integration, **11 December 2026**.
- **Source of truth:** the official requirements workbook, including IDs, mandatory/bonus status, acceptance criteria, and dependencies. The project PDF provides architectural and API scope. Where `docs/ARCHITECTURE.md` or this file conflicts with a requirement, **raise the conflict; do not silently change a requirement**.
- **Traceability:** refer to requirement IDs (e.g., `ACC-04`, `FLT-22`) in issue/PR descriptions, API documentation, and relevant changes.
- **AI use:** document materially contributing prompts in the root `AI_PROMPTS.txt`; never disclose secrets to agents.

## Instructions to coding agents

**Before editing:**

1. Read the relevant sections of [docs/ARCHITECTURE.md](../../docs/ARCHITECTURE.md), [docs/SCHEMA.md](../../docs/SCHEMA.md) and [docs/requirements.md](../../docs/requirements.md), the relevant issue, the specific workbook requirement/acceptance criteria available to you, and the owning module's existing code.
2. Identify the authoritative module for each entity you will read or modify. Check adjacent services and DTOs before adding new versions.
3. Identify any cross-module contract changes and flag them before coding; do not redesign boundaries silently.

**While editing:**

1. Keep edits narrowly scoped to the assigned issue. Avoid unrelated renames, global rewrites, new dependencies, and formatting churn.
2. Prefer existing conventions, NestJS dependency injection, Mongoose model registration in owner modules, and explicit provider exports.
3. Do not create new top-level modules or duplicate entity schemas without approval.
4. Do not invent requirement details absent from the workbook or implement bonus features unless explicitly assigned.
5. Use no real credentials or live customer data in tests, examples, or logs.
6. Do **not** generate speculative DTO classes, schemas, or methods just to fill folders. Existing skeleton names take precedence until an approved refactor.

**Before finishing:**

1. Run relevant tests, lint, and build. Report exactly which commands ran and whether they passed.
2. Explain changed files, affected endpoints, dependency/interface changes, and any untested edge cases.
3. Confirm traceability to requirement IDs and add the required AI-prompt record where applicable.
4. Never claim a check was run or an API was tested if it wasn't.

## Naming

Kebab-case file names; PascalCase classes; camelCase functions; `create-<entity>.dto.ts`, `update-<entity>.dto.ts`, `<entity>.schema.ts`; tests named `*.spec.ts`.

## Secrets and the shared database

- Use `.env` locally, commit only `.env.example`, and keep actual credentials out of Git and agent prompts.
- Do not run destructive test suites or fixture resets against the shared Atlas development database. Use isolated test data/databases for integration tests.

## Testing and definition of done

For every meaningful requirement implementation:

1. The requirement ID and acceptance criteria are linked in the issue and PR.
2. Successful and failure cases are implemented; permissions and ownership are tested.
3. New/modified DTOs have validation; APIs are documented in Swagger.
4. New business invariants have unit tests; concurrency-sensitive flows have appropriate integration or parallel-request tests.
5. `npm run lint`, `npm test`, and `npm run build` pass (or the equivalent scripts actually present in `backend/package.json`).
6. No secrets or accidental `.env` files are staged; no unrelated refactors are bundled in the PR.
7. A reviewed PR merges into `develop`. `main` receives milestone/release PRs only.

Use test doubles for unit tests; avoid dependence on the live shared database in ordinary CI.

## Git collaboration rules

- `main`: stable releases. `develop`: integration. New work branches from the latest `develop`.
- Name branches `feature/<requirement-id>-<description>`, `fix/<requirement-id>-<description>`, `refactor/<description>`, or `docs/<description>`.
- Use descriptive conventional commits, e.g. `feat(flights): implement search (FLT-11)`.
- PRs target `develop`, describe tested behavior, reference applicable requirement IDs and GitHub issue numbers, and await the configured required review.
- Do not push directly to protected branches or disable checks to make a PR pass.
- Preserve root `AI_PROMPTS.txt` and update it when AI materially contributes to submitted work.
