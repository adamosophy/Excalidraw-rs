---
status: "accepted"
date: 2026-11-29
decision-makers: owner (adamosophy@gmail.com)
---

# Pure-Rust Core, Leptos CSR WebAssembly UI, and CI Verification Boundary

## Context and Problem Statement

`Excalidraw-rs` aims for full behavioral parity with `excalidraw/excalidraw` without wrapping upstream JavaScript/React (`@excalidraw/excalidraw` or `roughjs`). The workspace must preserve strict compile-time separation between pure-Rust domain logic and browser bindings, compile to static WebAssembly for static web hosting, and verify Rust/WebAssembly builds in CI rather than inside the 4 GB RAM preview container.

## Decision Drivers

* Compile-time geometric and scene invariants (phantom-typed coordinate spaces, strong IDs, deterministic Rough generation).
* Native unit/property testability of domain crates without DOM or browser mocks.
* Static browser WebAssembly delivery via Trunk and GitHub Pages.
* Zero local Rust compilation inside resource-constrained preview containers.

## Considered Options

* Ground-up pure-Rust core crates + Leptos CSR WebAssembly UI verified in GitHub Actions
* Wrapping `@excalidraw/excalidraw` React components behind Rust/WASM interop shims
* Full-stack Rust SSR server deployment

## Decision Outcome

Chosen option: "Ground-up pure-Rust core crates + Leptos CSR WebAssembly UI verified in GitHub Actions", because it yields a clean Rust architecture, native `cargo test --workspace` coverage, zero-server static client distribution, and reliable CI verification.

### Consequences

* Good, because `excalidraw-math`, `excalidraw-model`, `excalidraw-rough`, and `excalidraw-engine` remain independent of `web-sys`, `wasm-bindgen`, and `leptos`.
* Good, because `.excalidraw` v2 JSON and `.excalidrawlib` schemas remain lossless and interoperable.
* Neutral, because Rust compilation, linting, tests, Trunk builds, and Playwright E2E checks execute in GitHub Actions via `harness/ci.py`.

### Confirmation

* `.github/workflows/ci.yml` executes `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test --workspace`, `trunk build --release`, and Playwright E2E against `dist/`.

## More Information

* `MISSION.md`, `PRD.md`, `engineering.md`, `UPSTREAM.md`
