---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Embed LadybugDB for Live Collaborative Operational Memory and Contextual Guidance

![Collaborative Operational Memory Double-Loop Cycle](../guide/images/collab-memory-loop.svg)

## Context and Problem Statement

`Excalidraw-rs` is designed for diagramming complex ideas collaboratively. As signed-in collaborators draw step by step, the workspace should maintain a shared operational knowledge graph built directly from their canvas interactions and semantic context so that: (1) active drawing steps trigger in-context proposals for where to take the diagram next, and (2) collaborators who join a session late are naturally oriented to active context, settled threads, and open questions without interrupting others or manually reading change logs—surviving browser reloads and container wipes via Willow25 sync with always-on pinners (`exosystems.net`). The solution must remain permissively licensed (avoiding AGPL-3.0), run inside the browser WebAssembly client as well as native pinner peers, and avoid locking user-facing graph logic exclusively to Datalog.

## Decision Drivers

* Browser-native WebAssembly execution so live contextual proposals and latecomer orientation work locally with zero server round-trip.
* Permissive commercial and open-source licensing (MIT/Apache 2.0, rejecting AGPL-3.0).
* Hybrid retrieval: property graph traversals (Cypher), full-text search (BM25), and vector similarity in one embeddable engine.
* Compatibility with peer-to-peer Loro + Willow25 state synchronization and native `iroh-willow` pinners.
* Keep query paradigm flexible (Cypher + typed Rust/visual queries without locking into Datalog).

## Considered Options

* **LadybugDB** (MIT license: `@ladybugdb/wasm-core` single-threaded Web Worker in browser + `lbug` Rust crate on native pinners)
* **HelixDB** (Apache 2.0: server/object-storage Rust graph-vector engine)
* **CozoDB** (AGPL-3.0: Datalog relational-graph-vector engine)

## Decision Outcome

Chosen option: "**LadybugDB** (MIT license)", because it runs directly inside browser WebAssembly (`@ladybugdb/wasm-core`) with persistent browser storage (IndexedDB/OPFS) and natively in Rust (`lbug`) on `excalidraw-pinner` nodes, supports Cypher + vector + BM25 queries without locking into Datalog, and carries a zero-friction MIT license.

### Consequences

* Good, because every browser client evaluates contextual suggestions and latecomer orientation locally against its synced LadybugDB instance without requiring a central memory server.
* Good, because `@ladybugdb/wasm-core`'s default single-threaded Emscripten worker build runs on static hosting (including GitHub Pages) without requiring custom `COOP`/`COEP` headers.
* Neutral, because LadybugDB is single-writer per local file: **Loro + Willow25** remain the multi-writer source of truth for live user interactions, and each peer's `crates/excalidraw-memory` pipeline deterministically updates its local LadybugDB graph from synced interaction events (and optionally syncs compacted checkpoints via Willow25/pinners).
* Neutral, because `crates/excalidraw-memory` keeps graph schema, Cypher/typed query builders, context extraction, proposal scoring, and orientation synthesis in pure Rust testable natively, delegating browser storage/execution to the `@ladybugdb/wasm-core` Web Worker bridge and native storage to `lbug` in `excalidraw-pinner`.

### Confirmation

* Pure-Rust unit tests in `crates/excalidraw-memory` validate deterministic graph extraction from `SceneDelta`/Loro events, proposal ranking, and latecomer orientation summaries; Playwright E2E verifies non-blocking Web Worker initialization and contextual suggestions in the compiled browser app.

## More Information

* Related ADRs: `003-p2p-collab.md`, `003-p2p-collab/001-loro-crdt.md`, `003-p2p-collab/002-willow-iroh.md`, `003-p2p-collab/003-pinners.md`
* LadybugDB (`lbug` crate and `@ladybugdb/wasm-core`): `https://github.com/LadybugDB/ladybug`
