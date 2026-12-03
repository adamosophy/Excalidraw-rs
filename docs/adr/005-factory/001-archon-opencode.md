---
status: "accepted"
date: 2026-12-03
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Auto-Upgrade Facilitator Tech Stack (Unpinned Policy), Free-Tier OpenCode v2.x+ Catalog, and Standalone Archon Console

## Context and Problem Statement

The Software Factory delegates structured issue/PR workflows to **Archon** executing through **OpenCode**, alongside supporting tools (`codebase-memory-mcp`, `ladybug`, Python `mcp` SDK, `onnxruntime`, `gh`, `jq`, `uv`, and `Julia-1-ONNX`). Static version pins drift from upstream expectations, hide new capabilities offered by tool maintainers, and require manual bump churn. Meanwhile, unfiltered catalogs exposed paid models, and embedding Archon inside a secondary navigation page reset Archon's selected project across Factory tab switches.

## Decision Drivers

* Eliminate version pins across all Mission Control facilitator tools so every container boot, scheduled check (6-hour cadence), or manual `--upgrade` run resolves the latest compatible upstream releases automatically with checksum verification (`SHA256SUMS` / `checksums.txt`).
* Maintain an append-only historical record of every active tool version and upgrade transition (`docs/tool-inventory.json` and `docs/tool-inventory.md`) mirrored into GitHub and indexed in LadybugDB.
* Restrict Archon `large` (`L`), `medium` (`M`), and `small` (`S`) tiers strictly to live-verified free OpenCode v2.x+ models (`cost.input === 0 && cost.output === 0`).
* Preserve full-bleed **Archon Console** state across Factory tab switches and reloads without duplicate navigation links or iframe fetch deadlocks.

## Considered Options

* Unpinned auto-upgrading stack (`rehydrate.sh --upgrade` + dynamic `/root/.factory-cache/archon/current.json` + append-only `docs/tool-inventory.*`), standalone top-bar **Archon Console** tab kept mounted via CSS visibility, and `models.dev/api.json` free-tier filtering
* Static pinned revisions across shell scripts and `server.ts` with manual upgrades and embedded `Archon UI` navigation item

## Decision Outcome

Chosen option: "Unpinned auto-upgrading stack with append-only inventory history, standalone top-bar **Archon Console**, and live free-tier filtering", because keeping every facilitator tool automatically synchronized with its active upstream release ensures Mission Control exploits all current capabilities without manual version-bump drift, while dynamically recycling supervised daemons after upgrades and keeping active Archon projects intact across tab switches.

### Consequences

* Good, because `scripts/factory/rehydrate.sh` queries GitHub Releases, PyPI (`--upgrade`), and HuggingFace dynamically (`archon`, `opencode` v2.x+, `codebase-memory-mcp`, `ladybug`, `mcp`, `onnxruntime`, `tokenizers`, `numpy`, `gh`, `jq`, `uv`, `Julia-1-ONNX`), records transitions in `docs/tool-inventory.json`/`docs/tool-inventory.md` via `scripts/factory/record_tool_inventory.py`, and signals `server.ts` to recycle updated daemons cleanly.
* Good, because `server.ts` resolves the live Archon checkout dynamically from `/root/.factory-cache/archon/current.json` (eliminating hardcoded commit SHAs), intersects `opencode models --standalone` with zero-cost entries from `models.dev/api.json`, synchronizes `opencode.jsonc`, and rejects non-free tier assignments on `/api/archon/config`.
* Good, because the bottom-left sidebar pins `Archon Provider (opencode)` (expanding upward with active version stacked above its short update date in an equal-height header) above a persistently resizable `Free Models` catalog (expanding downward via a top drag handle).
* Neutral, because stale embedded `Archon UI` navigation items and redundant `Archon App Tab` / `Open Archon App Tab` buttons were removed in favor of the single top-bar **Excalidraw-rs Factory** / **Archon Console** switcher.

### Confirmation

* `/api/state` exposes dynamic `archon.tag`/`revision`, active `opencodeVersion`, live free models, and `toolInventory`; `docs/tool-inventory.md` records both active versions and chronological upgrade events; `opencode mcp list` confirms all MCP servers `connected`; **Archon Console** retains active project/workflow routes across switches back to **Excalidraw-rs Factory**.

## More Information

* Parent ADR: `005-factory.md`
* Related files: `server.ts`, `src/App.tsx`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `scripts/factory/opencode.jsonc`
