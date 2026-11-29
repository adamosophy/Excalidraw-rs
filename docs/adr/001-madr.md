---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Adopt MADR 4.0.0 for Architectural Decisions

## Context and Problem Statement

`Excalidraw-rs` combines a ground-up Rust whiteboard engine, peer-to-peer collaboration, native archival daemons, and an embedded operational knowledge graph. Before running autonomous implementation loops in Archon, architectural decisions must be recorded in a consistent, machine- and human-readable format separate from `AGENTS.md` behavioral rules and `MISSION.md` product boundaries.

## Decision Drivers

* Keep `AGENTS.md` strictly behavioral and lean.
* Maintain durable, version-controlled records for product and architecture choices.
* Support parent decisions with granular sub-decisions (`docs/adr/NNN-short/NNN-sub.md`).

## Considered Options

* MADR 4.0.0 (`docs/adr/NNN-short.md`)
* Unstructured prose notes inside `README.md` or `PRD.md`
* Storing architecture decisions inside `AGENTS.md`

## Decision Outcome

Chosen option: "MADR 4.0.0 (`docs/adr/NNN-short.md`)", because it standardizes metadata, decision drivers, rejected alternatives, and verification criteria while separating architectural specs from behavioral agent rules.

### Consequences

* Good, because autonomous agents and human reviewers share one structured index (`docs/adr/README.md`) before generating backlog stories.
* Neutral, because every significant architectural shift requires adding or superseding a numbered ADR alongside `MISSION.md` and `PRD.md`.

### Confirmation

* `docs/adr/README.md` and `docs/adr/adr-template.md` exist and follow MADR 4.0.0 frontmatter and section headers.
