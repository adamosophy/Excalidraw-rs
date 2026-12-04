# Excalidraw-rs

A ground-up, idiomatic Rust re-engineering of the [Excalidraw](https://github.com/excalidraw/excalidraw) virtual hand-drawn whiteboard, built for the browser with **Leptos (CSR / WebAssembly)** and deployed as a static web application on **GitHub Pages**.

> **Live deployment target:** `https://adamosophy.github.io/Excalidraw-rs/`  
> **Architecture & Decisions:** [`PRD.md`](PRD.md) · [`MISSION.md`](MISSION.md) · [`engineering.md`](engineering.md) · [`docs/adr/`](docs/adr/README.md)  
> **Factory & Archon Operator Guide:** [`docs/guide/user-guide.md`](docs/guide/user-guide.md)

---

## Why Re-engineer in Rust?

**Excalidraw-rs** is not a line-by-line TypeScript syntax translation and does not wrap upstream JavaScript/React (`@excalidraw/excalidraw` or `roughjs`). Instead, the domain model, geometry, procedural hand-drawn rendering, editing state machine, peer-to-peer collaboration, and operational knowledge memory are designed around Rust's type system and ownership semantics:

- **Compile-time coordinate safety:** Phantom-typed coordinate spaces (`SceneSpace`, `ViewportSpace`, `LocalSpace`) prevent mixing screen pixels with infinite-canvas scene units.
- **Pure-Rust core crates:** Geometry, scene state, deterministic Rough vector generation, and interaction commands compile and pass tests natively (`cargo test --workspace`) with zero DOM/JS coupling.
- **Deterministic procedural rendering:** Seeded per-element PRNGs drive multi-pass hand-drawn wobble strokes and hachure/cross-hatch/zigzag/dot fills consistently across Canvas2D and SVG export.
- **Serverless P2P collaboration & community pinners:** **Loro** CRDT + **Willow25/Meadowcap** + **Iroh** bring multi-user live drawing, capability-composed UI, and persistent archival via always-on `iroh-willow` pinners—bootstrapped by **`exosystems.net`** alongside self-hostable `excalidraw-pinner` nodes—identified via W3C `did:peer` (`numalgo 2`/`4`) cryptographic identities without centralized SaaS accounts.
- **Collaborative operational memory:** Embedded **LadybugDB** (WebAssembly worker in browser + native `lbug` on pinners) powers contextual drawing proposals and effortless orientation for late-arriving collaborators.
- **Lossless interoperability:** Full `.excalidraw` v2 JSON and `.excalidrawlib` shape library compatibility, alongside SVG and PNG export.

---

## How Decentralized Live Drawing Works

![P2P WASM & exosystems.net Always-On Willow25 Sync Constellation](docs/guide/images/willow-exosystems-sync.svg)

![Excalidraw-rs Decentralized Live Drawing Architecture](docs/guide/images/excalidraw-rs-decentralized-architecture.svg)

---

## Workspace Architecture

```text
Cargo.toml (workspace)
Trunk.toml
index.html
docs/
  adr/                 # MADR 4.0.0 architectural decision records
crates/
  excalidraw-math/     # Phantom-typed geometry, transforms, curves, elbow routing, R-tree spatial index
  excalidraw-model/    # Strong IDs, ElementKind variants, fractional z-order, .excalidraw v2 serde schema
  excalidraw-rough/    # Deterministic pure-Rust hand-drawn stroke & fill generator
  excalidraw-engine/   # Enum/typestate interaction FSM, snapping/guides, groups/frames, delta history
  excalidraw-sync/     # Loro CRDT & EphemeralStore, Willow25 namespaces/Meadowcap, Iroh peer transport
  excalidraw-memory/   # LadybugDB collaborative knowledge graph, context proposals, latecomer orientation
  excalidraw-pinner/   # Native iroh-willow pinner/archiver daemon with embedded native lbug indexing
  excalidraw-render/   # SceneRenderer trait, Canvas2D WASM backend, pure-Rust SVG emitter
  excalidraw-io/       # .excalidraw / .excalidrawlib IO, SVG/PNG export, clipboard, IndexedDB/OPFS persistence
  excalidraw-app/      # Leptos CSR reactive UI, capability-composed panels, contextual guidance, themes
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

This repository is orchestrated with **Mission Control**, **[Archon](https://github.com/coleam00/Archon)** (created by **[Cole Medin](https://github.com/coleam00)**), **OpenCode v2**, **LadybugDB**, **Julia-1-ONNX**, and **Codebase Memory MCP**:

![Auto-Upgrading Software Factory Protected Strata](docs/guide/images/factory-auto-upgrade.svg)

![Excalidraw-rs Software Factory Pipeline](docs/guide/images/software-factory-pipeline.svg)

- `MISSION.md` & `PRD.md` — product scope, non-goals, and architectural invariants
- `engineering.md` & `factory/WORKFLOW_POLICY.md` — Rust/Leptos conventions and SDLC gate rules
- `.env.example` — public `exosystems.net` Iroh/Willow25 bootstrap variables (`VITE_EXCALIDRAW_*`) alongside operator credentials
- `harness/` — thin `gh`-based GitHub Actions verification gate (`ci.py` / `gha_gate.py`) and loopback WASM test server (`serve_wasm.py`) for black-box Playwright checks
- `.factory/holdout/` — fenced holdout acceptance scenarios

---

## Attribution & License

- **[Archon](https://github.com/coleam00/Archon)** — created by **Cole Medin** ([@coleam00](https://github.com/coleam00)), powering the autonomous AI workflow orchestration behind this project's software factory.
- Inspired by [Excalidraw](https://github.com/excalidraw/excalidraw) (MIT) and [Rough.js](https://github.com/rough-stuff/rough) (MIT), re-engineered from scratch in Rust + Leptos.
