---
status: "accepted"
date: 2026-12-01
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Mission Control Software Factory, Isolated Runtime, and Live Operations

## Context and Problem Statement

`Excalidraw-rs` is built inside an ephemeral container workspace (`/app/applet`) that runs a 4 GB memory envelope, relies on GitHub Actions for all Rust/WebAssembly compilation (`002-rust-leptos.md`), and must persist operational state cleanly across preview reloads, session switches, and multiple operator accounts without polluting the repository snapshot or requiring manual CLI setup. A dedicated Mission Control plane is needed to orchestrate Archon, OpenCode, coding-agent memory daemons, GitHub CI/Pages status, and documentation management in one place.

## Decision Drivers

* Keep mutable clones, virtualenvs, model weights, and databases completely outside `/app/applet` so workspace snapshots stay clean and deterministic.
* Maintain automatic background self-healing (`rehydrate.sh`, supervised daemons, SSE live streaming) so operators never run manual setup scripts or refresh loops.
* Keep GitHub repository history and CI status observable in real time from the browser control plane, including truthful Pages status reporting and multi-day code/ADR activity visibility.
* Avoid process-wide wildcard kills (`pkill -f`) inside the container runtime and isolate Express on port `3000` with Vite middleware in development.

## Considered Options

* Dedicated Express + React/Vite **Mission Control** workspace (`server.ts` + `src/`) isolating mutable runtime artifacts in `/root/.factory-runtime` and `/root/.factory-cache`
* Manual terminal-driven Archon CLI usage with mutable clones and caches stored directly inside `/app/applet`
* Embedding Mission Control code directly inside the Rust `crates/` workspace

## Decision Outcome

Chosen option: "Dedicated Express + React/Vite **Mission Control** workspace (`server.ts` + `src/`) isolating mutable runtime artifacts in `/root/.factory-runtime` and `/root/.factory-cache`", because it separates developer tooling from the pure-Rust `Excalidraw-rs` target product, automatically self-heals dependencies after container resets, streams live runtime health via SSE (`/api/events`), and keeps workspace state clean across accounts and reloads.

### Consequences

* Good, because `server.ts` synchronizes seed automation scripts from `scripts/factory/` to `/root/.factory-runtime/`, enforces an **unpinned auto-upgrade policy** across all facilitator tools via `rehydrate.sh --upgrade` and periodic upstream checks, maintains an append-only upgrade audit in `docs/tool-inventory.json` and `docs/tool-inventory.md`, and exposes live health, architecture graphs, and document editing APIs.
* Good, because **Overview** consolidates collapsible runtime/memory diagnostics, a responsive container-width **Daily Code & Doc Activity** heatmap (up to 53 weeks combining Git commit history, `codebase-memory-mcp` index timestamps, and live doc/ADR edits), the clickable unpinned tool inventory summary, **Auto-Monitor** in **Self-Healing & Environment**, and the 3-state crate tracker (`Planned`, `Code Written`, `Verified Passing`).
* Good, because the **Pages App** view surfaces accurate repository Pages status (`enabled` vs private/unconfigured free-plan state) without misreporting GitHub 404 errors as build failures.
* Neutral, because client-only layout preferences (sidebar width, vertical free-model panel height, collapsed state, active tab, last visited Archon route) persist in browser `localStorage` per browser session/profile rather than committing personal viewport state to Git.

### Confirmation

* `server.ts` verifies `needsRuntimeHydration()` on boot and background ticks, dynamically resolves the active unpinned Archon checkout via `/root/.factory-cache/archon/current.json`, supervises background daemons via PID/port checks with automatic daemon recycling after upgrades, streams `/api/events` SSE snapshots, and passes `vite build` + `tsc --noEmit` alongside `compile_applet` / `lint_applet`.

## More Information

* Sub-ADRs:
  * `005-factory/001-archon-opencode.md`
  * `005-factory/002-coding-memory.md`
  * `005-factory/003-decision-model.md`
* Related files: `server.ts`, `src/App.tsx`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `.env.example`
