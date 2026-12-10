# Doomigo codebase map

INIT · 2026-12-09 (Africa/Cairo) · base commit `9ffca29`.

This describes the current **working tree**, including pre-existing hotel/reservation and room-calendar changes. Additional room-calendar/reservation files changed during inspection, so this is a reading-time snapshot, not an atomic checkout snapshot. A commit diff alone cannot reproduce that baseline. CONFIRMED means inspected implementation; INFERRED means reasoned observation; UNKNOWN means not established. Static traces do not imply a live deployment was tested.

Start with the [practical guide](./10-practical-guide.md), organized around navigation, execution, modification, and debugging.

## Overview

- [TL;DR](./01-tldr.md)
- [Architecture](./02-system-architecture.md) · [diagram](./02-system-architecture.mmd)
- [Dependencies](./03-dependency-graph.md) · [diagram](./03-dependency-graph.mmd)
- [The spine](./05-the-spine.md)
- [Reading order](./06-recommended-reading-order.md)

## Execution paths

- [Sign in](./04-data-flows/sign-in.md) · [diagram](./04-data-flows/sign-in.mmd)
- [Public itinerary search](./04-data-flows/public-itinerary-search.md) · [diagram](./04-data-flows/public-itinerary-search.mmd)
- [Hotel search](./04-data-flows/hotel-search.md) · [diagram](./04-data-flows/hotel-search.mmd)
- [Block room dates](./04-data-flows/block-room-dates.md) · [diagram](./04-data-flows/block-room-dates.mmd)

## Understanding and practice

- [Human review targets and attribution limits](./07-potentially-ai-assisted-code.md)
- [Key concepts](./08-key-concepts.md)
- [Unknowns and coverage boundaries](./09-open-questions.md)
- [Practical guide and verification record](./10-practical-guide.md)

Application source is unchanged. Future maintenance: `/codebase-map update`; read-only drift check: `/codebase-map check`. Preserve handwritten notes and check working-tree changes as well as commits.
