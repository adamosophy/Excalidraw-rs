---
status: "accepted"
date: 2026-12-06
updated: 2026-12-09
decision-makers: owner (adamosophy@gmail.com)
---

# GitHub Multi-Tenant Authentication (AOTA) and Two-Layer Memory Tenancy

## Context and Problem Statement

**ExoFactory** hosts Mission Control, coding agents, and dual-layer project memory across multiple repositories and signed-in collaborators. Users require a familiar GitHub authentication and repository authorization flow that supports both broad access to all personal/organization repositories and fine-grained selection of specific repositories. Simultaneously, loading multiple collaborators on shared repositories introduces two competing demands: teams want to share verified architectural and codebase knowledge stored for each repository rather than rebuilding memory from scratch, while unmerged experimental branches, personal credentials, private forks, and untrusted inputs must stay isolated from shared canonical truth and constrained within the `2 GB` RAM budget of `exosystems.net`.

## Decision Drivers

* Follow the **All of the Above (AOTA)** principle for GitHub authentication and repository scoping: support both **GitHub OAuth App** user identity (`All repositories` user scope) and **GitHub App** installation grants (`All repositories` or `Only select repositories` with deep-link reconfiguration), mirroring GitHub's native authorization UX.
* Work seamlessly inside the AI Studio preview iframe by using direct-provider popup OAuth (`GET /api/auth/github/url` -> `https://github.com/login/oauth/authorize` -> `/api/auth/github/callback` -> exact-origin `postMessage` + `SameSite=Lax; Secure; HttpOnly` session cookies and server-verified bearer session tokens).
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
   * **OAuth App flow** (`GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`): the default popup flow exchanges the authorization code, verifies GitHub user identity (`githubUserId`, `login`, `name`, `avatarUrl`), and lists repositories the user can access. `GET /api/auth/github/url` keeps CSRF `state` validation and accepts optional `loginHint` (`login=` GitHub parameter) or `switchAccount=1` (`prompt=select_account`) so returning users are remembered cleanly without forcing an account picker on every sign-in.
   * **GitHub App install-time OAuth flow** (`GITHUB_APP_CLIENT_ID`, `GITHUB_APP_CLIENT_SECRET`, `GITHUB_APP_SLUG`): `GET /api/auth/github/url?app=1` or `?mode=app` authorizes the App's client ID and requests no OAuth scopes. The callback accepts `installation_id`, including install-time redirects that carry a `code` without a `state`, and stores the installation ID in the server session. When `GITHUB_APP_ID` / `GITHUB_APP_PRIVATE_KEY` is configured and `GET /user/installations` is unavailable (such as OAuth App tokens), `createGitHubSession` also queries `GET /users/{login}/installation` using the App RS256 JWT so repository installation IDs and management URLs are resolved seamlessly across both sign-in flows.
   * **Device flow** (`POST /api/auth/github/device/start`, `POST /api/auth/github/device/poll`): headless sign-in accepts an explicit `mode` (`oauth` or `app`), defaults to `oauth` when `GITHUB_CLIENT_ID` is set, and falls back intentionally to `app` (`GITHUB_APP_CLIENT_ID`) when no explicit mode was requested and GitHub reports `device_flow_disabled` on the OAuth App. Unrecognized `client_id` HTTP `404` responses map directly to credential-verification diagnostics. The server keeps the device code, enforces GitHub's polling interval, maps GitHub's `authorization_pending`, `slow_down`, `expired_token`, and `access_denied` responses, and creates the same server session on success.
   * **Installation access tokens** (`GITHUB_APP_ID` or `GITHUB_APP_CLIENT_ID` as the JWT `issuer`, `GITHUB_APP_PRIVATE_KEY` as inline PEM or PEM path, `GITHUB_APP_PRIVATE_KEY_PATH` as an owner-only PEM file path): the server signs a short-lived RS256 JWT and calls `POST /app/installations/{installation_id}/access_tokens`. `GET /api/auth/github/installation-token` reports the stored token status; `POST` mints a token for the session's installation and stores it in the session. `withGitAuthEnv` uses the stored installation token for git operations when one is available.
   * **Webhook verification:** `POST /api/github/webhook` compares `X-Hub-Signature-256` in constant time against HMAC-SHA256 digests made with `GITHUB_WEBHOOK_SECRET` and `GITHUB_APP_WEBHOOK_SECRET`, accepting either configured secret. Installation events record the installation ID on sessions belonging to the event's sender.
   * **Per-Client SSE Projection & Zero Pre-Auth Shell Flash:** `/api/events` binds each SSE stream to the caller's authenticated request/session context (`githubSessionToken`, `gwCookie`, active volume selection) and `broadcastLiveSnapshot()` projects shared workspace telemetry onto each connected SSE client's own `githubAuth`, `activeProject`, `projects`, `memoryLayer`, and `activeBranch` rather than broadcasting anonymous state across signed-in browsers. In the UI, `App` blocks rendering of the workspace shell until `/api/auth/gateway-session` resolves (`gatewayChecked === true` and authenticated when `gatewayRequired`), eliminating any unauthenticated flash of the application shell on reload.
   * **Profile Header, Returning-User Greeting & Settings Modal:** Signed-in users see their GitHub avatar and display name (`user.name || @user.login`) in the top-right bar alongside an account dropdown (**Settings & Preferences**, **Switch GitHub Account**, **Sign Out**) and a dedicated **Settings** gear button opening a modal scoped strictly to persisted preferences, **Configure GitHub Repositories**, GitHub App management, and optional **Operator Access** token elevation (with `Switch account` omitted from Settings and `Configure GitHub Repositories` omitted from the account dropdown to avoid duplicate controls). The browser tab uses the **ExoFactory** title paired exclusively with the text-free tricolored **ExoSystems** chevron graphic icon (`/assets/aistudio/exofactory-icon.svg` and `/assets/aistudio/exofactory-icon.png`). On the public-facing Sign-In card, the **Operator Access Token** form is hidden whenever GitHub sign-in flows are active (remaining available on Sign-In only on hosts with zero GitHub auth configured), and non-secret user display metadata (`id`, `login`, `name`, `avatarUrl`, `lastMode`) persists in browser `localStorage` for a **"Welcome back"** greeting. Internal capability debug strips (`OAuth App Device Token Webhook`) and redundant signed-in sidebar sign-in controls are omitted from the UI.
   * **Encrypted Persistent Sessions & One-Click Remembered Resume:** Active server auth sessions and server-verified remembered-device grants persist across gateway restarts and rolling deploys inside `$CACHE_DIR/auth-sessions.enc` (encrypted with AES-256-GCM derived from the server signing key, `0600` file permissions, 7-day rolling active session TTL and 14-day remembered-grant TTL) alongside signed `HttpOnly; Secure; SameSite=Lax` cookies (`exofactory_gh_session`, `exofactory_gw_session`, `exofactory_gh_remember`). Signing out clears active session cookies cleanly while retaining the separate `HttpOnly` remembered grant unless **Forget** or **Remember GitHub profile** opt-out triggers `POST /api/auth/github/forget`; clicking **Continue as \<User\>** calls `POST /api/auth/github/resume` (same-origin CSRF checked) to mint a new active session directly without bouncing back to GitHub's authorize screen unless the grant is missing, expired, or revoked by GitHub.
   * Private OAuth secrets, private keys, and tokens remain strictly server-side (`process.env`, encrypted `$CACHE_DIR/auth-sessions.enc`, and HMAC-signed `HttpOnly; Secure; SameSite=Lax` cookies on top-level custom domains or opaque `X-GitHub-Session` headers in iframe previews). Callback failures return `400`/`500` rather than `502`–`504`, and the frontend accepts `postMessage` completions strictly from `window.location.origin`. The PEM path is owner-readable only; the server rejects a key file with group or world permissions. Server-only gateway/WASM secrets live in `.env.exosystems.example` rather than `.env.example` so AI Studio does not prompt operators for host-side credentials.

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
* Good, because active sessions survive gateway restarts and rolling deployments via AES-256-GCM disk persistence, remembered browsers resume in one click without re-running GitHub's authorization screen, and public sign-in omits host-secret Operator Token inputs whenever GitHub login is available.
* Neutral, because unauthenticated local/standby preview sessions continue operating seamlessly on the default `Excalidraw-rs` bootstrap workspace until `FACTORY_REMOTE_URL` or server credentials are configured.

### Confirmation

* `GET /api/auth/github/config` returns exact callback URLs derived from `APP_URL`, supported AOTA auth capabilities, and GitHub App installation URL when configured.
* `GET /api/auth/github/callback` validates CSRF `state`, exchanges the authorization code server-side, resolves GitHub App installation metadata cleanly, stores GitHub access tokens strictly on the server, and notifies the AI Studio iframe opener cleanly via exact-origin `postMessage`; install-time callbacks without `state` are accepted only when they carry both `code` and `installation_id`.
* `POST /api/auth/github/resume` verifies the signed `HttpOnly` remembered grant (`exofactory_gh_remember`), refreshes session validity across gateway restarts, and returns `requiresInteractiveGitHub: true` only when the grant is absent, expired, forgotten, or revoked upstream.
* `GET /api/events` preserves per-client `githubAuth` and volume selection across initial connect and every subsequent `broadcastLiveSnapshot()` tick.
* Device flow polling never exposes the device code to the browser, and a successful poll sets the same HMAC-signed session cookie and returns the session token to Mission Control.
* Installation token minting fails closed when the JWT issuer, private key, or installation ID is missing; token values are never written to logs or documentation.
* `ladybug_memory_mcp.py` enforces path confinement under `CACHE_DIR/ladybug-memory`, exposes `/volumes` telemetry (`layer`, `volumeKey`, `idleUnloadSec`, `maxOpenDbs`, active vs unloaded slots), and passes unit verification of LRU eviction and idle unloading.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `004-collab-memory.md`
* Related files: `.env.example`, `.env.exosystems.example`, `index.html`, `public/assets/aistudio/exofactory-icon.svg`, `public/assets/aistudio/exofactory-icon.png`, `server.ts`, `scripts/factory/ladybug_memory_mcp.py`, `scripts/factory/setup-exosystems-host.sh`, `src/types.ts`, `src/App.tsx`, `src/components/MemoryExplorer.tsx`
