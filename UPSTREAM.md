# Upstream Synchronization Contract (`excalidraw/excalidraw` -> `Excalidraw-rs`)

**Upstream Reference Repository:** `https://github.com/excalidraw/excalidraw` (`master`)
**Watermark File (updatable by synced PRs):** [`docs/upstream-baseline.json`](docs/upstream-baseline.json)
**Automated Watcher:** [`.github/workflows/upstream-watch.yml`](.github/workflows/upstream-watch.yml) + [`harness/upstream_sync.py`](harness/upstream_sync.py)

---

## Philosophy: Re-Engineered Behavior Parity, Never Translation
1. **Upstream is specification, not implementation.** Study `excalidraw/excalidraw` source code and `dev-docs/docs/` (available locally when mounted at `/root/excalidraw-upstream` or via GitHub) to extract mathematical formulas, pointer/keyboard interaction semantics, `.excalidraw` v2 / `.excalidrawlib` schemas, and UX behaviors.
2. **Design idiomatically in Rust + Leptos.** Translate upstream concepts into phantom-typed coordinate spaces, algebraic `ElementKind` enums, deterministic seeded `excalidraw-rough` generators, transactional `HistoryLog` deltas, and fine-grained Leptos CSR signals. Never introduce JavaScript/React shims or wrap upstream npm packages.
3. **Strict Scope Filter (`MISSION.md`).** Only sync changes that fit our local-first client-side architecture. Automatically skip/close upstream commits restricted to:
   - Real-time multiplayer collaboration (`excalidraw-app/collab/`, WebSocket/Firebase sync)
   - User authentication, SaaS billing/Excalidraw+, or cloud storage backends
   - AI diagram generators / LLM assistants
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
| `packages/excalidraw`, `excalidraw-app` | `crates/excalidraw-render`, `crates/excalidraw-io`, `crates/excalidraw-app` | HiDPI Canvas2D + SVG renderers, Leptos CSR workspace UI, floating toolbar, inspector, library drawer, shortcuts, themes |
| `dev-docs/docs` | `PRD.md`, `harness/END-TO-END.md`, holdouts | Behavioral specifications & schema compatibility contracts |

---

## Keeping in Step Automatically
1. **Daily / On-Demand Check:** `.github/workflows/upstream-watch.yml` runs `python harness/upstream_sync.py`, comparing `docs/upstream-baseline.json` (`tracked_sha`) against `excalidraw/excalidraw@master`.
2. **Issue Synthesis:** When relevant upstream paths change and no matching `<!-- upstream-sync-head: <sha> -->` issue already exists, the watcher opens a structured `upstream-sync` GitHub issue mapping the upstream commits to target Rust crates and `MISSION.md` constraints.
3. **Watermark Advancement:** Any PR resolving an `upstream-sync` issue updates `docs/upstream-baseline.json` to the reconciled upstream commit SHA so the next check resumes cleanly from that commit.
