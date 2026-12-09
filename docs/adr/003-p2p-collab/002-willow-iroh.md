---
status: "accepted"
date: 2026-12-03
decision-makers: owner (adamosophy@gmail.com, eurasiansonline@gmail.com)
---

# Use Willow25, Meadowcap, Iroh, and `did:peer` via `exosystems.net`

![P2P WASM & exosystems.net Always-On Willow25 Sync Constellation](../../guide/images/willow-exosystems-sync.svg)

## Context and Problem Statement

Live and asynchronous collaboration across browser peers requires encrypted peer addressing, NAT traversal inside browser sandboxes that prohibit raw UDP sockets, set reconciliation after offline edits, and decentralized access control (viewers, commenters, co-editors, stewards) without centralized authentication databases. Additionally, the deployed GitHub Pages WASM application needs an always-on bootstrap sync peer (`exosystems.net`) running `iroh`/`willow25` from day one so collaborative edits and shared stores persist immediately without requiring a user's tab to remain open.

## Decision Drivers

* End-to-end encrypted peer addressing and discovery (`did:peer` `numalgo 2`/`numalgo 4` documents wrapping Ed25519/X25519 multikeys and reachable endpoints).
* Browser WebAssembly transport compatibility despite lack of raw UDP sockets (HTTPS/WSS Iroh relay on `exosystems.net` plus `iroh-webrtc-transport` direct DataChannels).
* Fine-grained, offline-verifiable capability delegation and revocation (Meadowcap `NamespaceId` + `SubspaceId` authorizations).
* Structured multi-surface data layout (`/loro/`, `/files/`, `/libraries/`, `/comments/`, `/memory/`) with range-based reconciliation (`willow25`).
* Strict separation between public WASM bundle configuration (GitHub Pages / `VITE_EXCALIDRAW_*`) and server-side private signing keys (`exosystems.net`).

## Considered Options

* Willow25 + Meadowcap data/sync layer over Iroh (`wasm32` relay + `iroh-webrtc-transport`), anchored by an always-on `exosystems.net` instance with provisioned `did:peer` identities (`numalgo 2`/`4`)
* Custom ad-hoc WebRTC mesh with unauthenticated symmetric room keys
* Centralized WebSocket + OAuth database server

## Decision Outcome

Chosen option: "Willow25 + Meadowcap data/sync layer over Iroh, anchored by `exosystems.net`", because Willow25 separates each peer's writes into cryptographic subspaces with 3D range-based sync, Meadowcap authorizes capability-composed UI surfaces without a central account server, `did:peer:2`/`did:peer:4` encodes cryptographic keys alongside reachable WebSocket/WebRTC transport endpoints without blockchain/registry lookups, and `exosystems.net` guarantees always-on relay and archival sync from the first WASM build.

### Minimum Complete Sync Requirements Beyond Two Bare `did:peer` Strings

Provisioning two `did:peer` identifiers (one for the GitHub Pages WASM app and one for `exosystems.net`) provides cryptographic peer identities, but requires six concrete artifacts together for live WASM-to-`exosystems.net` sync:

1. **Method 2 or Method 4 `did:peer` Documents (`numalgo 2`/`4`) with Service Endpoints:** `did:peer:0` carries only a public key; browser discovery requires `did:peer:2` (or `did:peer:4`) carrying Ed25519 verification (`V`), X25519 key-agreement (`E`), and embedded service endpoint blocks (`S`) pointing to `exosystems.net`'s TLS WebSocket relay and Iroh `EndpointId`.
2. **Public HTTPS/WSS Relay Ingress & CORS on `exosystems.net`:** Because browser WASM cannot open raw UDP sockets, `exosystems.net` exposes TLS port `443` for Iroh WebSocket relay connections (with `Access-Control-Allow-Origin` permitting `https://adamosophy.github.io` and local dev origins) alongside QUIC UDP for native `excalidraw-pinner` daemons.
3. **Per-Browser Collaborator `did:peer` (`SubspaceId`) vs Public App `did:peer`:** Any `did:peer` embedded inside the static GitHub Pages bundle (`VITE_EXCALIDRAW_WASM_DID_PEER`) is readable by anyone inspecting the bundle and acts strictly as the shared application bootstrap/anonymous invite identity. Individual browser sessions generate and persist their own Ed25519 keypair + local `did:peer` in `IndexedDB`/`OPFS` so every collaborator owns an isolated, non-conflicting Willow `SubspaceId`.
4. **Shared Willow25 `NamespaceId` & Signed Meadowcap Capabilities:** Both `exosystems.net` and browser peers must configure the target `NamespaceId` (`VITE_EXCALIDRAW_WILLOW_NAMESPACE`) and exchange valid Meadowcap `Read`/`Write` delegations scoping access to `/loro/`, `/files/`, `/libraries/`, `/comments/`, and `/memory/`.
5. **Public Bootstrap Environment Variables:** Build-time `VITE_EXCALIDRAW_SYNC_HOST=exosystems.net`, `VITE_EXCALIDRAW_RELAY_URL`, `VITE_EXCALIDRAW_WASM_DID_PEER`, `VITE_EXCALIDRAW_PINNER_DID_PEER`, and `VITE_EXCALIDRAW_WILLOW_NAMESPACE` declared in `.env.exosystems.example` (kept out of AI Studio's `.env.example` prompt), with zero private keys stored in Git or browser assets.
6. **`wasm32-unknown-unknown` Sync Primitives:** `crates/excalidraw-sync` must avoid `std::thread::spawn`/blocking OS locks in WASM builds (`wasm_sync` / async channel primitives) and pair Iroh transport with browser `IndexedDB`/`OPFS` durable local Willow storage.

### Consequences

* Good, because the very first Rust WASM ticket (`crates/excalidraw-sync` + `crates/excalidraw-app`) can immediately connect over HTTPS/WSS to `exosystems.net`, reconcile board and shared store entries via Willow25, and survive container wipes and tab closes.
* Good, because every browser client generates its own persisted Ed25519 `did:peer` / `SubspaceId`, eliminating storage write conflicts while Loro converges scene edits cleanly.
* Neutral, because live `did:peer` keys for production `exosystems.net` remain injected via CI/environment variables (`VITE_EXCALIDRAW_*`) rather than committing secrets.

### Confirmation

* Unit and protocol tests in `crates/excalidraw-sync` validate `did:peer:2`/`4` resolution, Meadowcap capability checks, and Willow25 3D range reconciliation; GitHub Actions Playwright smoke tests verify `wasm32` bootstrap initialization against configured `exosystems.net` endpoints cleanly offline/mocked and online.
