# Excalidraw-rs Software Factory & Archon User Guide

Welcome to **Mission Control** for **Excalidraw-rs** (**ExoFactory**). This workspace lets you direct, observe, and audit the autonomous AI engineering factory building the Rust/WebAssembly Excalidraw application—without needing to touch code or run manual setup commands.

### Technical Whitepapers (Architecture & Operations Deep Dives)
* **[DBOS Durable Session Streaming & Multi-Tenant Project Memory Architecture](dbos-and-multi-tenant-memory.md)** — How **DBOS Session Stream**, **Architecture & Policy Memory** (LadybugDB), **Code Structure Indexer** (Codebase Memory), **Decision Evaluator (`Julia-1-ONNX`)**, interactive **Open Questions**, per-user preference storage, and **Shared vs. Personal** multi-tenancy work together on a `2 GB` server.
* **[GitHub AOTA Identity, Browser Remembrance & Zero-Staleness Deployment](auth-tenancy-and-deployment-architecture.md)** — Complete walkthrough of GitHub sign-in & repo grants, Owner vs. Non-Owner boundaries (including owner-gated host upgrades & Archon controls), per-user preference isolation, two-user browser remembrance behavior, and immutable SHA-256 deployment pipelines.

---

## 1. How the Software Factory & Decentralized Sync Connect

![Owner-Gated Software Factory Protected Strata](images/factory-auto-upgrade.svg)

![P2P WASM & exosystems.net Always-On Willow25 Sync Constellation](images/willow-exosystems-sync.svg)

![Collaborative Operational Memory Double-Loop Cycle](images/collab-memory-loop.svg)

![Excalidraw-rs Software Factory Pipeline](images/software-factory-pipeline.svg)

![Excalidraw-rs Decentralized Live Drawing Architecture](images/excalidraw-rs-decentralized-architecture.svg)

> Powered by **[Archon](https://github.com/coleam00/Archon)** (created by **Cole Medin** / `[@coleam00](https://github.com/coleam00)`), **OpenCode v2**, **Architecture & Policy Memory** (LadybugDB), **Decision Evaluator (`Julia-1-ONNX`)**, and **Code Structure Indexer** (Codebase Memory).

---

## 2. Switching Between ExoFactory & Archon

At the very top of the workspace viewport sit the two permanent surface tabs and your account controls:

- **ExoFactory:** The Mission Control workspace (left navigation sidebar, top breadcrumb bar, and specialized Factory panes).
- **Archon:** Opens Archon's full-bleed workflow surface across the entire viewport without any Factory sidebar or header around it. Both **`ExoFactory`** and **`Archon`** tabs are permanent (there is no close `x` or `+ Archon Console` button), and both surfaces remain mounted so switching preserves your active project, route, and open document.
- **Archon Startup & Service Progress:** While Archon is starting or restarting, the top bar displays a clear clickable **`Archon starting — view progress`** indicator (never a truncated message). Inside the **`Archon`** tab, you see:
  - A chronological **event list** (`startup.events[]` — never a scrolling marquee) showing every startup step, persisted post-upgrade startup history, timestamps, and stage outcomes.
  - Live service diagnostics (**Stage**, **Systemd State**, **PID**, **Installed Tag**, **RAM Usage**, and recent service **Log Tail**).
  - An owner-gated **Restart Archon** action when recovery or a manual restart is needed.
- **User Profile Menu (Top-Right):** Opens **Settings & Preferences** (repository connections, remembered-profile controls, and owner-only Host Operator Access), **Switch GitHub Account**, and **Sign Out**. On sign-out (unless **Forget** is clicked or profile remembrance is disabled in Settings), your browser keeps a server-verified **Continue as \<User\>** shortcut on the Sign-In screen.

---

## 3. The Factory Landing Page (Overview)

When you open Mission Control, you land on **Overview**:

![Factory Overview Landing Page](images/factory-overview.png)

- **Approval-Gated Tool Upgrades (No Silent Updates):** ExoFactory runs safe `--check-only` discovery checks for new tool and runtime releases (Archon, OpenCode, Architecture & Policy Store, Code Structure Indexer). Available updates appear in a dismissible **Queued Tool Upgrades Awaiting Approval** banner at the top of the workspace; if you dismiss or ignore the banner, the pending updates continue waiting cleanly in **Tool Inventory** and **Archon Orchestrator Configuration** (`Workflows`) until **Approve & Upgrade** is clicked.
- **Per-User DB-Backed Collapsible Headers & `?` Help Disclosures:** Every collapsible section header across Overview, Sidebar, Specs & Log, Memory Explorer, and GitHub & CI persists both its expanded/collapsed state and its inline **`?` help explanation** state per signed-in user in the server database (never in browser `localStorage`).
- **Resizable & Collapsible Left Sidebar:** Drag the right edge of the left navigation bar to resize it horizontally (double-click the handle to reset), or click the collapse/expand icon immediately to the left of `ExoFactory / Excalidraw-rs` to hide or reveal the sidebar.
- **Archon Provider & Free Models (Bottom-Left):** Pinned to the bottom of the navigation sidebar with a top horizontal drag handle:
  - **Archon Provider (`opencode`):** Expands **upward** above its header (which shows the active OpenCode version stacked above its last update date) to display your assigned **Large (`L`)**, **Medium (`M`)**, **Small (`S`)** free OpenCode tiers and the bundled local **Decision (`D`)** model (`local/julia-1-onnx`).
  - **Free Models:** Keeps its header pinned on top and expands **downward**. Dragging the top resize handle grows or shrinks **Free Models** smoothly—or drags it shut until only the two pane headers remain visible. Click any `L`/`M`/`S` tier and pick a live-verified free model below it to update Archon automatically.
- **Live Monitor & Self-Healing (Top-Right Bar):** Mission Control continuously streams runtime state, live MCP server activity, OpenCode models, and GitHub CI status automatically while respecting manual upgrade approval.
- **ExoFactory Runtime & Memory Status (Collapsible Pane):** Expand anytime to inspect **OpenCode Runtime**, **Architecture & Policy Memory**, **Code Structure Indexer**, **OpenCode MCP Servers · Live Activity** (including the **Decision Evaluator**), and **Environment & Diagnostics** (showing environment keys, the responsive full-width **Daily Code & Doc Activity** green-square matrix spanning up to 53 weeks, the clickable **Tool Inventory** section listing any queued updates and linking to `docs/tool-inventory.md`, and **Service Monitor** at the bottom).
- **Architecture Modules & 3-State Status Lights:** Each of the 10 planned Rust crates displays one of three live states:
  - **Planned** (slate): Blueprinted in the ADRs, no Rust package code yet.
  - **Code Written** (amber): Rust crate manifest and source exist in the repository.
  - **Verified Passing** (green): Code exists and the main GitHub Actions Rust/WASM workflow is passing.

---

## 4. Project Memory & Architecture Explorer

Clicking **Modules**, **Docs**, **Lessons**, **Live MCP Activity**, **Session Stream**, or **Interactive Dependency Map** opens the **Project Memory & Architecture Explorer** at a consistent fixed modal height across all tabs:

![Project Memory & Architecture Explorer](images/memory-explorer.png)

1. **Architecture Map:** Interactive 5-layer dependency map showing how the 10 Rust modules connect (`Pure Rust Core` -> `Interaction Engine` -> `P2P Sync & Memory` -> `Browser App & IO` -> `Native Pinner Daemon`), their 3-state build status, upstream `excalidraw/excalidraw` mappings, and governing ADRs. The right-hand **`Module Inspector`** panel has its own collapse toggle icon beside the **`Module Inspector`** heading so collapsing it gives the diagram full horizontal width.
2. **Indexed Docs:** Search and filter all ADRs, specs, guides, the tool inventory, and the frozen `docs/session.md` archive. Click any document row to toggle its inline split-pane reader/editor beside the list (and click the same row again or the close icon to collapse it), or update a document's status (`Proposed`, `Accepted`, `Implemented`, etc.) directly from its row dropdown with instant Architecture & Policy Memory synchronization.
3. **Lessons & Guardrails:** Operational rules permanently preserved across coding sessions, with **Shared** vs. **Personal** scope isolation and controlled promotion into canonical team memory.
4. **Live MCP Activity:** Includes a live pulsing activity indicator on the tab and on each compact collapsible **MCP Servers** summary row (**Architecture & Policy Store**, **Code Structure Indexer**, **Decision Evaluator**—click any row to expand transport, scope, and recent-call details), an unbounded **Recent Memory Operations** stream, and four live telemetry cards with collapsible plain-English explanations: **Dual-Memory Footprint & Coverage**, **Live MCP Latency & Operation Mix**, **Per-Module Spec-to-Code Coverage**, and **Cross-Session Retrieval Hit Rate & Decision Offload** (tracking **Module Dependencies**, **Governing Specs**, **Upstream Reference Links**, `indexed vectors`, and `parsed source units`).
5. **Session Stream (DBOS Durable Session Ledger):** Ordered top-to-bottom for immediate action and review:
   - **Engine Controls & Post-Compaction Recovery Banner:** Click **Recover Context** to load a structured continuity briefing containing recent shared + personal session turns, tagged architectural decisions, and all unresolved open questions; click **Record Entry** to jump directly to the recording form.
   - **Open Questions:** Lists unresolved (and optionally resolved) project questions extracted from session entries alongside any linked Markdown documents (clicking any `.md` chip opens that document directly in **Indexed Docs**). Expand any question to submit an inline **Answer & Resolution**, optionally include it in workflow notes, and click **Resolve & Record Decision**—which marks the question resolved and records a linked decision entry in DBOS.
   - **Session Timeline & Full-Text Search:** Search across titles, summaries, prompts, decisions, files, and authors; filter by **Scope** (`All`, `Shared`, `Personal`), **Author**, and **Type**; sort by newest, oldest, author, action, or status; and click any timeline row to inspect its full prompt, decisions, open questions, and the **complete unbounded list of changed files** as wrapping chips (clickable `.md` chips open in **Indexed Docs**).
   - **Read-Only Session SQL Analytics:** A collapsible SQL workbench where clicking any preset chip loads its query into the vertically expandable editor without auto-executing. Clicking **Run SQL Query** runs `SELECT`/`WITH` statements in strict read-only isolation (`200` rows per page) and renders inline row/timing stats, automatically generated categorical `<select>` filters across **all** low-cardinality result columns (with no arbitrary column cap), target-column text search, sticky-header results, and `Previous` / `Page X of Y` / `Next` pagination.
   - **Record Session Turn or Decision:** Collapsible form at the bottom of Session Stream capturing Rule 26 entries (`chat-turn`, `decision`, `discussion`, `work`, `note`, `compaction`) with optional **User Prompt**, **Decisions**, and **Open Questions** fields directly into centralized Neon DBOS (with durable SQLite WAL failover).

---

## 5. Specs, ADRs, Workflows & Session Log

- **Specs & Log (Read & Edit In Place):** Click **Specs & Log** in the left sidebar to view or edit project documents directly inside Mission Control. Use the collapse/expand icon beside the active filename to hide or restore the file list; switch between **Rendered** (tables, checkboxes, diagrams, internal links), **Raw**, and **Edit** (**Save & Sync Memory** updates the workspace, triggers immediate re-indexing in both **Architecture & Policy Memory** and **Code Structure Indexer**, and logs an automatic DBOS lifecycle event while keeping `docs/session.md` frozen).
- **Archon Orchestrator Configuration (`Workflows`):** Desktop screens render a clean **2-column split**: the left column stacks the four tier cards (**Large**, **Medium**, **Small**, and **Decision Model (`D`)**) and the right column displays the live **`Active config.yaml`**, alongside owner-gated release indicators and an owner **Restart Archon** button.

![Specs & Session Log Viewer](images/specs-and-log.png)

---

## 6. GitHub & CI Operations (Recent Pushes & Inline Commits)

Open **GitHub & CI** in the left navigation bar to inspect pending diffs, filter/sort repository activity, and trigger or monitor live updates—each with unified collapsible headers and `?` help explanations persisted per user:

- **Recent Pushes (Collapsible):** Sits above commits, supports live keyword filtering and chronological sort toggling, and includes a **Push** button right in the header that syncs committed history live and animates newly arrived push rows.
- **Recent Commits (Collapsible):** Supports live filtering, date sorting, and a **Commit** button in the header that expands an inline commit pane directly above the top commit row—complete with a collapsible **Pending Changes** side-by-side file diff viewer and an automatically pre-populated commit message box ready for one-click committing and pushing.
- **Open Pull Requests & GitHub Actions Workflows (Collapsible):** Side-by-side panels with live text filters, sort direction toggles, manual **Sync**, and one-click **Run CI** dispatch.

![Archon Workspace](images/archon-console.png)

