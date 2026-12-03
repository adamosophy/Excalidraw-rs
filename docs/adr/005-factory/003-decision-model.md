---
status: "accepted"
date: 2026-12-01
decision-makers: owner (eurasiansonline@gmail.com)
---

# Bundle Local System-1 Decision Model (`Julia-1-ONNX`) for Tier `D:`

## Context and Problem Statement

Archon workflows frequently perform fast binary, multi-choice, or rubric classification checks (System-1 routing and gating) that do not require slow multi-token generative LLMs. Live probing of OpenCode's free catalog (`opencode models --standalone` intersected with `models.dev/api.json`) verified that OpenCode offers no free Jev-equivalent non-generative decisioning model, and Archon's `config.yaml` strictly validates only `large`, `medium`, and `small` tier keys.

## Decision Drivers

* Provide a zero-cost, fast, non-generative System-1 decision model usable inside the container without external API keys or paid inference billing.
* Keep Archon's native `config.yaml` schema (`large`, `medium`, `small`) strictly valid so Archon never fails startup config parsing.
* Expose System-1 decisioning cleanly to OpenCode via MCP (`/mcp` and `/sse`) and to Mission Control via HTTP (`/api/decision/health`, `/api/decision/eval`).

## Considered Options

* Bundle `SupersonicLabs/Julia-1-ONNX` (144.3M parameters, Apache-2.0) in a supervised CPU `onnxruntime` + Starlette MCP daemon (`scripts/factory/decision_mcp.py` on `127.0.0.1:3178`) surfaced as tier **`D:`** after `L`, `M`, `S`
* Route binary/classification gates through generative `opencode/*` free chat models (`small` tier)
* Rely on an external hosted decision API

## Decision Outcome

Chosen option: "Bundle `SupersonicLabs/Julia-1-ONNX` (144.3M parameters, Apache-2.0) in a supervised CPU `onnxruntime` + Starlette MCP daemon (`scripts/factory/decision_mcp.py` on `127.0.0.1:3178`) surfaced as tier **`D:`** after `L`, `M`, `S`", because it executes calibrated `choice`, `score`, and `noul` (yes/no) forward passes locally on CPU in ~100ms under a permissive Apache-2.0 license while preserving Archon's `L`/`M`/`S` YAML contract.

### Consequences

* Good, because `scripts/factory/rehydrate.sh` caches `Julia-1-ONNX` weights and an isolated Python `uv` environment (`onnxruntime`, `tokenizers`, `numpy`, `mcp>=1.9,<2`) in `/root/.factory-cache/decision-venv` outside `/app/applet`.
* Good, because OpenCode `v2.4.3` automatically discovers `decision-model` (`decide`, `decide_yes_no`, `decide_score`, `decide_batch`) alongside `ladybug-memory` and `codebase-memory`.
* Good, because Mission Control renders `D: local/julia-1-onnx` after `L`, `M`, `S` in the sidebar **Archon Provider**, in **Archon Runs**, and in the **OpenCode Runtime** card.

### Confirmation

* `opencode mcp list` reports `decision-model` `connected`, `GET /api/decision/health` reports `ready: true`, and `POST /api/decision/eval` returns calibrated probabilities locally on CPU.

## More Information

* Parent ADR: `005-factory.md`
* Related files: `scripts/factory/decision_mcp.py`, `scripts/factory/rehydrate.sh`, `scripts/factory/opencode.jsonc`, `server.ts`, `src/App.tsx`
