---
status: "accepted"
date: 2026-12-05
updated: 2026-12-12
decision-makers: owner (adamosophy@gmail.com, ayurvedicalliance@gmail.com, eurasiansonline@gmail.com)
---

# ExoFactory: Remote Host Offloading and Thin Standby Client

![Auto-Upgrading Software Factory Protected Strata](../guide/images/factory-auto-upgrade.svg)

## Context and Problem Statement

`Excalidraw-rs` is built inside an ephemeral container workspace (`/app/applet`) that runs a 4 GB memory envelope, relies on GitHub Actions for all Rust/WebAssembly compilation (`002-rust-leptos.md`), and must persist operational state cleanly across preview reloads, session switches, unpinned tool auto-upgrades, and multiple operator accounts without polluting the repository snapshot or requiring manual CLI setup. However, cold-booting and re-downloading the entire ~3.5 GB Software Factory stack (`Archon`, `opencode`, `codebase-memory-mcp`, `ladybug`, and `Julia-1-ONNX`) inside every fresh AI Studio container causes unacceptable startup latency and repeated bandwidth consumption. At the same time, the persistent target server (`exosystems.net`) runs on a 2 GB RAM envelope (~500 MB baseline already used by existing web services), requiring strict memory containment (`zram`, swapfile, cgroup limits) and zero disruption to existing `:80`/`:443` workloads.

## Decision Drivers

* Eliminate forced multi-gigabyte downloads on every ephemeral AI Studio container startup while preserving instant Mission Control availability on port `3000`.
* Offload stateful and heavyweight Factory daemons onto the persistent `exosystems.net` host safely within a 2 GB RAM envelope (~1.5 GB headroom) using compressed `zram`, disk swap, sequential low-RAM hydration, and systemd `MemoryHigh`/`MemoryMax` limits without breaking existing web services.
* Maintain a single backend engine (`server.ts`) that serves both the headless authenticated VPS gateway (`FACTORY_GATEWAY_MODE=1` on `127.0.0.1:3080`) and the AI Studio thin proxy / standby client without duplicating route handlers.
* Separate **ExoFactory** (the multi-tenant, multi-project product brand rendered cleanly via its full wordmark banner `/assets/aistudio/exofactory-banner.webp`) from each loaded project (initially `Excalidraw-rs`), combining **GitHub OAuth + GitHub App (AOTA)** repository scoping (`All` or `Only select repositories`) with **two-layer memory isolation** (**Canonical Shared Repo Memory** keyed by GitHub `repo_id` + **Per-User Working Overlay** keyed by `(user_id, repo_id, branch)`) and **LRU automatic idle unloading** on `2 GB` hosts (`005-factory/004-oauth-tenancy.md`).
* Authenticate remote Factory traffic using Bearer token validation (`FACTORY_REMOTE_TOKEN`, timing-safe SHA-256 comparison, fail-closed when unset) and strict remote URL validation (`FACTORY_REMOTE_URL`, blocking private metadata endpoints and embedded credentials).
* Preserve live GitHub repository telemetry, chronologically sorted pushes (`localPushes` + REST `PushEvent` sorted newest-first or oldest-first on demand), inline pre-populated commits, CI triggers, SSE updates, and full-width **Archon** access whether operating in `remote`, `standby`, or `local` host mode—including shallow on-demand git sync in Thin Standby without downloading the ~3.5 GB runtime, modular **GitHub & CI** section headers (`CollapsibleSectionCard` + `GitActivitySectionHeader`) backed by per-user DB header preferences, and owner-gated upgrade discovery (no silent tool auto-upgrades).
* Automate `exosystems.net` updates from `main` via a CI-gated GitHub Actions trigger (`.github/workflows/deploy-exofactory.yml`, running after green `CI`) calling an **HMAC-SHA256 signed `push` webhook** (`POST /api/github/webhook` dispatching a detached `exofactory-update.service` systemd oneshot with `flock`), eliminating SSH keys, inbound SSH sudo rules, and persistent runner RAM overhead on the 2 GB VPS.

## Considered Options

* Single-engine `server.ts` operating as a remote authenticated Gateway on `exosystems.net` (`scripts/factory/setup-exosystems-host.sh` + systemd cgroups + `zram`/swap + HMAC-SHA256 GitHub webhook -> `exofactory-update.service`) and a non-blocking **Thin Proxy / Standby Client** in AI Studio (`/app/applet`)
* GitHub Actions SSH deploy key workflow
* Running a persistent GitHub Actions self-hosted runner on the 2 GB `exosystems.net` VPS
* Continuing to download the ~3.5 GB runtime on every AI Studio container startup

## Decision Outcome

Chosen option: "Single-engine `server.ts` operating as an authenticated remote Gateway on `exosystems.net` (auto-updated via HMAC-SHA256 GitHub webhook -> detached `exofactory-update.service`) paired with a non-blocking **Thin Proxy / Standby Client** in AI Studio", because persistent hosting on `exosystems.net` eliminates repeated cold downloads, `zram` + swapfile + systemd cgroups + lazy model loading keep total VPS consumption comfortably within 2 GB RAM, raw-body `X-Hub-Signature-256` webhook updates land in seconds with zero SSH keys or idle runner RAM, and sharing `server.ts` prevents API drift across local, remote, and standby modes.

### Consequences

* Good, because when AI Studio boots without `FACTORY_REMOTE_URL` or pre-cached local binaries, `server.ts` enters **Thin Standby Mode** immediately on port `3000` (skipping automatic `rehydrate.sh` downloads while preserving full GitHub REST API telemetry, shallow on-demand git commit/push via server-side `GITHUB_PAT`, CI triggers, docs reader/editor, and Activity heatmap).
* Good, because when `FACTORY_REMOTE_URL` and `FACTORY_REMOTE_TOKEN` are set, `server.ts` proxies `/api/*`, `/api/events` SSE (single shared upstream relay), and `/archon-ui/*` (+ SPA/API routes) directly to `exosystems.net` with Bearer authentication, un-rewriting/rewriting iframe paths cleanly and blocking `/internal/*` probes (`403`).
* Good, because `scripts/factory/setup-exosystems-host.sh` provisions `exosystems.net` idempotently under **ExoFactory** (`exofactory`) with 1 GB `zstd` `/dev/zram0` (priority 100), 3 GB `/swapfile` (priority 10), `vm.swappiness=100`, isolated `/opt/exofactory` paths, `/etc/exofactory/env` (`0600`, holding both `FACTORY_REMOTE_TOKEN` and `GITHUB_WEBHOOK_SECRET`), unpinned `express` v5+ in `gateway-deps` (paired with pathless Express 5-safe fallback middleware in `server.ts`), five cgroup-limited systemd units (`exofactory-*.service`) plus `exofactory-update.service`, and validated Nginx/Caddy reverse-proxy configs supporting both `/etc/nginx/sites-enabled` and `/etc/nginx/conf.d` (`exofactory.exosystems.net`) with automatic rollback on `nginx -t` failure; furthermore, `setup-exosystems-host.sh` sets `core.fileMode false` and resets `$APP_DIR` to `origin/main` before upgrading `express` while `record_tool_inventory.py` writes gateway inventory snapshots to `$FACTORY_CACHE_DIR/tool-inventory.json` so `/opt/exofactory/app` stays clean.
* Good, because **ExoFactory** separates product branding from the active project selector (`Excalidraw-rs`), enforces GitHub AOTA repo scoping, isolates shared repository graphs (`repo_id`) from personal branch workspaces (`(user_id, repo_id, branch)`), unloads idle LadybugDB handles automatically via LRU eviction, and shares stateless `Julia-1-ONNX` inference.
* Good, because `.github/workflows/deploy-exofactory.yml` runs strictly after `CI` succeeds on `main` (or via manual dispatch), builds the static Vite UI bundle (`dist/`) on GitHub Actions, publishes an immutable commit-stamped archive (`exofactory-dist-<commit_sha>.tar.gz`, plus `exofactory-dist.tar.gz` strictly for initial bootstrap fallback while pruning stale commit-stamped archives beyond the newest 5) to the `exofactory-dist` GitHub Release, verifies the release API SHA-256 `digest` directly against the local archive checksum with zero artificial polling timeouts, and then triggers `exofactory-update.service`. On the host, both `sync_ui_dist` and `/usr/local/sbin/exofactory-update.sh` read the checked-out `HEAD` commit SHA, download `exofactory-dist-<commit_sha>.tar.gz` directly (so CDN edge caches never serve an older overwritten file), verify its SHA-256 digest before extraction, and only then atomically swap `$APP_DIR/dist`.
* Good, because `IS_GATEWAY_MODE` serves static UI assets while keeping all workspace APIs, SSE streams, and `/archon-ui/*` proxy routes protected behind **AOTA session authentication** (`Authorization: Bearer`, AES-256-GCM disk-persisted sessions across restarts, `HttpOnly; Secure; SameSite=Lax` HMAC-signed operator/GitHub session cookies, and one-click remembered browser resume) without weakening `exosystems.net` perimeter security.
* Good, because `POST /api/github/webhook` verifies `X-Hub-Signature-256` against raw request bytes with `crypto.timingSafeEqual` (fail-closed `503` when `GITHUB_WEBHOOK_SECRET` is unset), ignores non-`main` refs, and starts `exofactory-update.service` non-blocking outside the gateway cgroup so `exofactory-gateway.service` can safely restart itself.
* Good, because `rehydrate.sh --low-ram` runs Phases 1 and 2 sequentially with throttled concurrency (`UV_CONCURRENT_DOWNLOADS=2`, `BUN_CONFIG_MAX_HTTP_REQUESTS=4`, `RANGE_WORKERS=4`) so hydration never OOMs a 2 GB host.
* Neutral, because **Overview**, **Self-Healing & Environment**, and **Archon** surface a compact `hostMode` indicator (`Remote`, `Thin Standby`, `Local Runtime`, or direct self-hosted `Gateway`) while keeping client secrets exclusively server-side (`FACTORY_REMOTE_TOKEN` never uses `VITE_`).
* Good, because `.env.example` declares only the interactive AI Studio variables (`GITHUB_PAT`, `OPENCODE_API_KEY`, `GEMINI_API_KEY`, `FACTORY_REMOTE_URL`, `FACTORY_REMOTE_TOKEN`), while VPS gateway, WASM deployment, and optional `DBOS_DATABASE_URL` variables reside in `.env.exosystems.example`, and the browser tab uses the **ExoFactory** title paired solely with the text-free tricolored **ExoSystems** chevron graphic icon (`/assets/aistudio/exofactory-icon.svg` and `/assets/aistudio/exofactory-icon.png`), while the top bar scales typography +30% with Settings accessed solely through the user dropdown menu, public Sign-In shows only GitHub user login (hiding GitHub App install buttons, device-code controls, and host-token boxes), Host Operator Access stays strictly scoped to the verified App Owner (`FACTORY_OWNER_LOGINS`) inside Settings and the unlinked `/operator` recovery path, and centralized DBOS session streaming (`/api/session/*` -> Python `dbos` SQLite WAL + FTS5 or `DBOS_DATABASE_URL` PostgreSQL) manages durable session tracking, interactive Open Questions, and per-user DB header preferences (`user_preferences`).

### Confirmation

* `bash -n` and `python3 -m py_compile` pass across all parameterized Factory scripts; `compile_applet` and `lint_applet` pass cleanly; fresh container boot responds immediately on `http://127.0.0.1:3000/api/state` in `standby` mode without spawning background ~3.5 GB downloads; Thin Standby commits and pushes workspace changes directly via `/api/github/commit` and `/api/github/push`; and Gateway `/api/github/webhook` rejects missing/bad HMAC signatures (`401`) and fails closed (`503`) when `GITHUB_WEBHOOK_SECRET` is unset.

## More Information

* Sub-ADRs:
  * `005-factory/001-archon-opencode.md`
  * `005-factory/002-coding-memory.md`
  * `005-factory/003-decision-model.md`
  * `005-factory/004-oauth-tenancy.md`
  * `005-factory/005-dbos-session-stream.md`
  * `005-factory/006-ui-standards.md`
  * `005-factory/007-row-interaction.md`
  * `005-factory/008-tool-upgrade-queue.md`
  * `005-factory/009-multi-provider-key-pool.md`
  * `005-factory/010-unified-pool-db-sync.md`
  * `005-factory/011-health-tab-ops-isolation.md`
  * `005-factory/012-memory-cli.md`
  * `005-factory/013-subagent-capture.md`
  * `005-factory/014-exec-checkpoints.md`
  * `005-factory/015-tiered-verifier.md`
* Related files: `server.ts`, `src/hooks/useUserHeaderState.ts`, `src/components/CollapsibleSectionCard.tsx`, `src/components/GitActivitySectionHeader.tsx`, `src/components/MemoryExplorer.tsx`, `src/components/ProviderPoolPanel.tsx`, `src/components/SpecsEditorPane.tsx`, `src/types.ts`, `.github/workflows/deploy-exofactory.yml`, `scripts/factory/pool_coordinator.mjs`, `scripts/factory/session_dbos.py`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/setup-exosystems-host.sh`, `scripts/factory/rehydrate.sh`, `scripts/factory/record_tool_inventory.py`, `docs/tool-inventory.md`, `.env.example`, `.env.exosystems.example`, `index.html`, `public/assets/aistudio/exofactory-icon.svg`, `public/assets/aistudio/exofactory-icon.png`
