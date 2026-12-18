---
name: exofactory-header
description: Standard construction contract for ExoFactory persistently collapsible panel headers. Use whenever creating, migrating, or modifying a collapsible content panel in ExoFactory so headers stay uniform, full-bar clickable, DB-persisted (user_preferences, never localStorage), and free of redundant UI noise.
---

# ExoFactory Collapsible Panel Header Standard

Use this standard for any content-heavy section panel in ExoFactory (`Overview`, `Health`, `Archon Runs`, `GitHub & CI`, `Specs & Log`, `Memory Explorer`, and nested data-rich sub-panels such as `Providers`). Do **not** wrap tiny one-line status strips or simple form rows in this chrome.

## 1. Canonical Component & Persistence Hook

- **Always use `src/components/CollapsibleSectionCard.tsx`** — never hand-roll custom clickable chevron header bars.
- **Always persist both `collapsed` and `helpOpen` state in the backend database (`user_preferences`) via `src/hooks/useUserHeaderState.ts`** (`header.<panelId>.collapsed`, `header.<panelId>.help`).
  - **Never** use `window.localStorage` for panel open/closed or help-drawer state.
  - Pick a stable, descriptive kebab-case `id` prefixed with `panel-` (for example: `panel-health-upgrades`, `panel-pool-provider-chips`).

## 2. Required Header Anatomy

`CollapsibleSectionCard` enforces one consistent single-bar structure:

1. **Full-bar click target for collapse/expand:** The `<button>` wrapping the `title` stretches across the entire header bar (`after:absolute after:inset-0`) so clicking anywhere on the bar (outside explicit interactive buttons/controls) toggles collapse.
2. **Leading rotating chevron (`ChevronRight`):** Rotates `90deg` when expanded.
3. **Optional leading icon:** Crisp 14px–16px icon (`lucide-react`) matching the panel's semantic accent.
4. **Concise title:** Natural product terminology with zero third-party vendor branding in ExoFactory service headers (`AGENTS.md` Rule 16). Avoid ambiguous bare numbers in the title (e.g., use `Providers` with `5 providers · 10 entries` in `rightMeta`, not `Providers (5)`).
5. **Optional `titleSuffix`:** Brief inline secondary context (hidden on narrow widths when crowded).
6. **Expandable help drawer toggle (`ChevronDown`):** Toggles the `explanation` region directly below the header bar with DB-persisted `helpOpen` state (`aria-expanded`, `aria-controls`). Keep explanations concise and user-facing (zero developer jargon).
7. **Optional `rightMeta` / `leftControls`:** Right-aligned summary metadata (`font-mono tabular-nums`), interactive refresh/action buttons, or active filter indicators — elevated with `relative z-10` so clicks do not accidentally collapse the panel.
8. **Divider rule:** Header bottom border appears only when `helpOpen || !collapsed`.

## 3. Zero-Noise Content & Row Action Rules

- **No redundant text badges:** If a row already displays a provider avatar or name (e.g., `NVIDIA · thalperi`, `neon-eu-02`), do **not** repeat uppercase text tags like `NVIDIA` or `neon`.
- **Icon-only standard row actions:** Use compact matching icon buttons (`Pause`/`Play`, `Trash2`, `RefreshCw`) with accessible `aria-label` and `title` tooltips instead of full words like `"PAUSE"`.
- **No static, non-interactive clutter panels:** Keep operational views focused on actionable controls and live status that changes behavior or aids decisions. Remove static read-only environment checklists that duplicate pool or host state.

## 4. Minimal Usage Pattern

```tsx
<CollapsibleSectionCard
  id="panel-example-section"
  title="Example Section"
  icon={<Database className="w-4 h-4 text-blue-400" />}
  explanation="Concise description of what this panel displays and controls."
  collapsed={isHeaderCollapsed('panel-example-section', false)}
  helpOpen={isHeaderHelpOpen('panel-example-section')}
  onToggleCollapse={() => toggleHeaderCollapsed('panel-example-section', false)}
  onToggleHelp={() => toggleHeaderHelp('panel-example-section')}
  rightMeta={
    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
      5 providers · 10 entries
    </span>
  }
>
  {/* Panel body */}
</CollapsibleSectionCard>
```
