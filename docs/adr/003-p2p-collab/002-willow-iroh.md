---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Use Willow25, Meadowcap, and Iroh for Peer Sync and Capabilities

## Context and Problem Statement

Live and asynchronous collaboration across browser peers requires encrypted peer addressing, NAT traversal inside browser sandboxes that prohibit raw UDP sockets, set reconciliation after offline edits, and decentralized access control (viewers, commenters, co-editors, stewards) without centralized authentication databases.

## Decision Drivers

* End-to-end encrypted peer addressing and discovery (`NodeId` / signed invite tickets).
* Browser WebAssembly transport compatibility despite lack of raw UDP sockets.
* Fine-grained, offline-verifiable capability delegation and revocation (Meadowcap).
* Structured multi-surface data layout (`/loro/`, `/files/`, `/libraries/`, `/comments/`, `/memory/`) with range-based reconciliation (`willow25`).

## Considered Options

* Willow25 + Meadowcap data/sync layer over Iroh (relay + `iroh-webrtc-transport` custom WebRTC DataChannel transport)
* Custom ad-hoc WebRTC mesh with unauthenticated symmetric room keys
* Centralized WebSocket + OAuth server

## Decision Outcome

Chosen option: "Willow25 + Meadowcap data/sync layer over Iroh", because Willow25 separates each peer's writes into cryptographic subspaces with 3D range-based sync, Meadowcap authorizes capability-composed UI surfaces without a central server, and Iroh handles browser relay fallback plus direct WebRTC upgrades.

### Consequences

* Good, because every peer writes strictly to its own cryptographic `SubspaceId`, eliminating storage write conflicts while Loro merges semantic edits across subspaces.
* Good, because Leptos reactive signals can compose workspace UI controls dynamically from the local peer's Meadowcap capabilities (read-only, reviewer/commenter, editor, steward).
* Neutral, because browser clients use Iroh WebSocket relays for signaling/fallback and `iroh-webrtc-transport` for direct peer-to-peer `RTCDataChannel` paths.

### Confirmation

* Integration tests exercise multi-peer Willow25 subspace reconciliation, Meadowcap capability enforcement, and live sync transport in `crates/excalidraw-sync`.
