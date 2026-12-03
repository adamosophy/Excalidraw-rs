# Mission

**Derived from:** PRD.md and `docs/adr/`
**Last reconciled with them:** 2026-12-03

## What Excalidraw-rs is
Excalidraw-rs is a full, ground-up Rust re-engineering of the Excalidraw virtual hand-drawn whiteboard, built on **Leptos (CSR / `wasm32-unknown-unknown`)** and deployed as a static WebAssembly application to **GitHub Pages**, paired with serverless peer-to-peer live collaboration (**Loro** CRDT, **Willow25/Meadowcap**, **Iroh**), native community pinner/archiver daemons (`excalidraw-pinner`), and an embedded **LadybugDB** collaborative operational memory.

Every geometric, procedural drawing, scene management, undo/redo, file-format, peer-sync, and operational-memory subsystem is designed idiomatically in Rust from first principles rather than ported syntactically from JavaScript.

## Who it is for
- Engineers, architects, designers, and teams diagramming complex ideas together in the browser with local-first privacy, lossless `.excalidraw` file interoperability, and serverless peer-to-peer collaboration.

Excalidraw-rs is not a React/JavaScript wrapper around `@excalidraw/excalidraw`, and it does not depend on a centralized proprietary SaaS collaboration backend.

## Core capabilities (in scope)
**Idiomatic Rust Geometry, Rough Engine & Scene Model**
- Phantom-typed coordinate spaces (`SceneSpace`, `ViewportSpace`, `LocalSpace`), R-tree spatial indexing, fractional z-order, algebraic `ElementKind` variants, and pure-Rust deterministic Rough procedural hand-drawn stroke/fill generation.

**Complete Interactive Whiteboard & Leptos Workspace**
- Infinite pan/zoom canvas with grid and HiDPI rendering; Rectangle, Diamond, Ellipse, Arrow (straight/curved/elbow with bindings & arrowheads), Line, Freedraw (pressure-sensitive smoothing), Text (standalone and container-bound), Image, Frame, Eraser, Lasso, Hand, and Laser Pointer tools.
- Multi-element selection, 8-handle resize, rotation, smart alignment & spacing snap guides, grouping/ungrouping, z-order layering, copy/paste/duplicate, style clipboard, and event-sourced multi-step Undo/Redo.
- Full workspace UI: floating toolbar with tool lock, context-sensitive Properties Inspector, Zoom & Undo/Redo controls, Shape Library drawer, Find-on-Canvas, Context Menu, Keyboard Shortcuts modal, Light/Dark theme, Zen mode, and View-only mode.

**Serverless P2P Social Collaboration & Community Pinners**
- Multi-user live scene convergence (`LoroDoc`: `LoroMap`, `LoroTree`, `LoroText`, local-origin undo filtering) and 60fps ephemeral awareness (`EphemeralStore`: live cursors, laser trails, active selections, follow-mode viewport bounds).
- Capability-based decentralized permissions and subspace sync (`willow25` + Meadowcap) over `iroh` browser WASM transport (WebSocket relay fallback + `iroh-webrtc-transport` direct DataChannels) identified by W3C `did:peer` (`numalgo 2`/`4`) credentials—bootstrapped against the facilitated always-on **`exosystems.net`** `iroh`/`willow25` sync host so shared boards, libraries, comments, and operational memory persist cleanly from the first WASM build.
- Distinct native `iroh-willow` daemon peers (`crates/excalidraw-pinner`, deployed on `exosystems.net` and self-hostable anywhere) acting as community pinners and archivers for persistent board availability and asynchronous catch-up.

**Collaborative Operational Knowledge Graph (LadybugDB)**
- Embedded **LadybugDB** (MIT license: `@ladybugdb/wasm-core` Web Worker with browser persistence in `excalidraw-app` + native `lbug` crate in `excalidraw-pinner`), updated deterministically from synced peer drawing and interaction events.
- Step-by-step contextual proposals surfaced naturally while drawing, plus automatic context orientation for late-arriving collaborators without forcing manual log reading or interrupting active peers.

**Interoperability & Local Persistence**
- Lossless `.excalidraw` v2 JSON and `.excalidrawlib` import/export, SVG & PNG export (with optional embedded scene metadata), clipboard PNG/SVG/JSON support, and automatic `IndexedDB` / `localStorage` persistence.

## Out of scope -- the factory must never build this
**Centralized SaaS Gatekeeping & Proprietary Backends**
- Centralized corporate SaaS collaboration servers, Firebase/Socket.io SaaS clones, mandatory cloud accounts, or Excalidraw+ billing/paywalls.
- Server-side rendering (SSR) of the main web UI (the shipped web app remains static CSR WebAssembly on GitHub Pages; only `crates/excalidraw-pinner` ships as a native peer archival daemon).

**JS/AI & Platform Drift**
- Wrapping, bundling, or delegating rendering/scene/interaction logic to JavaScript/React `@excalidraw/excalidraw` or `roughjs` npm packages.
- Unrelated generic AI chatbots or cloud-hosted LLM diagram-generation sidebars unrelated to the board's live LadybugDB operational memory.
- Native desktop/mobile GUI shells (Tauri/egui/iOS/Android) outside the Leptos browser WebAssembly app.
- Proprietary binary document formats that replace `.excalidraw` JSON v2 interoperability.

## Hard invariants -- not tunable by any issue
1. **Pure-Rust core separation.** Domain crates (`excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, `excalidraw-engine`) must never depend on `web-sys`, `wasm-bindgen`, or `leptos`, and must pass `cargo test --workspace` natively.
2. **No JavaScript Excalidraw or RoughJS runtime delegation.** All procedural rough strokes/fills, hit-testing, routing, undo/redo, and scene mutations must execute in Rust.
3. **Zero local Rust compilation in container CI.** `harness/ci.py` dispatches and verifies GitHub Actions runs via `gh`; Rust compilation, clippy, cargo tests, and Trunk builds live in GitHub Actions.
4. **The factory cannot modify governance files.** `MISSION.md`, `PRD.md`, `FACTORY.md`, `FACTORY_RULES.md`, `engineering.md`, and `.github/workflows/**` are human-owned constitution and CI files; PRs touching them are automatically rejected.
5. **The factory cannot modify its own judge.** `harness/` and `.factory/holdout/` define acceptance truth. Adding assertions requires owner approval; loosening or removing checks is never allowed.

## Allowed evolutions
- Internal crate refactoring, trait decomposition, rendering performance optimizations (dirty-rect / path caching / spatial index tuning), P2P transport/sync refinements, operational memory scoring improvements, and UI styling refinements that preserve `.excalidraw` compatibility and Leptos CSR architecture.

## Definition of done
Every change the factory ships clears all three gates:
**Gate 1 -- GitHub Actions static, unit, WASM build, and Playwright checks pass.**
- `python harness/ci.py` verifies a green GitHub Actions run (`ci.yml`) on the exact PR head commit (`cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `trunk build --release`, and Playwright E2E).
**Gate 2 -- Idiomatic Rust & UX quality bar.**
- Zero `unwrap()`/`expect()` panics in interactive WASM execution, no console errors, and every interactive tool works smoothly via mouse, keyboard, and toolbar without documentation.
**Gate 3 -- End-to-end user journeys pass in the real WASM UI.**
- Verified against the GHA-built `dist-wasm` bundle served over loopback in `harness/END-TO-END.md` and `.factory/holdout/HOLDOUT.md`.

## Open questions -- decisions nobody has made yet
- **Q1** Should the default hand-drawn font ship as an embedded WOFF2 (e.g., Excalifont / Virgil-compatible open font) inside `assets/` for offline/GitHub Pages parity? (Factory may propose an open-licensed WOFF2 font and verify in Playwright; hold merge for human sign-off if licensing is ambiguous.)
- **Q2** Should SVG/PNG export with embedded scene metadata use standard `tEXt` PNG chunks (`application/vnd.excalidraw+json`) matching upstream Excalidraw? (Factory may implement upstream-compatible chunk format.)

## Decisions
- 2026-11-28 **Framework & hosting target** Use Leptos (CSR / `wasm32-unknown-unknown`) built with Trunk for static hosting on GitHub Pages (`docs/adr/002-rust-leptos.md`).
- 2026-11-28 **Testing & CI boundary** Run all Rust/WASM compilation, unit tests, and Playwright E2E in GitHub Actions; keep `harness/ci.py` in the container as a thin `gh` dispatcher/watcher with zero local Rust compilation (`docs/adr/002-rust-leptos.md`).
- 2026-11-28 **Scope parity** Build a complete, full-featured, idiomatic Rust re-engineering of Excalidraw rather than a reduced subset.
- 2026-11-29 **Architecture Decision Records** Adopt MADR 4.0.0 under `docs/adr/` (`docs/adr/001-madr.md`).
- 2026-11-29 **P2P social collaboration & native pinners** Use Loro CRDT + Willow25/Meadowcap + Iroh WASM (relay + WebRTC custom transport) plus distinct native `iroh-willow` community pinner/archiver daemons (`docs/adr/003-p2p-collab.md`).
- 2026-12-03 **Always-on `exosystems.net` bootstrap sync & `did:peer`** Facilitate an always-on `iroh`/`willow25` sync instance on `exosystems.net` with provisioned `did:peer` (`numalgo 2`/`4`) identities, HTTPS/WSS relay ingress, and Meadowcap `NamespaceId` bootstrap parameters (`VITE_EXCALIDRAW_*`) as the first order of WASM sync work (`docs/adr/003-p2p-collab/002-willow-iroh.md`).
- 2026-11-29 **Collaborative operational memory** Embed LadybugDB (MIT: `@ladybugdb/wasm-core` single-threaded Web Worker in browser + `lbug` crate in native pinners) for live in-context drawing proposals and natural latecomer orientation (`docs/adr/004-collab-memory.md`).

## What the factory does NOT own -- permanently human
- Visual craft & hand-drawn aesthetic feel (stroke wobble balance, spacing, toolbar ergonomics)
- Final GitHub Pages live deployment & visual sign-off
- Product direction changes to `MISSION.md`, `PRD.md`, or `docs/adr/` decisions
