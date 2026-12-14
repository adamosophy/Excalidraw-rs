# Whitepaper: ExoFactory Durable Session Streaming & Multi-Tenant Project Memory Architecture

> **Location:** `docs/guide/dbos-and-multi-tenant-memory.md` · **Audience:** Project Owners, Operators, Collaborators & Systems Engineers · **Governing ADRs:** [`004`](../adr/004-collab-memory.md), [`005`](../adr/005-factory.md), [`005/001`](../adr/005-factory/001-archon-opencode.md), [`005/002`](../adr/005-factory/002-coding-memory.md), [`005/003`](../adr/005-factory/003-decision-model.md), [`005/004`](../adr/005-factory/004-oauth-tenancy.md), [`005/005`](../adr/005-factory/005-dbos-session-stream.md), [`005/006`](../adr/005-factory/006-ui-standards.md)

---

## 1. Executive Overview: Why Memory Needs Three Distinct Layers

Autonomous software development breaks down when project knowledge lives only inside ephemeral chat prompts or scattered markdown files. Whenever a container restarts, an AI coding session compresses ("compacts") its conversation history, an operator switches between accounts, or two people work on different branches of the same codebase, critical context vanishes unless it is captured outside the prompt window.

**ExoFactory** solves this by separating operational memory into three specialized engines that stay continuously synchronized while fitting comfortably inside a persistent `2 GB` host (`exosystems.net`). In the ExoFactory user interface, these services are labeled by capability rather than internal daemon brand names:

1. **DBOS Durable Session Stream — The Chronological Work Ledger:** Records high-signal session turns, architectural decisions, interactive **Open Questions**, per-user UI header preferences, and real-time engineering lifecycle events (commits, pushes, CI dispatches, documentation changes, and owner-approved tool upgrades) with workflow-backed durability and full-text search.
2. **Architecture & Policy Store (Internal Module: `ladybug_memory_mcp.py` / `architectureGraph`) — The Architecture & Policy Brain:** Connects crates (**Module Dependencies**), upstream packages (**Upstream Reference Links**), Architecture Decision Records (**Governing Specs**), and permanent engineering rules (**Lessons & Guardrails**) into a queryable graph database.
3. **Code Structure Indexer (Internal Module: `codebase-memory-mcp`) — The Structural Code Map:** Parses every source file (**parsed source units** and **indexed vectors**) into functions, structs, call paths, and module boundaries so coding agents verify real symbols before writing code instead of guessing from memory.

Together, these three engines answer complementary questions:
* **Code Structure Indexer:** *"What actually exists in the code right now, and how do symbols call each other?"*
* **Architecture & Policy Store:** *"Why was it designed this way, which ADR governs it, and what mistakes must we never repeat?"*
* **DBOS Session Stream:** *"What happened in recent work sessions—even uncommitted thoughts, decisions, and open questions—and what should happen next?"*

---

## 2. How Each Engine Works (From Concept to Mechanics)

### 2.1 DBOS Durable Session Stream (`/api/session/*`, `/api/user/preferences`, & `scripts/factory/session_dbos.py`)

#### Plain-English Concept
In traditional workflows, teams either lose session context when a chat window closes or append free-form notes into a single text file (`docs/session.md`). Text files create merge conflicts across concurrent contributors, do not update until someone commits and pushes, and require linear reading to find an answer.

The **DBOS Durable Session Stream** replaces append-only `docs/session.md` notes (freezing `docs/session.md` as a read-only historical archive) with a structured, searchable event ledger. Every recorded event receives a durable workflow checkpoint via the Python **DBOS** SDK (`@DBOS.workflow()` and `@DBOS.step()`), meaning an entry is guaranteed to complete, deduplicate safely on retries, and remain queryable immediately across sessions and browsers.

#### Storage & Dual-Engine Design
* **Isolated Centralized PostgreSQL (`DBOS_DATABASE_URL` or `NEON_API_KEY`):** Whenever an explicit `DBOS_DATABASE_URL` is configured—or `NEON_API_KEY` is provided—`session_dbos.py` automatically resolves an unpooled PostgreSQL URI (`pooled=false`) via Neon API v2 specifically for ExoFactory's isolated `NEON_DATABASE_NAME=exofactory` database (strictly separate from ExoNovel's `exonovel` database), enabling cross-session team durability and PostgreSQL `TSVECTOR` (`ts_rank`) full-text indexing.
* **Low-RAM Host & Offline Failover (SQLite WAL + FTS5):** When Neon/PostgreSQL is unset or unreachable, `session_dbos.py` fails over cleanly to `$CACHE_DIR/dbos/dbos-session.sqlite` in `WAL` (Write-Ahead Logging) mode inside the existing `ladybug-venv` (`exofactory-ladybug.service` on `127.0.0.1:3177`). This fits cleanly on the `2 GB` `exosystems.net` VPS while keeping true `@DBOS.workflow()` / `@DBOS.step()` checkpointing and SQLite FTS5 (`bm25`) search active.
* **Ranked Full-Text Search:** Every event indexes `title`, `summary`, `files_text`, `author_email`, `github_login`, `repo_id`, plus Rule 26 structured metadata (`userPrompt`, `decisions`, `assistantSummary`, `openQuestions`) inside PostgreSQL `TSVECTOR` or SQLite FTS5. Searching *"OAuth"* or *"zram"* surfaces relevant turns and decisions regardless of whether the term appears in a title, prompt, or open question.

#### How Context Enters & Leaves the Stream
1. **Automatic Lifecycle Capture & `opencode-run` (`server.ts` & `session_dbos.py`):** Committing (`POST /api/github/commit`), pushing (`POST /api/github/push`), dispatching CI (`POST /api/github/workflow-run`), saving or re-statusing specs (`PUT /api/documents/file`, `PATCH /api/documents/status`), owner-approved tool upgrades (`POST /api/tools/upgrade`), verified GitHub webhooks (`POST /api/github/webhook`), and delegated OpenCode runs (`scripts/factory/session_dbos.py opencode-run --tier L`) automatically log structured, idempotent (`UNIQUE(event_id)`) events with workflow durability.
2. **Interactive Open Questions Tracking & Resolution (`/api/session/open-questions` & `/api/session/open-questions/resolve`):** Any `openQuestions` recorded in session events are surfaced at the top of **Session Stream** in the interactive **Open Questions** panel alongside clickable Markdown links (`*.md`) that open directly in **Indexed Docs**. Expanding an open question lets the owner submit an answer, optionally attach workflow notes, and click **Resolve & Record Decision**, which atomically records the resolution inside `resolvedQuestions` metadata on the originating event and creates a linked `decision` entry in DBOS.
3. **Unbounded File & History Lists:** Timeline cards render **every** changed file (`filesChanged`) as wrapping clickable chips (never truncating behind `+N more`), and **Session Stream** places **Open Questions** above **Session Timeline & Full-Text Search**, **Read-Only Session SQL Analytics**, and **Record Session Turn or Decision** for immediate actionability.
4. **One-Click Compaction Recovery (`Recover Context`):** Calling `/api/session/context` (or clicking **Recover Context** in **Session Stream**) pulls a structured briefing containing recent shared + personal timeline activity, recent architectural decisions, and unresolved open questions so a fresh session or newly opened AI chat resumes at full speed in seconds.
5. **Hardened Paginated Read-Only SQL Analytics Workbench:** Inside **Session Stream**, the **Read-Only Session SQL Analytics** workbench lets operators load analytical presets into an expandable SQL editor without auto-executing, run queries up to `200` rows per page under strict read-only database isolation (`PRAGMA query_only = ON` + `mode=ro` URI on SQLite; `BEGIN READ ONLY` + `3000ms` statement timeout on Postgres), browse sticky-header paginated tables (`Previous` / `Page X of Y` / `Next`), and refine returned rows instantly using automatically generated categorical column `<select>` dropdowns across **every** qualifying result column (zero artificial column caps) and targeted column search.
6. **Per-User UI Preferences (`user_preferences` via `GET/PUT /api/user/preferences`):** Every unified collapsible section header and `?` help disclosure stores its per-user state in DBOS (`user_preferences` keyed by `(user_id, pref_key)` via `prefs-get`/`prefs-set`), completely eliminating `localStorage` for header collapse states so preferences follow the signed-in account safely without bleeding across users.

---

### 2.2 Architecture & Policy Store (`scripts/factory/ladybug_memory_mcp.py`)

While the DBOS Session Stream answers *"what happened and when,"* the **Architecture & Policy Store** (backed by LadybugDB inside `exofactory-ladybug.service` at `127.0.0.1:3177`, supporting Streamable HTTP `/mcp` and SSE `/sse`) answers *"how architectural artifacts relate."* It maintains typed nodes and graph edges parsed deterministically from the repository:

* **`Crate` nodes & Module Dependencies (`DEPENDS_ON` edges):** Maps every planned and implemented Rust module (`Pure Rust Core`, `Interaction Engine`, `P2P Sync & Memory`, `Browser App & IO`, `Native Pinner Daemon`) and its current build status (`Planned`, `Code Written`, `Verified Passing`).
* **`Doc` nodes & Governing Specs (`GOVERNS` edges):** Indexes ADRs, technical guides, and specs alongside frontmatter status (`proposed`, `accepted`, `implemented`, etc.) and `statusChangedAt` timestamps.
* **`UpstreamPackage` nodes & Upstream Reference Links (`MAPS_FROM` edges):** Tracks parity between Rust crates and upstream TypeScript `excalidraw/excalidraw` packages.
* **`Lesson` nodes:** Preserves verified engineering guardrails across sessions (`record_lesson` + persistent mirroring).

When anyone edits a document or changes a document's status inside **Specs & Log** or **Indexed Docs**, ExoFactory updates the repository workspace and immediately invokes `/sync` on the Architecture & Policy Store so the graph reflects the change within seconds.

---

### 2.3 Code Structure Indexer (`codebase-memory-mcp`) & Decision Evaluator (`Julia-1-ONNX`)

* **Code Structure Indexer (`exofactory-cbm.service`):** Builds a persistent SQLite symbol and call-graph database (**parsed source units** and **indexed vectors**) for each configured repository. Coding agents use `search_graph`, `trace_call_path`, and `query_graph` instead of blind text searches, drastically cutting token waste and catching breaking signature changes early.
* **Decision Evaluator (`Julia-1-ONNX` / `exofactory-decision.service` on `127.0.0.1:3178`):** A lightweight 144.3M-parameter Apache-2.0 ONNX decision classifier exposed under Tier **`D:`** in ExoFactory's sidebar. Fast yes/no/rubric triage queries route locally through `Julia-1-ONNX` instead of consuming expensive generative model calls, while lazy-loading keeps it at zero model RAM until needed (`DECISION_IDLE_UNLOAD_SEC=300`).

---

## 3. Two-Layer Multi-Tenancy (`Shared` vs. `Personal`)

Sharing a coding environment across multiple repositories, branches, and contributors creates two classic hazards:
1. If everyone shares one global database, unmerged experiments or private scratch notes pollute canonical team memory and risk cross-tenant leaks across unrelated GitHub repositories.
2. If every user sits in a totally isolated silo, teammates repeatedly waste time re-discovering the same architecture, crate relationships, and settled ADRs.

ExoFactory resolves both hazards with **Two-Layer Memory Isolation**, surfaced in the UI via a simple scope toggle (**Shared** vs. **Personal**):

### Layer 1: Shared Repository Memory (UI: `Shared`)
* **Disk Partition:** `repos/<github_repo_id>/canonical.lbug` (Architecture & Policy Store), `repo_<github_repo_id>.db` (Code Structure Indexer), and `visibility = 'shared'` rows partitioned by `repo_id` (DBOS Session Stream).
* **Keying by Immutable `github_repo_id`:** Partitioning by GitHub's immutable numeric repository ID rather than display name ensures repository renames or owner transfers never orphan memory history.
* **Access Enforcement (`server.ts`):** Read access requires GitHub-verified `pull` permission on that repository; promoting lessons or modifying canonical shared truth requires verified `push`, `maintain`, or `admin` permission (or merging changes to `main` via GitHub).

### Layer 2: Personal Workspace Memory (UI: `Personal`)
* **Disk Partition:** `tenants/<github_user_id>/repos/<github_repo_id>/branches/<branch_slug>/overlay.lbug` (Architecture & Policy Store) and `visibility = 'personal'` scoped to `(github_user_id, repo_id, branch)` (DBOS Session Stream).
* **Purpose:** Gives each signed-in contributor a private sandbox per repository and branch for experimental refactors, work-in-progress hypotheses, and branch-specific notes without cluttering teammates' `Shared` view.
* **Controlled Promotion (`POST /api/memory/promote`):** When a personal lesson or finding is validated, an authorized maintainer promotes it cleanly into `Shared` canonical memory rather than re-typing it.

*(Note: Per-user UI header states in `user_preferences` are strictly isolated per authenticated user identity in DBOS rather than mixing into `Shared` or `Personal` repository memory overlays.)*

---

## 4. Memory Economics on a `2 GB` Server (`exosystems.net`)

Hosting AI tooling and multi-tenant databases on a `2 GB` VPS (where existing web workloads already use ~500 MB) requires strict, predictable memory ceilings rather than hopeful provisioning:

* **LRU Automatic Idle Unloading (`ladybug_memory_mcp.py`):** Open graph volumes reside in a bounded **Least-Recently-Used (LRU)** cache (`LADYBUG_MAX_OPEN_DBS=3`). Whenever a collaborator switches away from a project or leaves an overlay idle beyond `LADYBUG_IDLE_UNLOAD_SEC` (`900` seconds / 15 minutes), the daemon closes the database handle, clears buffers, runs Python garbage collection, and reclaims RAM—automatically re-opening the file on disk whenever the next request arrives.
* **Lazy ONNX Decision Unloading (`decision_mcp.py`):** `Julia-1-ONNX` loads only on first decision call (`DECISION_LAZY_LOAD=1`) and unloads its ONNX session after `300` seconds of inactivity.
* **Systemd Cgroup Boundaries + `zram` Safety Net (`setup-exosystems-host.sh`):** Four supporting systemd units enforce `MemoryHigh` and `MemoryMax` quotas (`exofactory-cbm`, `exofactory-ladybug`, `exofactory-decision`, and `exofactory-gateway`), while `exofactory-archon` runs **without an OS memory cap** so real crash diagnostics stay unobstructed, backed by `1 GB` compressed `zstd` `/dev/zram0` (priority `100`) and a `3 GB` swapfile (priority `10`).
* **AI Studio Thin Standby / Remote Proxy:** Inside ephemeral containers (`/app/applet`), `server.ts` proxies cleanly to `exofactory.exosystems.net` when `FACTORY_REMOTE_URL` + `FACTORY_REMOTE_TOKEN` are set, or boots instantly in **Thin Standby Mode** (`hostMode: 'standby'`) without downloading ~3.5 GB of duplicate binaries.

---

## 5. End-to-End Real-World Walkthroughs

### Walkthrough A: Recovering After an AI Context Reset & Answering Open Questions
1. While working across `server.ts` and `MemoryExplorer.tsx`, an AI session compacts or restarts.
2. Open **Memory Explorer -> Session Stream** and click **Recover Context** (or let an agent call `session_context` via MCP).
3. ExoFactory queries `/api/session/context` for the active `repo_id` and returns recent `Shared` + your `Personal` turns, all tagged `decision` records, and any unresolved `openQuestions`.
4. Review those unresolved questions directly in the **Open Questions** panel at the top of **Session Stream**, click any linked `.md` doc to verify context in **Indexed Docs**, and click **Resolve & Record Decision** to close the loop in DBOS.

### Walkthrough B: Collaborator Works on a Feature Branch Without Polluting Canonical Truth
1. A teammate signs in with GitHub and selects **Personal** scope on branch `feat/willow-cache`.
2. Their branch scratch notes and `Personal` DBOS events save strictly under `(teammate_user_id, repo_id, feat-willow-cache)`.
3. Meanwhile, switching back to **Shared** shows only canonical team ADRs, verified lessons, and shared repository events—and once the feature merges to `main`, promoted findings enter `Shared` cleanly for everyone.

