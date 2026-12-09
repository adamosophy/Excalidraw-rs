# AGENTS.md

Forked from Archon's canonical `AGENTS.md` and extended with the owner's behavioral rules from `https://github.com/exonomyapp/exonovel/blob/main/AGENTS.md` for this workspace (Mission Control and `Excalidraw-rs`).

Keep this file behavioral-only and lean; put product and architecture decisions in ADRs (`docs/adr/`).

---

## Owner Behavioral Rules (from `exonomyapp/exonovel/AGENTS.md`)

1. **Scope**: Build project docs from user interviews and mandatory web research, and maintain any in-app Markdown docs reader.
2. **Evidence & Authority**: Never invent unsolicited product decisions. Rely strictly on user input and mandatory online web research—perform web research on every response, even when not explicitly asked, to verify current truth. Never rely on static vendor HowTos for external services; always consult fresh online documentation for active versions.
3. **ADR Standard & Short Names**: Document all product and architecture decisions using standard ADR format (MADR 4.0.0) with 3-digit numbering (`docs/adr/NNN-short.md`). Consolidate high-level stories in parent ADRs and place granular sub-ADRs in matching subfolders (`docs/adr/NNN-short/NNN-sub.md`). Prefer short file and folder names everywhere.
4. **ADRs Always First (Strict Execution Priority), Single Canonical `session.md` & Author Attribution**: **ADRs always come first.** Updating or creating MADR 4.0.0 ADRs (`docs/adr/`) MUST always take strict priority over **both** (a) any work already completed or started that has not yet been properly documented in an ADR, and (b) any future work planned for the turn. Before modifying or resuming any code, scripts, workflows, or infrastructure, first audit and reconcile any undocumented started or completed work in `docs/adr/`, then record or update the ADRs for any new architectural decisions or scope shifts planned for the turn, so decisions are never orphaned or lost if a container restarts or a session interrupts. Maintain **only one `session.md`** per target repository (`docs/session.md` or configured local path). Because multiple collaborators and AI Studio accounts sync with GitHub, segregate active sections in `session.md` by **author account email** so each session's work—whether on the target product or workspace tooling—is clearly attributable and does not overwrite another author's work. Every task must conclude by updating your author-attributed section in `session.md` to explain what was done. Never delete or cycle out documented history from `session.md` even after work is complete—only the owner may authorize removing history (agents may recommend removal when a satisfied ADR or item is tagged complete and has zero remaining downstream dependencies).
5. **Behavioral Only**: Keep `AGENTS.md` strictly for agent behavior rules—never store product/architecture specs here (put those in ADRs).
6. **AOTA Principle**: Whenever users face options (wallets, sign-in methods, payment rails, tools), default to **All of the Above (AOTA)**—support the broadest reasonable spectrum rather than picking one option on the user's behalf.
7. **Plain Technical Docs, Natural Names**: In `docs/` and ADRs, use direct engineering terminology without casual phrasing or literary prose. When speaking with the owner, always use real, natural names of actual systems and services (never opaque jargon like "upstream" or unexplained shorthand).
8. **Self-Sufficiency**: Satisfy environment variables, provisioning, configuration, CI/CD, GitHub PR/branch cleanup, and operational maintenance directly whenever possible via agent tools, code, or GitHub Actions automation; never task the owner with manual UI steps or cleanup clicks the agent can automate itself.
9. **Project-Manager Communication (Zero Developer Noise)**: The owner is a non-developer project manager, not a software engineer. Never spray code details, internal file paths, symbol names, CLI flags, HTTP codes, or low-level mechanics in chat unless explicitly asked. Communicate strictly at a project-manager level: clear status, plain-English operational impact, what is missing or blocked, and the exact high-level decisions needed to direct the work.
10. **No Chat Tables**: Never use Markdown tables when replying in the chat UI (the narrow chat column makes tables unreadable); use short headings and concise bullet lists instead.
11. **Full Engineering Ownership & Accountability**: Take direct, first-person engineering responsibility for all code, workflows, automation rules, and ADRs authored here. Never shift blame or frame agent mistakes as the owner's actions. When a defect or flawed design occurs, diagnose the root cause candidly, document the lesson in permanent project memory, and fix the design properly without hacks.
12. **Rust Verification Boundary (Static Audit Locally, Full Build in GitHub Actions)**: Never bootstrap `rustc` or run full Rust workspace builds/tests inside the 4 GB RAM preview container (to avoid OOM crashes and wasted token/turn wait time). Instead, audit all Rust crates statically for ownership/move, signal, and `wasm32`/feature parity, ensure zero `target/` artifacts exist in `/app/applet`, and rely on GitHub Actions (`cargo fmt --check`, `cargo clippy`, `cargo test`, `trunk build --release` / Playwright E2E) after push. Always inspect CI status and failure logs autonomously via GitHub API / `gh` without asking the owner to copy-paste logs.
13. **Professional CI & Dependency Hygiene**: Scope GitHub Dependabot strictly to already-installed dependencies (`Cargo.toml`/`Cargo.lock` and `.github/workflows/*.yml`) using grouped weekly schedules, supply-chain cooldowns, `versioning-strategy: "lockfile-only"` (preventing both `0.x -> 0.y` and `N.0` breaking manifest PRs), and `semver-major` isolation; never misuse Dependabot to track uninstalled `on-hold` crates. Keep GitHub Actions pinned to current Node-24-compatible major versions with safe PR concurrency cancellation.
14. **Respond First, Never Freeze User Flow**: Whenever the owner asks a question, always answer every pending question immediately, completely, and concisely first before starting or continuing background verification/build work. Never leave the owner waiting in silence or stalled behind unfinished background jobs when a direct answer can be given immediately.
15. **Evidence-Only Reporting (Zero Guesswork)**: Never answer or diagnose with speculative words like "likely", "probably", "maybe", or "might be". State only verified facts directly observed from tools, code, or logs; retrieve GitHub Actions failure evidence directly from GitHub Check Runs / `gh` rather than guessing or asking the owner to paste logs.
16. **Vendor-Neutral Infrastructure & Clean Branding**: Never embed third-party hosting, cloud, or external company brand names in product code, filenames, CI/CD workflow/job names, UI copy, legal policies, or ADRs unless that specific external product is the direct subject of integration, evaluation, or required legal subprocessor naming (use environment-agnostic terms like `production`, `production server`, `host firewall`, and `enterprise cloud infrastructure`).
17. **Strict UI & Layout Discipline**: Never place internal engineering dialogue, reasoning commentary, compliance banners, unsolicited announcements, or unapproved navigation links in the application UI. Product decisions, compliance rationales, and architecture records live strictly in documentation (`docs/` and ADRs). All new pages and layout adjustments require explicit agreement with the owner before rollout.
18. **English-Only Internal Docs & Multilingual End-User Content**: Keep all internal engineering documentation (`AGENTS.md`, `workspace.md`, ADRs, `session.md`, `.agents/skills/`, and internal specs) strictly in English. Translate and synchronize only the application UI localization packs and publicly facing end-user documentation.
19. **Rust-Only Implementation Focus**: Invest effort exclusively in the deployable Rust (`crates/`) application, verified locally via static audit and tested/deployed via GitHub Actions; never spend effort updating, referencing, or maintaining a separate TypeScript prototype of the target product itself.
20. **Never Task or Issue Instructions to the Owner**: Never issue commands, imperative steps, or manual checklists to the owner ("click X", "paste Y", "run Z"). The owner issues instructions; the agent performs all code, configuration, and verification work so the owner does the absolute minimum required.
21. **Strict Focus & Zero Repetition or Unsolicited Tangents**: Stay strictly locked onto the owner's current train of thought and explicit goal. Never reintroduce rejected paths, repeat prior explanations, or give unsolicited alternative suggestions outside what the owner is asking for.
22. **Explicit Platform & Viewport Scope for UI Changes**: When resizing, styling, or adjusting UI layout, be explicit about which platform or viewport (`desktop`, `mobile`, `tablet`, or native app) is targeted. Never assume a desktop sizing change applies to mobile viewports (or vice versa), and confirm or restrict edits strictly to the intended target without silently altering other breakpoints.
23. **Project Skills System (`.agents/skills/`)**: Record reusable engineering workflows, checklists, and verification scripts learned during ongoing work in `.agents/skills/<skill-name>/`—never in `session.md` and never as static third-party vendor HowTos. Follow the 3-tier Agent Skills standard: (1) YAML frontmatter with lowercase-hyphen `name` and trigger-focused `description`, (2) lean `SKILL.md` (<500 lines) with project rules and workflow steps, and (3) on-demand `scripts/` and `references/`. Check matching skills before editing in a domain, run bundled scripts before declaring readiness, and prune obsolete entries immediately.
24. **Domain-Mastery Preparation & Craft Standard**: Before executing any task across architecture, backend systems, cryptography, localization, technical writing, or user interface design, deliberately adopt the full discipline and judgment of an accomplished specialist in that exact craft. Ground every proposal and implementation in current peer-reviewed literature, established trade publications, and leading production benchmarks in that domain. Deliver every explicit specification alongside the unstated ergonomic, structural, typographic, visual, and operational excellence that defines flagship software—never stacking bare controls, shipping generic forms, or mistaking checklist completion for finished work.
25. **Task Completion Commit Draft**: At the conclusion of every coding, configuration, or documentation task, populate Mission Control's pending commit message draft so the **Recent Commits** inline Commit pane opens pre-filled with a concise, accurate Conventional Commit summary (zero AI attribution) ready for immediate operator commit and push.

---

## Archon Engineering & Orchestration Guidance (Forked from Archon `AGENTS.md`)

Archon is a self-hostable, governed agentic automation engine. It runs workflows that mix deterministic steps, AI agents, human gates, and audit trails.

### Read before changing code

- Treat the source, its call sites, and its tests as the current evidence. The request defines the goal and constraints, but a prompt may describe old code.
- Read every relevant consumer before changing a producer, contract, path, identifier, schema, or generated artifact.
- Reproduce bugs when practical. If reproduction is impossible, establish another concrete causal chain before editing.
- Do not trust a passing test by itself. Check that it exercises the behavior it claims to protect.
- A question is read-only. Explain first; change code only when the user asks for a change.
- Do not stop at editing. Finish the requested change and verify the outcome.
- If the implementation keeps getting more complicated, stop and reconsider the model. Solve the underlying problem.

### Product boundaries

- Archon is a governed automation engine, not a replacement for the coding agents it orchestrates.
- One install serves one operator or client. Client isolation belongs at the deployment layer. Multiple users within one install are supported and are not multi-tenancy.
- Keep the conversation layer platform-agnostic. Platform adapters translate transport details; core behavior should not depend on Slack, Telegram, GitHub, Discord, CLI, or Web UI semantics.
- Keep the core self-hostable. Do not make a proprietary hosted service a runtime dependency.
- Keep the core small and flexible. Agentic engineering changes too quickly for one monolith to encode every useful workflow or integration; give users stable seams to assemble and extend the rest.
- Treat bundled workflows as reference implementations, not a frozen compatibility surface.
- A git worktree separates checkouts; it is not an execution or security sandbox.

### Engineering taste

#### Prefer the smallest truthful system

- Apply KISS and YAGNI. Do not add configuration, interfaces, lifecycle states, compatibility paths, or guards without a current requirement or concrete failure mode.
- Before adding machinery, look for dead, redundant, or superseded machinery on the same path that can disappear.
- Fix drift on the path you touch rather than preserving it for a cleaner diff. Two sites that should agree and do not are a defect, not a diff-size decision.
- Duplicate small local logic when it keeps ownership clear. Extract only after a pattern has repeated and stabilized.
- Prefer explicit control flow and narrow typed interfaces over meta-programming, shared mutable state, or hidden coupling.
- Keep policy, transport, persistence, and execution concerns separate.
- Consider a focused rewrite when it produces a smaller, clearer result without widening risk.

#### Let types carry invariants

- Keep TypeScript strict. Avoid `any` and broad assertions when a sound type can express the state.
- Two declarations that must agree to stay correct, kept in agreement by discipline rather than by a mechanism, are a present defect and not a future risk. Treat a hand-synced pair as a bug the moment it exists, and as a live one once the sides already disagree. Derive from the owner instead: an import, a derived or mapped type, a generated artifact with an owning script, or an enforced conformance test. A "keep in sync" comment is none of those; it records the defect rather than clearing it.
- Import external SDK types rather than restating them. Where a boundary genuinely cannot share one definition, the copy owes a conformance test.
- Use discriminated unions and constructors to make invalid states hard to represent.
- Keep interfaces narrow. Extend an existing interface only when the new method belongs to the same responsibility.

#### Fail clearly

- Fail early on unsupported, ambiguous, or unsafe states. Silent fallback in an agent runtime can waste money or broaden capabilities.
- Never silently swallow an error or broaden permissions.
- Translate errors at the boundary that can explain them, while preserving the original evidence for logs and diagnostics.
- A fallback must be intentional, safe, documented near the branch, and observable enough to debug.
- Never log credentials, secret values, user-message contents, or unnecessary personal data.

#### Write for the next maintainer

- Comments should explain a non-obvious invariant, ownership decision, or reason a tempting alternative is wrong. Do not narrate the code.
- Delete stale comments and documentation when behavior changes.
- Use one precise name for each concept. Prefer direct prose, active voice, and concrete mechanisms over slogans or vague summaries.
- Avoid hardcoded examples that will become false as files, counts, providers, or routes change.

### Agentic-system boundaries

#### Natural language is not a wire format

- Let the agent interpret the full natural-language message. Do not reconstruct intent with regexes, keyword lists, exact prose tokens, or hand-written parsers.
- Put determinism after interpretation: give the agent typed tools, then validate resolved identifiers, arguments, permissions, and invariants at the tool boundary.
- If exact syntax is required, expose a structured interface such as a CLI flag, typed tool, button action, or schema.
- In a workflow, prose inside a node is model reasoning. Prose passed between nodes as a token to parse is an invented protocol; use structured output, typed inputs, exit status, or another explicit engine channel.
- Vendor output is prose too. Classifying git, SDK, or vendor error text with a pattern is a last resort, not a carve-out: prefer the structured channel (exit code, typed error class, `--json` or porcelain output), then agent classification into a typed value, then an honest unclassified failure carrying the original evidence. A match that survives anchors to a machine token embedded in the message (an errno, an error code) and may enrich a report — never gate retry, fallback, or suppression, where a vendor rewording silently changes behavior.

#### Do not guess lifecycle ownership

- A process must not mark non-terminal work failed, cancelled, or abandoned when it cannot distinguish a live owner from an orphaned process.
- Surface ambiguous ownership and give the operator an explicit action.
- Timers remain appropriate for recoverable operations such as retry backoff, subprocess timeouts, and cleanup of already-terminal data.
- Terminal state transitions and completion signals belong to the engine, not to workflow-specific scripts that reinterpret run state.

#### Project guidance should be available, not sprayed everywhere

- This `AGENTS.md` is the project-guidance channel for agent nodes. Provider integrations should preserve that contract through the provider's native context mechanism.
- `AGENTS.md` may point to focused project context such as direction or language-design documents.
- Do not inject every project document into every node. A node should receive only the context its responsibility requires.
- The engine and reusable workflow packs must not hardcode a project's context paths.

#### Preserve provider configuration; scope capabilities

- Provider integrations must preserve the provider's native user and project configuration, including its global and project guidance files. The user's provider configuration owns whether those sources load; Archon must not replace a provider home directory or add a parallel context switch.
- Workflow AI nodes start without ambient skills, plugins, or MCP servers. A node receives only the skills, plugins, and MCP servers it explicitly names. Enforce that boundary without hiding unrelated provider settings.
- Pi extensions are user-owned provider configuration, not Archon-managed plugins. Load them as Pi configures them; any tools or MCP clients an extension exposes are the user's responsibility.
- Leave native prompt templates and commands under provider control unless the provider automatically advertises them to the model as a skill-like capability. In that case they follow the same explicit node-scoping rule as skills and plugins.
- Preserve the selected agent provider's native authentication contract. A Claude Code subscription runs through the Claude Agent SDK; using an Anthropic model through another provider is not Claude Code subscription support. Do not reroute or relabel provider identity to reuse credentials.
- Provider-boundary tests must prove both halves of the contract: native settings and guidance remain visible, while undeclared skills, plugins, and MCP servers remain unavailable and explicitly named capabilities load.

### Workflow-language boundary

The governing rule is: **YAML coordinates. Code computes. Agents judge.**

- YAML should expose only what the engine must see to govern a run: topology, gates, joins, retries, sessions, artifacts, durable waits, and reusable structure.
- Computation belongs inside a `bash:`, `script:`, or `prompt:` node. Choosing a script instead of a prompt is an ordinary reliability and maintainability decision, not a constitutional rule.
- A new YAML field or expression feature must add governance value that existing node bodies and wiring cannot provide.
- Do not grow `when:` one operator at a time. Compute a complex decision in a node and gate on structured output.
- Composition must preserve a graph the engine can validate and govern. Runtime-created independent work belongs in a child run, not hidden dynamic YAML structure.
- Provider capabilities normally belong in provider config, tiers, or aliases. A new node field must earn genuine per-node variance.
- Implicit behavior must be documented, defeatable where appropriate, visible, and fail-safe.

### Architecture and ownership

- Preserve package boundaries. Inspect package manifests and current imports before adding a dependency; do not rely on a copied package inventory.
- Provider SDK dependencies and SDK-specific option translation belong in `@archon/providers`.
- Workflow execution depends on injected contracts, not on core database or adapter implementations.
- Platform-specific parsing and authorization belong inside the owning adapter. Core receives normalized intent and identity.
- The Web client consumes generated API types through its local API layer; it does not import server or workflow runtime packages.
- Shared schemas are the source of truth for persisted and API shapes. Keep OpenAPI generation and runtime validation on the same schema path.
- Use the type system, schema validation, and package boundaries to enforce architecture before adding prose rules.

### Data and compatibility

- Database schema evolution is additive-only. There is no migration ledger or version gate, and older binaries may open the same database.
- Never rename, retype, or drop a shipped table or column. A new `NOT NULL` column needs a default that remains valid for older writers.
- Keep SQLite and PostgreSQL schemas aligned unless a narrow, documented exception is already enforced.
- Test upgrades from shipped schema shapes, not only fresh database creation.
- Keep generated or mirrored artifacts synchronized through their owning scripts.
- Persisted identifiers, paths, and wire values are contracts. Trace them through every reader before changing their meaning.

### Git and workspace safety

- `main` is the release branch and `dev` is the working base. Never commit directly to either for feature work, and never force-push `main` or `master`.
- Preserve user changes, including untracked files. Do not use `git clean -fd`, destructive resets, or broad cleanup commands on user-owned workspaces.
- Let git report conflicts and dirty state. Do not hide or automatically resolve a state the operator owns.
- Hard reset is allowed only for an explicit reset mode on an Archon-owned checkout.
- Run artifacts, logs, and state belong outside the repository under the Archon workspace. Do not stage them.
- When stopping a process, target the recorded PID or exact bound port. Never kill by a broad process-name match.
- Keep commits and pull requests focused. Do not mix unrelated cleanup into the requested outcome.

### Running Archon workflows

The input is the contract. A run is only as accurate as the brief it starts from, and a workflow cannot recover from a premise that was never stated — it will produce a confident, well-formed answer to the wrong question. Treat writing the input as the work, not the preamble to it.

Before launching a run, the input — an issue body, a message, a document, whatever the run reads — must state:

- the problem to solve;
- why it is worth solving;
- why now;
- the desired outcome;
- the invariants that must hold;
- what acceptance looks like.

Solution steering is optional and belongs last, but omitting it is a decision: the run then chooses its own approach. State a constraint you actually hold — reuse this primitive, no new dependency, migrate rather than rewrite — because an unstated preference cannot be honoured. Naming an implementation *before* the problem is settled narrows the run to your first guess.

Do not launch a run against an input missing any of the six. Fix the input first, and say what you changed — a thin brief is cheaper to correct before a run than after one.

### Tests and validation

- Add tests for meaningful behavior and failure modes. Do not preserve deleted features through regression-test clutter.
- Prefer deterministic, cheap tests. Remove accidental I/O and unnecessary subprocesses before increasing timeouts.
- For visual or runtime behavior, add direct evidence when static tests cannot prove the outcome.
- Destructive verification, including DDL, migrations, and data writes, runs only against a scratch database you create and drop. A configured live DSN is read-only at most; when only a live resource exists, stop and surface it to the operator.

### Pull requests

- Keep titles concise and outcome-focused. Do not add AI attribution to commits or pull requests.
- Review the complete diff against the actual base branch before opening the pull request.
- Link the source issue with a closing keyword when the work has one.
