---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Deploy Native `iroh-willow` Daemon Peers as Community Pinners and Archivers

## Context and Problem Statement

Browser-only WebAssembly peers disconnect whenever tabs close or devices sleep. Without always-on peers, asynchronous collaborators joining later cannot retrieve board history, shared `.excalidrawlib` libraries, media blobs, or operational memory snapshots when original authors are offline. Relying on a centralized SaaS database violates `Excalidraw-rs`'s self-hostable, peer-owned ethos.

## Decision Drivers

* Persistent availability of boards, Loro snapshots, media blobs, and knowledge graph checkpoints across sessions.
* Full compatibility with Willow25 3D range-based reconciliation and Meadowcap capabilities (zero central authority).
* Self-hostable native Rust binary suitable for community nodes, studio hosts, or personal servers.

## Considered Options

* Distinct native `iroh-willow` daemon crate (`crates/excalidraw-pinner`) acting as community pinners/archivers
* Browser-only ephemeral sessions requiring at least one author tab to stay open
* Centralized managed cloud database

## Decision Outcome

Chosen option: "Distinct native `iroh-willow` daemon crate (`crates/excalidraw-pinner`) acting as community pinners/archivers", because native peers participate natively in Iroh QUIC + Willow25 sync, pin authorized namespaces cleanly, and allow anyone to run archival capacity without central lock-in.

### Consequences

* Good, because late-arriving collaborators can sync complete Loro state, `/files/` blobs, and LadybugDB graph checkpoints even when all human authors are temporarily offline.
* Good, because `crates/excalidraw-pinner` can embed native `lbug` (LadybugDB) to pre-index and archive operational memory snapshots alongside raw Willow entries.
* Neutral, because `MISSION.md` and `engineering.md` explicitly distinguish native community pinner daemons (`excalidraw-pinner`) from centralized SaaS collaboration servers, and `ci.yml` compiles and tests `excalidraw-pinner` natively alongside the WASM client.

### Confirmation

* `cargo test --workspace` compiles and tests `crates/excalidraw-pinner` natively in GitHub Actions, verifying Willow25 pinning, Iroh peer connectivity, and namespace archival.
