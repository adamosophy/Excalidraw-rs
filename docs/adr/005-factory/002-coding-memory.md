---
status: "accepted"
date: 2026-12-01
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Dual-Layer Coding-Agent Memory and In-Place Docs Sync

## Context and Problem Statement

Autonomous OpenCode sessions running inside Archon need both structural repository understanding (Rust symbols, callers, Markdown/ADR sections, upstream JS/TS reference code) and persistent operational memory (crate dependency graph, governing specs, author-attributed session log, and hard-won engineering guardrails). Furthermore, non-developer project managers need to inspect the knowledge graph and edit specs, ADRs, or `docs/session.md` directly inside Mission Control with immediate memory propagation.

## Decision Drivers

* Index both `Excalidraw-rs` (code, Markdown specs, and ADRs) and the local `excalidraw-upstream` mirror structurally with low memory overhead.
* Provide OpenCode `v2.4.3` with Streamable HTTP (`/mcp`) and SSE (`/sse`) operational memory tools backed by LadybugDB (`RLock` single-writer safety + `INSTALL fts; LOAD fts;` pre-write ordering).
* Ensure edits saved in **Specs & Log** mirror into `/root/.factory-runtime/Excalidraw-rs` and trigger immediate updates in both LadybugDB and `codebase-memory-mcp`.
* Maintain one canonical `docs/session.md` segregated by author email per `AGENTS.md` Rule 4.

## Considered Options

* Dual-layer MCP stack: `codebase-memory-mcp` (`v0.12.1`) for AST/doc structural graphs + supervised Python LadybugDB MCP server (`:3177`) for project memory & operational lessons
* Raw filesystem grep + manual prompt stuffing without persistent graph/FTS memory

## Decision Outcome

Chosen option: "Dual-layer MCP stack: `codebase-memory-mcp` (`v0.12.1`) + supervised Python LadybugDB MCP server (`:3177`)", because `codebase-memory-mcp` continuously indexes code and `.md`/ADR files (`File`, `Section`, `ADR` nodes) across both `Excalidraw-rs` and `excalidraw-upstream`, while LadybugDB preserves architectural crate dependencies, BM25-indexed docs, and operational lessons across resets.

### Consequences

* Good, because `specs` and `docs/session.md` edited in Mission Control's **Specs & Log** pane (`PUT /api/documents/file`) write atomically to `/app/applet` and `/root/.factory-runtime/Excalidraw-rs`, immediately calling LadybugDB `/sync` and `codebase-memory-mcp cli index_repository` while recording daily activity timestamps.
* Good, because **Project Memory & Architecture Explorer** (`src/components/MemoryExplorer.tsx`) renders an interactive 5-layer dependency map, searchable indexed docs, guardrails, and live chronological MCP activity across all connected servers.
* Neutral, because `codebase-memory-mcp`'s built-in `activity.db` only retains volatile container-lifetime daemon/RPC logs, so historical multi-day activity visualization blends persistent Git commit history with live `codebase-memory-mcp` index mtimes and workspace doc edits.

### Confirmation

* `GET /api/memory/health` reports active LadybugDB counts (`crates`, `docs`, `lessons`), `codebase-memory-mcp` indexed repositories, and `connected` status in `opencode mcp list`.

## More Information

* Parent ADR: `005-factory.md`
* Product LadybugDB ADR: `004-collab-memory.md`
* Related files: `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/sync_ladybug_memory.py`, `src/components/MemoryExplorer.tsx`, `src/components/SpecsEditorPane.tsx`, `docs/session.md`
