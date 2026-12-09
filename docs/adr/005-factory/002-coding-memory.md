---
status: "accepted"
date: 2026-12-05
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Dual-Layer Coding-Agent Memory and In-Place Docs Sync

## Context and Problem Statement

Autonomous OpenCode sessions running inside Archon need both structural repository understanding (Rust symbols, callers, Markdown/ADR sections, upstream JS/TS reference code) and persistent operational memory (crate dependency graph, governing specs, author-attributed session log, and hard-won engineering guardrails). Furthermore, non-developer project managers need to inspect the knowledge graph and edit specs, ADRs, or `docs/session.md` directly inside Mission Control with immediate memory propagation—both locally and when Mission Control proxies memory and doc operations to a persistent low-RAM remote host (`exosystems.net`).

## Decision Drivers

* Partition **ExoFactory** memory into a **two-layer architecture** paired with **GitHub OAuth + GitHub App (AOTA)** authentication (see `005-factory/004-oauth-tenancy.md`):
  1. **Canonical Shared Repo Memory** (`repos/<github_repo_id>/canonical/memory.lbug` and canonical CBM index): shared across collaborators who have verified GitHub read access to that repository ID, synced from committed Git state (`main`, ADRs, specs, `session.md`, verified lessons).
  2. **Per-User Working Overlay** (`tenants/<github_user_id>/repos/<github_repo_id>/branches/<branch_slug>/overlay.lbug`): isolated personal/branch working memory for active unmerged hypotheses and scratch state until merged or promoted.
* Parameterize memory daemon database paths and pool bounds (`FACTORY_CACHE_DIR`, `LADYBUG_DB_PATH`, `LADYBUG_PID_FILE`, `LADYBUG_WATCH_INTERVAL_SEC`, `LADYBUG_IDLE_UNLOAD_SEC`, `LADYBUG_MAX_OPEN_DBS`) so dormant canonical and overlay databases unload automatically via **LRU idle eviction** on constrained `2 GB` hosts.
* Provide OpenCode v2.x+ with Streamable HTTP (`/mcp`) and SSE (`/sse`) operational memory tools backed by unpinned Python `mcp` SDK and `ladybug` (`RLock` single-writer safety + `INSTALL fts; LOAD fts;` pre-write ordering).
* Ensure edits saved in **Specs & Log** mirror into the active repository checkout (`$FACTORY_RUNTIME_DIR/Excalidraw-rs`) and trigger immediate updates in both LadybugDB and `codebase-memory-mcp`, even across remote Gateway boundaries.
* Present **Live MCP Activity** telemetry clearly for non-developer operators by placing **Recent Memory Operations** responsively beside **MCP Servers** (`lg:grid-cols-2`, stacking vertically on narrow screens) such that **Recent Memory Operations** dynamically matches the vertical height driven by **MCP Servers** (expanding to display more rows when individual servers expand, while respecting header collapse controls), making the **Dual-Memory Footprint & Coverage** card stretch its colored data bar rows proportionally via flex-grow layout so the colored bars dynamically adjust height to fill the full card height matching **Per-Module Spec-to-Code Coverage**, and matching the color of every cumulative bar segment directly onto its associated legend labels and numeric values.
* Prevent OpenCode/Python/Git process churn on `2 vCPU` / `2 GiB` hosts by enforcing single-flight in-flight Promise coalescing and TTL/mtime caching on all CLI/SQLite probes (`getOpenCodeInfo`, `probeMcpServers`, `readOpenCodeFreeModels`, `probeCodebaseMemory`, `readCodebaseMemoryActivity`, `readCodebaseMemoryRepoStats`, `readPerCrateCodebaseStats`, `readRepoGitStatus`, `buildMemoryActivityPayload`), eliminating unguarded `force=true` periodic probe storms, preserving last-known activity snapshots across transient timeouts, and throttling foreground-only explorer refreshes without duplicating SSE pushes.

## Considered Options

* Dual-layer unpinned MCP stack with parameterized environment paths, tunable watcher interval, remote Gateway forwarding, single-flight coalesced probes, and fixed-height explorer telemetry
* Raw filesystem grep or uncoalesced per-request CLI spawns causing process saturation on low-CPU hosts

## Decision Outcome

Chosen option: "Dual-layer unpinned MCP stack with parameterized environment paths, tunable watcher interval, remote Gateway forwarding, single-flight coalesced probes, and fixed-height explorer telemetry", because `ladybug_memory_mcp.py` and `codebase-memory-mcp` stay lightweight (~75 MB and ~40 MB RSS) inside systemd memory bounds on `exosystems.net`, while Mission Control shares coalesced cached probes and proxies `/api/memory/*` and `/api/documents/file` cleanly without saturating host CPU or flickering activity lists.

### Consequences

* Good, because `specs` and `docs/session.md` edited in Mission Control's **Specs & Log** pane (`PUT /api/documents/file`) write atomically to the active host workspace and `$FACTORY_RUNTIME_DIR/Excalidraw-rs`, immediately calling LadybugDB `/sync` and `codebase-memory-mcp cli index_repository` (and forwarding to the remote Gateway when connected to `exosystems.net`).
* Good, because **Project Memory & Architecture Explorer** (`src/components/MemoryExplorer.tsx`) renders **Recent Memory Operations** beside **MCP Servers** on desktop screens (locked to **MCP Servers**'s active height), expands **Dual-Memory Footprint & Coverage** colored data bars proportionally via flex-grow tracks to eliminate bottom whitespace alongside **Per-Module Spec-to-Code Coverage**, enforces strict color parity between every cumulative progress bar segment and its corresponding label/value pairs across all four telemetry charts, and retains smooth, non-flickering Live MCP Activity streams under single-flight gateway caching.
* Neutral, because `LADYBUG_WATCH_INTERVAL_SEC` defaults to `5s` locally and `15s` on low-RAM remote hosts (`setup-exosystems-host.sh`) to reduce unnecessary disk polling.

### Confirmation

* `GET /api/memory/health`, `GET /api/memory/graph`, and `GET /api/memory/activity` report active LadybugDB counts (`crates`, `docs`, `lessons`), live `codebaseStats`, and MCP latency events both locally and over the authenticated remote Gateway.

## More Information

* Parent ADR: `005-factory.md`
* Product LadybugDB ADR: `004-collab-memory.md`
* Related files: `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/sync_ladybug_memory.py`, `scripts/factory/setup-exosystems-host.sh`, `server.ts`, `src/components/MemoryExplorer.tsx`, `src/components/SpecsEditorPane.tsx`, `docs/session.md`
