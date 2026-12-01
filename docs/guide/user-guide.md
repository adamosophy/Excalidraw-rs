# Excalidraw-rs Software Factory & Archon User Guide

Welcome to **Mission Control** for **Excalidraw-rs**. This workspace lets you direct, observe, and audit the autonomous AI engineering factory building the Rust/WebAssembly Excalidraw application—without needing to touch code or run manual setup commands.

---

## 1. How the Software Factory Pipeline Connects

![Excalidraw-rs Software Factory Pipeline](images/software-factory-pipeline.svg)

![Excalidraw-rs Decentralized Live Drawing Architecture](images/excalidraw-rs-decentralized-architecture.svg)

---

## 2. Switching Between Factory UI & Archon Console Inside AI Studio

At the very top of the AI Studio preview viewport sit two workspace tabs outside the Factory shell:

- **Excalidraw-rs Factory:** The Mission Control workspace (left navigation sidebar, top workspace bar, and specialized Factory panes).
- **Archon Console:** Opens Archon's full-bleed workflow console across the entire AI Studio viewport without any Factory sidebar or header around it, so you can switch smoothly between **Factory** and **Archon** inside AI Studio without leaving the preview session.

You can also switch straight to that full-viewport tab anytime from **Archon App Tab** in the top-right bar or **Switch to App Tab** inside **Archon UI**.

---

## 3. The Factory Landing Page (Overview)

When you open Mission Control, you land on **Overview**:

![Factory Overview Landing Page](images/factory-overview.png)

- **Resizable & Collapsible Left Sidebar:** Drag the right edge of the left navigation bar to resize it persistently (double-click the handle to reset), or click the collapse/expand icon immediately to the left of `Excalidraw-rs / Overview` to hide or reveal the sidebar persistently.
- **Archon Provider & Free Models (Bottom-Left):** Displays the live-verified **Free OpenCode models** catalog and your **Large (`L`)**, **Medium (`M`)**, and **Small (`S`)** model assignments. Click any tier row and pick a free model below it to update Archon cleanly.
- **Live Monitor & Self-Healing (Top-Right Bar):** Mission Control continuously streams runtime state, live MCP server activity, OpenCode models, and GitHub CI status automatically, and heals missing background services without requiring manual refresh or rehydrate buttons.
- **Factory Runtime & Memory Status (Collapsible Pane):** Expand anytime to inspect **OpenCode Runtime**, **Project Memory (LadybugDB)**, **Codebase Memory MCP**, and **OpenCode MCP Servers · Live Activity**.
- **Architecture Modules & 3-State Status Lights:** Each of the 10 planned Rust crates displays one of three live states:
  - **Planned** (slate): Blueprinted in the ADRs, no Rust package code yet.
  - **Code Written** (amber): Rust crate manifest and source exist in the repository.
  - **Verified Passing** (green): Code exists and the main GitHub Actions Rust/WASM workflow is passing.

---

## 4. Project Memory & Architecture Explorer

Clicking **Modules**, **Docs**, **Lessons**, **Live Activity**, or **Interactive Dependency Map** opens the **Project Memory & Architecture Explorer**:

![Project Memory & Architecture Explorer](images/memory-explorer.png)

1. **Architecture Map:** Interactive 5-layer dependency map showing how the 10 Rust modules connect (`Pure Rust Core` -> `Interaction Engine` -> `P2P Sync & Memory` -> `Browser App & IO` -> `Native Pinner Daemon`), their 3-state build status, upstream `excalidraw/excalidraw` mappings, and governing ADRs.
2. **Indexed Docs:** Search and filter all ADRs, specs, guides, and `docs/session.md`, then jump straight to any file.
3. **Lessons & Guardrails:** Operational rules permanently preserved across coding sessions.
4. **Live MCP Activity:** Chronological operations stream across `ladybug-memory` and `codebase-memory`, including automatic file-watcher re-syncs when specs or code change.

---

## 5. Specs, ADRs & Session Log (Read & Edit In Place)

Click **Specs & Log** in the left sidebar to view or edit project documents directly inside Mission Control:

![Specs & Session Log Viewer](images/specs-and-log.png)

- **Rendered:** Full GitHub-Flavored Markdown rendering including tables, task checkboxes, nested lists, diagrams, copyable code blocks, and internal document links.
- **Raw:** Inspect exact Markdown source.
- **Edit:** Modify any specification, ADR, or `docs/session.md` entry in place and click **Save & Sync Memory** (`Ctrl/Cmd+S`). Saving updates the workspace, mirrors to the runtime repository, and triggers an immediate LadybugDB re-index so Archon and OpenCode pick up your changes right away.
