# Architectural Decision Records (ADRs)

This directory maintains the architectural and product decisions for **Excalidraw-rs** and **ExoFactory**, formatted using [MADR 4.0.0](https://adr.github.io/madr/) with 3-digit numbering (`docs/adr/NNN-short.md`) and grouped sub-decisions in matching subfolders (`docs/adr/NNN-short/NNN-sub.md`).

## Index

| ID | Title | Status | Date |
| --- | --- | --- | --- |
| [001](001-madr.md) | Adopt MADR 4.0.0 for Architectural Decisions | Amended | 2026-11-29 (updated 2026-12-18) |
| [002](002-rust-leptos.md) | Pure-Rust Core, Leptos CSR WebAssembly UI, and CI Verification Boundary | Accepted | 2026-11-29 |
| [003](003-p2p-collab.md) | Serverless Peer-to-Peer Collaboration and Social Workspace | Accepted | 2026-11-29 |
| [003/001](003-p2p-collab/001-loro-crdt.md) | Use Loro CRDT for Scene Convergence and Ephemeral Awareness | Accepted | 2026-11-29 |
| [003/002](003-p2p-collab/002-willow-iroh.md) | Use Willow25, Meadowcap, Iroh, and `did:peer` via `exosystems.net` | Accepted | 2026-12-03 |
| [003/003](003-p2p-collab/003-pinners.md) | Deploy Native `iroh-willow` Daemon Peers as Community Pinners and Archivers | Accepted | 2026-11-29 |
| [004](004-collab-memory.md) | Embed LadybugDB for Live Collaborative Operational Memory and Contextual Guidance | Accepted | 2026-11-29 |
| [005](005-factory.md) | ExoFactory: Remote Host Offloading and Thin Standby Client | Accepted (2026-12-12 revision) | 2026-12-05 (updated 2026-12-12) |
| [005/001](005-factory/001-archon-opencode.md) | Owner-Gated Tool Upgrade Queue, Free-Tier OpenCode v2.x+ Catalog, and Permanent Archon View | Accepted (2026-12-14 revision) | 2026-12-05 (updated 2026-12-14) |
| [005/002](005-factory/002-coding-memory.md) | Dual-Layer Coding-Agent Memory and In-Place Docs Sync | Accepted (2026-12-11 revision) | 2026-12-05 (updated 2026-12-11) |
| [005/003](005-factory/003-decision-model.md) | Bundle Local System-1 Decision Model (`Julia-1-ONNX`) for Tier `D:` with Lazy Idle Unload | Accepted | 2026-12-05 |
| [005/004](005-factory/004-oauth-tenancy.md) | GitHub Multi-Tenant Authentication (AOTA) and Two-Layer Memory Tenancy | Accepted (2026-12-11 revision) | 2026-12-06 (updated 2026-12-11) |
| [005/005](005-factory/005-dbos-session-stream.md) | Replace Text-Only `docs/session.md` Tracking with DBOS Durable Session Streaming | Accepted (2026-12-12 revision) | 2026-12-10 (updated 2026-12-12) |
| [005/006](005-factory/006-ui-standards.md) | Universal Persistent Collapsible Header Pattern, DB-Backed Per-User Preferences, Human-Oriented Operational UI Copy, and Vendor-Neutral Codebase Abstraction | Accepted | 2026-12-12 |
| [005/007](005-factory/007-row-interaction.md) | Row-Level Expandable Drawer Consistency and Persistence | Proposed | 2026-12-12 |
| [005/008](005-factory/008-tool-upgrade-queue.md) | Interactive Tool Inventory, Multi-Version Sequential Upgrade Queue, and ADR/Context-Aware Approval Workflow | Proposed | 2026-12-14 |
| [005/009](005-factory/009-multi-provider-key-pool.md) | Multi-Provider Agent Routing and Multi-Key Token Pool with Mid-Stream Rotation | Amended | 2026-12-14 (updated 2026-12-18) |
| [005/010](005-factory/010-unified-pool-db-sync.md) | Unified Pool Registry, Canonical Database Naming, Session History Migration, and Dedicated Pool Coordinator | Amended | 2026-12-18 |
| [005/011](005-factory/011-health-tab-ops-isolation.md) | Dedicated Health Tab, Complete ExoFactory Operations Isolation, Vendor-Neutral UI Branding, and Project-First Overview Layout | Amended | 2026-12-18 |
| [005/012](005-factory/012-memory-cli.md) | Unified Memory CLI Wrapper and Automatic Freshness Sync | Accepted | 2026-12-18 |
| [005/013](005-factory/013-subagent-capture.md) | Append-Only Subagent Capture, Isolated Delegation, and Historical Provenance | Accepted | 2026-12-18 |
| [005/014](005-factory/014-exec-checkpoints.md) | Two-Level Pre-Execution Checkpointing and Advisory File Leases | Accepted | 2026-12-18 |
| [005/015](005-factory/015-tiered-verifier.md) | Independent Read-Only Tiered Verifier and ADR Gate | Accepted | 2026-12-18 |



