---
status: "accepted"
date: 2026-12-05
decision-makers: owner (eurasiansonline@gmail.com)
---

# Bundle Local System-1 Decision Model (`Julia-1-ONNX`) for Tier `D:` with Lazy Idle Unload

## Context and Problem Statement

Archon workflows frequently perform fast binary, multi-choice, or rubric classification checks (System-1 routing and gating) that do not require slow multi-token generative LLMs. Live probing of OpenCode's free catalog (`opencode models --standalone` intersected with `models.dev/api.json`) verified that OpenCode offers no free Jev-equivalent non-generative decisioning model, and Archon's `config.yaml` strictly validates only `large`, `medium`, and `small` tier keys. Keeping `Julia-1-ONNX` (~350–450 MB RSS) permanently resident in memory would consume unacceptable baseline RAM on the persistent 2 GB `exosystems.net` host, where baseline services already occupy ~500 MB.

## Decision Drivers

* Provide a zero-cost, fast, non-generative System-1 decision model without external API keys or paid inference billing.
* Keep idle RSS under ~40 MB on low-memory hosts (`exosystems.net` 2 GB VPS) by lazy-loading `Julia-1-ONNX` on first inference request and unloading the ONNX session after idle inactivity.
* Keep Archon's native `config.yaml` schema (`large`, `medium`, `small`) strictly valid while exposing System-1 decisioning via MCP (`/mcp`, `/sse`) and HTTP (`/api/decision/health`, `/api/decision/eval`).

## Considered Options

* Bundle `SupersonicLabs/Julia-1-ONNX` (144.3M parameters, Apache-2.0) in a supervised CPU `onnxruntime` + Starlette MCP daemon (`scripts/factory/decision_mcp.py` on `127.0.0.1:3178`) with `DECISION_LAZY_LOAD` + `DECISION_IDLE_UNLOAD_SEC` and disabled ONNX memory arenas in low-RAM mode
* Preload `Julia-1-ONNX` unconditionally at boot (~400 MB permanent RSS)
* Route binary/classification gates through generative `opencode/*` free chat models (`small` tier)

## Decision Outcome

Chosen option: "Bundle `SupersonicLabs/Julia-1-ONNX` in `scripts/factory/decision_mcp.py` with lazy loading (`DECISION_LAZY_LOAD=1`), automatic idle unloading (`DECISION_IDLE_UNLOAD_SEC=300`), and arena-free ONNX session options when `FACTORY_LOW_RAM=1`", because it minimizes idle RAM (~35 MB when inactive vs ~400 MB resident) while loading cleanly on demand whenever an Archon workflow or Mission Control check invokes tier `D:`.

### Consequences

* Good, because `/health` reports model readiness (`filesPresent`, `ready`, `sessionLoaded`, `lazyLoad`, `idleUnloadSec`) without forcing ONNX weight allocation into RAM during health polling.
* Good, because when `DECISION_LAZY_LOAD=1`, the first `/decide` or MCP tool call loads `InferenceSession` (with `enable_cpu_mem_arena=False` and `enable_mem_pattern=False` under `FACTORY_LOW_RAM=1`), and a background daemon thread unloads the session + runs `gc.collect()` after `DECISION_IDLE_UNLOAD_SEC` (default `300s` on VPS).
* Good, because Mission Control displays `Ready (on-demand)` vs `Ready` in **Archon Workflows** (`Decision Model (D)`) and forwards `/api/decision/*` requests seamlessly across remote Gateway connections.

### Confirmation

* `GET /api/decision/health` returns `ready: true`, `lazyLoad: true`, `sessionLoaded: false` while idle; `POST /api/decision/eval` loads the ONNX runtime cleanly on demand and returns calibrated probabilities; idle unload frees resident ONNX memory after 300s without crashing the MCP daemon.

## More Information

* Parent ADR: `005-factory.md`
* Related files: `scripts/factory/decision_mcp.py`, `scripts/factory/setup-exosystems-host.sh`, `scripts/factory/rehydrate.sh`, `scripts/factory/opencode.jsonc`, `server.ts`, `src/App.tsx`
