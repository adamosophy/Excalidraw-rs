---
status: "amended"
date: 2026-12-18
decision-makers: owner (eurasiansonline@gmail.com)
---

# Unified Pool Registry, Canonical Database Naming, Session History Migration, and Dedicated Pool Coordinator

## Context and Problem Statement

ExoFactory, ExoNovel, and ExoFlow share managed PostgreSQL clusters and multi-provider inference allotments across independent accounts and dedicated cloud servers. Three structural gaps prevent reliable failover and cross-project coordination:

1. **Non-Canonical Node Naming & Primary Coupling:** ExoFactory's DBOS session stream (`scripts/factory/session_dbos.py`) hardcodes the exhausted primary Neon project (`curly-pine-66858617`, now at 99.86% monthly compute quota), defaults to non-existent branch/role names (`production`, `exonovel_owner`) on `frosty-smoke-40063762` (`main`, `neondb_owner`), and falls back to local SQLite because no failover lookup exists for the active ExoSystems PostgreSQL 18 cluster (`frosty-smoke-40063762`, currently labeled `"Backup"` in older notes).
2. **Isolated Local Session History:** Live ExoFactory currently records session turns and open questions in container-bound/gateway SQLite (`dbos-session.sqlite`) while the isolated `exofactory` database on `frosty-smoke-40063762` contains only replication plumbing and zero session records.
3. **Fragmented Pool Coordination & Unpinned Standby Versions:** Dedicated cloud hosts (Tencent and Alibaba `8.209.97.235`) require pinned PostgreSQL 18 major-version parity with Neon so logical replication, `pg_dump`, and `pg_restore` never encounter version mismatches, alongside a shared coordinator capable of routing pooled database and inference credentials cleanly across all sibling projects.

## Decision Drivers

* Eliminate temporary or role-bound labels such as `"Backup"` in favor of canonical vendor-neutral infrastructure identifiers across ExoFactory, ExoNovel, and ExoFlow.
* Adopt ExoNovel's unified `sync_console.provider_pool` and `provider_pool_events` registry schema (supporting `database`, `inference`, `email`, `oauth`, `repo`, and `hub` entries with AES-256-GCM envelope wrapping) so every service and sibling project consumes one consistent pool contract.
* Migrate ExoFactory's existing SQLite DBOS session history idempotently into the dedicated `exofactory` PostgreSQL 18 database without interrupting live operations or mingling records with `exonovel` or `exoflow`.
* Dedicate the Alibaba cloud server (`8.209.97.235`) to run both a native PostgreSQL 18.7 backup/recovery peer and the shared pool coordinator service across ExoFactory, ExoNovel, and ExoFlow inside a 2 GB VM memory envelope.
* Guarantee zero conversational phrasing or chat-derived prose in any UI label or ADR updated under this architecture (`AGENTS.md`, `005-factory/006-ui-standards.md`).

## Considered Options

* **Option A (Chosen):** Adopt canonical pool node IDs (`neon-<region>-NN`, `pg-<host>-NN`), align ExoFactory onto ExoNovel's `provider_pool` registry, migrate SQLite session history into the pooled `exofactory` PostgreSQL 18 database, and deploy native PostgreSQL 18.7 + the shared pool coordinator on `8.209.97.235`.
* **Option B:** Maintain separate ad-hoc failover logic in ExoFactory (`005-factory/009` isolated JSON store) independent from ExoNovel and ExoFlow.

## Decision Outcome & Approved Scope

1. **Canonical Pool Node Naming Convention:**
   * Replace ambiguous environment names (`Primary`, `Backup`) across registries, configuration schemas, and documentation with deterministic cluster identifiers:
     * Managed serverless peers: `neon-eu-01` (formerly `curly-pine-66858617`), `neon-eu-02` (formerly `frosty-smoke-40063762`), expanding sequentially (`neon-<region>-NN`).
     * Self-hosted PostgreSQL 18 peers: `pg-tencent-01`, `pg-alibaba-01` (`8.209.97.235`).
2. **Unified Pool Registry Adoption (`sync_console.provider_pool`):**
   * Standardize ExoFactory's database and inference credential storage on ExoNovel's `provider_pool` and `provider_pool_events` schema (`entry_id`, `service_kind`, `provider`, `label`, `role_or_tier`, `priority`, `enabled`, `status`, `secret_ref`, `usage_ratio`, `cooldown_until`, `quota_reset_at`, `next_probe_at`, and structured routing metadata).
   * Extend `005-factory/009-multi-provider-key-pool.md` inference pool operations (`OpenCode`, `NVIDIA`, `OpenRouter`, `Gemini`, etc.) to resolve credentials and report rate-limit/quota outcomes through this unified registry.
3. **ExoFactory Database Cutover & Idempotent Session Migration:**
   * Update `scripts/factory/session_dbos.py` connection precedence to resolve explicit `DBOS_DATABASE_URL`, pooled coordinator/registry selection (`NEON_API_KEY_BACKUP` / `NEON_API_KEY` / pool registry with automatic primary-branch and owner-role discovery rather than hardcoded `curly-pine-66858617` / `production` / `exonovel_owner`), `pg-alibaba-01` fallback, and local WAL SQLite offline fallback.
   * Migrate all existing SQLite `session_events`, `resolved_questions`, and `user_preferences` idempotently into the PostgreSQL `exofactory` database (`neon-eu-02`) with primary-key sequence reconciliation (`setval`) so total history remains intact.
4. **Alibaba Native PostgreSQL 18.7 Backup Peer & Shared Pool Coordinator (`8.209.97.235`):**
   * Verified host baseline (`iZgw847pz5hr77jauex8r8Z`, SSH via `ALIBABA_PEM` with line-wrap normalization): **Alibaba Cloud Linux 4.0.8 (OpenAnolis Edition)**, 2 vCPUs, 2 GB nominal VM RAM (1,711 MiB kernel-visible `MemTotal`, 0 B configured swap), 40 GB root volume (34 GB available), `glibc 2.38`, `OpenSSL 3.0.12`, `libicu 72.1`, and native `nodejs` (`24.22.3`).
   * Because the OS repository only ships PostgreSQL `15.20`, EOL PGDG Fedora 39–41 RPMs return `404`, and PGDG EL-9/EL-10 RPMs diverge on `libicu`/`glibc` ABI versions, install **native PostgreSQL 18.7** (matching Neon `neon-eu-02` `18.7` directly from official `ftp.postgresql.org/pub/source/v18.7/` compiled against OS `openssl-devel`, `libicu-devel`, `lz4-devel`, `libzstd-devel`, `readline-devel`, and `systemd-devel`) managed as `postgresql-18.service` (`/usr/local/pgsql-18` + `/var/lib/pgsql/18/data` + systemd memory caps) with zero Docker daemon overhead.
   * Lighten baseline OS memory via standard OS configuration (zero custom OS code):
     * Enable `zram-generator` (`zstd` compressed RAM swap, ~850 MiB dynamic device) plus tuned `vm.swappiness`.
     * Bound `systemd-journald` memory/disk usage and disable redundant or unused enterprise Linux daemons (`rsyslog` duplicate logging, `gssproxy`, `auditd`, `systemd-homed`).
     * Uninstall Alibaba Cloud Security Center (`aegis` / `AliYunDun`, ~65 MiB RAM) using Alibaba's official published uninstallation scripts (`uninstall.sh` / `quartz_uninstall.sh`, noting Security Center console marks the asset Offline unless re-enabled), while **retaining `aliyun.service` (`aliyun-service` Cloud Assistant, ~26 MiB)** so Alibaba Cloud Workbench browser terminal, Session Manager, and console rescue remain operational.
   * Provision `exofactory`, `exonovel`, and `exoflow` backup databases on `pg-alibaba-01` (memory-tuned for the 2 GB host) participating in loop-free bidirectional pulsed logical sync (`WITH (origin = 'none')` + `dblink`/`NOTIFY`) and automated `pg_dump` snapshots.
   * Host the shared **Pool Coordinator** (`nodejs` 24 systemd service `exosystems-pool-coordinator.service` on `8.209.97.235`, authenticated via Bearer token) backed by `pg-alibaba-01` + `neon-eu-02` `sync_console.provider_pool` to track Neon compute consumption via metadata-only API checks, select the least-consumed healthy database/inference slot, record cooldown/quota events (`provider_pool_events`), and expose health/routing endpoints consumed by ExoFactory, ExoNovel, and ExoFlow.
5. **Implementation-Time Annotations Rule:**
   * Any non-trivial constraints, configuration adjustments, or emergent requirements discovered during execution are appended under an explicit `Implementation Notes` section in this ADR and reclassified to `amended` (rendered as an indigo status badge) for unambiguous audit traceability.

## Consequences

* Good, because ExoFactory, ExoNovel, and ExoFlow share one canonical naming scheme, one unified credential and database registry, and one version-locked native PostgreSQL 18.7 backup and coordination tier on `8.209.97.235`.
* Good, because moving ExoFactory session history into pooled PostgreSQL 18.7 eliminates local-only session isolation while keeping `exonovel` and `exoflow` databases separate.
* Good, because running native PostgreSQL 18.7 directly with `zram` and trimmed daemons saves ~200+ MB of steady RAM on the 2 GB Alibaba VM while retaining Alibaba Cloud Assistant rescue access.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/005-dbos-session-stream.md`, `005-factory/006-ui-standards.md`, `005-factory/009-multi-provider-key-pool.md`

## Implementation Notes (2026-12-18)

* **Security Center Uninstallation Behavior (`pg-alibaba-01`):** Official `quartz_uninstall.sh` removed `aegis_quartz` cleanly. `AliYunDun` (`AliYunDun`, `AliYunDunUpdate`, `AliYunDunMonitor`, ~65 MiB) resisted host-side `uninstall.sh` while **Agent Self-Protection** (`Client Self-Protection` / `Malicious Host Behavior Prevention` in the Alibaba Cloud Security Center console) remained active. Verified per Alibaba Cloud official documentation that disabling that console policy toggle is required before host-side `uninstall.sh` can remove `AliYunDun`. `aliyun.service` (`aliyun-service`, ~26 MiB) remains active so browser console recovery stays functional.
* **Neon Compute Quota Null Fallback:** Live Neon API responses for `neon-eu-02` (`frosty-smoke-40063762`) return `compute_time_seconds` while `compute_time_quota` can be `null`. Both `scripts/factory/pool_coordinator.mjs` and `scripts/factory/session_dbos.py` apply a deterministic `360000` compute-second (`100` CU-hours) default quota when `compute_time_quota` is null so usage ratios remain comparable across pooled Neon projects.
* **Coordinator Binding & Automated Backup Cadence:** `exosystems-pool-coordinator.service` runs bound locally on `pg-alibaba-01` (`127.0.0.1:3890`) authenticated via bearer token, paired with `exosystems-pg-backup-sync.timer` (15-minute interval) to synchronize `exofactory`, `exonovel`, and `exoflow` from `neon-eu-02` into native PostgreSQL 18.7.
* **Migrated Row Parity:** Idempotent migration transferred `91` `session_events`, `5` `resolved_questions`, and `33` `user_preferences` into `neon-eu-02` (`exofactory`) and synchronized identical counts plus `exonovel` and `exoflow` tables into `pg-alibaba-01`.
