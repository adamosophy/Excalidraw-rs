---
status: "accepted"
date: 2026-12-05
updated: 2026-12-11
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Dual-Layer Coding-Agent Memory and In-Place Docs Sync

## Context and Problem Statement

Autonomous OpenCode sessions running inside Archon need both structural repository understanding (Rust symbols, callers, Markdown/ADR sections, upstream JS/TS reference code) and persistent operational memory (crate dependency graph, governing specs, author-attributed session log, and hard-won engineering guardrails). Furthermore, non-developer project managers need to inspect the knowledge graph, review live MCP telemetry, and open, edit, or update statuses on specs, ADRs, and `docs/session.md` directly inside Mission Control with immediate memory propagation—both locally and when Mission Control proxies memory and doc operations to a persistent low-RAM remote host (`exosystems.net`).

## Decision Drivers

* Partition **ExoFactory** memory into a **two-layer architecture** paired with **GitHub OAuth + GitHub App (AOTA)** authentication (see `005-factory/004-oauth-tenancy.md`) plus the **DBOS Durable Session Stream** (`005-factory/005-dbos-session-stream.md`):
  1. **Canonical Shared Repo Memory** (`repos/<github_repo_id>/canonical/memory.lbug`, canonical CBM index, and `visibility = 'shared'` DBOS session events): shared across collaborators who have verified GitHub read access to that repository ID, synced from committed Git state (`main`, ADRs, specs, verified lessons, and live DBOS session history while keeping `docs/session.md` frozen as historical archive).
  2. **Per-User Working Overlay** (`tenants/<github_user_id>/repos/<github_repo_id>/branches/<branch_slug>/overlay.lbug` and `visibility = 'personal'` DBOS session events): isolated personal/branch working memory for active unmerged hypotheses and scratch state until merged or promoted.
* Parameterize memory daemon database paths and pool bounds (`FACTORY_CACHE_DIR`, `LADYBUG_DB_PATH`, `LADYBUG_PID_FILE`, `LADYBUG_WATCH_INTERVAL_SEC`, `LADYBUG_IDLE_UNLOAD_SEC`, `LADYBUG_MAX_OPEN_DBS`) so dormant canonical and overlay databases unload automatically via **LRU idle eviction** on constrained `2 GB` hosts.
* Provide OpenCode v2.x+ with Streamable HTTP (`/mcp`) and SSE (`/sse`) operational memory and DBOS session-recovery tools backed by unpinned Python `mcp`, `ladybug`, and `dbos` (`RLock` single-writer safety + `INSTALL fts; LOAD fts;` pre-write ordering).
* Ensure edits saved in **Specs & Log** mirror into the active repository checkout (`$FACTORY_RUNTIME_DIR/Excalidraw-rs`), trigger immediate updates in LadybugDB and `codebase-memory-mcp`, and record durable DBOS events even across remote Gateway boundaries.
* Standardize **Memory Explorer** top-level cards (**Session Stream**, **MCP Servers**, **Recent Memory Operations**, and **Indexed Docs**) on a reusable `CollapsibleSectionCard` header pattern (`src/components/CollapsibleSectionCard.tsx`) where the entire header bar persistently collapses or expands the card (`useUserHeaderState` via `/api/user/preferences`), and a dedicated chevron icon immediately right of the title toggles a plain-English explanation banner describing what the block measures and how to interpret its value.
* Enforce clean responsive geometry across **Live MCP Activity**:
  1. **Recent Memory Operations** sits beside **MCP Servers** (`lg:grid-cols-2`), matching **MCP Servers**'s active height when both are expanded.
  2. Below Row 1, `src/components/ActivityMetricsTabs.tsx` consolidates the four telemetry views—**Architecture vs. Code Coverage**, **Per-Module Spec-to-Code Coverage**, **Service Latency & Operation Mix**, and **Retrieval & Decision Offload**—with a persistent **Tabs | 4 Panels** layout toggle (`useUserHeaderState` via `/api/user/preferences`): **Tabs** mode renders one keyboard-accessible (`ArrowLeft`/`ArrowRight`) single-elevation switcher with live tabular summary and collapsible explanation drawer, while **4 Panels** mode renders all four views side-by-side in two height-matched `lg:grid-cols-2` `CollapsibleSectionCard` rows.
  3. Inside **Architecture vs. Code Coverage**, every colored data bar row across both `Architecture & Policy Store` and `Code Structure Index` columns locks to identical responsively computed CSS Grid row tracks (`1fr` per data bar row with balanced row slots) so rows never render at mismatched heights.
* Enforce explicit viewport-scoped geometry for the **Architecture Map** and **Module Inspector**:
  1. **Desktop (`>= 1024px`):** Side-by-side split layout where the Architecture Map height governs the Module Inspector height and overflow scrolls cleanly within the inspector pane.
  2. **Mobile Portrait & Landscape (`< 1024px`):** Single-column stacked flow where the Module Inspector renders below the map at its full intrinsic content height without flex compression or nested inner scrollbars, preventing short landscape viewports from collapsing the inspector to zero height.
* Provide an inline split-pane reader/editor inside **Indexed Docs** (`MemoryExplorer.tsx`):
  1. Remove standalone `Open Document` buttons; make each document row itself clickable to open its inline viewer beside the list, and clicking the open row again closes the viewer panel.
  2. Place a mirror opposite-facing close icon (`PanelRightClose`) immediately to the right of the left-panel collapse toggle (`PanelLeftClose`/`PanelLeftOpen`) in the open document renderer's top-left corner to close the document viewer.
  3. Render an interactive status dropdown on the right side of each row (isolated from row-click toggling) with its status-changed date directly beneath it, backed by `PATCH /api/documents/status` (updating YAML frontmatter `status`/`updated` on frontmatter files or `docs/doc-status.json` for plain Markdown docs, mirroring to `REPO_DIR`, and syncing LadybugDB `/sync`).
* Prevent OpenCode/Python/Git process churn on `2 vCPU` / `2 GiB` hosts by enforcing single-flight in-flight Promise coalescing and TTL/mtime caching on all CLI/SQLite probes (`getOpenCodeInfo`, `probeMcpServers`, `readOpenCodeFreeModels`, `probeCodebaseMemory`, `readCodebaseMemoryActivity`, `readCodebaseMemoryRepoStats`, `readPerCrateCodebaseStats`, `readRepoGitStatus`, `buildMemoryActivityPayload`), eliminating unguarded `force=true` periodic probe storms, preserving last-known activity snapshots across transient timeouts, and throttling foreground-only explorer refreshes without duplicating SSE pushes.

## Considered Options

* Modular `CollapsibleSectionCard` top-level panels paired with a dual-mode `ActivityMetricsTabs` (`Tabs` / `4 Panels` toggle) telemetry component, balanced CSS Grid footprint bars, inline split-pane doc toggling, and filesystem/frontmatter status persistence via `PATCH /api/documents/status`
* Raw filesystem grep or uncoalesced per-request CLI spawns with separate stacked telemetry cards and external-only document viewing

## Decision Outcome

Chosen option: "Modular `CollapsibleSectionCard` top-level panels paired with a dual-mode `ActivityMetricsTabs` (`Tabs` / `4 Panels` toggle) telemetry component, balanced CSS Grid footprint bars, inline split-pane doc toggling, and filesystem/frontmatter status persistence via `PATCH /api/documents/status`", because non-developer operators can choose between compact tabbed inspection and full 2x2 side-by-side comparison without losing per-panel collapse or contextual explanations, zero wasted chart whitespace or uneven bars, rapid in-modal document reading/editing without losing tab context, and truthful persisted document statuses across LadybugDB syncs and remote Gateways.

### Consequences

* Good, because `specs`, `docs/adr/*`, and `docs/session.md` edited in Mission Control (`PUT /api/documents/file` and `PATCH /api/documents/status`) write atomically to the workspace and `$FACTORY_RUNTIME_DIR/Excalidraw-rs`, extract real YAML frontmatter or `docs/doc-status.json` status and change dates in `sync_ladybug_memory.py`, `ladybug_memory_mcp.py`, and `server.ts`, and forward transparently across `REMOTE_CONFIG` Gateways.
* Good, because **Project Memory & Architecture Explorer** (`src/components/MemoryExplorer.tsx`) shares one modular `CollapsibleSectionCard` pattern across **Session Stream**, top-row **Live MCP Activity** cards, and **Indexed Docs**, toggles `src/components/ActivityMetricsTabs.tsx` seamlessly between unified 4-tab mode and 2x2 side-by-side `4 Panels` mode, preserves desktop side-by-side height-matched inspection while ensuring the Module Inspector always opens at full unclipped height below the Architecture Map in both mobile portrait and landscape orientations, locks **Architecture vs. Code Coverage** rows to uniform height, and supports click-row toggling + inline status controls in **Indexed Docs**.
* Neutral, because `LADYBUG_WATCH_INTERVAL_SEC` defaults to `5s` locally and `15s` on low-RAM remote hosts (`setup-exosystems-host.sh`) to reduce unnecessary disk polling.

### Confirmation

* `GET /api/memory/health`, `GET /api/memory/graph`, and `GET /api/memory/activity` report real extracted `status` and `statusChangedAt` values per indexed doc, live `codebaseStats`, and MCP latency events both locally and over the authenticated remote Gateway, while `PATCH /api/documents/status` updates document state and persists across reloads.

## More Information

* Parent ADR: `005-factory.md`
* Product LadybugDB ADR: `004-collab-memory.md`
* Related files: `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/sync_ladybug_memory.py`, `scripts/factory/setup-exosystems-host.sh`, `server.ts`, `src/types.ts`, `src/components/ActivityMetricsTabs.tsx`, `src/components/CollapsibleSectionCard.tsx`, `src/components/MemoryExplorer.tsx`, `src/components/SpecsEditorPane.tsx`, `docs/doc-status.json`, `docs/session.md`
