---
status: "accepted"
date: 2026-12-05
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# Mission Control Software Factory, Remote Host Offloading, and Thin Standby Client

![Auto-Upgrading Software Factory Protected Strata](../guide/images/factory-auto-upgrade.svg)

## Context and Problem Statement

`Excalidraw-rs` is built inside an ephemeral container workspace (`/app/applet`) that runs a 4 GB memory envelope, relies on GitHub Actions for all Rust/WebAssembly compilation (`002-rust-leptos.md`), and must persist operational state cleanly across preview reloads, session switches, unpinned tool auto-upgrades, and multiple operator accounts without polluting the repository snapshot or requiring manual CLI setup. However, cold-booting and re-downloading the entire ~3.5 GB Software Factory stack (`Archon`, `opencode`, `codebase-memory-mcp`, `ladybug`, and `Julia-1-ONNX`) inside every fresh AI Studio container causes unacceptable startup latency and repeated bandwidth consumption. At the same time, the persistent target server (`exosystems.net`) runs on a 2 GB RAM envelope (~500 MB baseline already used by existing web services), requiring strict memory containment (`zram`, swapfile, cgroup limits) and zero disruption to existing `:80`/`:443` workloads.

## Decision Drivers

* Eliminate forced multi-gigabyte downloads on every ephemeral AI Studio container startup while preserving instant Mission Control availability on port `3000`.
* Offload stateful and heavyweight Factory daemons onto the persistent `exosystems.net` host safely within a 2 GB RAM envelope (~1.5 GB headroom) using compressed `zram`, disk swap, sequential low-RAM hydration, and systemd `MemoryHigh`/`MemoryMax` limits without breaking existing web services.
* Maintain a single backend engine (`server.ts`) that serves both the headless authenticated VPS gateway (`FACTORY_GATEWAY_MODE=1` on `127.0.0.1:3080`) and the AI Studio thin proxy / standby client without duplicating route handlers.
* Authenticate remote Factory traffic using Bearer token validation (`FACTORY_REMOTE_TOKEN`, timing-safe SHA-256 comparison, fail-closed when unset) and strict remote URL validation (`FACTORY_REMOTE_URL`, blocking private metadata endpoints and embedded credentials).
* Preserve live GitHub repository telemetry, pushes, inline pre-populated commits, CI triggers, SSE updates, and full-width **Archon Console** access whether operating in `remote`, `standby`, or `local` host mode—including shallow on-demand git sync in Thin Standby without downloading the ~3.5 GB runtime.
* Automate `exosystems.net` deployments from `main` via **GitHub Actions over SSH** (zero persistent CI daemon RAM overhead on the 2 GB VPS and strict isolation from untrusted pull requests).

## Considered Options

* Single-engine `server.ts` operating as a remote authenticated Gateway on `exosystems.net` (`scripts/factory/setup-exosystems-host.sh` + systemd cgroups + `zram`/swap + `main`-gated GitHub Actions SSH deploy) and a non-blocking **Thin Proxy / Standby Client** in AI Studio (`/app/applet`)
* Running a persistent GitHub Actions self-hosted runner on the 2 GB `exosystems.net` VPS
* Continuing to download the ~3.5 GB runtime on every AI Studio container startup
* Building a separate duplicate proxy server alongside `server.ts`

## Decision Outcome

Chosen option: "Single-engine `server.ts` operating as an authenticated remote Gateway on `exosystems.net` (deployed via `main`-only GitHub Actions SSH workflow) paired with a non-blocking **Thin Proxy / Standby Client** in AI Studio", because persistent hosting on `exosystems.net` eliminates repeated cold downloads, `zram` + swapfile + systemd cgroups + lazy model loading keep total VPS consumption comfortably within 2 GB RAM, GitHub Actions SSH deployment consumes zero idle VPS RAM while keeping CI builds off the VPS, and sharing `server.ts` prevents API drift across local, remote, and standby modes.

### Consequences

* Good, because when AI Studio boots without `FACTORY_REMOTE_URL` or pre-cached local binaries, `server.ts` enters **Thin Standby Mode** immediately on port `3000` (skipping automatic `rehydrate.sh` downloads while preserving full GitHub REST API telemetry, shallow on-demand git commit/push via server-side `GITHUB_PAT`, CI triggers, docs reader/editor, and Activity heatmap).
* Good, because when `FACTORY_REMOTE_URL` and `FACTORY_REMOTE_TOKEN` are set, `server.ts` proxies `/api/*`, `/api/events` SSE (single shared upstream relay), and `/archon-ui/*` (+ SPA/API routes) directly to `exosystems.net` with Bearer authentication, un-rewriting/rewriting iframe paths cleanly and blocking `/internal/*` probes (`403`).
* Good, because `scripts/factory/setup-exosystems-host.sh` provisions `exosystems.net` idempotently with 1 GB `zstd` `/dev/zram0` (priority 100), 3 GB `/swapfile` (priority 10), `vm.swappiness=100`, isolated `/opt/excalidraw-factory` paths, `express`-only gateway dependencies (zero Vite/Tailwind dev deps on VPS), five cgroup-limited systemd units, and validated Nginx/Caddy reverse-proxy configs with automatic rollback on `nginx -t` failure.
* Good, because `.github/workflows/deploy-factory.yml` deploys only on `main` pushes or manual dispatch when `EXOSYSTEMS_SSH_HOST`, `EXOSYSTEMS_SSH_USER`, and `EXOSYSTEMS_SSH_KEY` secrets are configured—syncing `/opt/excalidraw-factory/app`, running `rehydrate.sh --low-ram` when runtime scripts change, and gracefully restarting systemd units without adding a permanent runner daemon to the 2 GB host.
* Good, because `rehydrate.sh --low-ram` runs Phases 1 and 2 sequentially with throttled concurrency (`UV_CONCURRENT_DOWNLOADS=2`, `BUN_CONFIG_MAX_HTTP_REQUESTS=4`, `RANGE_WORKERS=4`) so hydration never OOMs a 2 GB host.
* Neutral, because **Overview**, **Self-Healing & Environment**, and **Archon Console** surface a compact `hostMode` indicator (`Remote`, `Thin Standby`, or `Local Runtime`) while keeping client secrets exclusively server-side (`FACTORY_REMOTE_TOKEN` never uses `VITE_`).

### Confirmation

* `bash -n` and `python3 -m py_compile` pass across all parameterized Factory scripts; `compile_applet` and `lint_applet` pass cleanly; fresh container boot responds immediately on `http://127.0.0.1:3000/api/state` in `standby` mode without spawning background ~3.5 GB downloads; Thin Standby commits and pushes workspace changes directly via `/api/github/commit` and `/api/github/push`; and `.github/workflows/deploy-factory.yml` validates cleanly on GitHub Actions.

## More Information

* Sub-ADRs:
  * `005-factory/001-archon-opencode.md`
  * `005-factory/002-coding-memory.md`
  * `005-factory/003-decision-model.md`
* Related files: `server.ts`, `src/App.tsx`, `src/types.ts`, `.github/workflows/deploy-factory.yml`, `scripts/factory/setup-exosystems-host.sh`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `.env.example`
