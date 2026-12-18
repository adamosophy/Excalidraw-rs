---
status: "amended"
date: 2026-12-14
updated: 2026-12-18
decision-makers: owner (adamosophy@gmail.com, eurasiansonline@gmail.com)
---

# Multi-Provider Agent Routing and Multi-Key Token Pool with Mid-Stream Rotation

## Context and Problem Statement

ExoFactory currently configures a single AI execution provider (**OpenCode**) backed by a single environment variable (`OPENCODE_API_KEY`), while **NVIDIA**, **OpenRouter**, and multi-key rotation remain unconfigured:

1. **Single-Key Quota Exhaustion:** Long coding, review, and orchestration runs stall when one `OPENCODE_API_KEY` reaches its daily/minute token allowance because ExoFactory holds only a single key per provider and cannot shift to a secondary key mid-session.
2. **Single-Provider Lock-In Instead of AOTA:** Owners cannot switch cleanly or fail over across multiple providers (**OpenCode**, **NVIDIA**, **OpenRouter**, and compatible providers) inside Archon workflows and ExoFactory tier assignments without editing raw host files manually.
3. **Opaque Archon Settings Checklist Status:** In Archon `v0.19.0+`, the built-in `opencode` provider was removed from core and supplied via ExoFactory's community plugin (`scripts/factory/archon-opencode-plugin/opencode-provider.ts`), which currently declares `credentials: { kind: 'static', specs: [] }`. As a result, Archon's **Settings** page renders no credential sub-rows under **OpenCode** (unlike Claude/Codex/PI cards) and reports `not checked` even when `OPENCODE_API_KEY` is active on the host.

## Decision Drivers

* Follow the **All of the Above (AOTA)** principle (`AGENTS.md` Rule 6): register and support multiple model providers (**OpenCode**, **NVIDIA**, **OpenRouter**, and additional OpenAI-compatible/Anthropic/Google providers) so Archon workflows and orchestrator tiers (`L:`, `M:`, `S:`) can shift seamlessly between providers.
* Maintain a **Multi-Key Token Pool per Provider** (for example, multiple `OpenCode` keys, multiple `NVIDIA` keys, multiple `OpenRouter` keys) stored encrypted (`AES-256-GCM`) via the unified `sync_console.provider_pool` registry (`005-factory/010-unified-pool-db-sync.md`) with `0600` local fallback so exhausted keys rotate cleanly—including **mid-stream failover**—to keep active sessions running without token starvation.
* Surface **accurate credential sub-rows and live health states** inside Archon's **Settings** checklist and ExoFactory's provider configuration UI so the owner sees which providers and pooled keys are configured, active, cooling down, or failing.
* Keep all secret key material strictly server-side (`$FACTORY_HOME` / `/etc/exofactory/env` / encrypted PostgreSQL `provider_pool` + host keystore; never exposed via `VITE_*` client bundles or committed to Git).

## Considered Options

* **Option A (Chosen):** Host- and Coordinator-managed Multi-Provider & Multi-Key Pool (`OpenCode`, `NVIDIA`, `OpenRouter`, etc.) backed by `sync_console.provider_pool` (`005-factory/010-unified-pool-db-sync.md`), `opencode.jsonc`, Archon provider plugins with explicit credential sub-rows, and mid-stream rate-limit failover + Archon session resume
* **Option B:** Hardcode additional static `.env` key names one by one without automated rotation, mid-stream failover, or Archon Settings visibility
* **Option C:** Keep a single `OPENCODE_API_KEY` only

## Decision Outcome & Approved Scope

1. **Multi-Provider Catalog & Registry (`scripts/factory/opencode.jsonc`, `scripts/factory/archon-opencode-plugin/`, `server.ts`):**
   * Enable and configure **OpenCode**, **NVIDIA** (NIM OpenAI-compatible endpoint), **OpenRouter**, and extensible additional providers under a unified provider registry synchronized with `opencode.jsonc` and Archon's provider plugin registry.
   * Expose explicit **credential specs (`credentials.specs`) and `diagnose()` checks** inside registered Archon provider plugins (so Archon's **Settings** page displays sub-rows per provider and pooled key slot availability cleanly rather than an empty `specs: []` card).
2. **Multi-Key Pool Storage & Operator Management (`sync_console.provider_pool`, `server.ts`, `src/App.tsx`):**
   * Store multiple labeled API keys per provider in ExoNovel's unified `sync_console.provider_pool` schema (`entry_id`, `service_kind = 'inference'`, `provider`, `label`, `role_or_tier`, `priority`, `enabled`, `status`, `secret_ref`, `usage_ratio`, `cooldown_until`, `quota_reset_at`, `metadata`) backed by the shared Pool Coordinator (`pg-alibaba-01`) with `0600` local encrypted cache fallback.
   * Provide an Owner-only management panel in ExoFactory (`Archon Orchestrator Configuration` / Settings) to add, label, enable/disable, reorder priority, test (`checkCredential`), or remove keys for `OpenCode`, `NVIDIA`, `OpenRouter`, and additional providers without SSHing into the host.
3. **Mid-Stream Rotation, Quota Cooldown & Session Failover:**
   * Classify `429`, rate-limit, quota exhaustion, and `401`/`403` authentication failures in the provider runner (`opencode-provider.ts` / local gateway provider router).
   * When a pooled key hits quota or rate limiting during execution:
     1. Mark that specific key in timed cooldown (exponential or header-derived `Retry-After` backoff) via `provider_pool_events` without exposing secret key bytes.
     2. Automatically select the next healthy key in the same provider pool (or next configured fallback provider in the tier routing policy if all keys for the primary provider are cooling down).
     3. Seamlessly resume the interrupted turn using Archon/OpenCode `--session <sessionId>` continuation (or clean turn replay when a mid-stream provider boundary switch occurs) so work continues uninterrupted until completion or true exhaustion of all pooled keys/providers.
4. **Telemetry, Filtering & Zero-Noise UI Controls:**
   * Display active key slot counts, remaining healthy key counts per provider, and active cooldown timers inside **`Health` -> `Provider & Database Pool`** without leaking raw secrets to the browser.
   * Present provider filter chips (inference and database providers) inside a **collapsible panel** whose open/closed state persists exclusively in the backend database (`user_preferences`), never in browser `localStorage`. Each chip renders a crisp provider avatar, name, and count, and acts as a **multi-select toggle** filtering the rows below.
   * Render compact row controls without redundant text noise: omit duplicate uppercase provider tags where the row already identifies the provider (use a small provider avatar instead), and place an icon-only Pause/Resume toggle directly beside the Delete icon (with accessible `aria-label` and `title` tooltips).

## Consequences

* Good, because agents no longer stall on a single provider token cap, owners can mix free/paid allotments across OpenCode, NVIDIA, and OpenRouter (AOTA), Archon's Settings checklist accurately reflects every configured provider and credential slot, and ExoFactory shares one credential pool contract with ExoNovel (`005-factory/010-unified-pool-db-sync.md`).

## Implementation Notes (2026-12-18)

* **Zero-Exclusion Dynamic Model Catalogs (`server.ts`, `scripts/factory/opencode.jsonc`):** Replaced all hardcoded NVIDIA and OpenRouter whitelists with live cached discovery (5-minute TTL) from `https://integrate.api.nvidia.com/v1/models` (using the pooled/environment NVIDIA key when available) and `https://openrouter.ai/api/v1/models` (`$0/$0` free-tier models). **All** returned live models — including audio, multimodal, embedding, rerank, guard, and decision specialists — are retained without unilateral filtering or hardcoded ranking so specialized models remain available for review and task-specific routing.
* **Full Click-to-Edit CRUD & Add Database Node (`src/components/ProviderPoolPanel.tsx`):** Clicking an existing inference key or database node row loads its fields (`provider`, `label`, `priority`, `enabled`, `status`) into the inline form below for editing and saving (preserving encrypted secrets when left blank). Added an inline **`Add Node`** form in the **PostgreSQL 18 Cluster Pool** so new Neon or PostgreSQL nodes can be registered directly from the UI. Row layouts place masked keys and priority inline beside larger labels for readability.
* **Vertical Pool Order, Professional Naming, Rich Neon Metrics & Colored Quota Percentages (`scripts/factory/pool_coordinator.mjs`, `src/components/ProviderPoolPanel.tsx`):** Placed **`PostgreSQL 18 Cluster Pool`** cleanly **below** **`Inference API Keys`**, removed informal `"Slots"` wording throughout the UI, replaced `"Exhausted"` status badges with colored usage percentages (`>= 90%` red, `>= 75%` orange, `>= 60%` yellow, `< 60%` blue), and extended Neon probing to capture real `synthetic_storage_size`, `written_data_bytes`, `data_storage_bytes_hour`, and RAM metadata alongside compute quota usage.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/001-archon-opencode.md`, `005-factory/008-tool-upgrade-queue.md`, `005-factory/010-unified-pool-db-sync.md`
