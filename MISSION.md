# Mission

**Derived from:** PRD.md
**Last reconciled with it:** 2026-11-28

## What Excalidraw-rs is
Excalidraw-rs is a full, ground-up Rust re-engineering of the Excalidraw virtual hand-drawn whiteboard, built on **Leptos (CSR / `wasm32-unknown-unknown`)** and deployed as a static WebAssembly application to **GitHub Pages**. Every geometric, procedural drawing, scene management, undo/redo, and file-format subsystem is designed idiomatically in Rust from first principles rather than ported syntactically from JavaScript.

The application runs entirely client-side in the browser with local persistence (`IndexedDB` / `localStorage`) and file import/export (`.excalidraw`, `.excalidrawlib`, SVG, PNG). All Rust compilation, unit/property testing, Trunk WASM bundling, and headless Chromium Playwright verification execute in **GitHub Actions**.

## Who it is for
- Engineers, architects, designers, and technical writers creating hand-drawn diagrams, flowcharts, wireframes, and sketches in the browser with local-first privacy and `.excalidraw` file interoperability.

Excalidraw-rs is not a React/JavaScript wrapper around upstream `@excalidraw/excalidraw`, and it is not a hosted SaaS collaboration backend.

## Core capabilities (in scope)
**Idiomatic Rust Geometry, Rough Engine & Scene Model**
- Phantom-typed coordinate spaces (`SceneSpace`, `ViewportSpace`, `LocalSpace`), R-tree spatial indexing, fractional z-order, algebraic `ElementKind` variants, and pure-Rust deterministic Rough procedural hand-drawn stroke/fill generation.

**Complete Interactive Whiteboard & Leptos Workspace**
- Infinite pan/zoom canvas with grid and HiDPI rendering; Rectangle, Diamond, Ellipse, Arrow (straight/curved/elbow with bindings & arrowheads), Line, Freedraw (pressure-sensitive smoothing), Text (standalone and container-bound), Image, Frame, Eraser, Lasso, Hand, and Laser Pointer tools.
- Multi-element selection, 8-handle resize, rotation, smart alignment & spacing snap guides, grouping/ungrouping, z-order layering, copy/paste/duplicate, style clipboard, and event-sourced multi-step Undo/Redo.
- Full workspace UI: floating toolbar with tool lock, context-sensitive Properties Inspector, Zoom & Undo/Redo controls, Shape Library drawer, Find-on-Canvas, Context Menu, Keyboard Shortcuts modal, Light/Dark theme, Zen mode, and View-only mode.

**Interoperability & Local Persistence**
- Lossless `.excalidraw` v2 JSON and `.excalidrawlib` import/export, SVG & PNG export (with optional embedded scene metadata), clipboard PNG/SVG/JSON support, and automatic `IndexedDB` / `localStorage` persistence.

## Out of scope -- the factory must never build this
**Backend Services & Accounts**
- Real-time multiplayer collaboration servers, WebSocket/WebRTC rooms, presence cursors, or backend sync endpoints.
- User authentication, user accounts, cloud document storage, or server-side databases.
- Server-side rendering (SSR) or Rust backend binaries (the shipped artifact is strictly static CSR WASM for GitHub Pages).

**JS/AI & Platform Drift**
- Wrapping, bundling, or delegating rendering/scene/interaction logic to upstream JavaScript/React `@excalidraw/excalidraw` or `roughjs` npm packages.
- Built-in AI diagram generators, text-to-diagram LLM prompts, or chatbot/assistant sidebars.
- Native desktop (Tauri/egui) or mobile (iOS/Android) shells outside the Leptos browser WASM app.
- Proprietary binary document formats that replace `.excalidraw` JSON v2 interoperability.

## Hard invariants -- not tunable by any issue
1. **Pure-Rust core separation.** Domain crates (`excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, `excalidraw-engine`) must never depend on `web-sys`, `wasm-bindgen`, or `leptos`, and must pass `cargo test --workspace` natively.
2. **No JavaScript Excalidraw or RoughJS runtime delegation.** All procedural rough strokes/fills, hit-testing, routing, undo/redo, and scene mutations must execute in Rust.
3. **Zero local Rust compilation in container CI.** `harness/ci.py` dispatches and verifies GitHub Actions runs via `gh`; Rust compilation, clippy, cargo tests, and Trunk builds live in GitHub Actions.
4. **The factory cannot modify governance files.** `MISSION.md`, `PRD.md`, `FACTORY.md`, `FACTORY_RULES.md`, `engineering.md`, and `.github/workflows/**` are human-owned constitution and CI files; PRs touching them are automatically rejected.
5. **The factory cannot modify its own judge.** `harness/` and `.factory/holdout/` define acceptance truth. Adding assertions requires owner approval; loosening or removing checks is never allowed.

## Allowed evolutions
- Internal crate refactoring, trait decomposition, rendering performance optimizations (dirty-rect / path caching / spatial index tuning), and UI styling refinements that preserve `.excalidraw` compatibility and Leptos CSR architecture.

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
- 2026-11-28 **Framework & hosting target** Use Leptos (CSR / `wasm32-unknown-unknown`) built with Trunk for static hosting on GitHub Pages.
- 2026-11-28 **Testing & CI boundary** Run all Rust/WASM compilation, unit tests, and Playwright E2E in GitHub Actions; keep `harness/ci.py` in the container as a thin `gh` dispatcher/watcher with zero local Rust compilation.
- 2026-11-28 **Scope parity** Build a complete, full-featured, idiomatic Rust re-engineering of Excalidraw rather than a reduced subset.

## What the factory does NOT own -- permanently human
- Visual craft & hand-drawn aesthetic feel (stroke wobble balance, spacing, toolbar ergonomics)
- Final GitHub Pages live deployment & visual sign-off
- Product direction changes to `MISSION.md` or `PRD.md`
