# Engineering Conventions — Excalidraw-rs

## Architecture & Rust Standards
- **Workspace crates:** Keep domain logic strictly separated from browser bindings and native daemons:
  - `excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, `excalidraw-engine` must have **zero** dependencies on `wasm-bindgen`, `web-sys`, `js-sys`, or `leptos`, and must pass `cargo test --workspace` on Linux x86_64.
  - `excalidraw-sync` and `excalidraw-memory` keep core CRDT/Willow25/`did:peer`/Meadowcap protocol traits, graph extraction, query builders, proposal scoring, and latecomer orientation logic pure-Rust and natively testable, isolating browser WebWorker (`@ladybugdb/wasm-core`), IndexedDB/OPFS stores, and HTTPS/WSS + WebRTC relay adapters (targeting the always-on `exosystems.net` instance via `VITE_EXCALIDRAW_*`) behind `wasm32` feature gates with `wasm32`-safe synchronization (never calling `std::thread::spawn` on `wasm32`, never embedding private server keys in GitHub Pages assets).
  - `excalidraw-pinner` runs natively (`iroh-willow` daemon + native `lbug` crate, hosting `exosystems.net` and community nodes) and is tested in `cargo test --workspace`; `excalidraw-app` remains strictly static Leptos CSR WASM.
  - `excalidraw-render`, `excalidraw-io`, and `excalidraw-app` implement browser traits over `web-sys` / Canvas2D / `IndexedDB` / `OPFS` / **Leptos CSR**.
- **Type safety:** Use phantom-typed coordinate spaces (`Point2D<SceneSpace>` vs `Point2D<ViewportSpace>`), newtype IDs (`ElementId`, `GroupId`, `FrameId`, `FileId`), and exhaustive enum matching.
- **No panics in WASM:** Never call `.unwrap()` or `.expect()` in production crate paths (`#![deny(clippy::unwrap_used)]` or explicit `Result`/graceful fallback). Every user interaction path must be panic-free.
- **Pure-Rust rendering & geometry:** Never shell out to JS Excalidraw or RoughJS libraries.
- **Determinism:** Procedural rough drawing must be deterministically seeded by `Element.seed`.

## Build, CI & GitHub Pages
- **GitHub Actions is the sole Rust/WASM compiler and test runner.** Do not attempt to install or compile with `cargo`/`rustc`/`trunk` inside the local factory container if not present; push commits to your branch and use `python harness/ci.py` (which watches/validates `.github/workflows/ci.yml` via `gh`).
- **CI gates (`.github/workflows/ci.yml`):**
  1. `cargo fmt --all -- --check`
  2. `cargo clippy --workspace --all-targets -- -D warnings`
  3. `cargo test --workspace`
  4. `trunk build --release` (targeting `wasm32-unknown-unknown`)
  5. Playwright Chromium E2E tests against `dist/`
- **GitHub Pages:** `Trunk.toml` and `index.html` must work cleanly under both root (`/`) and repository subpath (`/<repo>/`) via `--public-url`.

## Upstream Reference & Parity Synchronization
- **Specification reference:** Upstream `excalidraw/excalidraw` source (`packages/` and `dev-docs/docs/`, hydrated into `$FACTORY_CACHE_DIR/excalidraw-upstream` when running full factory hydration) serves strictly as behavioral, mathematical, and `.excalidraw` v2/v1 schema reference.
- **No syntax porting or JS wrapping:** Study upstream intent, then design idiomatic Rust crates/Leptos modules under `UPSTREAM.md` and `MISSION.md`.
- **Watermark advancement:** PRs resolving `upstream-sync` issues must update `docs/upstream-baseline.json` to the synced upstream commit SHA.

## Session Continuity
- **DBOS Durable Session Stream:** Record turn history, architectural decisions, open questions, and delegated `opencode-run` executions centrally via `scripts/factory/session_dbos.py` / `ladybug-memory` MCP (`session_record`, `session_context`, `session_sql`). Keep `docs/session.md` frozen as a historical archive (`AGENTS.md` Rule 4 & Rule 26).

## Unbounded Completeness & Justified Safety Limits
- **Zero Unjustified Caps or Arbitrary Cutoffs:** Never inject arbitrary array `.slice(...)` cutoffs, display item limits (`[:4]`, `[:6]`, `[:15]`, `[:60]`, `[:120]`), or impatient retry/timeout limits (`1s` local probes, arbitrary `20`-attempt startup wait caps) into UI lists, DBOS event capture, or service orchestration. Render complete lists cleanly (using scrolling, pagination, or interactive controls) and allow services to report true process state until they actually exit or respond.
- **Explicit Rationale Required for Real Bounds:** Genuine resource, memory, security, or external network safety bounds (such as `SET LOCAL statement_timeout = '3000ms'` for read-only ad-hoc Postgres SQL, `pageSize = 200` server SQL pagination, host systemd `MemoryHigh`/`MemoryMax` cgroup caps on `2 GB` VPS hardware, external HTTP socket timeouts, and rolling retention of old release bundles) must be explicitly documented with clear hardware/safety rationale in the governing ADR and inline code comments.

See [factory workflow policy](factory/WORKFLOW_POLICY.md) and [upstream synchronization contract](UPSTREAM.md) for full rules.


