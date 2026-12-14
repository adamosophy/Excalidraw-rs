---
status: "proposed"
date: 2026-12-12
decision-makers: owner (adamosophy@gmail.com)
---

# Row-Level Expandable Drawer Consistency and Persistence

## Context and Problem Statement

ADR `005-factory/006-ui-standards.md` standardizes **section headers** onto `CollapsibleSectionCard` paired with DB-backed per-user header preferences (`user_preferences`). However, lists and tables across ExoFactory also contain **individual expandable rows** that behave inconsistently today:

1. **Timeline Rows (`Session Stream`):** Clicking a timeline event opens an inline details drawer (`expandedSessionEvents`) with its own local React state (`useState`) that resets on every reload.
2. **MCP Servers Rows (`Live MCP Activity`):** Clicking an MCP server row (`Architecture & Policy Store`, `Code Structure Indexer`, `Decision Evaluator`) toggles `expandedServers[srv.name]` to inspect transport details and recent service calls, using a custom inline button and volatile local React state.
3. **Document Rows & Pending Diff File Rows (`Indexed Docs`, `Commit Message / Pending Changes`, `GitHub Actions Workflows`):** Individual document rows, modified file diff drawers, and workflow run rows each render distinct chevron placements, hover backgrounds, and non-persisted open/closed state.

## Decision Drivers

* Separate **row-level** interaction design cleanly from **section-header** standardization (`005-factory/006-ui-standards.md`) so the owner can review row affordances, visual density, and optional persistence rules explicitly before code changes occur.
* Keep row interactions fast, keyboard-accessible (`aria-expanded`), and visually lightweight without heavy full-card borders inside dense lists.
* Decide whether row expansion state should remain session-ephemeral or optionally persist per user/repository in `user_preferences`.

## Considered Options

* **Option A (Proposed for Review):** Extract a lightweight shared `ExpandableRow` primitive (consistent left chevron orientation, hover affordance, focus ring, smooth reveal) used uniformly across Timeline rows, MCP Server rows, Document rows, Workflow run rows, and Pending Diff file rows, keeping individual row expansion volatile per view (or persisting only pinned/selected rows via `user_preferences` opt-in)
* **Option B:** Wrap every list row in full heavyweight `CollapsibleSectionCard` boxes and persist every row ID indefinitely in `user_preferences`
* **Option C:** Leave existing ad-hoc row implementations unchanged permanently

## Proposed Scope (Pending Owner Approval — Not Yet Implemented)

1. Introduce a lightweight `ExpandableRow` component in `src/components/ExpandableRow.tsx` tailored specifically for dense list rows (no outer card padding bloat, standardized `14px` rotated chevron, optional summary metadata pills, and clean body indent).
2. Migrate the four row families incrementally once approved:
   * Session Timeline event rows (`MemoryExplorer.tsx`),
   * MCP Server status rows (`MemoryExplorer.tsx`),
   * Pending Changes diff rows (`App.tsx`),
   * Workflow run detail rows (`App.tsx`).
3. Confirm with the owner whether expanded row state should reset cleanly on reload (avoiding unbounded `user_preferences` row-ID accumulation) or persist the most recently inspected row per panel.

## Consequences

* Neutral until approved: **no row-level behavior is changed now**, preserving clean continuity while all section headers are modularized under `005-factory/006-ui-standards.md`.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/005-dbos-session-stream.md`, `005-factory/006-ui-standards.md`
