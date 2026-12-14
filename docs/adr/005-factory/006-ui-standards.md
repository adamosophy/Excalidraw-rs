---
status: "accepted"
date: 2026-12-12
updated: 2026-12-12
decision-makers: owner (adamosophy@gmail.com)
---

# Universal Persistent Collapsible Header Pattern, DB-Backed Per-User Preferences, Human-Oriented Operational UI Copy, and Vendor-Neutral Codebase Abstraction

## Context and Problem Statement

Two systemic architectural inconsistencies currently affect ExoFactory across both the UI layer and the TypeScript/backend codebase:

1. **Fragmented Collapsible Header Patterns & Browser-Local Header State:** Several collapsible section headers across **Overview**, **GitHub & CI**, **Memory Explorer**, and **Specs & Log** use separate ad-hoc toggles (`ExoFactory Runtime & Memory Status`, `Recent Pushes`, `Recent Commits`, `Commit Message`, `Open Pull Requests`, `GitHub Actions Workflows`, `Specs, ADRs & Session Log` header, `Open Questions`, `Session Stream` cards) and rely on browser `localStorage` (`mc.explorer.collapsedPanels`, `exofactory.overview.*`), which resets or disappears whenever an owner switches browsers, containers, or devices. Meanwhile, **row-level** drawer expansion inside lists (such as Timeline entries, MCP Server rows, Document rows, and Diff file rows) deserves its own separate architectural review (`005-factory/007-row-interaction.md`) before unification.
2. **Tool Brand Coupling & Internal Schema Jargon in Both UI and Application Code:** Both the user interface and core application types/APIs embed underlying implementation tool names and raw schema identifiers directly (`DEPENDS_ON`, `GOVERNS`, `MAPS_FROM`, `LadybugDB Knowledge Graph`, `Codebase Memory AST Index`, `ladybug-memory`, `AST`, `vecs`, `ladybug` / `ladybugDb` / `triggerLadybugSync` / `readLocalLadybugVolumes` across `src/types.ts`, `src/App.tsx`, `src/components/*`, and `server.ts`). Exposing internal database edge keywords confuses non-developer users, and coupling application domain types directly to today's concrete storage/indexing vendor breaks clean replacement if a backend component is swapped in the future.

## Decision Drivers

* Modularize **all section headers** cleanly onto one canonical collapsible header component (`CollapsibleSectionCard`) without prematurely altering row-level interactions inside tables/lists (`005-factory/007-row-interaction.md`).
* Persist every user's header collapsed/expanded and help-drawer preferences **in our persistent database (`user_preferences` via `GET/PUT /api/user/preferences`) invisibly bound to the currently signed-in user**—eliminating browser `localStorage` header keys completely so preferences follow the signed-in user reliably across containers and devices.
* Present human-oriented, operational language across all UI headings, charts, service status lists, and help drawers—eliminating raw schema tokens (`DEPENDS_ON`, `GOVERNS`, `MAPS_FROM`, `AST`, `vecs`) and third-party database product names from user-facing surfaces.
* Enforce **Hexagonal / Ports-and-Adapters** naming discipline across application code (`src/`, `server.ts`, `src/types.ts`): domain types, React props, API payloads, and backend helpers describe stable capabilities (`architectureGraph`, `MemoryVolumeSlot`, `memoryStoreId`, `syncArchitectureGraph`, `readArchitectureVolumes`), confining vendor-specific tool calls strictly inside concrete driver modules (`scripts/factory/*`).

## Considered Options

* **Option A (Chosen):** Canonical `CollapsibleSectionCard` header architecture + invisible DB-backed per-user preferences (`user_preferences` table, zero `localStorage` for header states) + human-oriented UI copy & vendor-neutral domain code + separate Proposed ADR `005/007` for row interactions
* **Option B:** Keep `localStorage` header keys, ad-hoc inline section headers, and vendor-named domain symbols (`ladybug`, `DEPENDS_ON`, `AST`)

## Decision Outcome

Chosen option: "**Option A (Universal DB-Persisted Header Protocol + Human-Oriented UI & Vendor-Neutral Domain Refactoring)**", because header states belong in per-user database state rather than volatile browser storage, modularizing **headers only** satisfies immediate consistency without bypassing owner review on row behavior (`005/007`), and clean human/capability naming protects both readability and long-term modularity.

### Concrete Accepted Architecture (Scoped Strictly to Headers & Domain Naming)

1. **Universal Modular Header Pattern (`CollapsibleSectionCard` + `useUserHeaderState`):**
   * Provide `useUserHeaderState(panelId, defaultCollapsed)` backed by `GET /api/user/preferences` and `PUT /api/user/preferences` (scoped strictly on the backend to the signed-in user identity `githubLogin || authorEmail` in `user_preferences`, with zero `localStorage` header reads/writes).
   * Apply `CollapsibleSectionCard` uniformly across **section headers only**:
     * **Overview:** `ExoFactory Runtime & Memory Status`, `Provider & Runtime Setup`, `Configured Tiers & Models`.
     * **GitHub & CI:** Wrap `GitActivitySectionHeader` search/sort/action controls cleanly inside `CollapsibleSectionCard` (`rightMeta`) across `Recent Pushes`, `Recent Commits`, `Commit Message`, `Open Pull Requests`, and `GitHub Actions Workflows`.
     * **Specs & Log:** Header wrapper for `Specs, ADRs & Session Log` (leaving internal split document-tree layout intact).
     * **Memory Explorer & Session Stream:** `Open Questions`, `Session Timeline & Full-Text Search`, `Read-Only Session SQL Analytics`, `Record Session Turn or Decision`, plus Coverage/Activity/Docs section cards.
   * **Explicit Scope Boundary:** Row-level expansion/collapse inside lists (Timeline rows, MCP Server rows, Document rows, Diff file rows) is intentionally untouched by this ADR and proposed separately in `005-factory/007-row-interaction.md`.

2. **Human-Oriented Operational UI Taxonomy (Keeping Exact `Live MCP Activity` / `MCP Servers` Labels):**
   Replace raw internal graph edge tokens and database vendor names while keeping **`Live MCP Activity`** and **`MCP Servers`** intact so UI labels remain directly recognizable:
   * **Graph Relationship Labels:**
     * `DEPENDS_ON` -> **Module Dependencies**
     * `GOVERNS` -> **Governing Specs**
     * `MAPS_FROM` -> **Upstream Reference Links**
   * **Coverage & Telemetry Panel Labels:**
     * `LadybugDB Knowledge Graph` -> **Architecture & Policy Memory**
     * `Codebase Memory AST Index` -> **Source Code Index**
     * `Dual-Memory Footprint & Coverage` -> **Architecture vs. Code Coverage**
     * `Live MCP Activity` tab -> **Live MCP Activity** (unchanged)
     * `MCP Servers` panel -> **MCP Servers** (unchanged), listing:
       * `ladybug-memory` -> **Architecture & Policy Store**
       * `codebase-memory` -> **Code Structure Indexer**
       * `decision-model` -> **Decision Evaluator**
     * Overview & card metrics:
       * `LadybugDB: X modules · Y docs` -> `Architecture Memory: X modules · Y docs`
       * `Codebase Memory: N repos` -> `Source Code Index: N repos`
       * `AST` -> **Code Symbols**; `vecs` -> **indexed vectors** (plain human count).

3. **Vendor-Neutral Domain Naming Across Codebase (`src/`, `server.ts`, `src/types.ts`):**
   * Refactor domain types, React props, API payload keys, and server helpers away from concrete database vendor names:
     * `MemoryHealth.ladybug` -> `MemoryHealth.architectureGraph` (maintaining clean read compatibility at the HTTP daemon boundary if an upstream process emits legacy field names).
     * `LadybugVolumeSlot` / `LadybugVolumesSummary` -> `MemoryVolumeSlot` / `MemoryVolumesSummary`.
     * `ProjectInfo.ladybugDb` -> `ProjectInfo.memoryStoreId`.
     * Server orchestrators: `triggerLadybugSync` -> `syncArchitectureGraph`, `readLocalLadybugVolumes` -> `readArchitectureVolumes`, `isLadybugHealthy` -> `isArchitectureGraphHealthy`, `MEMORY_GRAPH_URL` wrapping `LADYBUG_URL`/`LADYBUG_PORT`.
   * Confine concrete driver names (`scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/decision_mcp.py`, `scripts/factory/session_dbos.py`) strictly inside the adapter layer.

### Consequences

* Good, because signed-in users keep their exact collapsed/expanded header and help-drawer preferences automatically across browsers and devices via DB persistence, with zero `localStorage` header pollution.
* Good, because UI surfaces and application types speak clear capability language rather than raw schema tokens (`DEPENDS_ON`) or vendor brand names (`LadybugDB`, `AST`, `vecs`).
* Neutral, because row-level drawer ergonomics are deferred to owner review of `005-factory/007-row-interaction.md` before any row refactoring occurs.

### Confirmation

* Zero UI strings display `DEPENDS_ON`, `GOVERNS`, `MAPS_FROM`, `LadybugDB`, or raw `AST`/`vecs` labels on user-facing panels.
* Static code audit confirms `src/` and non-driver routes in `server.ts` use domain capability names (`architectureGraph`, `MemoryVolume*`, `memoryStoreId`) and zero `localStorage` calls exist for collapsible header state.
* Reloading the browser after signing in and toggling any collapsible section header preserves exact state from `/api/user/preferences`.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/005-dbos-session-stream.md`, `005-factory/007-row-interaction.md`
* Target files: `src/components/CollapsibleSectionCard.tsx`, `src/hooks/useUserHeaderState.ts`, `src/components/GitActivitySectionHeader.tsx`, `src/components/MemoryExplorer.tsx`, `src/components/SpecsEditorPane.tsx`, `src/App.tsx`, `src/types.ts`, `server.ts`, `scripts/factory/session_dbos.py`
