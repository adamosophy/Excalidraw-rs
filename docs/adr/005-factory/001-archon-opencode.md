---
status: "accepted"
date: 2026-12-01
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Pin Archon Orchestrator, Enforce Free-Tier OpenCode v2.4.3 Catalog, and Host Standalone Archon Console

## Context and Problem Statement

The Software Factory delegates structured issue/PR workflows to **Archon** executing through **OpenCode**. Legacy OpenCode installer scripts shipped `v1.x` (incompatible with Archon's v2 CLI/MCP contract), unfiltered catalogs exposed paid models that fail without billing credentials, and embedding Archon inside a secondary navigation page reset Archon's selected project whenever operators switched back to Factory views or hit preview-gateway rate limits.

## Decision Drivers

* Enforce exact pinned Archon revision (`v0.11.1` / `1cfb8fc541580fe5edf15e9a504b572bc9bb45bb`) using prebuilt `archon-web.tar.gz` assets rather than heavy container builds.
* Enforce OpenCode `v2.4.3` verified by SHA-256 and restrict Archon `large` (`L`), `medium` (`M`), and `small` (`S`) tiers strictly to live-verified free models (`cost.input === 0 && cost.output === 0`).
* Preserve full-bleed **Archon Console** state across Factory tab switches and reloads without duplicate navigation links or iframe fetch deadlocks inside nested preview frames.

## Considered Options

* Standalone top-bar **Archon Console** tab kept mounted via CSS visibility, reverse-proxied by `server.ts`, paired with live `opencode v2.4.3` + `models.dev/api.json` free-tier filtering
* Embedded `Archon UI` navigation item inside the Factory sidebar unmounting on tab changes and using upstream unpinned OpenCode models

## Decision Outcome

Chosen option: "Standalone top-bar **Archon Console** tab kept mounted via CSS visibility, reverse-proxied by `server.ts`, paired with live `opencode v2.4.3` + `models.dev/api.json` free-tier filtering", because it frees vertical sidebar height for live model management, keeps selected Archon projects and runs intact across tab switches, prevents unauthorized paid model selection, and recovers automatically from preview-gateway rate throttling.

### Consequences

* Good, because `server.ts` intersects `opencode models --standalone` with zero-cost entries from `models.dev/api.json`, synchronizes `opencode.jsonc` (`enabled_providers` + `whitelist`), and rejects non-free tier assignments on `/api/archon/config`.
* Good, because the bottom-left sidebar pins `Archon Provider (opencode)` (expanding upward with `opencode v2.4.3` stacked above its live short update date in an equal-height header) above a persistently resizable `Free Models` catalog (expanding downward via a top drag handle).
* Good, because `proxyToArchon` in `server.ts` strips `crossorigin` on same-origin assets, injects a nested-iframe `window.fetch` guard, persists the active Archon route in `localStorage` (`mc.archon.lastRoute`), returns clean `null` JSON for disabled web-auth session checks, and disables SSE proxy buffering.
* Neutral, because stale embedded `Archon UI` navigation items and redundant `Archon App Tab` / `Open Archon App Tab` buttons were removed in favor of the single top-bar **Excalidraw-rs Factory** / **Archon Console** switcher.

### Confirmation

* `/api/state` verifies `opencode v2.4.3` and free-only model filtering; `opencode mcp list` confirms connected MCP servers; **Archon Console** retains active project/workflow routes across switches back to **Excalidraw-rs Factory**.

## More Information

* Parent ADR: `005-factory.md`
* Related files: `server.ts`, `src/App.tsx`, `scripts/factory/archon-config.yaml`, `scripts/factory/opencode.jsonc`
