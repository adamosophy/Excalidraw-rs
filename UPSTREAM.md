# Upstream Synchronization Contract (`excalidraw/excalidraw` -> `Excalidraw-rs`)

**Upstream Reference Repository:** `https://github.com/excalidraw/excalidraw` (`master`)
**Watermark File (updatable by synced PRs):** [`docs/upstream-baseline.json`](docs/upstream-baseline.json)
**Automated Watcher:** [`.github/workflows/upstream-watch.yml`](.github/workflows/upstream-watch.yml) + [`harness/upstream_sync.py`](harness/upstream_sync.py)

---

## Philosophy: Re-Engineered Behavior Parity, Never Translation
1. **Upstream is specification, not implementation.** Study `excalidraw/excalidraw` source code and `dev-docs/docs/` (available locally when mounted at `/root/excalidraw-upstream` or via GitHub) to extract mathematical formulas, pointer/keyboard interaction semantics, `.excalidraw` v2 / `.excalidrawlib` schemas, and UX behaviors.
2. **Design idiomatically in Rust + Leptos.** Translate upstream concepts into phantom-typed coordinate spaces, algebraic `ElementKind` enums, deterministic seeded `excalidraw-rough` generators, transactional `HistoryLog` deltas, and fine-grained Leptos CSR signals. Never introduce JavaScript/React shims or wrap upstream npm packages.
3. **Strict Scope Filter (`MISSION.md`).** Sync behavioral, geometric, schema, and collaborative UX improvements (`UserList`, `FollowMode`, cursor/laser presence, `reconcile` semantics) while translating replication onto our serverless P2P stack (`Loro` + `Willow25` + `Iroh` + `LadybugDB`). Automatically skip/close upstream commits restricted to:
   - Centralized Firebase / Socket.io backend plumbing
   - User authentication, SaaS billing/Excalidraw+, or proprietary cloud storage backends
   - AI diagram generators / LLM prompt assistants
   - Localization crowdin JSON churn without behavior changes

---

## Subsystem Parity Matrix

| Upstream (`excalidraw/excalidraw`) | Target Rust Crate(s) | Architectural Responsibility |
|---|---|---|
| `packages/math` | `crates/excalidraw-math` | Phantom-typed 2D geometry (`SceneSpace`, `ViewportSpace`, `LocalSpace`), curves, hit geometry, R-tree spatial index |
| `packages/fractional-indexing` | `crates/excalidraw-model` | Strongly-typed `FractionalIndex` z-ordering |
| `packages/element` | `crates/excalidraw-model`, `crates/excalidraw-rough`, `crates/excalidraw-engine` | `Element` / `ElementKind` algebraic types, procedural hand-drawn stroke/fill generators, arrow/elbow bindings, snap/drag/resize FSM |
| `packages/laser-pointer` | `crates/excalidraw-engine`, `crates/excalidraw-render` | Time-decaying laser trail state & vector ribbon renderer |
| `packages/common`, `packages/utils` | `crates/excalidraw-model`, `crates/excalidraw-io` | Color utilities, clipboard helpers, `.excalidraw` v2 / `.excalidrawlib` / SVG / PNG (`tEXt` chunk) codecs, `IndexedDB` persistence |
| `excalidraw-app/collab/`, `packages/excalidraw/data/reconcile.ts` | `crates/excalidraw-sync`, `crates/excalidraw-memory`, `crates/excalidraw-pinner` | Reference UX/presence behavior translated onto Loro CRDT, Willow25/Meadowcap, Iroh P2P, community pinners, and LadybugDB operational memory |
| `packages/excalidraw`, `excalidraw-app` | `crates/excalidraw-render`, `crates/excalidraw-io`, `crates/excalidraw-app` | HiDPI Canvas2D + SVG renderers, capability-composed Leptos CSR workspace UI, toolbar, inspector, library drawer, shortcuts, themes |
| `dev-docs/docs` | `PRD.md`, `docs/adr/`, `harness/END-TO-END.md` | Behavioral specifications & schema compatibility contracts |

---

## Keeping in Step Automatically
1. **Daily / On-Demand Check:** `.github/workflows/upstream-watch.yml` runs `python harness/upstream_sync.py`, comparing `docs/upstream-baseline.json` (`tracked_sha`) against `excalidraw/excalidraw@master`.
2. **Issue Synthesis:** When relevant upstream paths change and no matching `<!-- upstream-sync-head: <sha> -->` issue already exists, the watcher opens a structured `upstream-sync` GitHub issue mapping the upstream commits to target Rust crates and `MISSION.md` constraints.
3. **Watermark Advancement:** Any PR resolving an `upstream-sync` issue updates `docs/upstream-baseline.json` to the reconciled upstream commit SHA so the next check resumes cleanly from that commit.
