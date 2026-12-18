---
status: "proposed"
date: 2026-12-18
decision-makers: owner (eurasiansonline@gmail.com)
---

# Unified Pool Registry, Canonical Database Naming, Session History Migration, and Dedicated Pool Coordinator

## Context and Problem Statement

ExoFactory, ExoNovel, and ExoFlow share managed PostgreSQL clusters and multi-provider inference allotments across independent accounts and dedicated cloud servers. Three structural gaps prevent reliable failover and cross-project coordination:

1. **Non-Canonical Node Naming & Primary Coupling:** ExoFactory's DBOS session stream (`scripts/factory/session_dbos.py`) hardcodes the exhausted primary Neon project (`curly-pine-66858617`, now at 99.86% monthly compute quota) and falls back to local SQLite because no failover lookup exists for the active ExoSystems PostgreSQL 18 cluster (`frosty-smoke-40063762`, currently named `"Backup"` in older notes).
2. **Isolated Local Session History:** Live ExoFactory currently records session turns and open questions in container-bound SQLite (`dbos-session.sqlite`, 64+ events) while the isolated `exofactory` database on `frosty-smoke-40063762` contains only replication plumbing and zero session records.
3. **Fragmented Pool Coordination & Unpinned Standby Versions:** Dedicated cloud hosts (Tencent and Alibaba `8.209.97.235`) require pinned PostgreSQL 18 major-version parity with Neon so logical replication, `pg_dump`, and `pg_restore` never encounter version mismatches, alongside a shared coordinator capable of routing pooled database and inference credentials cleanly across all sibling projects.

## Decision Drivers

* Eliminate temporary or role-bound labels such as `"Backup"` in favor of canonical vendor-neutral infrastructure identifiers across ExoFactory, ExoNovel, and ExoFlow.
* Adopt ExoNovel's unified `sync_console.provider_pool` and `provider_pool_events` registry schema (supporting `database`, `inference`, `email`, `oauth`, `repo`, and `hub` entries with AES-256-GCM envelope wrapping) so every service and sibling project consumes one consistent pool contract.
* Migrate ExoFactory's existing SQLite DBOS session history idempotently into the dedicated `exofactory` PostgreSQL 18 database without interrupting live operations or mingling records with `exonovel` or `exoflow`.
* Dedicate the Alibaba cloud server (`8.209.97.235`) to run both a PostgreSQL 18 backup/recovery standby peer and the shared pool coordinator service across ExoFactory, ExoNovel, and ExoFlow.
* Guarantee zero conversational phrasing or chat-derived prose in any UI label or ADR updated under this architecture (`AGENTS.md`, `005-factory/006-ui-standards.md`).

## Considered Options

* **Option A (Proposed):** Adopt canonical pool node IDs (`neon-<region>-NN`, `pg-<host>-NN`), align ExoFactory onto ExoNovel's `provider_pool` registry, migrate SQLite session history into the pooled `exofactory` PostgreSQL 18 database, and deploy PostgreSQL 18 + the shared pool coordinator on `8.209.97.235`.
* **Option B:** Maintain separate ad-hoc failover logic in ExoFactory (`005-factory/009` isolated JSON store) independent from ExoNovel and ExoFlow.

## Proposed Scope (Pending Implementation Execution)

1. **Canonical Pool Node Naming Convention:**
   * Replace ambiguous environment names (`Primary`, `Backup`) across registries, configuration schemas, and documentation with deterministic cluster identifiers:
     * Managed serverless peers: `neon-eu-01` (formerly `curly-pine-66858617`), `neon-eu-02` (formerly `frosty-smoke-40063762`), expanding sequentially (`neon-<region>-NN`).
     * Self-hosted PostgreSQL 18 peers: `pg-tencent-01`, `pg-alibaba-01` (`8.209.97.235`).
2. **Unified Pool Registry Adoption (`sync_console.provider_pool`):**
   * Standardize ExoFactory's database and inference credential storage on ExoNovel's `provider_pool` and `provider_pool_events` schema (`entry_id`, `service_kind`, `provider`, `label`, `role_or_tier`, `priority`, `enabled`, `status`, `secret_ref`, `usage_ratio`, `cooldown_until`, `quota_reset_at`, `next_probe_at`, and structured routing metadata).
   * Extend `005-factory/009-multi-provider-key-pool.md` inference pool operations (`OpenCode`, `NVIDIA`, `OpenRouter`, `Gemini`, etc.) to resolve credentials and report rate-limit/quota outcomes through this unified registry.
3. **ExoFactory Database Cutover & Idempotent Session Migration:**
   * Remove hardcoded primary project/branch assumptions from `scripts/factory/session_dbos.py`, resolving the active healthy PostgreSQL 18 writer dynamically (`exofactory` database on `neon-eu-02` or the lowest-compute healthy peer).
   * Migrate all existing local SQLite `session_events` and `resolved_questions` idempotently into the PostgreSQL `exofactory` database with sequence reconciliation so total history remains intact.
4. **Alibaba PostgreSQL 18 Backup Peer & Shared Pool Coordinator (`8.209.97.235`):**
   * Verified host baseline (`iZgw847pz5hr77jauex8r8Z`, SSH via `ALIBABA_PEM` with line-wrap normalization): **Alibaba Cloud Linux 4.0.8 (OpenAnolis Edition)**, 2 vCPUs, 2 GB nominal VM RAM (1,711 MiB kernel-visible `MemTotal`, 0 B configured swap), 40 GB root volume (34 GB available), `glibc 2.38`, `OpenSSL 3.0.12`, `libicu 72.1`, and native `nodejs` (`24.22.3`).
   * Because the OS repository only ships PostgreSQL `15.20`, EOL PGDG Fedora 39–41 RPMs return `404`, and PGDG EL-9/EL-10 RPMs diverge on `libicu`/`glibc` ABI versions, install **native PostgreSQL 18.7** (matching Neon `neon-eu-02` `18.7` directly from official `ftp.postgresql.org/pub/source/v18.7/` compiled against OS `openssl-devel`, `libicu-devel`, `lz4-devel`, `libzstd-devel`, `readline-devel`, and `systemd-devel`) managed as a native `postgresql-18.service` with zero Docker daemon memory overhead.
   * Lighten baseline OS memory without custom OS code by enabling `zram-generator` (`zstd` compressed RAM swap), bounding `systemd-journald` memory/disk retention, disabling redundant or unused daemons (`rsyslog` duplicate logging, `gssproxy`, `auditd`, `systemd-homed`), and managing `aegis` (`AliYunDun`) per owner security policy.
   * Provision `exofactory`, `exonovel`, and `exoflow` backup databases on `pg-alibaba-01` participating in loop-free bidirectional pulsed logical sync (`WITH (origin = 'none')` + `dblink`/`NOTIFY`).
   * Host the centralized shared **Pool Coordinator** (`nodejs` 24 service) on `8.209.97.235` to track Neon compute consumption via metadata-only API checks (without waking idle serverless databases), direct writes/reads to the least-consumed healthy database node, quarantine exhausted peers until `quota_reset_at`, and coordinate mid-stream credential rotation across inference and database pools.
5. **Implementation-Time Annotations Rule:**
   * Any non-trivial constraints, configuration adjustments, or emergent requirements discovered during execution are appended under an explicit `Implementation Notes` section in this ADR and reclassified to `amended` (rendered as an indigo status badge) for unambiguous audit traceability.

## Consequences

* Good, because ExoFactory, ExoNovel, and ExoFlow share one canonical naming scheme, one unified credential and database registry, and one version-locked PostgreSQL 18 backup and coordination tier on `8.209.97.235`.
* Good, because moving ExoFactory session history into pooled PostgreSQL 18 eliminates container-local data loss while leaving `exonovel` and `exoflow` databases isolated.
* Good, because running native PostgreSQL 18.7 directly on `8.209.97.235` avoids ~120–150 MB of container-daemon overhead while remaining ABI-clean on Alibaba Cloud Linux 4 and exact-version-matched to Neon 18.7.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/005-dbos-session-stream.md`, `005-factory/006-ui-standards.md`, `005-factory/009-multi-provider-key-pool.md`
