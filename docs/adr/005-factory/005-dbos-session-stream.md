---
status: "proposed"
date: 2026-12-10
decision-makers: owner (adamosophy@gmail.com)
---

# Replace Text-Only `docs/session.md` Tracking with DBOS Durable Session Streaming

## Context and Problem Statement

`Excalidraw-rs` currently records session continuity strictly through author-attributed text blocks in a single repository file (`docs/session.md`), which is indexed into LadybugDB Canonical Shared Repo Memory and `codebase-memory-mcp` only when edits are synced or committed to Git. Collaborators and multiple AI Studio accounts working across sessions cannot share live uncommitted session context, pure Q&A decisions, or chat-turn continuity across accounts via committed Markdown files alone. Meanwhile, the companion **ExoNovel** repository pairs lightweight durable workflow execution (**DBOS**, `@dbos-inc/dbos-sdk` for TypeScript / `dbos` for Python backed by PostgreSQL in production or SQLite for zero-infra local runs) with an author-attributed `session_events` stream so every collaborator and container session queries live shared decisions and chat continuity automatically.

## Decision Drivers

* Share session history, architectural decisions, open questions, and blow-by-blow context across collaborators and AI Studio accounts immediately rather than waiting for Git commits to `docs/session.md`.
* Maintain strict multi-account author attribution (`author_email` / GitHub `user_id` + `repo_id`) without merge conflicts in a single shared Markdown file.
* Keep deployment compatible with the `2 GB` RAM budget on `exosystems.net` (either lightweight DBOS SQLite locally paired with hosted PostgreSQL, or consolidated gateway storage without heavy JVM/sidecar clusters).
* Preserve `docs/session.md` only as an optional human-readable export or phase it out once DBOS live session streaming and LadybugDB ingestion are verified.

## Considered Options

* **Option A (Proposed): DBOS Durable Session Stream (`session_events` in PostgreSQL / SQLite dev fallback) + LadybugDB Sync, Deprecating Append-Only `docs/session.md` Text Blocks**
* **Option B:** Keep `docs/session.md` text blocks synced exclusively through Git commits and LadybugDB filesystem scans
* **Option C:** Custom JSON/SQLite ad-hoc log table without DBOS durable replay or cross-host PostgreSQL centralization

## Proposed Architecture (Pending Owner Approval)

1. **DBOS Workflow & Session Stream (`dbos` Python / `@dbos-inc/dbos-sdk` TypeScript):**
   * Configure DBOS with PostgreSQL (`DBOS_DATABASE_URL`) on shared environments (supporting DBOS's built-in SQLite backend `sqlite://...` for isolated local/standby development).
   * Wrap session event recording (`session-record`, `session-context`) in durable `@DBOS.workflow` / `@DBOS.transaction` calls writing structured `session_events` rows (`event_id`, `author_email`, `github_login`, `repo_id`, `branch`, `action_kind`, `title`, `summary`, `decisions_json`, `open_questions_json`, `created_at`).
2. **Cross-User & Cross-Account Knowledge Sharing:**
   * All authorized collaborators on the active repository query shared `session_events` automatically at task start and after chat compaction, filtered by permissioned `repo_id` (matching `005-factory/004-oauth-tenancy.md`) and attributed per author.
   * Periodic sync projects recent `session_events` into LadybugDB Canonical Shared Repo Memory so `ladybug-memory` searches surface both ADRs and live DBOS session history.
3. **Transition from `docs/session.md`:**
   * Once DBOS streaming is approved and live, `docs/session.md` moves from an active hand-edited ledger to either deprecated archival status or an automated Markdown view generated from DBOS `session_events`, avoiding multi-author Git conflicts.

## Confirmation

* Owner reviews and changes `status: "proposed"` to `"accepted"` before provisioning PostgreSQL/DBOS credentials, installing `@dbos-inc/dbos-sdk` / `dbos`, or deprecating `docs/session.md` writes.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `005-factory/004-oauth-tenancy.md`
