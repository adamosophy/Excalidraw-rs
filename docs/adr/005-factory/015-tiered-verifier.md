---
status: "accepted"
date: 2026-12-18
decision-makers: owner (adamosophy@gmail.com)
---

# Independent Read-Only Tiered Verifier and ADR Gate

## Context and Problem Statement

When the same agent session both writes code and self-certifies its changes, subtle regressions, missed ADR constraints, and broken call paths slip past review while unnecessary frontier-tier tokens are spent on routine checks. ExoFactory already hosts a fast zero-cost local decision model (`D: Julia-1-ONNX`, `005-factory/003`), pooled multi-provider free-tier models (`S:` / `M:` / `L:`, `005-factory/009`), architectural `GOVERNS` edges in LadybugDB (`005-factory/002`), and structural call graphs in `codebase-memory-mcp`. Combining those components into an isolated, read-only verification gate improves reliability at near-zero cost.

## Decision Drivers

* Separate **execution** from **verification** by running every audit inside an isolated read-only checkout/worktree with zero write access to the working branch.
* Spend the cheapest capable model tier first (**`D -> S -> M -> L`**) and escalate strictly when confidence, diff risk, or ambiguity warrants higher reasoning capacity.
* Ground verification directly in governing ADRs (`GOVERNS` edges) and live AST call paths rather than stylistic guesswork.
* Emit deterministic machine-readable verdicts archived permanently in `agent_runs` (`005-factory/013`).

## Considered Options

* **Option A (Chosen):** Independent read-only verifier checkout using tiered `D -> S -> M -> L` routing grounded in ADR `GOVERNS` edges and `codebase-memory-mcp` call paths, returning structured verdicts (`PASS` / `ESCALATE_TIER` / `BLOCK_AND_ESCALATE`).
* **Option B:** Rely solely on self-review inside the authoring agent context.
* **Option C:** Run the largest frontier model unconditionally on every small diff.

## Decision Outcome

Chosen option: "**Option A (Independent read-only tiered verifier `D -> S -> M -> L` grounded in ADR links and AST call paths)**", because isolated verification removes confirmation bias, tiered routing minimizes cost and quota burn across pooled free keys, and structured verdicts create a repeatable pre-push / pre-merge quality gate.

### Concrete Architecture & Verdict Protocol

1. **Isolated Read-Only Execution Surface:**
   * Creates or refreshes a detached read-only worktree/snapshot matching the candidate diff (`git worktree` / commit SHA) with no write permissions against the active checkout.
   * Gathers strictly scoped inputs: the diff, affected module `GOVERNS` ADR excerpts (`crate-impact`), relevant permanent lessons (`list_lessons`), and impacted callers/callees (`trace_call_path`).
2. **Tiered Escalation Ladder (`D -> S -> M -> L`):**
   * **`D:` (Fast Gate — Local Decision Model, `005-factory/003`):** Evaluates calibrated rubric questions (e.g., whether the diff touches auth/schema/public APIs, leaves undocumented behavior shifts, or requires deeper semantic review). Low-risk clean diffs with high confidence may pass directly or route immediately to `S:`.
   * **`S:` (Targeted Check — Free Small Tier):** Checks localized edits, formatting, doc/ADR alignment, and narrow single-module changes.
   * **`M:` (Multi-Module Review — Free Medium Tier):** Checks cross-module contract drift, route/type parity, and database migration safety.
   * **`L:` (Deep Audit — Free Large Tier):** Triggered on `ESCALATE_TIER` from `M:`, security/auth/billing changes, or unresolved ADR conflicts.
3. **Structured Verdict Contract:**
   * Every verification pass emits one canonical verdict persisted via `005-factory/013`:
     * **`PASS`** — diff satisfies cited ADR constraints, call-path parity, and verification checks; lists exact checked files and rules.
     * **`ESCALATE_TIER`** — reviewer lacks confidence or detects cross-cutting complexity; automatically advances to the next tier with prior findings attached.
     * **`BLOCK_AND_ESCALATE`** — concrete violation found (e.g., broken caller, undocumented architectural shift, missing security guard, unilateral model exclusion); halts push/merge progression and surfaces exact root-cause citations for the author or owner.
4. **Provider Pool & Audit Integration:**
   * Uses the healthy pooled provider slots (`005-factory/009`) with automatic rotation on `429`/rate-limit responses.
   * Logs every verifier invocation, tier used, verdict, and evidence references to `agent_runs` / `agent_run_events` (`005-factory/013`) with immutable model/provider provenance.
5. **Implementation Status:** Approved for staged rollout following this ADR; the standalone verifier runner and worktree integration are planned next-step work and not yet deployed.

### Consequences

* Good, because authors never self-approve high-risk changes inside the same biased context window.
* Good, because `D -> S -> M -> L` escalation keeps routine checks fast and inexpensive while reserving `L:` capacity for genuine complexity or risk.
* Good, because every `PASS` or `BLOCK_AND_ESCALATE` decision cites verifiable ADR and AST call-path evidence.
* Neutral, because Rust compilation remains strictly bounded to GitHub Actions (`AGENTS.md` Rule 12); the verifier performs static, architectural, and diff-level audits locally without bootstrapping `rustc` inside preview containers.

### Confirmation

* Verifier executes against a read-only snapshot and fails cleanly if any write attempt occurs inside its worktree.
* Synthetic test diffs verify all three verdict states (`PASS`, `ESCALATE_TIER`, `BLOCK_AND_ESCALATE`) and confirm tier escalation stops strictly at `L:` with explicit owner handoff on unresolved blocks.
* Every verification verdict appears in `agent_runs` with `tier`, `provider_id`, `model_id`, and cited ADR references.

## More Information

* Parent ADR: `005-factory.md`
* Companion ADRs: `005-factory/002-coding-memory.md`, `005-factory/003-decision-model.md`, `005-factory/009-multi-provider-key-pool.md`, `005-factory/012-memory-cli.md`, `005-factory/013-subagent-capture.md`, `005-factory/014-exec-checkpoints.md`
