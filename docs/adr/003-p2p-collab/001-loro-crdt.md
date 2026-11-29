---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Use Loro CRDT for Scene Convergence and Ephemeral Awareness

## Context and Problem Statement

`excalidraw/excalidraw` reconciles remote updates using whole-element Last-Write-Wins (`version` + `versionNonce`), which drops concurrent edits to different properties of the same shape or simultaneous edits to the same text label. It also treats ephemeral presence separately from a structured history DAG. `Excalidraw-rs` needs deterministic, sub-element conflict resolution in pure Rust + WebAssembly alongside lightweight ephemeral awareness.

## Decision Drivers

* Pure-Rust implementation with first-class `wasm32-unknown-unknown` support.
* Sub-element, tree/z-order, and character-level text conflict convergence (`LoroMap`, `LoroTree`, `LoroText`).
* Strict separation between durable scene history (`LoroDoc`) and transient 60fps presence (`EphemeralStore`).
* Local-origin undo/redo filtering so `Ctrl+Z` undoes only the local collaborator's edits.

## Considered Options

* Loro (`loro` Rust crate + WASM)
* Whole-element version/nonce LWW replication
* Yrs (Yjs Rust port) without native movable-tree + Eg-walker history primitives

## Decision Outcome

Chosen option: "Loro (`loro` Rust crate + WASM)", because `LoroMap`, `LoroTree` (movable tree with fractional ordering), `LoroText` (Fugue), Eg-walker DAG history, and `EphemeralStore` match whiteboard semantics natively in Rust and WebAssembly.

### Consequences

* Good, because concurrent edits to geometry, styling, frame/group hierarchy, and bound text converge without overwriting peers.
* Good, because `EphemeralStore` broadcasts live cursors, active tool, laser pointer trails, selections, and follow-mode viewport bounds without bloating the persistent oplog.
* Neutral, because `crates/excalidraw-sync` must serialize Loro incremental updates and snapshots into `.excalidraw` v2 JSON on import/export.

### Confirmation

* Property tests in `crates/excalidraw-sync` verify commutative convergence across concurrent multi-peer operations and lossless round-trip to `excalidraw-model`.
