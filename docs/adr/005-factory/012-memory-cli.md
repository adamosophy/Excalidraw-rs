---
status: "accepted"
date: 2026-12-18
decision-makers: owner (adamosophy@gmail.com)
---

# Unified Memory CLI Wrapper and Automatic Freshness Sync

## Context and Problem Statement

ExoFactory stores operational knowledge, code structure, and session continuity across three separate interfaces: the architecture and policy store (`scripts/factory/ladybug_memory_mcp.py`), structural code indexing (`codebase-memory-mcp`), and the DBOS durable session engine (`scripts/factory/session_dbos.py`). Today, collaborating agents and preview containers must recall separate MCP tool names, CLI flags, repository identifiers, and freshness rules—and often skip indexing checks or fall back to raw file scans when native MCP endpoints are unavailable inside an ephemeral container.

## Decision Drivers

* Provide one predictable, repo-scoped CLI entry point (`scripts/factory/mem.py`) usable identically in ephemeral preview containers, developer machines, CI runners, and the persistent `exosystems.net` host.
* Automatically verify and refresh stale architecture/doc indexes (`--if-changed`) before answering structural or governance queries so decisions never rely on outdated snapshots.
* Reuse existing backends (`ladybug_memory_mcp.py`, `codebase-memory-mcp`, `session_dbos.py`, and Gateway HTTP APIs) without duplicating storage engines or adding background daemons on 2 GB hosts.
* Enforce consistent `repo_id`, `branch`, and `visibility` (`shared` vs. `personal`) scoping and author attribution on every call.

## Considered Options

* **Option A (Chosen):** Unified Python wrapper (`scripts/factory/mem.py`) routing all memory, code-graph, lesson, and DBOS session commands with automatic `--if-changed` freshness sync and Gateway/local fallback.
* **Option B:** Keep separate direct invocations across MCP tools, raw scripts, and ad-hoc REST requests.
* **Option C:** Introduce a new monolithic database daemon replacing LadybugDB, `codebase-memory-mcp`, and DBOS SQLite/PostgreSQL.

## Decision Outcome

Chosen option: "**Option A (Unified Python wrapper `scripts/factory/mem.py` with automatic `--if-changed` freshness sync)**", because one lean CLI gives agents and automation a single low-token contract while preserving our existing dual-layer memory architecture (`005-factory/002`) and durable session backend (`005-factory/005`).

### Concrete Architecture & Command Surface

1. **Single Subcommand Interface (`scripts/factory/mem.py`):**
   * `code-search <query>` / `code-query <symbol>` — queries `codebase-memory-mcp` AST graphs and call paths first, returning concise structured matches before callers resort to raw filesystem scans.
   * `doc-search <query>` — runs BM25/FTS search across ADRs, specs, guides, and historical archive via `ladybug-memory`.
   * `crate-impact <module>` — returns dependencies, dependents, upstream parity references, and governing ADR `GOVERNS` edges for a target module.
   * `lessons` / `record-lesson` — reads or appends permanent operational lessons with explicit author email attribution.
   * `context` / `decide` / `record` — wraps `session_dbos.py` recovery, decision recording, and blow-by-blow turn persistence.
   * `opencode-run --tier <L|M|S>` — dispatches delegated subagent runs through the deterministic runner (`005-factory/013`) while attaching pre-execution checkpoints (`005-factory/014`).
2. **Automatic `--if-changed` Freshness Sync:**
   * Before executing `doc-search`, `crate-impact`, or `code-search`, `mem.py` compares current repository `HEAD` SHA and tracked spec/ADR mtimes against the last recorded sync stamp in `$FACTORY_CACHE_DIR`.
   * Only when changes are detected does it trigger an incremental memory sync (`sync_ladybug_memory.py` / Gateway `/sync`), avoiding unnecessary CPU/disk churn during repeated reads.
3. **Transport Resolution (Local -> Gateway -> Read-Only Fallback):**
   * Automatically routes through local MCP endpoints (`127.0.0.1:3177` / `:3178`) when available, otherwise authenticated Gateway HTTP endpoints (`/api/memory/*`, `/api/session/*`), otherwise local `session_dbos.py` with `EXOFACTORY` env scoping.
   * Returns deterministic structured JSON (`--json`) or compact human-readable plain text so orchestrators spend minimal prompt tokens consuming results.
4. **Implementation Status:** Approved for staged rollout following this ADR; `scripts/factory/mem.py` does not yet exist in the runtime codebase and will be wired alongside `.agents/skills/exofactory-memory/SKILL.md` once implemented.

### Consequences

* Good, because agents and sibling accounts share one concise memory command surface even when native MCP bindings are absent inside preview containers.
* Good, because automatic `--if-changed` syncing prevents stale ADR or module-graph reads without taxing low-RAM hosts.
* Neutral, because underlying storage engines remain unchanged (`005-factory/002`, `005-factory/005`).

### Confirmation

* `python3 -m py_compile scripts/factory/mem.py` passes cleanly.
* Calling `doc-search` and `crate-impact` triggers incremental sync strictly when tracked docs/HEAD change, and `context`/`record` round-trip identically across local and Gateway modes.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `005-factory/005-dbos-session-stream.md`, `005-factory/013-subagent-capture.md`, `005-factory/014-exec-checkpoints.md`, `005-factory/015-tiered-verifier.md`
* Related skill: `.agents/skills/exofactory-memory/SKILL.md`
