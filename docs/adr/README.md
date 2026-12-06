# Architectural Decision Records (ADRs)

This directory maintains the architectural and product decisions for **Excalidraw-rs**, formatted using [MADR 4.0.0](https://adr.github.io/madr/) with 3-digit numbering (`docs/adr/NNN-short.md`) and grouped sub-decisions in matching subfolders (`docs/adr/NNN-short/NNN-sub.md`).

## Index

| ID | Title | Status | Date |
| --- | --- | --- | --- |
| [001](001-madr.md) | Adopt MADR 4.0.0 for Architectural Decisions | Accepted | 2026-11-29 |
| [002](002-rust-leptos.md) | Pure-Rust Core, Leptos CSR WebAssembly UI, and CI Verification Boundary | Accepted | 2026-11-29 |
| [003](003-p2p-collab.md) | Serverless Peer-to-Peer Collaboration and Social Workspace | Accepted | 2026-11-29 |
| [003/001](003-p2p-collab/001-loro-crdt.md) | Use Loro CRDT for Scene Convergence and Ephemeral Awareness | Accepted | 2026-11-29 |
| [003/002](003-p2p-collab/002-willow-iroh.md) | Use Willow25, Meadowcap, and Iroh for Peer Sync and Capabilities | Accepted | 2026-11-29 |
| [003/003](003-p2p-collab/003-pinners.md) | Deploy Native `iroh-willow` Daemon Peers as Community Pinners and Archivers | Accepted | 2026-11-29 |
| [004](004-collab-memory.md) | Embed LadybugDB for Live Collaborative Operational Memory and Contextual Guidance | Accepted | 2026-11-29 |
| [005](005-factory.md) | Mission Control Software Factory, Isolated Runtime, and Live Operations | Accepted | 2026-12-01 |
| [005/001](005-factory/001-archon-opencode.md) | Pin Archon Orchestrator, Enforce Free-Tier OpenCode v2.4.3 Catalog, and Host Standalone Archon Console | Accepted | 2026-12-01 |
| [005/002](005-factory/002-coding-memory.md) | Dual-Layer Coding-Agent Memory and In-Place Docs Sync | Accepted | 2026-12-01 |
| [005/003](005-factory/003-decision-model.md) | Bundle Local System-1 Decision Model (`Julia-1-ONNX`) for Tier `D:` | Accepted | 2026-12-01 |
| [005/004](005-factory/004-oauth-tenancy.md) | GitHub Multi-Tenant Authentication (AOTA) and Two-Layer Memory Tenancy | Accepted | 2026-12-06 |
