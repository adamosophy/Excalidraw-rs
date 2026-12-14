# Whitepaper: GitHub AOTA Identity, Browser Remembrance & Zero-Staleness Deployment

> **Location:** `docs/guide/auth-tenancy-and-deployment-architecture.md` · **Audience:** Project Owners, Security Reviewers, DevOps & Collaborators · **Governing ADRs:** [`005`](../adr/005-factory.md), [`005/001`](../adr/005-factory/001-archon-opencode.md), [`005/004`](../adr/005-factory/004-oauth-tenancy.md), [`005/006`](../adr/005-factory/006-ui-standards.md)

---

## 1. Executive Overview

Exposing a live Software Factory on a public domain (`https://exofactory.exosystems.net`) introduces two distinct operational challenges:

1. **Identity & Access Control:** How do you let a team sign in cleanly with GitHub, remember their browser without annoying re-login loops, keep host-level operator credentials invisible to regular users, and isolate simultaneous users in real time?
2. **Deterministic Deployment:** How does code pushed to `main` reach the live `2 GB` production host in seconds—with zero server-side build RAM spikes, zero SSH keys, and zero risk of downloading a stale CDN-cached frontend bundle?

This whitepaper details how **ExoFactory** handles both end-to-end.

---

## 2. GitHub Multi-Tenant Authentication (AOTA) & Permission Boundaries

### 2.1 Why Identity Sign-In Is Separated from Repository Authorization

ExoFactory follows the **All of the Above (AOTA)** principle for GitHub integration, supporting both **GitHub OAuth Apps** (broad user-authorized repository access) and **GitHub Apps** (fine-grained `All repositories` or `Only select repositories` installations with short-lived RS256 installation tokens).

However, showing App installation prompts, device-code controls, and host-token boxes on a public login page overwhelms regular users and leaks host internals. Following production SaaS conventions:
* **Public Sign-In Gate:** Displays only GitHub identity login (**Sign in with GitHub**, or for a remembered profile on that browser, **Continue as \<User\>** + **Use a different GitHub account**).
* **Post-Login Settings (`Profile Menu -> Settings & Preferences`):** Houses repository-grant controls (`Configure GitHub Repositories`, `Authorize GitHub App`, `Refresh App token`) and browser preferences once the user is already authenticated.

### 2.2 Organization-First Attribution (`ExoSystems`)

GitHub's OAuth authorization screen prominently tells users **who owns the app** (`ExoFactory by <Owner>`). Any publicly facing OAuth App, GitHub App, webhook binding, or custom domain integration MUST be registered under a GitHub Organization (`ExoSystems`) rather than a single developer's personal handle (`adamosophy`), keeping consent screens trustworthy, team-transferable, and production-grade.

### 2.3 Exact App Owner vs. Non-Owner Access Boundary (`FACTORY_OWNER_LOGINS`)

ExoFactory draws a strict binary distinction between **Host Owners** and everyone else:

* **Who Counts as Owner (`isOwner === true`):** Strictly GitHub logins listed in the server-side `FACTORY_OWNER_LOGINS` allowlist (defaulting to the primary owner `adamosophy`, expandable only by explicit configuration to additional Organization Owners), OR callers already holding a valid server `FACTORY_REMOTE_TOKEN` / signed operator cookie (`exofactory_gw_session`).
* **Who Counts as Non-Owner (`isOwner === false`):** Unauthenticated visitors, external contributors, and even repository write collaborators whose GitHub login is not in `FACTORY_OWNER_LOGINS`.

**What Non-Owners Can and Cannot See:**
* Non-owners sign in with GitHub and work inside authorized repositories (subject to GitHub's own `pull`/`push` permission checks enforced on every API call).
* Non-owners **never** see `FACTORY_REMOTE_TOKEN`, the **Host Operator Access** card inside Settings, or the **Owner Operator Access Token** recovery form on the standard Sign-In screen.
* Even if an owner needs emergency host access without GitHub OAuth (for example, if GitHub is experiencing an outage), that fallback lives quietly on the unlinked `/operator` (`/?operator=1`) recovery route rather than cluttering public sign-in.

### 2.4 Real-Time Session Isolation (`GET /api/events` & Zero Pre-Auth Shell Flash)

Because ExoFactory streams live workspace updates over Server-Sent Events (`/api/events`), naive global broadcasting could leak one user's repository selection or auth state into another browser's tab. Instead:
1. Every `/api/events` SSE connection binds to its caller's authenticated identity (`githubSessionToken`, `exofactory_gw_session`, and active project/layer selection).
2. Each `broadcastLiveSnapshot()` tick builds shared GitHub/CI telemetry once, then projects per-client `githubAuth`, `activeProject`, `projects`, `memoryLayer`, and `activeBranch` independently onto each open stream.
3. On initial load, `App` waits for `/api/auth/gateway-session` (`gatewayChecked === true`) before rendering the workspace shell, preventing any brief pre-auth flash of protected UI elements.

### 2.5 Per-User UI Preferences & Host Operations

* **Server-Verified Per-User Preferences (`GET/PUT /api/user/preferences`):** Collapsible section headers and inline `?` help-panel open states persist in the DBOS `user_preferences` table keyed by the server-verified authenticated user (`github:<login>` or `operator`), rather than browser-global `localStorage`. Different users logging in on separate sessions or browsers keep clean independent layout state, and unauthenticated visitors never overwrite user preferences.
* **Approval-Gated Tool Upgrades & Archon Service Control (`POST /api/tools/upgrade`, `POST /api/archon/restart`):** Periodic discovery runs strictly with `--check-only` so pending releases populate `queued-upgrades.json` and surface an approval notice without modifying binaries automatically. Both **Approve & Upgrade** (`POST /api/tools/upgrade`) and **Restart Archon** (`POST /api/archon/restart`) are covered by `HOST_MUTATION_PATHS` on the gateway (requiring repository write/maintainer permission or an Operator token), while **`GET /api/archon/status`** telemetry exposes startup stage, event lists, and post-upgrade boot diagnostics inside the **`Archon`** tab. If the top approval banner is dismissed, queued upgrades continue waiting inside **Tool Inventory** and **Archon Orchestrator Configuration**.

---

## 3. Indefinite Browser Remembrance & Two-User Sign-In Matrix

### 3.1 How Sessions Persist Without Arbitrary Countdowns

Active sessions and remembered profiles persist across gateway restarts and rolling upgrades inside an AES-256-GCM encrypted server file (`$CACHE_DIR/auth-sessions.enc`, `0600` permissions), paired with signed `HttpOnly; Secure; SameSite=Lax` cookies:
* `exofactory_gh_session` — Active GitHub-backed workspace session.
* `exofactory_gw_session` — Active Host Owner operator cookie.
* `exofactory_gh_remember` — Signed opaque pointer (`grantToken`) tying that specific browser to one server-side `rememberedGrants` entry.

Cookies use the standard RFC maximum persistence lifetime (`400 days`, refreshed automatically on each request and resume). Users are **never** evicted by hidden 7-day or 14-day idle timers; a remembered profile stays valid until you explicitly click **Forget**, disable **Remember GitHub profile after Sign Out** in Settings, switch accounts, or revoke the app inside GitHub Settings.

### 3.2 Complete Behavior Matrix Across Users & Browsers

1. **Fresh Browser (Never Signed In or Cleared Storage):**
   * No cookies exist (`rememberedIsOwner: false`).
   * Sign-In displays only **Sign in with GitHub**. The Owner Operator Access Token input is hidden unless explicitly opened at `/operator`.
2. **Owner Returning on Their Remembered Browser (After Signing Out Without Forgetting):**
   * `Sign Out` deletes active session cookies (`exofactory_gh_session`, `exofactory_gw_session`) immediately so no protected APIs remain unlocked, while leaving `exofactory_gh_remember` intact.
   * Sign-In greets the returning user (**Welcome back, ...**) with one-click **Continue as \<User\>** (`POST /api/auth/github/resume`, same-origin CSRF validated), which verifies the grant on the server and issues a fresh session directly—without bouncing back through GitHub's OAuth redirect unless GitHub authorization was revoked.
   * Because `rememberedIsOwner` is `true` strictly for that owner's `exofactory_gh_remember` cookie, the owner also keeps Host Operator Token fallback visibility on that browser.
3. **Two Different Users on Separate Browsers (Owner + Collaborator):**
   * Each browser holds only its own `HttpOnly` `exofactory_gh_remember` cookie.
   * The collaborator's browser receives `isOwner: false` and `rememberedIsOwner: false` both while signed in and after signing out without forgetting. The collaborator **never** sees the owner's remembered profile, session data, or Host Operator Access Token form.
4. **Two Different Users Sequentially on the Same Shared Browser:**
   * If User A (the Owner) signs out **without** clicking **Forget**, that shared physical browser still holds User A's `exofactory_gh_remember` convenience cookie—just like staying "remembered" on a shared workstation in any web app. On shared computers, the owner should click **Forget** (which immediately revokes the server grant, clears `exofactory_gh_remember`, clears `localStorage`, and sets `rememberedIsOwner: false` instantly without waiting for a reload) or disable **Remember GitHub profile after Sign Out** in Settings.
   * When User B clicks **Use a different GitHub account** (`switchAccount=1`, forcing GitHub's account chooser) and signs in as User B, `createGitHubSession` overwrites `exofactory_gh_remember` and `localStorage` solely with User B (`rememberedIsOwner: false`), completely replacing User A on that browser.
5. **Opting Out (`Remember GitHub profile after Sign Out` = Disabled):**
   * Disabling the toggle immediately runs `/api/auth/github/forget` and clears `rememberedIsOwner`.
   * Future GitHub sign-ins pass `remember=0` through `/api/auth/github/url` so `createGitHubSession` skips creating any `rememberedGrants` entry and clears `exofactory_gh_remember` (`Max-Age=0`), leaving zero remembered footprint on sign-out.

---

## 4. Zero-Staleness Immutable Deployment Architecture

### 4.1 Why Overwriting a Single Release File Breaks Under CDN Caching

Earlier versions uploaded every frontend build to the same mutable asset name (`exofactory-dist.tar.gz` via `--clobber`). Because GitHub's release CDN caches each asset URL across distributed edge nodes, overwriting an existing filename creates a race condition: a newly triggered server deploy can download **yesterday's cached bundle** from an edge cache while the backend already runs today's commit. Adding arbitrary wait timers (`18s`, `60s`, or `120s`) never truly solves a CDN propagation problem—it merely guesses how long external caches might take.

### 4.2 Deterministic Fix: Immutable Commit-Stamped Assets + SHA-256 Digest Verification

ExoFactory eliminates CDN staleness and arbitrary sleep loops completely:

```
  git push main (Commit SHA: <HEAD>)
         │
         ▼
  [CI Workflow Passes] ──▶ [Deploy ExoFactory Workflow]
                             1. npm run build (Vite dist/ built in CI, 0 VPS build RAM)
                             2. Archive as immutable: exofactory-dist-<HEAD>.tar.gz
                                (+ exofactory-dist.tar.gz fallback alias)
                             3. Upload to `exofactory-dist` GitHub Release
                             4. Check GitHub Release API `digest` ("sha256:...") == local sha256sum
                             5. Download immutable asset URL once & verify sha256sum (0 polling timeouts)
                             6. Prune stale commit-stamped archives beyond newest 5
                             7. POST HMAC-SHA256 webhook -> https://exofactory.exosystems.net/api/github/webhook
                                    │
                                    ▼
  [exofactory-update.service on 2 GB VPS]
    1. Acquire /run/exofactory-update.lock (flock)
    2. git fetch & reset --hard origin/main -> resolve exact NEW_SHA
    3. Query Release API for `exofactory-dist-${NEW_SHA}.tar.gz` + its `sha256` digest
    4. Download immutable URL -> verify sha256sum matches Release API digest (fail closed on mismatch)
    5. Extract into dist.next -> verify index.html -> atomic mv dist.next -> dist
    6. Restart affected systemd units cleanly
```

* **Why Zero CDN Staleness Occurs:** `exofactory-dist-<HEAD>.tar.gz` has never existed on any CDN edge before that exact commit's workflow uploads it, so there is never an older file cached at that URL.
* **Why Zero Arbitrary Timeouts Remain:** Neither CI nor the VPS polls in a `sleep` loop. Both validate the cryptographic SHA-256 `digest` metadata recorded by GitHub's Release API directly against the downloaded archive bytes.
* **Safe Bootstrap Fallback:** `exofactory-dist.tar.gz` remains solely as a fallback alias when provisioning legacy tags or running offline-style bootstrap URLs without a commit-stamped asset.

---

## 5. `2 GB` VPS Isolation & Operational Guarantees

| Layer | Host Mechanism | Why It Matters |
| --- | --- | --- |
| **Virtual Memory Safety** | `1 GB zstd zram` (priority `100`) + `3 GB /swapfile` (`priority 10`) | Absorbs brief startup bursts without OOM-killing existing web services |
| **Runtime Dependencies** | `gateway-deps` installs **`express` only** on VPS; Vite/React/Tailwind build strictly in CI | Saves hundreds of megabytes of Node dependencies and build RAM on host |
| **Systemd Units & Archon Diagnostics** | Memory-capped supporting services (`cbm`, `architecture-store`, `decision`, `gateway`) + uncapped `exofactory-archon` (preserving natural crash diagnostics) + detached `exofactory-update.service`, monitored via `/api/archon/status` | Isolates supporting daemons on the `2 GB` server while leaving `exofactory-archon` uncapped by OS cgroups so genuine crash causes and post-upgrade startup event history remain directly visible |
| **Reverse Proxy (`Nginx` / `Caddy`)** | Blocks `/internal/*` (`403`), disables buffering (`X-Accel-Buffering: no`) for `/api/events` & Archon SSE, supports `sites-enabled` and `conf.d` with `nginx -t` rollback | Protects internal routes and guarantees real-time SSE responsiveness without breaking existing `:80`/`:443` sites |
