---
name: exofactory-memory
description: Use on session startup, after context compaction, before modifying architecture/auth/sync code, when recording blow-by-blow chat/decision turns, or when delegating work to OpenCode free-tier models in ExoFactory / Excalidraw-rs. Covers Neon DBOS durable session recovery, OpenCode L/M/S delegation with deterministic DBOS logging, LadybugDB knowledge graph queries, and AST codebase-memory retrieval.
---

# ExoFactory Dual-Layer Operational & Session Memory

Follow this workflow at the start of every session, after every context compaction, when delegating tasks to OpenCode, and before concluding any turn (including Q&A and design discussions).

## 1. Recover Context After Compaction or Session Start

Retrieve recent blow-by-blow chat turns, architectural decisions, open questions, and sibling-account activity from centralized Neon DBOS (`exofactory` database) / SQLite WAL fallback:

- **API / Gateway:** `GET /api/session/context?repoId=excalidraw-rs&limit=12`
- **MCP (`ladybug-memory` on `:3177/mcp`):** `session_context(repoId="excalidraw-rs", visibility="all", limit=12)`
- **CLI (on host or container):**
  ```bash
  python3 scripts/factory/session_dbos.py context --repo excalidraw-rs --limit 12
  ```

Check active ADRs first whenever architectural decisions apply (`docs/adr/README.md`, `docs/adr/005-factory/*`). `docs/session.md` is frozen as historical archive only — **never** append new turn logs to `docs/session.md`.

## 2. Query Architecture & Code Before Editing

- **Graph & Governance Docs (`ladybug-memory`):**
  - `crate_impact(crate="<name>")` — inspect dependencies, dependents, upstream JS/TS parity, and governing ADRs.
  - `search_docs(query="<topic>", limit=6)` — BM25 full-text search across specs, ADRs, guides, and historical archive.
  - `list_lessons(limit=25)` — review permanent operational guardrails (e.g., Organization-First public OAuth registration, zero empty apologies, Commercial Production Standard).
- **Structural Code AST (`codebase-memory-mcp`):**
  - Prefer `search_graph` / `get_code_snippet` / `trace_call_path` over blind directory walks.

## 3. Delegate Tasks to OpenCode (`L: opencode/hy4-flash-free`) With Guaranteed DBOS Capture

To run delegated tasks on live-verified free OpenCode models while preserving MCP access (`ladybug-memory`, `codebase-memory`, `decision-model`) and guaranteeing DBOS durability:

```bash
python3 scripts/factory/session_dbos.py opencode-run \
  --tier L \
  --repo excalidraw-rs \
  --author-email "<session-account-email>" \
  --login "<github-login>" \
  "<clear task prompt including workspace expectations>"
```

- Automatically propagates `XDG_CONFIG_HOME`, `OPENCODE_CONFIG_DIR`, and `OPENCODE_CONFIG` so OpenCode connects to all 3 MCP servers and honors the verified free-model whitelist.
- Captures the original prompt, selected model, changed workspace files (`git status`), execution duration, exit code, and output summary directly into Neon DBOS even if the delegated model does not manually invoke `session_record`.

## 4. Record Blow-by-Blow Chat Turns, Decisions & Discussions in DBOS (`AGENTS.md` Rule 26)

Persist **every** meaningful exchange, discussion, decision, and engineering turn centrally via DBOS (`chat-turn`, `decision`, `discussion`, `work`, `ci-check`, `doc-edit`, `tool-upgrade`, `schema`):

- **MCP:**
  ```text
  session_record(
    title="...",
    summary="...",
    actionType="chat-turn|decision|discussion|work|ci-check|doc-edit",
    visibility="shared|personal",
    authorEmail="<session-account-email>",
    userPrompt="...",
    decisions="...",
    assistantSummary="...",
    openQuestions="...",
    filesChanged=[...]
  )
  ```
- **REST:** `POST /api/session/events`
- **CLI:**
  ```bash
  python3 scripts/factory/session_dbos.py record \
    --repo excalidraw-rs --visibility shared --action-type chat-turn \
    --author-email "<session-account-email>" \
    --title "Short turn title" \
    --summary "Detailed outcome or discussion rationale" \
    --user-prompt "User request summary" \
    --decisions "Agreed architectural or product decisions" \
    --response "Assistant response summary" \
    --open-questions "Remaining questions or blockers"
  ```

## 5. Search History & Run Paginated Read-Only Analytics

- Full-text search across titles, summaries, prompts, decisions, files, and authors:
  `session_search(query="...", visibility="all")` or `GET /api/session/events?q=...`
- Read-only SQL analytics (`SELECT` / `WITH` only, 200-row paginated `READ ONLY` execution):
  `session_sql(preset="recent_events", page=1, pageSize=200)` or `POST /api/session/sql`
