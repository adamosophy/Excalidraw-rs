---
status: "amended"
date: 2026-12-18
updated: 2026-12-18
decision-makers: owner (adamosophy@gmail.com)
---

# Dedicated Health Tab, Complete ExoFactory Operations Isolation, Vendor-Neutral UI Branding, and Project-First Overview Layout

## Context and Problem Statement

ExoFactory currently distributes internal platform operations, runtime diagnostics, third-party tool branding, infrastructure credential pools, and component upgrade controls across project-coding views (`Overview`, `Memory Explorer`, `Archon Runs`, the left sidebar, and a cross-tab top banner):

1. **Passive Status Indicator vs. Dedicated Operations Surface:** The top bar renders a non-interactive `Live Monitor` status light on the right alongside `ExoFactory` and `Archon` on the left, while internal service health, environment diagnostics, pooled infrastructure management, and tool upgrade controls appear inside project-focused tabs.
2. **ExoFactory Internals Mixed Into Project Coding Views:**
   * **Overview (`ExoFactory Runtime & Memory Status`):** Mixes repository knowledge metrics (**Architecture Memory**, **Code Structure Indexer**, **Daily Code & Doc Activity**) with ExoFactory internal machinery (**Agent Runtime**, **MCP Servers · Live Activity**, **Environment & Diagnostics** credential checks, **Tool Inventory**, and **Service Monitor**).
   * **Memory Explorer -> Live MCP Activity:** Places operational service panels (**MCP Servers**, **Recent Memory Operations**) and internal latency/offload charts above repository architecture coverage inside the project Explorer.
   * **Archon Runs (`Workflows`):** Houses both project workflow routing (`config.yaml` and tier assignments) and ExoFactory platform infrastructure (**Waiting Upgrades in Queue** and the **Provider & Database Pool** panel added under `005-factory/009-multi-provider-key-pool.md` and `005-factory/010-unified-pool-db-sync.md`).
   * **Cross-Tab Banner:** Displays `Queued Tool Upgrades Awaiting Approval (N)` across all project tabs rather than isolating upgrades to one dedicated operations view.
3. **Third-Party Brand Exposure in ExoFactory UI Headings:** Panel headers and product copy surface external tool branding (such as `"OpenCode Runtime"`, `"OpenCode MCP Servers · Live Activity"`, `"11 Free OpenCode models"`, and `"Archon Provider (opencode)"`) as primary ExoFactory UI concepts instead of maintaining vendor-neutral ExoFactory UI branding (`AGENTS.md` Rule 16 and `005-factory/006-ui-standards.md`).

## Decision Drivers

* Replace the top-bar `Live Monitor` indicator with a clickable **`Health`** tab holding the live status light in the exact same top-bar position.
* Establish a strict **Single-Surface Operations Boundary**: **`Health`** is the **only** place in ExoFactory where internal operations, platform health, host/secret readiness, **Provider & Database Pool** management (`neon-eu-01`, `neon-eu-02`, `pg-alibaba-01`, coordinator health, and pooled API keys), background MCP/DBOS engine monitoring, and component updates/upgrades (memory MCPs, DBOS Durable Session Engine, Decision Evaluator, Archon orchestrator, agent CLI runtimes, and host tools) are inspected or managed—zero ExoFactory Ops/Health UI may appear outside **`Health`**.
* Enforce strict **Vendor-Neutral UI Branding** (`AGENTS.md` Rule 16 and Rule 5): remove third-party vendor product names from ExoFactory UI panel headers, summaries, filter placeholders, and descriptive prose, limiting package/model identifiers strictly to technical inventory rows and model/provider registry selectors.
* Reorganize **`Overview`** into an orderly, purposeful **project-coding workspace** displaying only metrics and navigation directly serving the active target repository (initially `Excalidraw-rs`).
* Maintain unified `14px` horizontal bar thickness across all telemetry charts (`ActivityMetricsTabs.tsx`).
* Follow `001-madr.md` (`amended` status in indigo for post-approval implementation annotations).

## Considered Options

* **Option A (Proposed for Review):** Dedicated top-bar **`Health`** tab isolating 100% of ExoFactory internal ops, diagnostics, MCP/DBOS monitoring, **Provider & Database Pool** controls, and tool upgrades + vendor-neutral UI copy scrub + reorganized repository-first **`Overview`**
* **Option B:** Keep `Live Monitor` passive and leave runtime, MCP, **Provider & Database Pool**, and upgrade widgets distributed across `Overview`, `Memory Explorer`, and `Archon Runs`
* **Option C:** Move tool upgrades only to a modal while leaving `Environment & Diagnostics`, `Provider & Database Pool`, and `MCP Servers` inside `Overview`, `Archon Runs`, and `Memory Explorer`

## Accepted Scope (Approved 2026-12-18)

### 1. Top Bar Navigation: Replace `Live Monitor` with `Health`

* Replace the `Live Monitor` element in the top-right workspace bar (`src/App.tsx`) with a top-level **`Health`** surface switcher (`appSurface = 'health'`).
* The live status indicator dot (healthy emerald / attention or syncing amber / pulsing on active background work) belongs directly inside the **`Health`** tab button in that exact slot, followed by relative heartbeat timing when space permits.
* Pending tool upgrades, coordinator/database failover alerts, or Archon startup delays reflect directly through the **`Health`** tab's status dot without injecting banners or operational boxes into project tabs (`Overview`, `Archon Runs`, `GitHub & CI`, `Specs & Log`, `Pages App`).

### 2. Exclusive `Health` Tab Architecture (`appSurface: 'health'`)

All ExoFactory internal health, operational telemetry, infrastructure pools, and component lifecycle controls move exclusively to **`Health`**, organized into four collapsible sections (persisted per user via `CollapsibleSectionCard` and `user_preferences`):

1. **Component Inventory & Upgrade Queue (Sole Upgrade & History Surface):**
   * Implements the interactive `Tool Inventory, Multi-Version Sequential Queue & Historical Upgrade Log` specified in `005-factory/008-tool-upgrade-queue.md`.
   * Tracks every component driving ExoFactory itself: **Architecture & Policy Store (`LadybugDB`)**, **Code Structure Indexer**, **DBOS Durable Session Engine**, **Local Decision Evaluator (`Julia-1-ONNX`)**, **Archon Orchestrator**, **Agent Execution CLI**, **Pool Coordinator (`exosystems-pool-coordinator`)**, and host/gateway runtimes.
   * Displays queued multi-version releases, ADR/context-aware impact assessments, strict **Approve & Upgrade** actions (no Decline/Reject/Defer buttons), and the unified Historical Upgrade Log in one list.
2. **Background Services & Live Telemetry:**
   * Moves the top two panels verbatim out of **Live MCP Activity** (`MemoryExplorer.tsx`) and out of **Overview**:
     * **MCP Services & Engines** (expandable rows for **Architecture & Policy Store**, **Code Structure Indexer**, **Decision Evaluator**, plus an operational **DBOS Session Engine** health/storage row surfacing active engine `PostgreSQL` vs. `SQLite WAL` fallback, resolved pool node ID such as `neon-eu-02` / `pg-alibaba-01`, and checkpointing status).
     * **Recent Service Operations** (chronological live audit stream of reads, writes, index syncs, and local triage calls).
   * Houses operational runtime telemetry charts moved out of **Memory Explorer**: **Service Latency & Operation Mix** and **Retrieval & Decision Offload** (preserving unified `14px` horizontal bar thickness).
3. **Provider & Database Pool (`ProviderPoolPanel`):**
   * Relocates **`Provider & Database Pool`** (`005-factory/009-multi-provider-key-pool.md` and `005-factory/010-unified-pool-db-sync.md`) out of **Archon Runs** into **`Health`**.
   * Centralizes encrypted inference key slot management, cooldown/failover events, Pool Coordinator reachability (`pg-alibaba-01`), and PostgreSQL 18 cluster node health (`neon-eu-01`, `neon-eu-02`, `pg-alibaba-01`, plus manual **Sync Backup Peer** trigger).
4. **Runtime & Orchestrator:**
   * Consolidates the active execution runtime version, tier routing summary, **Service Monitor** status, host connectivity mode (in header metadata), and **Restart Orchestrator** action into one interactive card.
   * Omits static read-only environment/secret checklists (keys are managed directly inside **Provider & Database Pool**).
   * All collapsible panels follow the canonical ExoFactory header standard documented in `.agents/skills/exofactory-header/SKILL.md`.

### 3. Strict Removal from Outside `Health`

To guarantee zero leakage of ExoFactory Ops/Health outside **`Health`**:

* **Workspace Shell (`src/App.tsx`):** Remove the cross-tab `Queued Tool Upgrades Awaiting Approval (N)` banner and inline upgrade status notices from all project tabs (`Overview`, `Archon Runs`, `GitHub & CI`, `Specs & Log`, `Pages App`).
* **`Overview` (`ExoFactory Runtime & Memory Status`):** Remove `Agent Runtime`, `MCP Servers · Live Activity`, `Environment & Diagnostics` (Host mode, env key statuses, `Tool Inventory`, `Service Monitor`), and header operational badges (`Remote · ...`, runtime version, `MCP: 3/3`).
* **`Memory Explorer -> Live MCP Activity`:** Remove **MCP Services**, **Recent Memory Operations**, **Service Latency & Operation Mix**, and internal ONNX/lookup health metrics. Retain strictly repository-facing architecture/code coverage views (**Architecture vs. Code Coverage** and **Per-Module Spec-to-Code Coverage**).
* **`Memory Explorer -> Session Stream`:** Keep repository session turns, post-compaction recovery, and Open Questions in the project Explorer; move DBOS engine/pool node diagnostic indicators to **`Health`**.
* **`Archon Runs` (`Workflows`):** Remove both `Waiting Upgrades in Queue` and `Provider & Database Pool` from `Archon Orchestrator Configuration`, leaving only workflow runs, project tier routing (`L`/`M`/`S`/`D`), and repository `config.yaml`.

### 4. Vendor-Neutral UI Branding Scrub

In compliance with `AGENTS.md` Rules 5 and 16:

* Remove third-party brand names from ExoFactory service headings, card titles, filter placeholders, and explanatory UI copy:
  * `"OpenCode MCP Servers · Live Activity"` -> **`MCP Services · Live Activity`** (on `Health`)
  * `"OpenCode Runtime"` -> **`Agent Execution Runtime`** (on `Health`)
  * `"11 Free OpenCode models"` -> **`16 Free Tier Models`** (dynamic count, vendor-neutral label)
  * `"Archon Provider (opencode)"` -> **`Model Tier Routing`** (with the configured adapter/runtime version shown only in `Health` or technical specs)
  * `"Filter opencode models..."` -> **`Filter available models...`**
  * `"as OpenCode and Architecture Memory settle"` -> **`as background services and Architecture Memory settle`**
* Third-party names remain strictly inside factual tool-inventory rows and concrete provider/model identifiers where engineers configure specific endpoints or models.

### 5. Reorganized Project-First `Overview` Layout

Once ExoFactory internals move to `Health`, **`Overview`** is reorganized into a dedicated **Project Engineering Workspace** focused strictly on the active repository (`Excalidraw-rs`):

1. **Row 1 — `<Project> Engineering Snapshot` (3-Column Grid):**
   * **Card 1 — Architecture Memory:** Clickable `Modules`, `Docs`, and `Lessons` counters, `Explore Graph` shortcut, and a `14px`-tall proportional progress bar breaking down `verified` vs. `code written` vs. `planned` modules.
   * **Card 2 — Code Structure Index:** Indexed file, symbol, and call-edge counts for the active repository and upstream reference repo, with a direct shortcut to **Spec-to-Code Coverage**.
   * **Card 3 — Daily Code & Doc Activity:** Promoted out of the old `Environment & Diagnostics` box into a primary repository velocity card displaying the responsive commit/code/ADR heatmap alongside latest branch/commit freshness.
2. **Row 2 — `Per-Module Spec-to-Code Coverage` (Collapsible Panel):**
   * Surfaces module-level ADR/upstream spec coverage vs. indexed Rust implementation symbols directly on `Overview` (with consistent `14px` horizontal bars) and quick links to **Specs & Log** and **GitHub & CI**.
3. **Row 3 — `<Project> Architecture Modules` (Full-Width Module Tracker):**
   * Retains the existing 3-state module table (`Verified Passing`, `Code Written`, `Planned`, plus `Amended` ADR counts where linked) with `Interactive Dependency Map` and `Browse N Docs` controls.

## Consequences

* Good, because operators gain a single authoritative **Health** surface for all ExoFactory upgrades, MCP/DBOS services, **Provider & Database Pool** failover, and host readiness; project tabs become clean, distraction-free coding surfaces; and ExoFactory's UI presents neutral product capabilities without advertising third-party brands.

## Implementation Notes (2026-12-18)

* **Services Panel Refinement (`src/components/HealthSurface.tsx`, `server.ts`):** Renamed `MCP Services · Live Activity` to **`Services · Live Activity`** (and outer section title to **`Services & Live Telemetry`**), expanded panel and operations feed height by ~30% (`340px`), moved the manual **Refresh** icon directly into the **Durable Session Engine** row header beside the active node label, and replaced the cramped boxed grid with a clean, box-free layout featuring visual quota/event bars and readable summary rows.
* **Cached Live Database Metrics:** Added a 60-second server-side TTL cache around `/api/session/status` enriched with active pool node usage/version metadata and cached Pool Coordinator `/health` status (backup peer PG version and free RAM). Browsers read the cached snapshot rather than polling Neon directly, avoiding unnecessary serverless compute wake-ups.
* **Runtime Upgrade Awareness & Human-Facing UI Copy:** Added a modest live upgrade indicator inside **Runtime & Orchestrator** when queued updates match the runtime/orchestrator components, and rewrote Health panel explanations in clear, approachable language explaining both what is displayed and when to use each control.
* **Visual Engineering Snapshot & Telemetry Header (`src/components/EngineeringSnapshot.tsx`, `src/components/ActivityMetricsTabs.tsx`):** Redesigned **Architecture Memory** as an interactive SVG module dependency ring and **Code Structure Index** as a proportional SVG treemap with larger breathable framing and a DB-persisted **Tabs / Grid** toggle matching **Telemetry** (renamed from `Service Telemetry` and matched to standard UI heading scale).
* **14-Day Session Activity Chart, Taller Services Panel & Responsive Snapshot Stack (`src/components/HealthSurface.tsx`, `src/components/EngineeringSnapshot.tsx`, `server.ts`):** Replaced the always-full solid blue session-history bar with a **14-day daily session activity sparkbar chart** (powered by the cached `/api/session/status` snapshot), increased **`Services · Live Activity`** and **`Recent Service Operations`** height to `420px`, sized **Architecture Memory** and **Code Structure Index** side-by-side (`lg:grid-cols-2`) with intrinsic responsive SVG height (never collapsed/clipped when stacked), and moved **Daily Code & Doc Activity** into its own persistently collapsible **`CollapsibleSectionCard`** below them inside **Engineering Snapshot**.
* **Single-Row Recent Commits Header, Auto-Expanded Diff Review & Human-Facing Explanations (`src/components/GitActivitySectionHeader.tsx`, `src/App.tsx`, `src/components/MemoryExplorer.tsx`, `src/components/SpecsEditorPane.tsx`, `src/components/ActivityMetricsTabs.tsx`):** Kept filter/sort/action controls on one horizontal row on desktop, removed redundant `owner/repo` labels, clarified `N uncommitted` as `N changed files`, auto-opened the pending file diff preview when clicking **Commit**, stacked **Commit** (dropping `"Changes"`) and **Cancel** vertically to the right of the message box, and rewrote expandable panel explanations in warm, approachable human-facing prose across the application.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `001-madr.md`, `005-factory/006-ui-standards.md`, `005-factory/008-tool-upgrade-queue.md`, `005-factory/009-multi-provider-key-pool.md`, `005-factory/010-unified-pool-db-sync.md`
