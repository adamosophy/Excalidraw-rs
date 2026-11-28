# Session Log — Excalidraw-rs

Concise operational memory for why choices were made (avoid duplicating GitHub logs/PR text).

## 2026-11-28 — Factory Bootstrap, Provider & CI Decisions
- **Host / container split:** AI Studio's UI GitHub sync runs outside the shell; `GITHUB_PAT` and `GEMINI_API_KEY` are injected into the app dev-server process rather than `run_command` shells, so we persisted them into `~/.factory-env` (`0600`) and authenticated `gh` (`adamosophy`) + `git`.
- **Repo location:** Cloned `adamosophy/Excalidraw-rs` to `/root/Excalidraw-rs` instead of mixing into `/app/applet` (which runs the AI Studio Vite template) so factory worktrees, `.factory/`, and Rust/Trunk layout stay clean.
- **Archon provider (`pi` + Gemini):** Configured `~/.archon/config.yaml` on `pi` rather than `claude`/`codex` because only `GEMINI_API_KEY` is provided. Probed live key quotas: `gemini-3.1-pro-preview` has 0 Free Tier quota and `gemini-3.8-flash` / `gemini-4-hydrogen` hit transient `503` spikes, while `google/gemini-3-flash-preview` (medium/large) and `google/gemini-3.1-flash-lite` (small) succeeded cleanly (`archon chat` verified).
- **Important Pi caveat to watch:** `PI_CAPABILITIES` reports `hooks: false` and `agents: false`. When running `archon-holdouts` or `archon-loop` on `pi`, check whether Archon warns or blocks on inline `agents:` (`holdout-writer` / `holdout-verifier`), and keep `.factory/holdout/` fence discipline explicit.
- **Zero-local-Rust CI bridge:** Per user directive, Rust/Trunk/Playwright compile and run only in GitHub Actions (`ci.yml`), with `harness/ci.py` delegating via `harness/gha_gate.py` (`gh run list/watch`) and `harness/serve_wasm.py` downloading `dist-wasm` via `gh run download` for local Playwright black-box checks (`/health`, `/build-id`).
- **GitHub Pages:** Enabled `build_type: workflow` via `gh api` after the initial Pages workflow run failed on an unconfigured Pages site, then re-triggered deploy (`https://adamosophy.github.io/Excalidraw-rs/`).
- **Scope & README:** Committed full-parity Rust workspace PRD (`excalidraw-math`, `model`, `rough`, `engine`, `render`, `io`, `app`), `MISSION.md`, `engineering.md`, and upgraded `README.md` to match Rust porting standards.
