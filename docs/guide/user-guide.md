# Excalidraw-rs Software Factory & Archon User Guide

Welcome to **Mission Control** for **Excalidraw-rs** (**ExoFactory**). This workspace lets you direct, observe, and audit the autonomous AI engineering factory building the Rust/WebAssembly Excalidraw application—without needing to touch code or run manual setup commands.

### Technical Whitepapers (Architecture & Operations Deep Dives)
* **[DBOS Durable Session Streaming & Multi-Tenant Project Memory Architecture](dbos-and-multi-tenant-memory.md)** — How **DBOS**, **LadybugDB**, **Codebase Memory AST**, **Julia-1-ONNX**, and **Shared vs. Personal** multi-tenancy work together conceptually, operationally, and under the hood on a `2 GB` server.
* **[GitHub AOTA Identity, Browser Remembrance & Zero-Staleness Deployment](auth-tenancy-and-deployment-architecture.md)** — Complete walkthrough of GitHub sign-in & repo grants, Owner vs. Non-Owner boundaries, two-user browser remembrance behavior, and immutable SHA-256 deployment pipelines.

---

## 1. How the Software Factory & Decentralized Sync Connect

![Auto-Upgrading Software Factory Protected Strata](images/factory-auto-upgrade.svg)

![P2P WASM & exosystems.net Always-On Willow25 Sync Constellation](images/willow-exosystems-sync.svg)

![Collaborative Operational Memory Double-Loop Cycle](images/collab-memory-loop.svg)

![Excalidraw-rs Software Factory Pipeline](images/software-factory-pipeline.svg)

![Excalidraw-rs Decentralized Live Drawing Architecture](images/excalidraw-rs-decentralized-architecture.svg)

> Powered by **[Archon](https://github.com/coleam00/Archon)** (created by **Cole Medin** / `[@coleam00](https://github.com/coleam00)`), **OpenCode v2**, **LadybugDB**, **Julia-1-ONNX**, and **Codebase Memory MCP**.

---

## 2. Switching Between ExoFactory & Archon Console

At the very top of the workspace viewport sit the persistent surface tabs and your account controls:

- **ExoFactory:** The Mission Control workspace (left navigation sidebar, top breadcrumb bar, and specialized Factory panes).
- **+ Archon Console / Archon Console:** Opens Archon's full-bleed workflow console across the entire viewport without any Factory sidebar or header around it. Both surfaces remain mounted and preserve your active project, route, and open document when you switch between them.
- **User Profile Menu (Top-Right):** Opens **Settings & Preferences** (repository connections, remembered-profile controls, and owner-only Host Operator Access), **Switch GitHub Account**, and **Sign Out**. On sign-out (unless **Forget** is clicked or profile remembrance is disabled in Settings), your browser keeps a server-verified **Continue as \<User\>** shortcut on the Sign-In screen.

---

## 3. The Factory Landing Page (Overview)

When you open Mission Control, you land on **Overview**:

![Factory Overview Landing Page](images/factory-overview.png)

- **Resizable & Collapsible Left Sidebar:** Drag the right edge of the left navigation bar to resize it horizontally (double-click the handle to reset), or click the collapse/expand icon immediately to the left of `ExoFactory / Excalidraw-rs` to hide or reveal the sidebar.
- **Archon Provider & Free Models (Bottom-Left):** Pinned to the bottom of the navigation sidebar with a top horizontal drag handle:
  - **Archon Provider (`opencode`):** Expands **upward** above its header (which shows the active auto-upgrading OpenCode version stacked above its last update date) to display your assigned **Large (`L`)**, **Medium (`M`)**, **Small (`S`)** free OpenCode tiers and the bundled local **Decision (`D`)** model (`local/julia-1-onnx`).
  - **Free Models:** Keeps its header pinned on top and expands **downward**. Dragging the top resize handle grows or shrinks **Free Models** smoothly—or drags it shut until only the two pane headers remain visible. Click any `L`/`M`/`S` tier and pick a live-verified free model below it to update Archon automatically.
- **Live Monitor & Self-Healing (Top-Right Bar):** Mission Control continuously streams runtime state, live MCP server activity, OpenCode models, and GitHub CI status automatically, and keeps all facilitator tools unpinned and automatically upgraded without requiring manual refresh buttons.
- **ExoFactory Runtime & Memory Status (Collapsible Pane):** Expand anytime to inspect **OpenCode Runtime**, **Project Memory (LadybugDB)**, **Codebase Memory MCP**, **OpenCode MCP Servers · Live Activity** (including `decision-model`), and **Self-Healing & Environment** (showing environment keys, the responsive full-width **Daily Code & Doc Activity** green-square matrix spanning up to 53 weeks, the clickable **Tool Inventory (Unpinned)** link to `docs/tool-inventory.md`, and **Auto-Monitor** at the bottom).
- **Architecture Modules & 3-State Status Lights:** Each of the 10 planned Rust crates displays one of three live states:
  - **Planned** (slate): Blueprinted in the ADRs, no Rust package code yet.
  - **Code Written** (amber): Rust crate manifest and source exist in the repository.
  - **Verified Passing** (green): Code exists and the main GitHub Actions Rust/WASM workflow is passing.

---

## 4. Project Memory & Architecture Explorer

Clicking **Modules**, **Docs**, **Lessons**, **Live Activity**, **Session Stream**, or **Interactive Dependency Map** opens the **Project Memory & Architecture Explorer** at a consistent fixed modal height across all tabs:

![Project Memory & Architecture Explorer](images/memory-explorer.png)

1. **Architecture Map:** Interactive 5-layer dependency map showing how the 10 Rust modules connect (`Pure Rust Core` -> `Interaction Engine` -> `P2P Sync & Memory` -> `Browser App & IO` -> `Native Pinner Daemon`), their 3-state build status, upstream `excalidraw/excalidraw` mappings, and governing ADRs. The right-hand **`Module Inspector`** panel has its own collapse toggle icon beside the **`Module Inspector`** heading so collapsing it gives the diagram full horizontal width.
2. **Indexed Docs:** Search and filter all ADRs, specs, guides, the unpinned tool inventory, and the frozen `docs/session.md` archive. Click any document row to toggle its inline split-pane reader/editor beside the list (and click the same row again or the close icon to collapse it), or update a document's status (`Proposed`, `Accepted`, `Implemented`, etc.) directly from its row dropdown with instant LadybugDB graph synchronization.
3. **Lessons & Guardrails:** Operational rules permanently preserved across coding sessions, with **Shared** vs. **Personal** scope isolation and controlled promotion into canonical team memory.
4. **Live MCP Activity:** Includes a live pulsing activity indicator on the tab and on each compact collapsible **MCP Servers** summary row (`ladybug-memory`, `codebase-memory`, `decision-model`—click any row to expand transport, scope, and recent-call details), a collapsible **Recent Memory Operations** stream, and four live telemetry cards with collapsible plain-English explanations: **Dual-Memory Footprint & Coverage**, **Live MCP Latency & Operation Mix**, **Per-Module Spec-to-Code Coverage**, and **Cross-Session Retrieval Hit Rate & Decision Offload**.
5. **Session Stream (DBOS Durable Session Ledger):**
   - **Recover Context:** Loads a structured continuity briefing containing recent shared + personal session turns, tagged architectural decisions, and unresolved open questions so new sessions or compacted chats resume immediately.
   - **Record Session Turn or Decision:** Captures Rule 26 entries (`chat-turn`, `decision`, `discussion`, `work`, `note`, `compaction`) with optional **User Prompt**, **Decisions**, and **Open Questions** fields directly into centralized Neon DBOS (with durable SQLite WAL failover).
   - **Filter & Inspect Timeline:** Search across titles, summaries, prompts, decisions, files, and authors; filter by **Scope** (`All`, `Shared`, `Personal`), **Author**, and **Type**; sort by newest, oldest, author, action, or status; and click any timeline row to expand its full prompt, decisions, open questions, and changed files.
   - **Read-Only Session SQL Analytics:** A collapsible SQL workbench where clicking any preset chip loads its query into the vertically expandable editor without auto-executing. Clicking **Run SQL Query** runs `SELECT`/`WITH` statements in strict read-only isolation (`200` rows per page) and renders inline row/timing stats, automatically generated categorical `<select>` column filters, target-column text search, sticky-header results, and `Previous` / `Page X of Y` / `Next` pagination.

---

## 5. Specs, ADRs & Session Log (Read & Edit In Place)

Click **Specs & Log** in the left sidebar to view or edit project documents directly inside Mission Control:

![Specs & Session Log Viewer](images/specs-and-log.png)

- **Full-Width Reading & Editing:** Use the collapse/expand icon immediately to the left of the active filename to hide or restore the **Specs, ADRs & Session Log** list so the document expands across the full width of the app.
- **Rendered:** Full GitHub-Flavored Markdown rendering including tables, task checkboxes, nested lists, diagrams, copyable code blocks, and internal document links.
- **Raw:** Inspect exact Markdown source.
- **Edit:** Modify any specification or ADR in place and click **Save & Sync Memory**. Saving updates the workspace, mirrors to the runtime repository, triggers immediate re-indexing in both **LadybugDB** and **Codebase Memory MCP**, and logs an automatic DBOS lifecycle event (`docs/session.md` stays preserved as a frozen historical archive—use **Memory Explorer -> Session Stream** for live session history).

---

## 6. GitHub & CI Operations (Recent Pushes & Inline Commits)

Open **GitHub & CI** in the left navigation bar to inspect pending diffs, filter/sort repository activity, and trigger or monitor live updates:

- **Recent Pushes (Collapsible):** Sits above commits, supports live keyword filtering and chronological sort toggling, and includes a **Push** button right in the header that syncs committed history live and animates newly arrived push rows.
- **Recent Commits (Collapsible):** Supports live filtering, date sorting, and a **Commit** button in the header that expands an inline commit pane directly above the top commit row—complete with a collapsible **Pending Changes** side-by-side file diff viewer and an automatically pre-populated commit message box ready for one-click committing and pushing.
- **Open Pull Requests & GitHub Actions Workflows (Collapsible):** Side-by-side panels with live text filters, sort direction toggles, manual **Sync**, and one-click **Run CI** dispatch.

![Archon Console Workspace](images/archon-console.png)
