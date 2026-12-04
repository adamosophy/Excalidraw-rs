# Excalidraw-rs Software Factory & Archon User Guide

Welcome to **Mission Control** for **Excalidraw-rs**. This workspace lets you direct, observe, and audit the autonomous AI engineering factory building the Rust/WebAssembly Excalidraw application—without needing to touch code or run manual setup commands.

---

## 1. How the Software Factory & Decentralized Sync Connect

![Auto-Upgrading Software Factory Protected Strata](images/factory-auto-upgrade.svg)

![P2P WASM & exosystems.net Always-On Willow25 Sync Constellation](images/willow-exosystems-sync.svg)

![Collaborative Operational Memory Double-Loop Cycle](images/collab-memory-loop.svg)

![Excalidraw-rs Software Factory Pipeline](images/software-factory-pipeline.svg)

![Excalidraw-rs Decentralized Live Drawing Architecture](images/excalidraw-rs-decentralized-architecture.svg)

> Powered by **[Archon](https://github.com/coleam00/Archon)** (created by **Cole Medin** / `[@coleam00](https://github.com/coleam00)`), **OpenCode v2**, **LadybugDB**, **Julia-1-ONNX**, and **Codebase Memory MCP**.

---

## 2. Switching Between Factory UI & Archon Console

At the very top of the workspace viewport sit two persistent surface tabs:

- **Excalidraw-rs Factory:** The Mission Control workspace (left navigation sidebar, top breadcrumb bar, and specialized Factory panes).
- **Archon Console:** Opens Archon's full-bleed workflow console across the entire viewport without any Factory sidebar or header around it. Both surfaces remain mounted and preserve your active project, route, and open document when you switch between them.

---

## 3. The Factory Landing Page (Overview)

When you open Mission Control, you land on **Overview**:

![Factory Overview Landing Page](images/factory-overview.png)

- **Resizable & Collapsible Left Sidebar:** Drag the right edge of the left navigation bar to resize it horizontally (double-click the handle to reset), or click the collapse/expand icon immediately to the left of `Excalidraw-rs / Overview` to hide or reveal the sidebar.
- **Archon Provider & Free Models (Bottom-Left):** Pinned to the bottom of the navigation sidebar with a top horizontal drag handle:
  - **Archon Provider (`opencode`):** Expands **upward** above its header (which shows the active auto-upgrading OpenCode version stacked above its last update date) to display your assigned **Large (`L`)**, **Medium (`M`)**, **Small (`S`)** free OpenCode tiers and the bundled local **Decision (`D`)** model (`local/julia-1-onnx`).
  - **Free Models:** Keeps its header pinned on top and expands **downward**. Dragging the top resize handle grows or shrinks **Free Models** smoothly—or drags it shut until only the two pane headers remain visible. Click any `L`/`M`/`S` tier and pick a live-verified free model below it to update Archon automatically.
- **Live Monitor & Self-Healing (Top-Right Bar):** Mission Control continuously streams runtime state, live MCP server activity, OpenCode models, and GitHub CI status automatically, and keeps all facilitator tools unpinned and automatically upgraded without requiring manual refresh buttons.
- **Factory Runtime & Memory Status (Collapsible Pane):** Expand anytime to inspect **OpenCode Runtime**, **Project Memory (LadybugDB)**, **Codebase Memory MCP**, **OpenCode MCP Servers · Live Activity** (including `decision-model`), and **Self-Healing & Environment** (showing environment keys, the responsive full-width **Daily Code & Doc Activity** green-square matrix spanning up to 53 weeks, the clickable **Tool Inventory (Unpinned)** link to `docs/tool-inventory.md`, and **Auto-Monitor** at the bottom).
- **Architecture Modules & 3-State Status Lights:** Each of the 10 planned Rust crates displays one of three live states:
  - **Planned** (slate): Blueprinted in the ADRs, no Rust package code yet.
  - **Code Written** (amber): Rust crate manifest and source exist in the repository.
  - **Verified Passing** (green): Code exists and the main GitHub Actions Rust/WASM workflow is passing.

---

## 4. Project Memory & Architecture Explorer

Clicking **Modules**, **Docs**, **Lessons**, **Live Activity**, or **Interactive Dependency Map** opens the **Project Memory & Architecture Explorer** at a consistent fixed modal height across all tabs:

![Project Memory & Architecture Explorer](images/memory-explorer.png)

1. **Architecture Map:** Interactive 5-layer dependency map showing how the 10 Rust modules connect (`Pure Rust Core` -> `Interaction Engine` -> `P2P Sync & Memory` -> `Browser App & IO` -> `Native Pinner Daemon`), their 3-state build status, upstream `excalidraw/excalidraw` mappings, and governing ADRs. The right-hand **`Module Inspector`** panel has its own collapse toggle icon beside the **`Module Inspector`** heading so collapsing it gives the diagram full horizontal width.
2. **Indexed Docs:** Search and filter all ADRs, specs, guides, the unpinned tool inventory, and `docs/session.md`, then jump straight to any file.
3. **Lessons & Guardrails:** Operational rules permanently preserved across coding sessions.
4. **Live MCP Activity:** Includes a live pulsing activity indicator on the tab and on each compact collapsible **MCP Servers** summary row (`ladybug-memory`, `codebase-memory`, `decision-model`—click any row to expand transport, scope, and recent-call details), a collapsible **Recent Memory Operations** stream, and four live telemetry cards: **Dual-Memory Footprint & Coverage**, **Live MCP Latency & Operation Mix**, **Per-Module Spec-to-Code Coverage**, and **Cross-Session Retrieval Hit Rate & Decision Offload**.

---

## 5. Specs, ADRs & Session Log (Read & Edit In Place)

Click **Specs & Log** in the left sidebar to view or edit project documents directly inside Mission Control:

![Specs & Session Log Viewer](images/specs-and-log.png)

- **Full-Width Reading & Editing:** Use the collapse/expand icon immediately to the left of the active filename to hide or restore the **Specs, ADRs & Session Log** list so the document expands across the full width of the app.
- **Rendered:** Full GitHub-Flavored Markdown rendering including tables, task checkboxes, nested lists, diagrams, copyable code blocks, and internal document links.
- **Raw:** Inspect exact Markdown source.
- **Edit:** Modify any specification, ADR, or `docs/session.md` entry in place and click **Save & Sync Memory**. Saving updates the workspace, mirrors to the runtime repository, and triggers immediate re-indexing in both **LadybugDB** and **Codebase Memory MCP** while logging daily activity.

---

## 6. GitHub & CI Operations (Recent Pushes & Inline Commits)

Open **GitHub & CI** in the left navigation bar to trigger and monitor live repository updates:

- **Recent Pushes (Collapsible):** Sits above commits, shows recent pushes to `main` with a **Push** button right in the header that syncs committed history live and animates newly arrived push rows.
- **Recent Commits (Collapsible):** Includes a **Commit** button in the header that expands an inline commit pane directly above the top commit row. Whenever an engineering or documentation task concludes, the commit message box is automatically pre-populated with a clear summary ready for one-click committing and pushing.

![Archon Console Workspace](images/archon-console.png)
