---
name: exofactory-memory
description: Use on session startup, after context compaction, before modifying architecture/auth/sync code, and when recording session turns or decisions in ExoFactory / Excalidraw-rs. Covers DBOS durable session recovery, LadybugDB knowledge graph queries, and AST codebase-memory retrieval.
---

# ExoFactory Dual-Layer Operational & Session Memory

Follow this workflow at the start of every session, after every context compaction, and before completing any task.

## 1. Recover Context After Compaction or Session Start

Retrieve recent session turns, open architectural decisions, and unresolved questions from the durable DBOS session stream:

- **API / Gateway:** `GET /api/session/context?repoId=excalidraw-rs&limit=12`
- **MCP (`ladybug-memory` on `:3177/mcp`):** call `session_context(repoId="excalidraw-rs", visibility="all", limit=12)`
- **CLI (on host or container):**
  `python3 scripts/factory/session_dbos.py context --repo excalidraw-rs --limit 12`

Check active ADRs first whenever architectural decisions apply (`docs/adr/README.md`, `docs/adr/005-factory/*`). `docs/session.md` is frozen as historical archive only — **never** append new turn logs to `docs/session.md`.

## 2. Query Architecture & Code Before Editing

- **Graph & Governance Docs (`ladybug-memory`):**
  - `crate_impact(crate="<name>")` — inspect dependencies, dependents, upstream JS/TS parity, and governing ADRs.
  - `search_docs(query="<topic>", limit=6)` — BM25 full-text search across specs, ADRs, guides, and historical archive.
  - `list_lessons(limit=25)` — review permanent operational guardrails (e.g., Organization-First public OAuth registration, zero empty apologies, Commercial Production Standard).
- **Structural Code AST (`codebase-memory-mcp`):**
  - Prefer `search_graph` / `get_code_snippet` / `trace_call_path` over blind directory walks.

## 3. Record Session Turns & Decisions in DBOS

Persist meaningful turns, architectural decisions, open questions, and handoffs centrally via DBOS:

- **MCP:** `session_record(title="...", summary="...", actionType="turn|decision|compaction|note", visibility="shared|personal", authorEmail="...", metadata={...})`
- **REST:** `POST /api/session/events`
- **CLI:**
  ```bash
  python3 scripts/factory/session_dbos.py record \
    --repo excalidraw-rs --visibility shared --action-type turn \
    --author-email "owner@exosystems.net" --title "Short summary" \
    --summary "Detailed actions & rationale"
  ```

## 4. Search History & Run Read-Only Analytics

- Full-text search across titles, summaries, files, authors, and metadata:
  `session_search(query="...", visibility="all")` or `GET /api/session/events?q=...`
- Read-only SQL analytics (`SELECT` / `WITH` only, executed under `mode=ro` / `READ ONLY`):
  `session_sql(preset="recent_decisions")` or `POST /api/session/sql`
