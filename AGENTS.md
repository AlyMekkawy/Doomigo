# Doomigo agent entry point

Paths below are relative to the repository root, regardless of your working directory. Read the guides for the area you will change before planning or editing; do not read every document indiscriminately.

| Task | Read first |
|---|---|
| Frontend work | [Frontend entry point](frontend/AGENTS.md) and [frontend working instructions](frontend/.agents/AGENTS.md) |
| UI planning, design, review or implementation | The frontend guides above, then [product context](frontend/.agents/PRODUCT.md), [design context](frontend/.agents/DESIGN.md), and [design guidelines](frontend/.agents/design/GUIDELINES.md); load the guideline modules relevant to the task |
| Backend work | [Backend working instructions](backend/.agents/AGENTS.md) and relevant sections of [backend architecture](docs/ARCHITECTURE.md) |
| Behavior or shared API/data contracts | Relevant requirement IDs in [requirements](docs/requirements.md), the owning controller/DTO/service, and relevant [schema contract](docs/SCHEMA.md) sections; frontend page work also uses the assigned [page specification](docs/FRONTEND_PAGES.md) |
| Repository orientation or documentation | The [README documentation index](README.md#documentation) and the [codebase map](docs/codebase-map/INDEX.md); inspect the source before changing claims |
| Testing | Testing workflow is outlined in the [testing workflow document](docs/TESTING.md) |

For Impeccable, follow the frontend guide's targeted context-loading instructions and verify which product/design files it resolves. A missing context result is not evidence that this project has no product or design guidance.

Keep one authoritative copy of each guide. Do not invent product decisions to reconcile conflicts between documentation and implementation; identify the conflict. Preserve existing user changes. Do not create commits, push, or merge unless explicitly requested.
