---
status: "accepted"
date: 2026-12-05
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Auto-Upgrade Facilitator Tech Stack (Unpinned Policy), Free-Tier OpenCode v2.x+ Catalog, and Standalone Archon Console

## Context and Problem Statement

The Software Factory delegates structured issue/PR workflows to **Archon** executing through **OpenCode**, alongside supporting tools (`codebase-memory-mcp`, `ladybug`, Python `mcp` SDK, `onnxruntime`, `gh`, `jq`, `uv`, and `Julia-1-ONNX`). Static version pins drift from upstream expectations, hide new capabilities offered by tool maintainers, and require manual bump churn. Meanwhile, unfiltered or mismatched `provider/`-prefixed `opencode.jsonc` whitelists caused OpenCode CLI rejections, and serving Archon from a persistent VPS (`exosystems.net`) requires clean remote HTML/API proxying through Mission Control without hardcoding container paths.

## Decision Drivers

* Eliminate version pins across all Mission Control facilitator tools so scheduled checks (6-hour cadence) or manual `--upgrade` runs resolve compatible upstream releases automatically with checksum verification (`SHA256SUMS` / `checksums.txt`), while allowing throttled sequential `--low-ram` updates on 2 GB hosts.
* Parameterize runtime, cache, home, and seed directories (`FACTORY_RUNTIME_DIR`, `FACTORY_CACHE_DIR`, `FACTORY_HOME`, `APPLET_ROOT`, `FACTORY_REMOTE_ENV_FILE`) so identical scripts operate both locally and under `/opt/exofactory` systemd services on `exosystems.net`.
* Restrict Archon `large` (`L`), `medium` (`M`), and `small` (`S`) tiers strictly to live-verified active free OpenCode v2.x+ models (`cost.input === 0 && cost.output === 0` and `status !== 'deprecated'`) and keep OpenCode's `provider.opencode.whitelist` formatted as unprefixed model IDs with clean service reload on change.
* Preserve full-bleed **Archon Console** state across Factory tab switches, reloads, and remote Gateway proxying without duplicate navigation links or iframe fetch deadlocks.

## Considered Options

* Unpinned auto-upgrading stack with parameterized directories, throttled `--low-ram` hydration, unprefixed `opencode.jsonc` whitelist synchronization, and Gateway-compatible **Archon Console** proxying
* Static pinned revisions and hardcoded `/root/.factory-*` container paths

## Decision Outcome

Chosen option: "Unpinned auto-upgrading stack with parameterized directories, throttled `--low-ram` hydration, unprefixed `opencode.jsonc` whitelist synchronization, and Gateway-compatible **Archon Console** proxying", because parameterized storage supports both persistent VPS systemd hosting and ephemeral containers cleanly while keeping free OpenCode routing accurate.

### Consequences

* Good, because `scripts/factory/rehydrate.sh` queries GitHub Releases, PyPI (`--upgrade`), and HuggingFace dynamically (`archon`, `opencode` v2.x+, `codebase-memory-mcp`, `ladybug`, `mcp`, `onnxruntime`, `tokenizers`, `numpy`, `gh`, `jq`, `uv`, `Julia-1-ONNX`), honors `--low-ram` / `FACTORY_LOW_RAM=1` sequential phase execution, records transitions in `docs/tool-inventory.json`/`docs/tool-inventory.md`, and signals daemon recycling (respecting `FACTORY_SYSTEMD_MANAGED=1` on systemd hosts).
* Good, because `server.ts` resolves the live Archon checkout dynamically from `$FACTORY_CACHE_DIR/archon/current.json`, intersects `opencode models` with active non-deprecated zero-cost entries from `models.dev/api.json` (`status !== 'deprecated'`), writes unprefixed model IDs to `opencode.jsonc` (`syncOpenCodeWhitelist`), triggers `opencode service restart` when changed, and rejects non-free or deprecated tier assignments on `/api/archon/config`.
* Good, because `rewriteArchonHtmlForNestedFrame` applies idempotently across both direct local Archon proxies and remote `exosystems.net` Gateway forwarding, while normalizing Better Auth non-JSON HTML fallbacks cleanly to `null`.
* Neutral, because in AI Studio **Thin Standby Mode** (`hostMode === 'standby'`), Archon Console renders an informational status placeholder explaining remote configuration or manual rehydration rather than triggering unwanted multi-gigabyte downloads on startup.

### Confirmation

* `/api/state` exposes dynamic `archon.tag`/`revision`, `opencodeVersion`, live free models, `toolInventory`, and `hostMode`; `opencode mcp list` confirms all MCP servers `connected`; **Archon Console** works both locally and over the authenticated remote Gateway.

## More Information

* Parent ADR: `005-factory.md`
* Related files: `server.ts`, `src/App.tsx`, `scripts/factory/rehydrate.sh`, `scripts/factory/setup-exosystems-host.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `scripts/factory/opencode.jsonc`
