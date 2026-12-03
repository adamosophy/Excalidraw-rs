# Factory Tech Stack Inventory & Upgrade History

All Mission Control facilitator tools run **unpinned** on an automatic-upgrade policy so the Software Factory always adopts compatible upstream improvements, capabilities, and protocol expectations across resets and scheduled checks.

- **Policy:** `unpinned-auto-upgrade`
- **Last Checked:** `2026-12-03T22:06:30Z`
- **Tracked Tools:** `10`

## Active Unpinned Tool Inventory

| Tool | Active Version | Upstream Source | Role | Last Updated (UTC) |
| :--- | :--- | :--- | :--- | :--- |
| Archon Orchestrator | [v0.18.0 (92f03ef)](https://github.com/coleam00/Archon/releases/tag/v0.18.0) | `github:coleam00/Archon` | SDLC workflow engine, Web Console & scheduler | `2026-12-03T22:06:08Z` |
| OpenCode CLI | [opencode v2.4.4](https://github.com/anomalyco/opencode/releases) | `github:anomalyco/opencode` | Free coding model runner & MCP host (v2.x+) | `2026-12-03T21:52:28Z` |
| Codebase Memory MCP | [v0.12.1](https://github.com/DeusData/codebase-memory-mcp/releases/tag/v0.12.1) | `github:DeusData/codebase-memory-mcp` | Structural AST & Markdown heading MCP index | `2026-12-03T19:20:43Z` |
| LadybugDB (Python SDK) | [v0.23.1](https://pypi.org/project/ladybug/#history) | `pypi:ladybug` | Embedded property graph + BM25 operational memory | `2026-12-03T22:06:31Z` |
| Python MCP SDK | [v2.3.0](https://pypi.org/project/mcp/#history) | `pypi:mcp` | Streamable HTTP & SSE server transport for LadybugDB + Julia-1 | `2026-12-03T22:06:31Z` |
| Julia-1 ONNX Decision Model | [sha:82a2fadf8fcc](https://huggingface.co/SupersonicLabs/Julia-1-ONNX/commits/main) | `huggingface:SupersonicLabs/Julia-1-ONNX` | Local System-1 calibrated classifier (D: tier) | `2026-12-03T21:56:40Z` |
| ONNX Runtime | [v1.32.0](https://pypi.org/project/onnxruntime/#history) | `pypi:onnxruntime` | CPU inference runtime for Julia-1 decision model | `2026-12-03T22:06:31Z` |
| GitHub CLI (gh) | [v2.106.0](https://github.com/cli/cli/releases/tag/v2.106.0) | `github:cli/cli` | Repository sync, PRs, Actions & Pages API automation | `2026-12-03T19:20:28Z` |
| jq JSON Processor | [v1.8.2](https://github.com/jqlang/jq/releases) | `github:jqlang/jq` | Structured JSON inspection in factory automation | `2026-12-03T21:51:55Z` |
| uv Package Manager | [v0.13.12](https://github.com/astral-sh/uv/releases/tag/0.13.12) | `github:astral-sh/uv` | Fast unpinned Python venv provisioning & upgrades | `2026-12-01T21:50:32Z` |

## Historical Upgrade Log (Append-Only)

| Timestamp (UTC) | Tool | Change | Trigger / Notes |
| :--- | :--- | :--- | :--- |
| `2026-12-03T21:58:50Z` | jq JSON Processor | [v1.7.1 -> v1.8.2](https://github.com/jqlang/jq/releases) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:58:50Z` | Julia-1 ONNX Decision Model | [installed -> sha:82a2fadf8fcc](https://huggingface.co/SupersonicLabs/Julia-1-ONNX/commits/main) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:58:50Z` | Python MCP SDK | [v1.30.0 -> v2.3.0](https://pypi.org/project/mcp/#history) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:58:50Z` | LadybugDB (Python SDK) | [v0.23.0 -> v0.23.1](https://pypi.org/project/ladybug/#history) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:58:50Z` | OpenCode CLI | [opencode v2.4.3 -> opencode v2.4.4](https://github.com/anomalyco/opencode/releases) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:58:50Z` | Archon Orchestrator | [v0.11.1 (1cfb8fc) -> v0.18.0 (92f03ef)](https://github.com/coleam00/Archon/releases/tag/v0.18.0) | Automatic upstream upgrade (unpinned policy) |
| `2026-12-03T21:49:05Z` | uv Package Manager | [baseline -> v0.13.12](https://github.com/astral-sh/uv/releases/tag/0.13.12) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | jq JSON Processor | [baseline -> v1.7.1](https://github.com/jqlang/jq/releases) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | GitHub CLI (gh) | [baseline -> v2.106.0](https://github.com/cli/cli/releases/tag/v2.106.0) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | ONNX Runtime | [baseline -> v1.32.0](https://pypi.org/project/onnxruntime/#history) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | Julia-1 ONNX Decision Model | [baseline -> installed](https://huggingface.co/SupersonicLabs/Julia-1-ONNX/commits/main) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | Python MCP SDK | [baseline -> v1.30.0](https://pypi.org/project/mcp/#history) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | LadybugDB (Python SDK) | [baseline -> v0.23.0](https://pypi.org/project/ladybug/#history) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | Codebase Memory MCP | [baseline -> v0.12.1](https://github.com/DeusData/codebase-memory-mcp/releases/tag/v0.12.1) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | OpenCode CLI | [baseline -> opencode v2.4.3](https://github.com/anomalyco/opencode/releases) | Baseline unpinned inventory recorded |
| `2026-12-03T21:49:05Z` | Archon Orchestrator | [baseline -> v0.11.1 (1cfb8fc)](https://github.com/coleam00/Archon/releases/tag/v0.11.1) | Baseline unpinned inventory recorded |
