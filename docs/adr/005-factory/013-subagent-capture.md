---
status: "accepted"
date: 2026-12-18
decision-makers: owner (adamosophy@gmail.com)
---

# Append-Only Subagent Capture, Isolated Delegation, and Historical Provenance

## Context and Problem Statement

When an orchestrator delegates research, codebase audits, or edits to free-tier subagents, two problems occur:

1. **Lost Execution Traces on Ephemeral Hosts:** Currently `scripts/factory/session_dbos.py opencode-run` records a single summary event after completion. Detailed subagent messages, tool calls, token counts, intermediate failures, and partial crash states remain trapped in local container/host SQLite state and vanish on rebuild or container replacement.
2. **Orchestrator Context Rot:** Returning raw verbose subagent logs directly into the parent conversation inflates token consumption and degrades reasoning quality over long sessions.
3. **Historical Provenance vs. Vendor-Neutral UI:** ExoFactory keeps UI role labels vendor-neutral (`005-factory/011`), yet historical telemetry and audit logs still require immutable provenance identifying which runtime, provider, and model actually executed each run.

## Decision Drivers

* Capture every delegated subagent turn, tool invocation, token usage metric, changed-file list, exit status, and partial crash trace in an **append-only central PostgreSQL archive** (`exofactory` DB via `005-factory/010`).
* Keep the parent orchestrator context lean by isolating noisy subagent work in child execution contexts and returning only a distilled ~500-token structured summary (`summary`, `findings`, `filesChanged`, `verdict`, `runId`).
* Preserve **immutable historical attribution** (`tool_brand`, `tool_version`, `provider_id`, `model_id`, `author_email`) on stored telemetry rows without exposing vendor brand noise in generic UI headings (`005-factory/011`).
* Guarantee zero data loss if a delegated process times out, hits rate limits, or crashes mid-run.

## Considered Options

* **Option A (Chosen):** Event-driven subagent capture plugin + SQLite WAL mutation triggers flushing to append-only PostgreSQL tables (`agent_runs`, `agent_run_events`), paired with distilled summary handback and immutable provenance columns.
* **Option B:** Log only a final post-run summary after exit (current baseline, loses partial crash traces and tool-level detail).
* **Option C:** Stream raw full subagent transcripts directly into the parent orchestrator conversation (causes context rot and high token burn).

## Decision Outcome

Chosen option: "**Option A (Append-only subagent archive with isolated context delegation and immutable provenance columns)**", because complete audit history survives container rebuilds in central PostgreSQL while parent threads stay focused and token-efficient.

### Concrete Architecture & Schema Contract

1. **Append-Only PostgreSQL Archive (Additive Schema Evolution):**
   * Add two additive tables inside the isolated `exofactory` database (`005-factory/010`), scoped by `repo_id`, `branch`, and `visibility` (`shared` | `personal`):
     * `agent_runs`: `run_id`, `parent_event_id`, `repo_id`, `branch`, `visibility`, `author_email`, `tier` (`L` | `M` | `S` | `D`), `tool_brand`, `tool_version`, `provider_id`, `model_id`, `prompt_summary`, `distilled_summary`, `files_changed`, `token_input`, `token_output`, `status` (`running` | `completed` | `failed` | `interrupted`), `exit_code`, `started_at`, `finished_at`.
     * `agent_run_events`: `event_seq`, `run_id`, `event_kind` (`message` | `tool_call` | `tool_result` | `error` | `checkpoint` | `crash`), `payload_json`, `recorded_at`.
   * Enforce append-only semantics on `agent_run_events` (no in-place `UPDATE` or `DELETE` during normal operation). Mirror writes into local SQLite WAL queues when offline and drain idempotently (`ON CONFLICT DO NOTHING`) once PostgreSQL connectivity resumes.
2. **Capture Pipeline (Event Hook + Local Mutation Triggers):**
   * Attach an event-driven hook inside the delegated runner/plugin (`scripts/factory/archon-opencode-plugin/` / `session_dbos.py opencode-run`) that posts structured run events through an authenticated Gateway bridge (`POST /api/agent-runs/events`).
   * Add lightweight SQLite WAL mutation triggers on local runtime event tables so unexpected exits or crashes before hook completion still enqueue unsynced records for durable replay.
3. **Isolated Context Handback (Zero Noise in Parent Context):**
   * Delegated research, repository scans, and draft reviews run in isolated subagent contexts.
   * When returning to the orchestrator, return a distilled structured summary (target ~500 tokens: key findings, exact file/line citations, open questions, changed files, exit state, and `run_id` reference link) while persisting the full raw trace strictly inside `agent_run_events`.
4. **Immutable Provenance & Vendor-Neutral Presentation:**
   * Store exact factual `tool_brand`, `tool_version`, `provider_id`, and `model_id` values permanently on every `agent_runs` row so multi-provider benchmarks and post-mortems remain verifiable even after model renames or upgrades.
   * UI surfaces continue displaying vendor-neutral role headings (`Agent Execution Runtime`, `Services & Live Telemetry`), revealing exact model/provider IDs inside row details and drill-down views (`005-factory/011`).
5. **Implementation Status:** Approved for staged rollout following this ADR; tables, bridge route, and triggers are planned next-step work and not yet deployed.

### Consequences

* Good, because complete subagent activity and crash diagnostics survive container rebuilds and can be queried across collaborating accounts.
* Good, because parent threads avoid context rot and unnecessary token spend while retaining on-demand links to the full archived trace.
* Good, because telemetry provenance stays historically accurate without violating vendor-neutral UI branding.
* Neutral, because raw tool payloads require periodic archival partitioning/retention review once volume grows; no arbitrary truncation is permitted inside active debugging runs.

### Confirmation

* Schema migration creates `agent_runs` and `agent_run_events` additively across both PostgreSQL and SQLite fallback.
* A forced mid-run abort preserves partial `agent_run_events` rows with `status = 'interrupted'` in PostgreSQL after bridge flush.
* Calling `opencode-run` returns a concise structured summary referencing `run_id` while the full tool-call trace is queryable via the archive API.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/005-dbos-session-stream.md`, `005-factory/009-multi-provider-key-pool.md`, `005-factory/010-unified-pool-db-sync.md`, `005-factory/011-health-tab-ops-isolation.md`, `005-factory/012-memory-cli.md`, `005-factory/014-exec-checkpoints.md`
