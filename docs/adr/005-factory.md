---
status: "accepted"
date: 2026-12-01
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Mission Control Software Factory, Isolated Runtime, and Live Operations

![Auto-Upgrading Software Factory Protected Strata](../guide/images/factory-auto-upgrade.svg)

## Context and Problem Statement

`Excalidraw-rs` is built inside an ephemeral container workspace (`/app/applet`) that runs a 4 GB memory envelope, relies on GitHub Actions for all Rust/WebAssembly compilation (`002-rust-leptos.md`), and must persist operational state cleanly across preview reloads, session switches, unpinned tool auto-upgrades, and multiple operator accounts without polluting the repository snapshot or requiring manual CLI setup. A dedicated Mission Control plane is needed to orchestrate Archon (created by Cole Medin), OpenCode, coding-agent memory daemons, GitHub CI/Pages/Push/Commit operations, and documentation management in one place.

## Decision Drivers

* Keep mutable clones, virtualenvs, model weights, and databases completely outside `/app/applet` so workspace snapshots stay clean and deterministic.
* Preserve all Mission Control UI enhancements, free-model routing policies, and AI Studio proxy adaptations cleanly whenever external upstream tools (`Archon`, `opencode`, `ladybug`, `codebase-memory-mcp`) auto-upgrade.
* Maintain automatic background self-healing (`rehydrate.sh`, supervised daemons, SSE live streaming) so operators never run manual setup scripts or refresh loops.
* Keep GitHub repository history, live pushes, inline pre-populated commits, and CI status observable and actionable in real time from the browser control plane.
* Avoid process-wide wildcard kills (`pkill -f`) inside the container runtime and isolate Express on port `3000` with Vite middleware in development.

## Considered Options

* Dedicated Express + React/Vite **Mission Control** workspace (`server.ts` + `src/`) isolating mutable runtime artifacts in `/root/.factory-runtime` and `/root/.factory-cache`
* Manual terminal-driven Archon CLI usage with mutable clones and caches stored directly inside `/app/applet`
* Embedding Mission Control code directly inside the Rust `crates/` workspace

## Decision Outcome

Chosen option: "Dedicated Express + React/Vite **Mission Control** workspace (`server.ts` + `src/`) isolating mutable runtime artifacts in `/root/.factory-runtime` and `/root/.factory-cache`", because it separates developer tooling from the pure-Rust `Excalidraw-rs` target product, preserves all operator modifications across automatic upstream tool upgrades, automatically self-heals dependencies after container resets, and streams live runtime health via SSE (`/api/events`).

### Consequences

* Good, because **Factory customizations live in Git**, while upstream **Archon customizations are injected via non-invasive external boundaries**: `rehydrate.sh --upgrade` only replaces immutable upstream directories under `/root/.factory-cache/`, leaving Mission Control (`server.ts`, `src/`, `scripts/factory/`), external config (`config.yaml`, `opencode.jsonc`), and `server.ts` reverse-proxy rewrites (`rewriteArchonHtmlForNestedFrame`, `#mc-archon-fullwidth`, route tracking, and Better Auth session normalization) intact and automatically applied to every new upstream Archon release.
* Good, because **Overview** consolidates collapsible runtime/memory diagnostics, a responsive container-width **Daily Code & Doc Activity** heatmap (up to 53 weeks), the clickable unpinned tool inventory summary, **Auto-Monitor** in **Self-Healing & Environment**, and the 3-state crate tracker (`Planned`, `Code Written`, `Verified Passing`).
* Good, because **GitHub & CI** provides collapsible **Recent Pushes** (with one-click header **Push** and animated live insertion) above collapsible **Recent Commits** (with a header **Commit** toggle revealing a task-populated inline commit pane) and **Project Memory & Architecture Explorer** provides a collapsible **`Module Inspector`** alongside 4 real-data charts in **Live MCP Activity**.
* Good, because the **Pages App** view surfaces accurate repository Pages status (`enabled` vs private/unconfigured free-plan state) without misreporting GitHub 404 errors as build failures.
* Neutral, because client-only layout preferences (sidebar width, vertical free-model panel height, collapsed state, active tab, inspector collapse, last visited Archon route) persist in browser `localStorage` per browser session/profile rather than committing personal viewport state to Git.

### Confirmation

* `server.ts` verifies `needsRuntimeHydration()` on boot and background ticks, dynamically resolves the active unpinned Archon checkout via `/root/.factory-cache/archon/current.json`, supervises background daemons via PID/port checks with automatic daemon recycling after upgrades, streams `/api/events` SSE snapshots, and passes `vite build` + `tsc --noEmit` alongside `compile_applet` / `lint_applet`.

## More Information

* Sub-ADRs:
  * `005-factory/001-archon-opencode.md`
  * `005-factory/002-coding-memory.md`
  * `005-factory/003-decision-model.md`
* Related files: `server.ts`, `src/App.tsx`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `.env.example`
