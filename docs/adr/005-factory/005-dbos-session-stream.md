---
status: "accepted"
date: 2026-12-10
updated: 2026-12-10
decision-makers: owner (adamosophy@gmail.com)
---

# Replace Text-Only `docs/session.md` Tracking with DBOS Durable Session Streaming

## Context and Problem Statement

`Excalidraw-rs` previously recorded session continuity strictly through author-attributed text blocks appended to a single repository file (`docs/session.md`), which entered LadybugDB and `codebase-memory-mcp` only when edits were committed or synced. Multi-account AI Studio sessions and collaborators working across containers could not share uncommitted turn history, architectural decisions, open questions, or post-compaction recovery context through committed Markdown alone without merge conflicts or lost context during context-window compaction.

We audited the sibling **ExoNovel** repository's DBOS implementation (`sync-console/server/sessionDbos.ts`, `scripts/memory/mem.py`, `docs/adr/014-agent-memory.md`) alongside current **DBOS** SDK capabilities:
1. `@dbos-inc/dbos-sdk` (TypeScript, v5.7+) requires a running PostgreSQL server (`systemDatabaseUrl`) and has no native SQLite backend; when Postgres is absent or unpooled is unavailable, ExoNovel drops out of DBOS checkpointing (`durableViaDbos: false`) or errors on SQL queries.
2. **Python `dbos` SDK** (v3.7+) natively supports **both PostgreSQL (`DBOS_DATABASE_URL`) and durable SQLite (`sqlite:///...`)** with full `@DBOS.workflow()` and `@DBOS.step()` checkpointing—allowing genuine DBOS workflow durability inside our `2 GB` `exosystems.net` host (`ladybug-venv`) with zero extra database server RAM, while remaining ready to promote directly to centralized PostgreSQL whenever `DBOS_DATABASE_URL` is configured.
3. ExoNovel's schema omits multi-repository (`repo_id`), branch, and two-layer visibility (`shared` vs. `personal`) isolation, scans unindexed `metadata::text ILIKE` rows without relevance ranking (`ts_rank`/`bm25`), and relies on a volatile in-memory `Set(500)` cache for CI deduplication.

## Decision Drivers

* Share blow-by-blow session turns, decisions, open questions, and compaction recovery context across collaborators and AI Studio accounts immediately via a centralized Gateway store.
* Fix every architectural gap identified in ExoNovel's DBOS design (real SQLite + Postgres DBOS checkpointing, repo/visibility scoping, ranked metadata-aware FTS, DB-backed idempotency, cursor pagination, and automatic lifecycle capture).
* Fit cleanly inside the `2 GB` `exosystems.net` host memory envelope by hosting the Python `dbos` engine inside the existing `exofactory-ladybug.service` (`127.0.0.1:3177`) runtime instead of adding another PostgreSQL daemon or Node runtime dependency on the VPS.
* Freeze `docs/session.md` as historical archive only, removing append-only hand edits while preserving existing recorded history (`AGENTS.md` Rule 4).

## Considered Options

* **Option A (Chosen): Dual-Engine Python `dbos` Durable Session Stream (`SQLite WAL + FTS5` / optional `PostgreSQL` via `DBOS_DATABASE_URL`) + Repository/Visibility Isolation + Gateway Proxy & Memory Explorer Integration, Freezing `docs/session.md`**
* **Option B:** Require `@dbos-inc/dbos-sdk` (TypeScript) with an external managed PostgreSQL server or silent un-checkpointed fallbacks
* **Option C:** Keep append-only text logs in `docs/session.md`

## Decision Outcome

Chosen option: "**Option A (Dual-Engine Python `dbos` Durable Session Stream + Repository/Visibility Isolation + Gateway Proxy & Memory Explorer Integration, Freezing `docs/session.md`)**".

### Concrete Improvements Over ExoNovel Adopted Here

1. **Zero-Drop DBOS Durability Across Both SQLite & Postgres (`dbos` Python SDK):**
   * Runs inside existing `ladybug-venv` (`rehydrate.sh` + `ladybug_memory_mcp.py` on `:3177`) using `@DBOS.workflow()` and `@DBOS.step()` against either PostgreSQL (`DBOS_DATABASE_URL`, with local SQLite spillover if momentarily unreachable) or durable SQLite (`$CACHE_DIR/dbos/dbos-session.sqlite` in `WAL` mode). Local Thin Standby fallback in `server.ts` invokes `scripts/factory/session_dbos.py` directly on the exact same schema, BM25 FTS5 search, and read-only SQL guards when `:3177` is offline.
2. **Multi-Repo & Two-Layer Visibility Partitioning (`005-factory/004-oauth-tenancy.md`):**
   * Every row stores `repo_id`, `branch`, `visibility` (`'shared' | 'personal'`), `author_email`, `github_login`, `session_id`, `action_type`, `title`, `summary`, `files_changed`, `status`, `metadata`, `workflow_id`, and `created_at`—preventing cross-repo leakage and isolating unshared personal branch scratch notes from collaborator queries.
3. **Ranked Metadata-Aware FTS (`FTS5` `bm25` / Postgres `TSVECTOR` + `ts_rank`):**
   * Indexes `userPrompt`, `decisions`, `assistantSummary`, `openQuestions`, `author_email`, `github_login`, `repo_id`, `title`, `summary`, and `files_text` directly inside the FTS index, eliminating full-table `metadata::text ILIKE` scans.
4. **DB-Backed Idempotency & Cursor Pagination:**
   * Replaces volatile in-memory `Set` caches with database `UNIQUE(event_id)` upserts and deterministic workflow IDs, plus `beforeId` cursor pagination on timeline feeds.
5. **Hardened Read-Only SQL Execution:**
   * Enforces single-statement `SELECT`/`WITH` validation (comment/string stripping, banned DDL/DML keywords, banned Postgres system functions and SQLite `PRAGMA`/`ATTACH`/`load_extension` guards) executed under `READ ONLY` isolation (`PRAGMA query_only = ON` + `mode=ro` URI on SQLite; `BEGIN READ ONLY` + `SET LOCAL statement_timeout = '3000ms'` on Postgres).
6. **Automatic Lifecycle Capture, Compaction Recovery & UI Workbench:**
   * `server.ts` records durable session events automatically on repository commits, pushes, CI dispatches, document/status edits, and tool upgrades, while exposing `/api/session/*` (proxied over `REMOTE_CONFIG`), MCP tools (`session_context`, `session_record`, `session_search`, `session_sql`), CLI (`scripts/factory/session_dbos.py`), and a **Session Stream** tab + Read-Only SQL Workbench inside **Memory Explorer**.
   * `docs/session.md` receives a frozen historical archive header and is no longer appended for active session turns.

### Confirmation

* `scripts/factory/session_dbos.py` passes `py_compile`, records and queries DBOS workflow-backed `session_events`, performs ranked FTS search, and rejects DML/DDL/PRAGMA injection in read-only SQL checks.
* `GET /api/session/status`, `GET /api/session/context`, `GET /api/session/events`, `POST /api/session/events`, and `POST /api/session/sql` stay protected behind Gateway authentication and CSRF origin checks, proxy seamlessly across `REMOTE_CONFIG`, and power the **Session Stream** tab inside **Memory Explorer**.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `005-factory/004-oauth-tenancy.md`
* Related files: `scripts/factory/session_dbos.py`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/rehydrate.sh`, `scripts/factory/setup-exosystems-host.sh`, `server.ts`, `src/types.ts`, `src/components/MemoryExplorer.tsx`, `.agents/skills/exofactory-memory/SKILL.md`, `docs/session.md`
