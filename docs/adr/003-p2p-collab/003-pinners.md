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

Chosen option: "Distinct native `iroh-willow` daemon crate (`crates/excalidraw-pinner`) acting as community pinners/archivers", bootstrapped immediately by the facilitated always-on **`exosystems.net`** `iroh`/`willow25` instance (reachable via its provisioned `did:peer` identity and HTTPS/WSS relay alongside UDP QUIC). Because native peers participate in both Iroh QUIC and relay-assisted Willow25 sync, any team or operator can run additional archival nodes (`excalidraw-pinner`) with zero central lock-in.

### Consequences

* Good, because late-arriving GitHub Pages WASM clients can sync immediately with `exosystems.net` even when all other browser tabs are closed or container environments have wiped, retrieving Loro snapshots, `/files/` blobs, and LadybugDB graph checkpoints.
* Good, because `crates/excalidraw-pinner` can embed native `lbug` (LadybugDB) to pre-index and archive operational memory snapshots alongside raw Willow entries.
* Neutral, because `MISSION.md` and `engineering.md` explicitly distinguish always-on community pinner daemons (`exosystems.net` and self-hosted `excalidraw-pinner` instances) from centralized proprietary SaaS collaboration servers, and `ci.yml` compiles and tests `excalidraw-pinner` natively alongside the WASM client.

### Confirmation

* `cargo test --workspace` compiles and tests `crates/excalidraw-pinner` natively in GitHub Actions, verifying Willow25 pinning, `did:peer` identity handling, Iroh peer connectivity, and namespace archival.
