---
status: "accepted"
date: 2026-12-10
updated: 2026-12-12
decision-makers: owner (adamosophy@gmail.com)
---

# Replace Text-Only `docs/session.md` Tracking with DBOS Durable Session Streaming

## Context and Problem Statement

`Excalidraw-rs` previously recorded session continuity strictly through author-attributed text blocks appended to a single repository file (`docs/session.md`), which entered workspace memory only when edits were committed or synced. Multi-account AI Studio sessions and collaborators working across containers could not share uncommitted turn history, architectural decisions, open questions, or post-compaction recovery context through committed Markdown alone without merge conflicts or lost context during context-window compaction.

We audited the sibling **ExoNovel** repository's DBOS implementation (`sync-console/server/sessionDbos.ts`, `sync-console/server/neonDb.ts`, `sync-console/src/components/MemoryToolingPanel.tsx`, `scripts/memory/mem.py`, `AGENTS.md` Rule 26) alongside current **DBOS** SDK capabilities:
1. `@dbos-inc/dbos-sdk` (TypeScript, v5.7+) requires a running PostgreSQL server (`systemDatabaseUrl`) and has no native SQLite backend; when Postgres is absent or unpooled is unavailable, ExoNovel drops out of DBOS checkpointing (`durableViaDbos: false`) or errors on SQL queries.
2. **Python `dbos` SDK** (v3.7+) natively supports **both PostgreSQL (`DBOS_DATABASE_URL` or `NEON_API_KEY` -> isolated `exofactory` DB) and durable SQLite (`sqlite:///...`)** with full `@DBOS.workflow()` and `@DBOS.step()` checkpointing—allowing genuine DBOS workflow durability backed centrally by Neon PostgreSQL whenever `NEON_API_KEY` or `DBOS_DATABASE_URL` is configured, while failing over seamlessly to durable local WAL SQLite (`$CACHE_DIR/dbos/dbos-session.sqlite`) when offline.
3. ExoNovel's schema omits multi-repository (`repo_id`), branch, and two-layer visibility (`shared` vs. `personal`) isolation, scans unindexed `metadata::text ILIKE` rows without relevance ranking (`ts_rank`/`bm25`), and relies on a volatile in-memory `Set(500)` cache for CI deduplication—whereas ExoNovel's SQL Query View UI provides valuable operator ergonomics (manual presets, expandable editor, paginated 200-row output, inline telemetry, collapsible result body, and dynamic column-aware filter dropdowns) and Rule 26 enforces thorough blow-by-blow `chat-turn` / `decision` / `discussion` / `opencode-run` capture.

## Decision Drivers

* Share blow-by-blow session turns, decisions, open questions, post-upgrade Archon boot histories, and compaction recovery context across collaborators and AI Studio accounts immediately via centralized Neon PostgreSQL (`exofactory` database, strictly isolated from `exonovel`) and Gateway APIs.
* Fix every architectural gap identified in ExoNovel's DBOS backend (real SQLite + Postgres DBOS checkpointing, repo/visibility scoping, ranked metadata-aware FTS, DB-backed idempotency, cursor pagination, interactive Open Questions resolution, and automatic lifecycle + `opencode-run` capture) while adopting ExoNovel's Rule 26 capture standard and Read-Only SQL UI ergonomics.
* Enforce **Zero Unjustified Caps or Arbitrary Cutoffs** (`engineering.md`): record and render complete changed-file lists, complete open-question queues, complete activity/decision lists, and complete session timeline metadata without artificial `[:4]`, `[:6]`, `[:15]`, `[:60]`, or `[:120]` slices, explicitly documenting only genuine safety bounds (`3000ms` ad-hoc read-only Postgres `statement_timeout` and `200`-row paginated SQL page windows).
* Fit cleanly inside the `2 GB` `exosystems.net` host memory envelope by hosting the Python `dbos` + `psycopg[binary]` engine inside the existing memory service (`127.0.0.1:3177`) runtime instead of adding another local database daemon or extra Node runtime on the VPS.
* Freeze `docs/session.md` as historical archive only, removing append-only hand edits while preserving existing recorded history (`AGENTS.md` Rule 4).

## Considered Options

* **Option A (Chosen):** Dual-Engine Python `dbos` Durable Session Stream (`Neon API / DBOS_DATABASE_URL` Isolated `exofactory` PostgreSQL + `SQLite WAL + FTS5` Fallback) + Rule 26 Capture, Unbounded File/Question Completeness, Interactive Open Questions Triage, Paginated Dynamic-Filter SQL UI, and Operator-First Panel Ordering
* **Option B:** Require `@dbos-inc/dbos-sdk` (TypeScript) against a single unisolated database or arbitrary display truncation
* **Option C:** Keep append-only text logs in `docs/session.md`

## Decision Outcome

Chosen option: "**Option A (Dual-Engine Python `dbos` Durable Session Stream + Isolated Neon `exofactory` PostgreSQL + Interactive Open Questions, Unbounded Completeness & Operator-First Ordering)**".

### Concrete Architecture & Accepted Features

1. **Isolated Neon PostgreSQL Auto-Resolution (`NEON_API_KEY`) & Zero-Drop DBOS Durability:**
   * Runs inside the Python service environment (`dbos`, `aiosqlite`, `psycopg[binary]`) using `@DBOS.workflow()` and `@DBOS.step()`.
   * Connection precedence matches ExoNovel while maintaining strict multi-project isolation:
     1. Explicit `DBOS_DATABASE_URL` (if provided);
     2. `NEON_API_KEY` automatically resolves an unpooled PostgreSQL URI (`pooled=false`) via Neon REST API v2 for `NEON_PROJECT_ID`, `NEON_BRANCH_NAME` (`production`), `NEON_DATABASE_NAME` (`exofactory`—strictly isolated from ExoNovel's `exonovel` database), and `NEON_ROLE_NAME`;
     3. Durable SQLite WAL (`$CACHE_DIR/dbos/dbos-session.sqlite`) remains the automatic local/offline fallback whenever Postgres is unset or unreachable.
   * Local Thin Standby fallback in `server.ts` passes `withOpenCodeConfigEnv(loadFactoryEnv())` and configured Python interpreter directly into `scripts/factory/session_dbos.py`.
2. **Multi-Repo, Two-Layer Visibility Partitioning & Per-User Header Preferences Storage:**
   * Every session event row stores `repo_id`, `branch`, `visibility` (`'shared' | 'personal'`), `author_email`, `github_login`, `session_id`, `action_type`, `title`, `summary`, `files_changed`, `status`, `metadata`, `workflow_id`, and `created_at`.
   * Both SQLite and PostgreSQL schemas also maintain `user_preferences (user_key, pref_key, pref_value, updated_at)` and `resolved_questions (question_key, parent_event_id, question_text, resolution_decision_id, answer_text, resolved_by_login, resolved_by_email, doc_path, repo_id, branch, visibility, resolved_at)` so DB-backed UI header preferences and Open Question resolutions persist identically across browsers and sessions.
3. **Rule 26 Blow-by-Blow Chat Capture & Metadata-Aware Ranked FTS:**
   * Supports `chat-turn`, `decision`, `discussion`, `work`, `ci-check`, `doc-edit`, `tool-upgrade`, `schema`, and lifecycle event types with structured `metadata` (`userPrompt`, `decisions`, `assistantSummary`, `openQuestions`, `startupEvents`, `resolvedQuestions`).
   * Indexes all structured metadata fields directly inside SQLite FTS5 (`bm25`) and PostgreSQL `TSVECTOR` (`ts_rank`).
4. **Deterministic OpenCode `L` (`hy4-flash-free`) Delegation with DBOS Checkpointing (`opencode-run`):**
   * `scripts/factory/session_dbos.py opencode-run --tier L` validates that only live-verified zero-cost models (`cost.input === 0 && cost.output === 0 && status !== 'deprecated'`) are used, runs OpenCode with explicit `OPENCODE_CONFIG_DIR` / `XDG_CONFIG_HOME`, inspects **all** changed workspace files (no arbitrary `[:60]` cutoff) and output, and deterministically records a DBOS `work` / `chat-turn` event.
5. **Read-Only SQL Workbench (`server.ts`, `session_dbos.py`, `MemoryExplorer.tsx`):**
   * Enforces single-statement `SELECT`/`WITH` validation executed under `READ ONLY` isolation (`PRAGMA query_only = ON` + `mode=ro` URI on SQLite; `BEGIN READ ONLY` + `SET LOCAL statement_timeout = '3000ms'` on Postgres).
   * **Justified Safety Bounds:** `SET LOCAL statement_timeout = '3000ms'` prevents arbitrary user-submitted SQL analytical queries from locking host memory/CPU on `2 GB` hardware, and `pageSize = 200` provides deterministic bounded-frame pagination (`COUNT(*)` + `LIMIT`/`OFFSET`) with Previous/Next access to every matching row without truncation.
   * **SQL Query View UI** matches ExoNovel verbatim: presets load SQL into the editor without auto-executing; blue **Run SQL Query** executes page `1`; inline telemetry (`1–N of totalRows rows (X shown) · Tms`) shares a persistently collapsible result header; dynamic column-aware `<select>` filter controls + target-column/all-column search + sticky-header table + pagination.
6. **Automatic Lifecycle Capture, Post-Upgrade Startup Audit & Archive Policy:**
   * `server.ts` records durable session events automatically on repository commits, pushes, CI dispatches, document/status edits, queued-upgrade alerts, and owner-approved tool upgrades (attaching complete `metadata.startupEvents` once Archon reaches readiness via `append_event_metadata`), while enforcing actor-bound personal-note isolation. `docs/session.md` remains frozen as historical archive only.
7. **Interactive Open Questions Triage & Direct Doc/Workflow Input:**
   * A dedicated collapsible **Open Questions** panel at the top of **Session Stream** lists every unresolved question recorded across sessions alongside its originating turn, author, and related files—with no arbitrary 4-item or 15-item limit.
   * Submitting an inline owner response (`POST /api/session/open-questions/resolve`) persists a linked `decision` DBOS event referencing the parent `eventId`, inserts a record in `resolved_questions` so the item moves cleanly out of the active unresolved queue, marks the decision as direct documentation/workflow input, and offers a direct button to open the linked spec/ADR in **Indexed Docs**.
8. **Unbounded Completeness for Changed Files, Decisions, Recent Ops, and Telemetry:**
   * Remove all unjustified caps (`[:60]`, `[:120]`, `[:40]`, `[:30]`, `[:15]`, `.slice(0, 4)`, `.slice(0, 5)`, `.slice(0, 6)` + `+N more` dead text, `.slice(0, 24)` latency strip, `.slice(0, 12)` commits, `.slice(0, 40)` local pending files) across `session_dbos.py`, `server.ts`, `MemoryExplorer.tsx`, and `App.tsx`.
   * Render complete `filesChanged` lists cleanly as spaced, wrapping interactive chips—making `.md` files clickable links that open directly in **Indexed Docs**.
9. **Operator-First Session Stream Panel Ordering:**
   * Order the collapsible sections inside **Session Stream** top-to-bottom:
     1. **Open Questions** & **Session Timeline & Full-Text Search** (top),
     2. **Read-Only Session SQL Analytics** (middle),
     3. **Record Session Turn or Decision** (bottom).

### Confirmation

* `NEON_API_KEY` resolves an isolated `exofactory` PostgreSQL database on Neon without reading or writing ExoNovel's `exonovel` database.
* `scripts/factory/session_dbos.py` passes `py_compile`, persists `user_preferences` and `resolved_questions` cleanly in both SQLite and PostgreSQL, attaches full `startupEvents` metadata onto `tool-upgrade` events, executes paginated read-only SQL queries, and enforces zero arbitrary file/question slices.
* **Session Stream** places **Open Questions** and **Session Timeline & Full-Text Search** at the top, **Read-Only Session SQL Analytics** in the middle, and **Record Session Turn or Decision** at the bottom; changed files render completely with clickable Markdown links.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/002-coding-memory.md`, `005-factory/004-oauth-tenancy.md`, `005-factory/006-ui-standards.md`, `005-factory/007-row-interaction.md`
* Related files: `scripts/factory/session_dbos.py`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/rehydrate.sh`, `scripts/factory/setup-exosystems-host.sh`, `server.ts`, `src/types.ts`, `src/components/MemoryExplorer.tsx`, `.agents/skills/exofactory-memory/SKILL.md`, `AGENTS.md`, `.env.example`, `.env.exosystems.example`, `docs/session.md`
