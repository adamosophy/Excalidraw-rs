---
status: "proposed"
date: 2026-12-10
updated: 2026-12-12
decision-makers: owner (adamosophy@gmail.com)
---

# Replace Text-Only `docs/session.md` Tracking with DBOS Durable Session Streaming

## Context and Problem Statement

`Excalidraw-rs` previously recorded session continuity strictly through author-attributed text blocks appended to a single repository file (`docs/session.md`), which entered LadybugDB and `codebase-memory-mcp` only when edits were committed or synced. Multi-account AI Studio sessions and collaborators working across containers could not share uncommitted turn history, architectural decisions, open questions, or post-compaction recovery context through committed Markdown alone without merge conflicts or lost context during context-window compaction.

We audited the sibling **ExoNovel** repository's DBOS implementation (`sync-console/server/sessionDbos.ts`, `sync-console/server/neonDb.ts`, `sync-console/src/components/MemoryToolingPanel.tsx`, `scripts/memory/mem.py`, `AGENTS.md` Rule 26) alongside current **DBOS** SDK capabilities:
1. `@dbos-inc/dbos-sdk` (TypeScript, v5.7+) requires a running PostgreSQL server (`systemDatabaseUrl`) and has no native SQLite backend; when Postgres is absent or unpooled is unavailable, ExoNovel drops out of DBOS checkpointing (`durableViaDbos: false`) or errors on SQL queries.
2. **Python `dbos` SDK** (v3.7+) natively supports **both PostgreSQL (`DBOS_DATABASE_URL` or `NEON_API_KEY` -> isolated `exofactory` DB) and durable SQLite (`sqlite:///...`)** with full `@DBOS.workflow()` and `@DBOS.step()` checkpointing—allowing genuine DBOS workflow durability backed centrally by Neon PostgreSQL whenever `NEON_API_KEY` or `DBOS_DATABASE_URL` is configured, while failing over seamlessly to durable local WAL SQLite (`$CACHE_DIR/dbos/dbos-session.sqlite`) when offline.
3. ExoNovel's schema omits multi-repository (`repo_id`), branch, and two-layer visibility (`shared` vs. `personal`) isolation, scans unindexed `metadata::text ILIKE` rows without relevance ranking (`ts_rank`/`bm25`), and relies on a volatile in-memory `Set(500)` cache for CI deduplication—whereas ExoNovel's SQL Query View UI provides valuable operator ergonomics (manual presets, expandable editor, paginated 200-row output, inline telemetry, collapsible result body, and dynamic column-aware filter dropdowns) and Rule 26 enforces thorough blow-by-blow `chat-turn` / `decision` / `discussion` / `opencode-run` capture.

## Decision Drivers

* Share blow-by-blow session turns, decisions, open questions, and compaction recovery context across collaborators and AI Studio accounts immediately via centralized Neon PostgreSQL (`exofactory` database, strictly isolated from `exonovel`) and Gateway APIs.
* Fix every architectural gap identified in ExoNovel's DBOS backend (real SQLite + Postgres DBOS checkpointing, repo/visibility scoping, ranked metadata-aware FTS, DB-backed idempotency, cursor pagination, and automatic lifecycle + `opencode-run` capture) while adopting ExoNovel's Rule 26 capture standard and Read-Only SQL UI ergonomics.
* Fit cleanly inside the `2 GB` `exosystems.net` host memory envelope by hosting the Python `dbos` + `psycopg[binary]` engine inside the existing `exofactory-ladybug.service` (`127.0.0.1:3177`) runtime instead of adding another local database daemon or extra Node runtime on the VPS.
* Freeze `docs/session.md` as historical archive only, removing append-only hand edits while preserving existing recorded history (`AGENTS.md` Rule 4).

## Considered Options

* **Option A (Chosen): Dual-Engine Python `dbos` Durable Session Stream (`Neon API / DBOS_DATABASE_URL` Isolated `exofactory` PostgreSQL + `SQLite WAL + FTS5` Fallback) + Rule 26 Capture, `opencode-run` Delegation, Repository/Visibility Isolation, and Paginated Dynamic-Filter SQL UI**
* **Option B:** Require `@dbos-inc/dbos-sdk` (TypeScript) against a single unisolated database or silent un-checkpointed fallbacks
* **Option C:** Keep append-only text logs in `docs/session.md`

## Decision Outcome

Chosen option: "**Option A (Dual-Engine Python `dbos` Durable Session Stream + Isolated Neon `exofactory` PostgreSQL + Rule 26 Capture & Paginated Dynamic-Filter SQL UI)**".

### Concrete Architecture & ExoNovel Parity + Improvements Adopted Here

1. **Isolated Neon PostgreSQL Auto-Resolution (`NEON_API_KEY`) & Zero-Drop DBOS Durability:**
   * Runs inside `ladybug-venv` (`rehydrate.sh` installs `dbos`, `aiosqlite`, and `psycopg[binary]`) using `@DBOS.workflow()` and `@DBOS.step()`.
   * Connection precedence matches ExoNovel while maintaining strict multi-project isolation:
     1. Explicit `DBOS_DATABASE_URL` (if provided);
     2. `NEON_API_KEY` automatically resolves an unpooled PostgreSQL URI (`pooled=false`) via Neon REST API v2 for `NEON_PROJECT_ID`, `NEON_BRANCH_NAME` (`production`), `NEON_DATABASE_NAME` (`exofactory`—strictly isolated from ExoNovel's `exonovel` database), and `NEON_ROLE_NAME`;
     3. Durable SQLite WAL (`$CACHE_DIR/dbos/dbos-session.sqlite`) remains the automatic local/offline fallback whenever Postgres is unset or unreachable.
   * Local Thin Standby fallback in `server.ts` passes `withOpenCodeConfigEnv(loadFactoryEnv())` and `LADYBUG_VENV_PY` (or `python3`) directly into `scripts/factory/session_dbos.py` so CLI execution inherits `NEON_API_KEY` / `DBOS_DATABASE_URL` and MCP config cleanly.
2. **Multi-Repo & Two-Layer Visibility Partitioning (`005-factory/004-oauth-tenancy.md`):**
   * Every row stores `repo_id`, `branch`, `visibility` (`'shared' | 'personal'`), `author_email`, `github_login`, `session_id`, `action_type`, `title`, `summary`, `files_changed`, `status`, `metadata`, `workflow_id`, and `created_at`—preventing cross-repo leakage and isolating unshared personal scratch notes from collaborator queries.
3. **Rule 26 Blow-by-Blow Chat Capture & Metadata-Aware Ranked FTS:**
   * Adopts ExoNovel's **Rule 26** (`AGENTS.md` and `.agents/skills/exofactory-memory/SKILL.md`) supporting `chat-turn`, `decision`, `discussion`, `work`, `ci-check`, `doc-edit`, `tool-upgrade`, `schema`, and lifecycle event types with structured `metadata` (`userPrompt`, `decisions`, `assistantSummary`, `openQuestions`).
   * Indexes all structured metadata fields directly inside SQLite FTS5 (`bm25`) and PostgreSQL `TSVECTOR` (`ts_rank`), eliminating full-table unindexed scans.
4. **Deterministic OpenCode `L` (`hy4-flash-free`) Delegation with DBOS Checkpointing (`opencode-run`):**
   * `scripts/factory/session_dbos.py opencode-run --tier L` validates that only live-verified zero-cost models (such as `opencode/hy4-flash-free`) are used, runs OpenCode with explicit `OPENCODE_CONFIG_DIR` / `XDG_CONFIG_HOME` pointing to the 3 configured MCP servers (`ladybug-memory`, `codebase-memory`, `decision-model`), inspects changed workspace files and output, and deterministically records a DBOS `work` / `chat-turn` event even if the delegated model omits calling `session_record` itself.
5. **ExoNovel-Parity Read-Only SQL Workbench (`server.ts`, `session_dbos.py`, `MemoryExplorer.tsx`):**
   * Enforces single-statement `SELECT`/`WITH` validation (comment/string stripping, banned DDL/DML keywords, banned Postgres system functions and SQLite `PRAGMA`/`ATTACH`/`load_extension` guards) executed under `READ ONLY` isolation (`PRAGMA query_only = ON` + `mode=ro` URI on SQLite; `BEGIN READ ONLY` + `SET LOCAL statement_timeout = '3000ms'` on Postgres).
   * Server executes `COUNT(*)` + `LIMIT`/`OFFSET` pagination (`page`, `pageSize = 200`, `totalRows`, `totalPages`).
   * **SQL Query View UI** inside **Session Stream** matches ExoNovel verbatim: preset buttons load SQL into the editor without auto-executing; the editor expands vertically when unrun or collapsed; clicking blue **Run SQL Query** executes page `1`; inline stats (`1–N of totalRows rows (X shown) · Tms`) share a persistently collapsible result header; and the result body renders **dynamic column-aware filter controls** (up to 4 auto-detected categorical `<select>` dropdowns for columns with `2–25` distinct scalar values `<= 48` chars, plus target-column/all-column search `<select>` + `<input>`, `Clear` button, sticky-header table, and `Previous` / `Page X of Y` / `Next` controls).
6. **Automatic Lifecycle Capture, Compaction Recovery & Archive Policy:**
   * `server.ts` records durable session events automatically on repository commits, pushes, CI dispatches, document/status edits, and tool upgrades, forwards `author` and `sort` (`newest | oldest | author | action | status`) cleanly on `/api/session/events` while enforcing strict actor-bound personal-note isolation, and exposes MCP tools (`session_context`, `session_record`, `session_search`, `session_sql`) plus expandable prompt/decision/open-question timeline drawers. `docs/session.md` remains frozen as historical archive only.

### Confirmation

* `NEON_API_KEY` resolves an isolated `exofactory` PostgreSQL database on Neon without reading or writing ExoNovel's `exonovel` database.
* `scripts/factory/session_dbos.py` passes `py_compile`, executes paginated read-only SQL queries, runs `opencode-run` with automatic DBOS capture, and rejects DML/DDL/PRAGMA injection.
* **Session Stream** renders ExoNovel-parity Read-Only SQL controls (manual presets, blue **Run SQL Query**, dynamic categorical + column-targeted filters, and 200-row pagination) and `compile_applet` + `lint_applet` pass cleanly.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/002-coding-memory.md`, `005-factory/004-oauth-tenancy.md`
* Related files: `scripts/factory/session_dbos.py`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/rehydrate.sh`, `scripts/factory/setup-exosystems-host.sh`, `server.ts`, `src/types.ts`, `src/components/MemoryExplorer.tsx`, `.agents/skills/exofactory-memory/SKILL.md`, `AGENTS.md`, `.env.example`, `.env.exosystems.example`, `docs/session.md`
