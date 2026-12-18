---
status: "accepted"
date: 2026-12-18
decision-makers: owner (adamosophy@gmail.com)
---

# Two-Level Pre-Execution Checkpointing and Advisory File Leases

## Context and Problem Statement

ExoFactory sessions frequently span multiple AI Studio accounts, local machines, and context-window compactions. Today, `session_dbos.py` records durable events **after** a turn completes (`005-factory/005`). If a container resets, a conversation compacts mid-edit, or two accounts begin modifying the same file simultaneously, incoming agents have no durable signal showing what work is already in flight or which files are actively claimed.

## Decision Drivers

* Eliminate blind mid-flight collisions when multiple accounts or delegated subagents operate on the same repository branch.
* Guarantee that compaction or sudden container loss always leaves behind an accurate record of started intent, completed steps, and touched files before any edit begins.
* Keep locks **advisory and TTL-bounded** so a crashed container can never permanently deadlock a file or branch.
* Surface active checkpoints and leases automatically inside `session-context` without requiring operators to manually inspect raw tables.

## Considered Options

* **Option A (Chosen):** Two-level DBOS pre-execution checkpointing (`active_work` checkpoints + TTL-bounded advisory `file_leases`) surfaced automatically on session startup and compaction recovery.
* **Option B:** Post-turn logging only (current baseline; invisible during in-flight edits and vulnerable to mid-turn compaction loss).
* **Option C:** Hard pessimistic blocking locks requiring manual operator unlock after crashes.

## Decision Outcome

Chosen option: "**Option A (Two-level pre-execution checkpointing with TTL-bounded advisory file leases)**", because recording intent before editing and flushing steps continuously prevents wasted duplicate work and overwrites while self-healing cleanly after crashes via lease expiry.

### Concrete Architecture & Lifecycle Protocol

1. **Additive Persistence Tables (`exofactory` PostgreSQL + SQLite WAL Fallback):**
   * `active_work`: `work_id`, `repo_id`, `branch`, `visibility`, `author_email`, `session_id`, `adr_refs`, `title`, `intent_summary`, `current_step`, `completed_steps_json`, `touched_files_json`, `status` (`in_progress` | `completed` | `aborted` | `stale`), `started_at`, `heartbeat_at`, `finished_at`.
   * `file_leases`: `repo_id`, `branch`, `file_path`, `work_id`, `author_email`, `session_id`, `acquired_at`, `expires_at` (default TTL: `30 minutes`, renewed on step heartbeat).
2. **Level 1 — Pre-Execution Checkpoint & Lease Acquisition (Before Editing):**
   * After completing required ADR review/updates (`AGENTS.md` Rule 4), the agent/runner creates an `active_work` row with `status = 'in_progress'` and requests advisory `file_leases` for the planned target files.
   * If another active, non-expired lease exists for the same `(repo_id, branch, file_path)` held by a different `session_id`, the runner returns a clear conflict payload naming the holder (`author_email`, `work_id`, `title`, `expires_at`) instead of silently overwriting work.
3. **Level 2 — Continuous Step Flushing & Safe Release:**
   * As subagent or orchestrator steps finish, update `current_step`, append to `completed_steps_json` and `touched_files_json`, and extend `heartbeat_at` / `expires_at`.
   * On completion, abort, or explicit handoff, mark `active_work.status` (`completed` / `aborted`) and release all associated `file_leases` immediately.
   * Expired leases are reclaimed automatically during acquisition or recovery sweeps (marking abandoned `active_work` rows `stale` after inactivity without deleting history).
4. **Automatic Recovery Surfacing (`session-context` & `mem.py context`):**
   * Extend `GET /api/session/context` and `session_dbos.py context` to include an `activeWork[]` section (listing all `in_progress` and recently `stale` checkpoints with held `file_leases`) alongside recent session turns and open questions.
   * Incoming accounts immediately see what was in flight before compaction and can resume from the last flushed step rather than starting over.
5. **Implementation Status:** Approved for staged rollout following this ADR; schema tables, lease checks, and `session-context` integration are planned next-step work and not yet deployed.

### Consequences

* Good, because post-compaction recovery starts from exact in-flight state instead of reconstructing intent from partial git diffs.
* Good, because concurrent accounts immediately detect overlapping file claims before conflicting edits occur.
* Good, because TTL-bounded advisory leases never require manual DB cleanup after container crashes.
* Neutral, because long-running edits must send periodic step heartbeats to retain leases beyond the default TTL window.

### Confirmation

* Two concurrent lease requests for the same `(repo_id, branch, file_path)` from distinct sessions surface an explicit conflict referencing the active holder.
* An expired lease is automatically reclaimed on subsequent acquisition without manual intervention.
* `session-context` returns active `in_progress` checkpoints and touched files immediately after creation and clears them upon completion.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/005-dbos-session-stream.md`, `005-factory/010-unified-pool-db-sync.md`, `005-factory/012-memory-cli.md`, `005-factory/013-subagent-capture.md`
