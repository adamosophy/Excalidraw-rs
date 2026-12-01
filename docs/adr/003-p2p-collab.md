---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Serverless Peer-to-Peer Collaboration and Social Workspace

## Context and Problem Statement

Original `MISSION.md` rules prohibited real-time multiplayer collaboration to prevent the factory from building a centralized WebSocket/Firebase SaaS backend. However, `Excalidraw-rs` is intended to be a live multi-user social diagramming experience where peers collaborate directly, delegate fine-grained permissions without central accounts, share live libraries and annotations, and persist boards via community archival nodes.

## Decision Drivers

* Live multi-user editing, cursors, laser trails, and follow-mode without centralized user accounts or proprietary cloud lock-in.
* Offline resilience, automatic reconciliation after disconnects, and fine-grained cryptographic capabilities (view, comment, edit, steward).
* Persistent board availability even when all browser tabs close.
* Capability-composed Leptos UI where peers dynamically mount tools, shared libraries, and review overlays permitted by their token.

## Considered Options

* Serverless peer-to-peer stack: Loro CRDT + Willow25/Meadowcap + Iroh WASM + native `iroh-willow` pinner daemons
* Centralized WebSocket + Firebase server modeled on `excalidraw-app/collab`
* Pure local-only single-user whiteboard with manual `.excalidraw` file sharing

## Decision Outcome

Chosen option: "Serverless peer-to-peer stack: Loro CRDT + Willow25/Meadowcap + Iroh WASM + native `iroh-willow` pinner daemons", because it enables rich live multi-user collaboration, offline convergence, and capability-based social dynamics while preserving self-hostable local-first ownership.

### Consequences

* Good, because `MISSION.md`, `PRD.md`, and `UPSTREAM.md` remove the blanket ban on collaboration while keeping centralized SaaS/Excalidraw+ backends out of scope.
* Good, because `crates/excalidraw-sync` isolates replication/transport behind engine delta traits while `excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, and `excalidraw-engine` remain pure Rust.
* Bad, because browser networking requires relay fallback and WebRTC custom transport to bypass browser UDP restrictions.

### Confirmation

* Granular design and verification criteria live in sub-ADRs `003-p2p-collab/001-loro-crdt.md`, `003-p2p-collab/002-willow-iroh.md`, and `003-p2p-collab/003-pinners.md`.

## More Information

* Sub-ADRs: `003-p2p-collab/001-loro-crdt.md`, `003-p2p-collab/002-willow-iroh.md`, `003-p2p-collab/003-pinners.md`
* Reference UX behaviors: `excalidraw/excalidraw` `UserList`, `FollowMode`, `LiveCollaborationTrigger`, and `Collaborator` state
