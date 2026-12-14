---
status: "proposed"
date: 2026-12-14
decision-makers: owner (adamosophy@gmail.com)
---

# Interactive Tool Inventory, Multi-Version Sequential Upgrade Queue, and ADR/Context-Aware Approval Workflow

## Context and Problem Statement

ADR `005-factory/001-archon-opencode.md` introduced an owner-gated discovery sweep (`--check-only` writing `$FACTORY_CACHE_DIR/queued-upgrades.json`) paired with static Markdown documentation (`docs/tool-inventory.md`). In daily operation, this baseline leaves three critical operational gaps:

1. **Read-Only Inventory Without Dynamic Status:** Clicking **Tool Inventory** opens a static Markdown file in the reader rather than an interactive operational surface showing live installed versions, upstream release status, and pending release queues dynamically updated as authors publish new versions.
2. **Single-Version Overwrite Instead of Multi-Version Sequential Queue:** `rehydrate.sh` currently compares installed vs. `latest` only, overwriting `queued-upgrades.json` on each sweep. When a tool maintainer publishes two or more consecutive releases (for example, `LadybugDB v0.23.2` followed by `v0.23.3` before the owner approves `v0.23.2`), intermediate versions collapse instead of waiting sequentially in a per-tool queue where the owner chooses which version(s) and when to install.
3. **Lack of Context-Aware and ADR-Aware Upgrade Impact Paths:** Upgrade rows show raw `currentVersion -> availableVersion` strings without inspecting prevailing runtime conditions (active Archon runs, schema/index rebuild requirements, `2 GB` host memory budget, Python/Node dependencies) or cross-referencing **existing ADRs (`docs/adr/`) and their states** (`accepted`, `proposed`, `deprecated`, `superseded`) to determine whether a new upstream release unlocks a `proposed` ADR, impacts an `accepted` ADR constraint, or recommends a stepped upgrade path.

## Decision Drivers

* Replace passive read-only inventory viewing with a live **Interactive Tool Inventory & Upgrade Queue** surface fed automatically by upstream release polling across GitHub Releases, PyPI JSON/RSS history, and HuggingFace commits.
* Maintain an **ordered multi-version queue per component** so consecutive releases (e.g., two or more queued `LadybugDB` or `Archon` versions) wait sequentially one behind another until the owner decides which version to apply and when.
* Strictly enforce **Approve vs. Unapproved Silence** (`Approve` only—zero `Decline`, `Reject`, or `Defer` buttons): if the owner does not wish to install a queued release now, the item simply remains unapproved in the queue without forcing dismissal decisions.
* Generate **context-aware & ADR-aware upgrade path assessments** evaluating prevailing runtime health alongside `docs/adr/` requirements and ADR states (`proposed`, `accepted`, etc.) so the owner sees concrete compatibility notes, affected ADRs, and recommended installation sequence before approving.

## Considered Options

* **Option A (Proposed for Review):** Interactive Tool Inventory panel + ordered per-tool multi-version release queue + context-aware & ADR-aware upgrade path advisor with strictly **Approve** (or leave unapproved) controls
* **Option B:** Keep latest-only `queued-upgrades.json` replacement and add synthetic `Decline`/`Defer` buttons without ADR cross-referencing
* **Option C:** Leave `docs/tool-inventory.md` strictly read-only

## Proposed Scope (Pending Owner Approval — Not Yet Implemented)

1. **Multi-Version Release Queue Persistence (`server.ts`, `scripts/factory/rehydrate.sh`, `src/types.ts`):**
   * Upgrade queue records shift from a single-version snapshot to an ordered array of queued releases per `toolId` (ordered oldest-to-newest upstream version after the currently installed baseline).
   * PyPI (`/pypi/<pkg>/json` `releases`), GitHub (`/repos/<owner>/<repo>/releases`), and HuggingFace commit history feeds append newly published versions in release order rather than overwriting unapplied intermediate releases.
   * Once the owner approves version `N` (or jumps directly to `N+1`), earlier superseded queue entries up through the newly installed version mark `applied` in upgrade history (`tool-inventory` + DBOS) while newer post-install versions remain queued if applicable.
2. **Context-Aware & ADR-Aware Upgrade Path Advisor (`server.ts`, `scripts/factory/record_tool_inventory.py`):**
   * Before rendering a queued release for approval, synthesize a structured **Upgrade Path Recommendation** inspecting:
     * **ADR & State Alignment:** Scan `docs/adr/**/*.md` frontmatter (`status`: `accepted`, `proposed`, `deprecated`, `superseded`) and architectural requirements referenced by each tool (e.g., LadybugDB property graph / BM25 requirements in `004-collab-memory.md` and `005-factory/002-coding-memory.md`, Archon provider plugins in `005-factory/001-archon-opencode.md` and `005-factory/009-multi-provider-key-pool.md`), highlighting which ADRs benefit, require reconciliation, or transition from `proposed` when the release's new capabilities are adopted.
     * **Prevailing Conditions:** Active Archon workflows/runs, memory graph lock state, `codebase-memory-mcp` index compatibility, Python venv peer dependencies (`mcp`, `onnxruntime`, `dbos`), and gateway `2 GB` RAM reload impact.
     * **Recommended Path:** Direct install vs. sequential stepping through an intermediate minor/major release, pre-upgrade DBOS checkpointing, and post-upgrade daemon restarts required.
3. **Interactive Tool Inventory UI (`src/App.tsx`, `src/components/ToolInventoryPanel.tsx`):**
   * Provide a dynamic interactive Tool Inventory & Queue view showing every tracked tool's live version, role, upstream health, ordered waiting releases (stacked chronologically when 2+ updates wait for the same tool), release summary, affected ADRs/states, and context-aware upgrade path recommendation.
   * **Approval Controls Only:** Each eligible queued release provides an **Approve & Upgrade** action (and sequence choice when multiple versions wait). **No `Decline`, `Reject`, or `Defer` controls are included**; leaving a queued upgrade unapproved keeps it waiting safely in the queue indefinitely.
   * Export/sync the live inventory snapshot into `docs/tool-inventory.md` only when real upgrades execute so documentation stays truthful without manual editing.

## Consequences

* Neutral until approved: existing single-slot `queued-upgrades.json` behavior remains untouched until the owner approves this ADR.
* Good once implemented, because multiple upstream updates accumulate transparently in chronological order, the owner retains strict approve-or-wait control without noisy decline workflows, and upgrade decisions incorporate both live runtime conditions and repository ADR states.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/002-coding-memory.md`, `005-factory/009-multi-provider-key-pool.md`
