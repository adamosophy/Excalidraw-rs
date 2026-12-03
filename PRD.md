# Product Requirements Document: Excalidraw-rs

## 1. Vision & Architectural Mandate
**Excalidraw-rs** is a ground-up, idiomatic Rust re-engineering of the complete Excalidraw virtual hand-drawn whiteboard experience, running natively in the browser via **Leptos (CSR / `wasm32-unknown-unknown`)**, built with **Trunk**, tested exclusively in **GitHub Actions**, and hosted on **GitHub Pages**—extended with serverless peer-to-peer live collaboration (**Loro**, **Willow25/Meadowcap**, **Iroh**), native community **pinners/archivers**, and an embedded **LadybugDB** collaborative operational knowledge graph.

This is **not** a literal line-by-line TypeScript syntax translation and **never** wraps upstream Excalidraw JavaScript/React code. The architecture uses Rust's type system, ownership semantics, phantom-typed coordinate spaces, enum-dispatched state machines, and zero-cost abstractions as first principles (see `docs/adr/`).

---

## 2. Idiomatic Rust Workspace Architecture

```text
Cargo.toml (workspace)
Trunk.toml
index.html
crates/
  excalidraw-math/     # Phantom-typed geometry, transforms, curves, elbow routing, R-tree spatial index
  excalidraw-model/    # Strong IDs, ElementKind enum, fractional z-order, AppState, .excalidraw v2 serde schema
  excalidraw-rough/    # Pure-Rust deterministic hand-drawn vector generator (strokes, wobble, hachure/zigzag/dots)
  excalidraw-engine/   # Typestate/enum interaction FSM, snapping/guides, groups/frames, delta History undo/redo
  excalidraw-sync/     # Loro CRDT scene/ephemeral store, Willow25 subspaces & Meadowcap caps, Iroh browser/P2P sync
  excalidraw-memory/   # LadybugDB operational knowledge graph, context extraction, live proposals, latecomer orientation
  excalidraw-pinner/   # Native iroh-willow daemon peer acting as community pinner/archiver + native lbug indexer
  excalidraw-render/   # SceneRenderer trait + Canvas2D WASM renderer + pure-Rust SVG emitter + collaborator overlay
  excalidraw-io/       # .excalidraw / .excalidrawlib JSON, SVG/PNG export (embedded scene metadata), IndexedDB/OPFS
  excalidraw-app/      # Leptos CSR reactive UI, capability-composed panels, contextual memory UI, shortcuts, theme
tests/
  playwright/          # Browser E2E suite exercised against the compiled Trunk WASM bundle in GitHub Actions
```

### Key Rust Design Patterns
1. **Phantom-Typed Coordinate Spaces (`excalidraw-math`)**:
   - `Point2D<Space>`, `Vec2D<Space>`, `Rect<Space>` parameterized by zero-sized marker types `SceneSpace`, `ViewportSpace`, and `LocalSpace` so viewport/scene coordinate bugs fail at compile time.
   - `rstar` R-tree spatial index maintained incrementally over element AABBs for $O(\log n)$ hit-testing, marquee/lasso intersection, and snapping candidates.
2. **Strong Identity & Algebraic Scene Model (`excalidraw-model`)**:
   - Newtype wrappers (`ElementId`, `GroupId`, `FrameId`, `FileId`, `Seed`, `FractionalIndex`).
   - `Element` stores shared geometric/visual envelope + `ElementKind` enum (`Rectangle`, `Diamond`, `Ellipse`, `Arrow`, `Line`, `Freedraw`, `Text`, `Image`, `Frame`, `Embeddable`).
   - Full `.excalidraw` JSON v2 and `.excalidrawlib` schema compatibility via `serde`.
3. **Pure-Rust Deterministic Hand-Drawn Engine (`excalidraw-rough`)**:
   - Deterministic seeded PRNG per element `Seed` (no global mutable random state).
   - Procedural multi-pass wobble strokes, round/sharp corners, dashed/dotted strokes, and `hachure`, `cross-hatch`, `zigzag`, `dots`, `solid` fills emitted as renderer-agnostic `DrawOp` paths.
4. **Command / Delta Event-Sourced History & Interaction FSM (`excalidraw-engine`)**:
   - Explicit enum-driven interaction state machine (`Idle`, `Creating`, `Dragging`, `Resizing`, `Rotating`, `EditingPoints`, `Freedrawing`, `TextEditing`, `Panning`, `LassoSelecting`, `Erasing`, `LaserPointer`).
   - Reversible `SceneDelta` / `HistoryLog` recording inverse patches for atomic multi-element mutations, local-origin Undo/Redo, and transactional drag/resize operations.
5. **Serverless P2P Social Sync & Community Pinners (`excalidraw-sync`, `excalidraw-pinner`)**:
   - `LoroDoc` (`LoroMap`, `LoroTree`, `LoroText`) for sub-element, movable-tree, and character-level CRDT convergence, plus `EphemeralStore` for 60fps cursors, active tools, laser trails, selections, and follow-mode bounds.
   - `willow25` namespaces, per-peer `SubspaceId` streams, path surfaces (`/loro/`, `/files/`, `/libraries/`, `/comments/`, `/memory/`), and **Meadowcap** cryptographic capabilities over `iroh` (browser relay fallback + `iroh-webrtc-transport` direct `RTCDataChannel`).
   - `excalidraw-pinner` compiles as a native `iroh-willow` daemon peer providing always-on pinning, 3D range-based offline reconciliation, and graph archival.
6. **Collaborative Operational Memory (`excalidraw-memory`)**:
   - Pure-Rust domain graph schema, incremental context extraction from synced canvas interactions, Cypher/typed query synthesis, in-context drawing proposals, and latecomer orientation summaries.
   - Backed in the browser by **LadybugDB** (`@ladybugdb/wasm-core` single-threaded Web Worker with persistent browser storage, requiring no `COOP`/`COEP` headers on GitHub Pages) and natively by the `lbug` crate on `excalidraw-pinner` nodes.
7. **Trait-Separated Rendering, IO & Capability-Composed Leptos UI (`excalidraw-render`, `excalidraw-io`, `excalidraw-app`)**:
   - Core crates (`math`, `model`, `rough`, `engine`) compile and run full unit & property tests on native targets (`cargo test --workspace`) with zero DOM dependency.
   - `excalidraw-render` provides HiDPI Canvas2D rendering (including remote collaborator cursors/selections/laser trails) and pure-Rust SVG emission.
   - `excalidraw-app` binds fine-grained Leptos CSR signals to engine state, Meadowcap capabilities (dynamically composing viewer/reviewer/editor/steward panels and live shared shape libraries), contextual proposals, and latecomer orientation cards.

---

## 3. Core Functional Capabilities (Full Excalidraw Parity + Social & Memory Extensions)

1. **Infinite Canvas & Viewport Navigation**: Smooth pan (Hand tool, middle-mouse drag, Space+drag, wheel/trackpad scroll), cursor-centered zoom (pinch/Ctrl+wheel, zoom buttons, zoom-to-fit, zoom-to-selection, reset 100%), optional dot/line grid, and HiDPI sharp rendering.
2. **Shape Primitives & Hand-Drawn Styling**: Rectangle, Diamond, Ellipse with configurable stroke color, background color, fill style (Hachure, Cross-Hatch, Solid, Zigzag, Dots), stroke width (Thin, Bold, Extra Bold), stroke style (Solid, Dashed, Dotted), sloppiness/roughness (Architect, Artist, Cartoonist), corner roundness (Sharp, Round), and opacity.
3. **Selection, Manipulation & Precision Geometry**: Click/Shift-click/marquee/lasso selection, 8-handle resize (aspect-ratio lock with Shift, center-scale with Alt), rotation handle (15-degree snap with Shift), multi-element bounding box transforms, duplicate (`Ctrl/Cmd+D`), copy/paste styles, z-order (`Bring Forward`, `Send Backward`, `Bring to Front`, `Send to Back`), and smart alignment/equal-spacing snap guides.
4. **Arrows, Lines, Point Editing & Bindings**: Straight, curved, and orthogonal elbow arrows; customizable start/end arrowheads (none, arrow, bar, dot, triangle, diamond); draggable midpoint/vertex editing; automatic start/end binding to shapes (preserving connection on move/resize) and automatic bound label text inside shapes/arrows.
5. **Text & Typography**: Click-to-create standalone text and double-click container-bound text; font family (Hand-drawn/Virgil-style, Normal/Sans, Code/Monospace), font size (S/M/L/XL), text alignment, auto-wrapping, inline textarea overlay synchronized with canvas coordinates and zoom.
6. **Freedraw, Eraser & Laser Pointer**: Variable-width pressure-sensitive stroke smoothing (Catmull-Rom / outline polygon generation), non-destructive eraser preview + stroke/element removal, and fading laser pointer trail.
7. **Groups, Frames & Images**: Multi-level grouping/ungrouping (`Ctrl/Cmd+G`), group isolation on double-click, Frame containers that clip and move child elements together, and Image element insertion (file picker / paste / drag-and-drop) stored in deduplicated `FileMap` and persisted to `IndexedDB`.
8. **Persistence, Libraries & Export**: Auto-save & restore via `IndexedDB`/`localStorage`, `.excalidraw` v2 JSON open/save, `.excalidrawlib` shape library drawer (add/remove/import/export items), SVG export, PNG export (transparent or themed background, optional embedded scene data), and clipboard copy as PNG/SVG.
9. **Workspace Modes & Shortcuts**: Light/Dark theme (with canvas color inversion compatibility), Zen mode, View-only mode, Grid & Snap-to-objects toggles, Find-on-canvas search, Context menu, and complete keyboard shortcut modal (`?`).
10. **P2P Live Collaboration & Capability-Composed UI**: Peer invite links with Meadowcap capability scoping (viewer, commenter/reviewer, co-editor, steward), live multi-cursor & laser overlay, follow-mode viewport sync, shared live shape libraries, element-anchored comment/reaction threads, and always-on archival via `excalidraw-pinner` daemons.
11. **Live Collaborative Operational Memory (LadybugDB)**: Continuous incremental graph extraction from collaborative drawing steps; non-intrusive, in-context drawing proposals drawn from the board's shared operational knowledge graph; and effortless natural orientation for late-arriving session participants without reading raw logs or interrupting peers.

---

## 4. Bootstrap & CI/CD Contract (First Ticket)
The first ticket must deliver a minimal, genuinely runnable end-to-end foundation and prepare the WASM app to start syncing immediately with **`exosystems.net`**'s always-on `iroh`/`willow25` store:
- Cargo workspace initialized with the modular `crates/` layout (`excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, `excalidraw-engine`, `excalidraw-sync`, `excalidraw-memory`, `excalidraw-pinner`, `excalidraw-render`, `excalidraw-io`, and `excalidraw-app` Leptos CSR — with stub/foundational traits cleanly compiling across both native and `wasm32` targets).
- **`exosystems.net` Willow25 / Iroh WASM Sync Bootstrap (`crates/excalidraw-sync` + `crates/excalidraw-app`)**:
  - Resolve `did:peer` (`numalgo 2`/`4`) identities for both the GitHub Pages WASM app (`VITE_EXCALIDRAW_WASM_DID_PEER`) and the always-on `exosystems.net` instance (`VITE_EXCALIDRAW_PINNER_DID_PEER`), plus per-browser persisted collaborator Ed25519 `did:peer` (`SubspaceId`) keypairs in `IndexedDB`/`OPFS`.
  - Connect from `wasm32-unknown-unknown` over TLS WebSocket relay (`VITE_EXCALIDRAW_RELAY_URL`, with `iroh-webrtc-transport` direct upgrade when available) using the shared Willow25 `NamespaceId` (`VITE_EXCALIDRAW_WILLOW_NAMESPACE`) and Meadowcap capability delegations.
  - Surface non-blocking peer sync connection state in `excalidraw-app` without blocking initial canvas mount.
- `Trunk.toml` and `index.html` building cleanly to `dist/` for `wasm32-unknown-unknown` with configurable `public_url` for GitHub Pages.
- Interactive canvas mounting in the browser with initial viewport pan/zoom, toolbar shell, and build metadata (`__EXCALIDRAW_BUILD_ID__` / `build-id.json` / health marker).
- **Exact CI & Verification Contract**:
  - **GitHub Actions CI (`.github/workflows/ci.yml`)**: runs `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `trunk build --release`, and Playwright headless Chromium smoke test against the built `dist/` bundle, uploading `dist-wasm` as a workflow artifact.
  - **GitHub Pages (`.github/workflows/pages.yml`)**: builds `dist/` with `--public-url` on `main` and deploys to GitHub Pages, injecting public `VITE_EXCALIDRAW_*` bootstrap endpoints cleanly.
  - **Container Runtime Host**: `harness/serve_wasm.py` downloads or serves the built `dist/` artifact on `127.0.0.1:{port}`, answering `/health` (`true`) and `/build-id` (honoring `FACTORY_RUNTIME_CANDIDATE` when set, otherwise the Git SHA) for black-box Playwright verification in `archon-verify-runtime`.
  - **Container Ordinary Gate**: `python harness/ci.py` dispatches/watches the GitHub Actions CI run for the current commit SHA via `gh` with zero local Rust compilation.
