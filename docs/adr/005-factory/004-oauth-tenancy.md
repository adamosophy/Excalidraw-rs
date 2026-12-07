---
status: "accepted"
date: 2026-12-06
decision-makers: owner (adamosophy@gmail.com)
---

# GitHub Multi-Tenant Authentication (AOTA) and Two-Layer Memory Tenancy

## Context and Problem Statement

**ExoFactory** hosts Mission Control, coding agents, and dual-layer project memory across multiple repositories and signed-in collaborators. Users require a familiar GitHub authentication and repository authorization flow that supports both broad access to all personal/organization repositories and fine-grained selection of specific repositories. Simultaneously, loading multiple collaborators on shared repositories introduces two competing demands: teams want to share verified architectural and codebase knowledge stored for each repository rather than rebuilding memory from scratch, while unmerged experimental branches, personal credentials, private forks, and untrusted inputs must stay isolated from shared canonical truth and constrained within the `2 GB` RAM budget of `exosystems.net`.

## Decision Drivers

* Follow the **All of the Above (AOTA)** principle for GitHub authentication and repository scoping: support both **GitHub OAuth App** user identity (`All repositories` user scope) and **GitHub App** installation grants (`All repositories` or `Only select repositories` with deep-link reconfiguration), mirroring GitHub's native authorization UX.
* Work seamlessly inside the AI Studio preview iframe by using direct-provider popup OAuth (`GET /api/auth/github/url` -> `https://github.com/login/oauth/authorize` -> `/api/auth/github/callback` -> `postMessage` + `SameSite=None; Secure; HttpOnly; Partitioned` / server-verified in-memory bearer session tokens).
* Share high-value repository intelligence across authorized collaborators on the same repository while preventing cross-tenant private-repo leakage, branch state clobbering, and indirect memory poisoning (OWASP ASI06).
* Bound memory footprint on `2 GB` hosts (`exosystems.net`) using deterministic **LRU automatic idle unloading** for dormant repository and overlay databases.

## Considered Options

* **Two-Layer Memory Tenancy (`Canonical Shared Repo Memory` + `Per-User Working Overlay`) + AOTA GitHub Auth + LRU Idle Unload**
* Strictly isolated per-`(user_id, repo_id)` databases with zero cross-user sharing
* Single flat global read-write database per repository name without user/branch overlays or permission verification

## Decision Outcome

Chosen option: "**Two-Layer Memory Tenancy (`Canonical Shared Repo Memory` + `Per-User Working Overlay`) + AOTA GitHub Auth + LRU Idle Unload**", because it captures the compounding collective value of shared repository intelligence without exposing private forks, leaking secrets, corrupting canonical truth during branch experiments, or exhausting `2 GB` VPS RAM.

### Architecture

1. **Authentication & AOTA Repository Selection**
   * Users sign in through a popup opening GitHub's authorization page directly (`/api/auth/github/url` -> `/api/auth/github/callback`) or via Operator Gateway Token on the self-hosted domain (`POST /api/auth/gateway-session`).
   * **Callback & Origin Resolution:** `resolveAppPublicOrigin(req)` supports `APP_URL` or trusted proxy headers (`Host`, `X-Forwarded-Proto`), allowing the same GitHub App to register up to 10 callback URLs—with `https://exofactory.exosystems.net/api/auth/github/callback` as the primary custom-domain callback alongside preview URLs.
   * **OAuth App mode** (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`): establishes verified GitHub user identity (`githubUserId`, `login`) and lists repositories the user can access (`All` or user-picked project list).
   * **GitHub App installation mode** (`GITHUB_APP_SLUG`, `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`): lets users install ExoFactory on `All repositories` or `Only select repositories` via GitHub's native installation flow and inspect/update repository grants dynamically.
   * Private OAuth secrets and tokens remain strictly server-side (`process.env`, server memory session map, and HMAC-signed `HttpOnly; Secure; SameSite=Lax` cookies on top-level custom domains or opaque `X-GitHub-Session` headers in iframe previews).

2. **Two-Layer Memory Isolation (UI: `Shared` vs `Personal`)**
   * **Layer 1 — Shared Repository Memory (UI label: `Shared`, storage: `repos/<github_repo_id>/canonical/`):**
     * Keyed by GitHub's immutable numeric `repo_id` (falling back to normalized `owner/repo` bootstrap ID when offline/unconfigured).
     * Stores settled ADRs, module specs, author-attributed `docs/session.md` history, `crates` dependencies, verified lessons, and the structural `codebase-memory-mcp` index hydrated from committed repository state (`main`).
     * **Access Control:** Readable by any authenticated collaborator whom GitHub verifies holds `pull` (`read`) access to that `repo_id`; writable/promotable only via committed repository history or collaborators with verified `push`/`maintain`/`admin` GitHub permissions.
   * **Layer 2 — Personal Workspace Memory (UI label: `Personal`, storage: `tenants/<github_user_id>/repos/<github_repo_id>/branches/<branch_slug>/`):**
     * Scoped by `(github_user_id, github_repo_id, branch_slug)` so active scratch hypotheses, unmerged branch refactor experiments, personal workflow choices, and private work stay isolated per user and branch until merged or explicitly shared by an authorized maintainer.

3. **LRU Automatic Idle Unloading**
   * LadybugDB volume manager tracks active handles in an LRU cache capped by `LADYBUG_MAX_OPEN_DBS` (default `3` on low-RAM hosts) and reaps idle handles after `LADYBUG_IDLE_UNLOAD_SEC` (default `900` seconds on low-RAM hosts), closing the database connection, clearing buffers, running `gc.collect()`, and re-opening lazily on the next request.

### Consequences

* Good, because teammates working on the same repository immediately benefit from shared ADRs, specs, crate graphs, and resolved defects synced from committed truth without duplicate indexing.
* Good, because private forks and same-named repositories under different owners receive distinct canonical volumes keyed by GitHub `repo_id`, and unmerged branch work in a contributor's overlay cannot poison `main` memory for other collaborators.
* Good, because dormant user overlays and inactive repo graphs unload automatically from `exosystems.net` RAM, keeping persistent memory predictable within the `2 GB` envelope.
* Neutral, because unauthenticated local/standby preview sessions continue operating seamlessly on the default `Excalidraw-rs` bootstrap workspace until `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` (plus optional `GITHUB_APP_SLUG`) are configured.

### Confirmation

* `GET /api/auth/github/config` returns exact callback URLs derived from `APP_URL`, supported AOTA auth capabilities, and GitHub App installation URL when configured.
* `GET /api/auth/github/callback` validates CSRF `state`, exchanges the authorization code server-side, stores GitHub access tokens strictly on the server, and notifies the AI Studio iframe opener cleanly via `postMessage`.
* `ladybug_memory_mcp.py` enforces path confinement under `CACHE_DIR/ladybug-memory`, exposes `/volumes` telemetry (`layer`, `volumeKey`, `idleUnloadSec`, `maxOpenDbs`, active vs unloaded slots), and passes unit verification of LRU eviction and idle unloading.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `004-collab-memory.md`
* Related files: `.env.example`, `server.ts`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/setup-exosystems-host.sh`, `src/types.ts`, `src/App.tsx`, `src/components/MemoryExplorer.tsx`
