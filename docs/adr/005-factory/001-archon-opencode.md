---
status: "accepted"
date: 2026-12-05
updated: 2026-12-14
decision-makers: owner (adamosophy@gmail.com)
---

# Owner-Gated Tool Upgrade Queue, Free-Tier OpenCode v2.x+ Catalog, and Permanent Archon View

## Context and Problem Statement

The Software Factory delegates structured issue/PR workflows to **Archon** executing through **OpenCode**, alongside supporting tools (`codebase-memory-mcp`, `ladybug`, Python `mcp` SDK, `onnxruntime`, `gh`, `jq`, `uv`, and `Julia-1-ONNX`). Static version pins drift from upstream expectations, hide new capabilities offered by tool maintainers, and require manual bump churn. However, unattended background auto-upgrades (which silently overwrote Archon from `v0.18.0` to `v0.19.0` without owner audit, swallowed `bun install` failures, and passed conflicting GitHub env credentials) broke Archon in production while `server.ts` concealed failures behind a generic `"Starting Archon console in background"` message and a clipped top-right `"Self-healing: Starting Archon conso..."` badge. Furthermore, an unapproved `"x"` close button had appeared on the Archon tab without owner authorization.

## Decision Drivers

* Eliminate static version pins for discovery while strictly enforcing an **Owner-Gated Upgrade Queue**: scheduled background checks and audits must **never** install or swap tool versions automatically; they discover available updates, inspect checksums/release deltas, populate a Queued Upgrades record, and wait for explicit owner approval.
* Rename `Archon Console` cleanly to **`Archon`** across workspace navigation and copy, and keep both **`ExoFactory`** and **`Archon`** permanently visible in the top workspace bar without close buttons.
* Surface **truthful, unclipped Archon startup diagnostics** as a chronological **event list** (not a scrolling marquee) inside the **`Archon`** tab, and persist the full post-upgrade startup event history inside the triggering upgrade's DBOS record for historical auditability.
* Present **`Archon Orchestrator Configuration`** cleanly on desktop with the four tier/decision model cards (`Large Tier`, `Medium Tier`, `Small Tier`, `Decision Model (D)`) in the left column and **`Active config.yaml`** in the right column.
* Remove arbitrary startup polling attempt caps (`for (let i < 20)` / `80`) and impatient `1s` local health-probe timeouts, and run `exofactory-archon.service` **without any OS cgroup memory cap** so real crash causes remain directly observable.

## Considered Options

* **Option A (Chosen):** Owner-gated upgrade discovery queue (`--check-only` -> owner approval -> `--upgrade`), permanent `ExoFactory` + `Archon` top tabs, chronological `Archon` startup event list with full DBOS post-upgrade persistence, isolated systemd env + unsilenced `bun install`, and two-column `Archon Orchestrator Configuration` layout
* **Option B:** Silent 6-hour background auto-upgrades, generic `"Starting in background"` placeholders, truncated header alerts, scrolling marquee logs, and unauthorized tab close buttons

## Decision Outcome

Chosen option: "**Option A (Owner-Gated Upgrade Queue, Permanent `Archon` Tab, Chronological Startup Event Diagnostics & History, and Two-Column Configuration Layout)**", because owners must audit and approve every tool upgrade before production binaries or bundles change, startup diagnostics must expose true cause and history without caps or truncation, and top-level workspace tabs must stay stable and uncluttered.

### Accepted Architecture & Specifications

1. **Owner-Gated Upgrade Queue (`server.ts`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`):**
   * Scheduled 6-hour background checks and gateway startup checks run strictly in **discovery mode (`--check-only`)**: they query upstream GitHub Releases / PyPI / HuggingFace, verify checksums, compare installed versions against available upstream versions, write `$FACTORY_CACHE_DIR/queued-upgrades.json`, record a DBOS notice when new updates are found, and alert the owner in the UI (**Queued Upgrades** banner/panel) without modifying installed binaries or checkouts.
   * Fresh initial provisioning on an empty host (`!current.json` or missing binary) hydrates missing baseline tools; any update to an already-installed tool executes **only** when an authenticated owner explicitly clicks **Approve & Upgrade** (`POST /api/tools/upgrade` -> `rehydrate.sh --upgrade`).
   * `rehydrate.sh` removes `>/dev/null 2>&1 || true` output suppression around `bun install` so dependency installation failures are captured visibly in startup/rehydrate logs and fail loudly rather than leaving a broken bundle.
2. **Permanent `ExoFactory` & `Archon` Tabs + Zero Clipped Header Banner (`src/App.tsx`):**
   * Rename `Archon Console` to **`Archon`** across top navigation and headers.
   * Remove the unauthorized close `"x"` button (`standaloneArchonTabOpen`) and `+ Archon Console` reopen button so **`ExoFactory`** and **`Archon`** remain permanently pinned in the top switcher.
   * Remove the truncated top-right `"Self-healing: Starting Archon conso..."` status pill; display crisp, untruncated live status with direct navigation to the **`Archon`** tab when Archon is not yet ready.
3. **Chronological Archon Startup Event List & DBOS Post-Upgrade History (`server.ts`, `src/types.ts`, `src/App.tsx`, `scripts/factory/session_dbos.py`, `scripts/factory/setup-exosystems-host.sh`):**
   * `GET /api/archon/status` inspects real artifacts (`current.json`, `node_modules`, `webDist`), systemd service unit status (`ActiveState`, `SubState`, `ExecMainStatus`, `NRestarts`, `MemoryCurrent`) or local child PID, recent service log lines (`journalctl -u exofactory-archon` / `ARCHON_WEB_LOG`), and port `3090` health—waiting cleanly on live process state without arbitrary `20`-iteration startup attempt cutoffs or `1s` loopback probe timeouts.
   * Inside the **`Archon`** tab, replace `"Starting Archon Console automatically in the background..."` with a **chronological list of startup events** (newest or sequence-ordered plain rows, **never** a scrolling marquee), complete error details, recent log lines, and an owner restart action.
   * When Archon boots immediately after an approved tool upgrade, persist the **complete startup event list inside that upgrade's DBOS `tool-upgrade` record (`metadata.startupEvents`)** for permanent historical review.
   * Isolate `exofactory-archon.service` in `setup-exosystems-host.sh`, `rehydrate.sh`, and `server.ts` from host GitHub App credentials (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_PRIVATE_KEY_PATH`, `GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_WEBHOOK_SECRET`, `GITHUB_APP_SLUG`, `GITHUB_APP_INSTALLATION_ID`) while **preserving** `GITHUB_PAT`, `GH_TOKEN`, `GITHUB_TOKEN`, `OPENCODE_*`, `PATH`, `PORT`, `ARCHON_HOME`, and `HOME`, and persisting `$XDG_CONFIG_HOME/gh/hosts.yml` via `env -u GH_TOKEN -u GITHUB_TOKEN gh auth login` so Archon's `gh auth token --hostname github.com` checks succeed cleanly in the `GITHUB` tab.
   * **Unrestricted Crash Visibility:** `exofactory-archon.service` sets **no `MemoryHigh`/`MemoryMax` cgroup cap** so that if Archon ever crashes or spikes in memory, systemd and logs capture the exact natural failure rather than masking it with an artificial cgroup termination.
4. **Two-Column `Archon Orchestrator Configuration` Layout (`src/App.tsx`):**
   * On the **`Archon Orchestrator Configuration`** tab (`workflows`), render a two-column desktop layout (`grid-cols-1 lg:grid-cols-2 gap-4`):
     * **Left column:** the four configuration cards (`Large Tier`, `Medium Tier`, `Small Tier`, `Decision Model (D)`).
     * **Right column:** **`Active config.yaml`**.
   * Internal controls and tier validation behavior inside each card remain unchanged (`cost.input === 0 && cost.output === 0 && status !== 'deprecated'`, unprefixed `opencode.jsonc` whitelist synchronization, `opencode service restart`).

### Consequences

* Good, because upstream updates are discovered automatically without version pinning while every live upgrade requires explicit owner review and approval.
* Good, because Archon `v0.19.0+` boots cleanly with isolated environment variables, unsilenced dependency installation, real chronological startup event reporting, and permanent DBOS upgrade-boot audit trails.
* Good, because **ExoFactory** and **Archon** stay cleanly accessible at all times with zero clipped header strings and a side-by-side orchestrator configuration view.

### Confirmation

* Scheduled update sweeps populate `queued-upgrades.json` without modifying installed Archon/OpenCode versions; only owner-authorized `POST /api/tools/upgrade` executes upgrades.
* `/api/archon/status` exposes live chronological `events[]` and diagnostics; post-upgrade boot stores complete `startupEvents` inside the corresponding `tool-upgrade` DBOS record.
* Top workspace switcher shows **`ExoFactory`** and **`Archon`** permanently with zero close `"x"` button and zero clipped top-right messages; **Archon Orchestrator Configuration** renders the 4 tier cards on the left and **Active config.yaml** on the right on desktop.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/005-dbos-session-stream.md`, `005-factory/006-ui-standards.md`
* Related files: `server.ts`, `src/types.ts`, `src/App.tsx`, `scripts/factory/rehydrate.sh`, `scripts/factory/setup-exosystems-host.sh`, `scripts/factory/session_dbos.py`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `scripts/factory/opencode.jsonc`
