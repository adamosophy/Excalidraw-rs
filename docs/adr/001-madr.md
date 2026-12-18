---
status: "amended"
date: 2026-11-29
updated: 2026-12-18
decision-makers: owner (adamosophy@gmail.com, eurasiansonline@gmail.com)
---

# Adopt MADR 4.0.0 for Architectural Decisions

## Context and Problem Statement

`Excalidraw-rs` combines a ground-up Rust whiteboard engine, peer-to-peer collaboration, native archival daemons, and an embedded operational knowledge graph. Before running autonomous implementation loops in Archon, architectural decisions must be recorded in a consistent, machine- and human-readable format separate from `AGENTS.md` behavioral rules and `MISSION.md` product boundaries.

## Decision Drivers

* Keep `AGENTS.md` strictly behavioral and lean.
* Maintain durable, version-controlled records for product and architecture choices.
* Support parent decisions with granular sub-decisions (`docs/adr/NNN-short/NNN-sub.md`).
* Distinguish completed ADRs that incorporate post-approval implementation annotations (`amended`, rendered in indigo) from plain `accepted`, `proposed`, or `review` states.

## Considered Options

* MADR 4.0.0 (`docs/adr/NNN-short.md`)
* Unstructured prose notes inside `README.md` or `PRD.md`
* Storing architecture decisions inside `AGENTS.md`

## Decision Outcome

Chosen option: "MADR 4.0.0 (`docs/adr/NNN-short.md`)", because it standardizes metadata, decision drivers, rejected alternatives, and verification criteria while separating architectural specs from behavioral agent rules.

### Consequences

* Good, because autonomous agents and human reviewers share one structured index (`docs/adr/README.md`) before generating backlog stories.
* Neutral, because every significant architectural shift requires adding or superseding a numbered ADR alongside `MISSION.md` and `PRD.md`.

### Implementation Notes (2026-12-18)

* Added `amended` (indigo badge in Indexed Docs and allowed backend doc-status value) for completed decisions carrying documented implementation-time annotations, constraints, or emergent refinements under `Implementation Notes`.

### Confirmation

* `docs/adr/README.md` and `docs/adr/adr-template.md` exist and follow MADR 4.0.0 frontmatter and section headers.
