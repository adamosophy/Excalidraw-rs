# Excalidraw-rs

A ground-up, idiomatic Rust re-engineering of the [Excalidraw](https://github.com/excalidraw/excalidraw) virtual hand-drawn whiteboard, built for the browser with **Leptos (CSR / WebAssembly)** and deployed as a static web application on **GitHub Pages**.

> **Live deployment target:** `https://adamosophy.github.io/Excalidraw-rs/`  
> **Architecture & Spec:** [`PRD.md`](PRD.md) · [`MISSION.md`](MISSION.md) · [`engineering.md`](engineering.md)

---

## Why Re-engineer in Rust?

**Excalidraw-rs** is not a line-by-line TypeScript syntax translation and does not wrap upstream JavaScript/React (`@excalidraw/excalidraw` or `roughjs`). Instead, the domain model, geometry, procedural hand-drawn rendering, editing state machine, and persistence layers are designed around Rust's type system and ownership semantics:

- **Compile-time coordinate safety:** Phantom-typed coordinate spaces (`SceneSpace`, `ViewportSpace`, `LocalSpace`) prevent mixing screen pixels with infinite-canvas scene units.
- **Pure-Rust core crates:** Geometry, scene state, deterministic Rough vector generation, and interaction commands compile and pass tests natively (`cargo test --workspace`) with zero DOM/JS coupling.
- **Deterministic procedural rendering:** Seeded per-element PRNGs drive multi-pass hand-drawn wobble strokes and hachure/cross-hatch/zigzag/dot fills consistently across Canvas2D and SVG export.
- **Event-sourced delta history:** Reversible command deltas provide atomic multi-element mutations and predictable Undo/Redo without shared mutable aliasing.
- **Lossless interoperability:** Full `.excalidraw` v2 JSON and `.excalidrawlib` shape library compatibility, alongside SVG and PNG export.

---

## Workspace Architecture

```text
Cargo.toml (workspace)
Trunk.toml
index.html
crates/
  excalidraw-math/     # Phantom-typed geometry, transforms, curves, elbow routing, R-tree spatial index
  excalidraw-model/    # Strong IDs, ElementKind variants, fractional z-order, .excalidraw v2 serde schema
  excalidraw-rough/    # Deterministic pure-Rust hand-drawn stroke & fill generator
  excalidraw-engine/   # Enum/typestate interaction FSM, snapping/guides, groups/frames, delta history
  excalidraw-render/   # SceneRenderer trait, Canvas2D WASM backend, pure-Rust SVG emitter
  excalidraw-io/       # .excalidraw / .excalidrawlib IO, SVG/PNG export, clipboard, IndexedDB persistence
  excalidraw-app/      # Leptos CSR reactive UI, toolbars, properties inspector, library drawer, themes
tests/
  playwright/          # Browser E2E suite against the compiled Trunk WASM bundle
```

---

## Build, Test & Deployment

All Rust compilation, linting, unit/property testing, Trunk WASM bundling, and headless Chromium Playwright E2E checks run via **GitHub Actions**:

- **CI Pipeline (`.github/workflows/ci.yml`):**
  1. `cargo fmt --all -- --check`
  2. `cargo clippy --workspace --all-targets -- -D warnings`
  3. `cargo test --workspace`
  4. `trunk build --release` (`wasm32-unknown-unknown`)
  5. Playwright Chromium E2E tests against `dist/`
- **GitHub Pages (`.github/workflows/pages.yml`):**
  - Builds the release WASM bundle with `--public-url "/Excalidraw-rs/"` on `main` and publishes automatically to GitHub Pages.

### Local Rust Toolchain (Optional Outside Factory Container)
If developing locally on a machine with Rust + Trunk installed:

```bash
rustup target add wasm32-unknown-unknown
cargo test --workspace
trunk serve
```

---

## AI Software Factory Setup

This repository is orchestrated with the [Archon AI Software Factory](https://github.com/coleam00/ai-software-factory):
- `MISSION.md` & `PRD.md` — product scope, non-goals, and architectural invariants
- `engineering.md` & `factory/WORKFLOW_POLICY.md` — Rust/Leptos conventions and SDLC gate rules
- `harness/` — thin `gh`-based GitHub Actions verification gate (`ci.py` / `gha_gate.py`) and loopback WASM test server (`serve_wasm.py`) for black-box Playwright checks
- `.factory/holdout/` — fenced holdout acceptance scenarios

---

## Attribution & License

Inspired by [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT) and [Rough.js](https://github.com/rough-stuff/rough) (MIT), re-engineered from scratch in Rust + Leptos.
