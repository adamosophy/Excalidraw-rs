import { useMemo, useState, type RefObject } from 'react';
import {
  Activity,
  Database,
  Layers,
  LayoutGrid,
  PanelTop,
} from 'lucide-react';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import type {
  CrateStatusCounts,
  DailyActivityCell,
  MemoryHealth,
  WorkspaceState,
} from '../types';

type SnapshotTabId = 'architecture' | 'code' | 'activity';

export interface EngineeringSnapshotProps {
  state: WorkspaceState;
  memoryHealth: MemoryHealth | null;
  crateCounts: CrateStatusCounts;
  collapsed: boolean;
  helpOpen: boolean;
  gridMode: boolean;
  dailyCollapsed: boolean;
  dailyHelpOpen: boolean;
  heatmapWidth: number;
  heatmapContainerRef: RefObject<HTMLDivElement | null>;
  onToggleCollapse: () => void;
  onToggleHelp: () => void;
  onToggleGridMode: () => void;
  onToggleDailyCollapse: () => void;
  onToggleDailyHelp: () => void;
  onOpenMemoryExplorer: (tab: 'graph' | 'docs' | 'lessons' | 'activity') => void;
  formatRepoLabel: (repoPath: string) => string;
  getHeatmapSquareClass: (count: number) => string;
}

/**
 * Interactive SVG Radial Constellation for Architecture Memory.
 * Places each module around a central Knowledge Core, linking connected modules
 * with subtle quadratic chords colored by build status (verified / written / planned).
 */
function ArchitectureRingVisual({
  state,
  memoryHealth,
  crateCounts,
  large = false,
}: {
  state: WorkspaceState;
  memoryHealth: MemoryHealth | null;
  crateCounts: CrateStatusCounts;
  large?: boolean;
}) {
  const [hovered, setHovered] = useState<string | null>(null);
  const crates = state.crates || [];
  const totalCrates = memoryHealth?.architectureGraph?.crates ?? crates.length;
  const totalDocs = memoryHealth?.architectureGraph?.docs ?? state.documents.length;
  const totalLessons = memoryHealth?.architectureGraph?.lessons ?? 0;

  const { nodes, edges } = useMemo(() => {
    const cx = 140;
    const cy = 96;
    const radius = 66;
    const items = crates.length > 0 ? crates : [];
    const n = Math.max(1, items.length);
    const positioned = items.map((c, idx) => {
      const angle = (Math.PI * 2 * idx) / n - Math.PI / 2;
      return {
        name: c.name,
        short: c.name.replace(/^excalidraw-/, ''),
        status: c.status,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
        angle,
      };
    });
    const byName = new Map(positioned.map((p) => [p.name, p]));
    const links: Array<{ from: (typeof positioned)[0]; to: (typeof positioned)[0] }> = [];
    for (let i = 0; i < positioned.length; i += 1) {
      const next = positioned[(i + 1) % positioned.length];
      if (next && next !== positioned[i]) {
        links.push({ from: positioned[i], to: next });
      }
      if (positioned.length >= 4 && i < Math.floor(positioned.length / 2)) {
        const opp = positioned[(i + Math.floor(positioned.length / 3)) % positioned.length];
        if (opp && byName.has(opp.name) && opp !== positioned[i]) {
          links.push({ from: positioned[i], to: opp });
        }
      }
    }
    return { nodes: positioned, edges: links };
  }, [crates]);

  const statusFill = (s: string) => {
    if (s === 'verified') return '#34d399';
    if (s === 'written') return '#fbbf24';
    return '#64748b';
  };

  const totalKnowledge = totalCrates + totalDocs + totalLessons;

  return (
    <div className="flex flex-col items-center justify-center flex-1 w-full">
      <svg
        viewBox="0 0 280 212"
        className={`w-full h-auto ${large ? 'max-w-[540px]' : ''} overflow-visible`}
        role="img"
        aria-label="Architecture module constellation ring"
      >
        <defs>
          <radialGradient id="arch-core-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.26" />
            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* Subtle concentric rings */}
        <circle cx="140" cy="96" r="78" fill="none" stroke="#1e293b" strokeWidth="1" strokeDasharray="3 4" />
        <circle cx="140" cy="96" r="66" fill="none" stroke="#334155" strokeWidth="1" />
        <circle cx="140" cy="96" r="46" fill="url(#arch-core-glow)" />

        {/* Module chords */}
        {edges.map((e, idx) => {
          const isHot = hovered && (e.from.name === hovered || e.to.name === hovered);
          return (
            <path
              key={`${e.from.name}-${e.to.name}-${idx}`}
              d={`M ${e.from.x.toFixed(1)} ${e.from.y.toFixed(1)} Q 140 96 ${e.to.x.toFixed(1)} ${e.to.y.toFixed(1)}`}
              fill="none"
              stroke={isHot ? '#60a5fa' : '#334155'}
              strokeWidth={isHot ? 1.8 : 0.9}
              strokeOpacity={hovered ? (isHot ? 0.95 : 0.16) : 0.45}
            />
          );
        })}

        {/* Central Knowledge Core */}
        <circle cx="140" cy="96" r="27" fill="#0f172a" stroke="#3b82f6" strokeWidth="1.5" strokeOpacity="0.65" />
        <text
          x="140"
          y="94"
          textAnchor="middle"
          className="fill-[#e5e9f0] font-mono text-[15px] font-semibold"
        >
          {totalKnowledge}
        </text>
        <text
          x="140"
          y="108"
          textAnchor="middle"
          className="fill-slate-400 text-[8.5px] uppercase tracking-wider"
        >
          nodes
        </text>

        {/* Radial module nodes */}
        {nodes.map((node) => {
          const isHot = hovered === node.name;
          const labelOffset = 15;
          const lx = node.x + Math.cos(node.angle) * labelOffset;
          const ly = node.y + Math.sin(node.angle) * labelOffset;
          const anchor =
            Math.cos(node.angle) > 0.25 ? 'start' : Math.cos(node.angle) < -0.25 ? 'end' : 'middle';
          return (
            <g
              key={node.name}
              onMouseEnter={() => setHovered(node.name)}
              onMouseLeave={() => setHovered(null)}
              className="cursor-pointer"
            >
              <circle
                cx={node.x}
                cy={node.y}
                r={isHot ? 8.5 : 6}
                fill={statusFill(node.status)}
                fillOpacity={hovered && !isHot ? 0.4 : 0.95}
                stroke="#0b0e14"
                strokeWidth="1.5"
              />
              <text
                x={lx}
                y={ly + 3}
                textAnchor={anchor}
                className={`font-mono text-[8.5px] transition-opacity ${
                  isHot ? 'fill-slate-100 font-semibold' : 'fill-slate-400'
                }`}
              >
                {node.short}
              </text>
            </g>
          );
        })}
      </svg>

      <div className="mt-1 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-slate-400 tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          <span>{crateCounts.verified} verified</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-amber-400" />
          <span>{crateCounts.written} written</span>
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2 h-2 rounded-full bg-slate-500" />
          <span>{crateCounts.planned} planned</span>
        </span>
      </div>
    </div>
  );
}

/**
 * Proportional SVG Treemap showing indexed Code Structure composition
 * (actual repository files/symbols + node-label distribution from codebase-memory).
 */
function CodeTreemapVisual({
  memoryHealth,
  formatRepoLabel,
  large = false,
}: {
  memoryHealth: MemoryHealth | null;
  formatRepoLabel: (p: string) => string;
  large?: boolean;
}) {
  const stats = memoryHealth?.activity?.codebaseStats || [];
  const totalFiles = stats.reduce((s, r) => s + r.files, 0);
  const totalNodes = stats.reduce((s, r) => s + r.nodes, 0);
  const totalEdges = stats.reduce((s, r) => s + r.edges, 0);

  const tiles = useMemo(() => {
    const labelMap = new Map<string, number>();
    for (const repo of stats) {
      for (const nl of repo.nodeLabels || []) {
        labelMap.set(nl.label, (labelMap.get(nl.label) || 0) + nl.count);
      }
    }
    const sorted = Array.from(labelMap.entries())
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    if (sorted.length === 0) {
      const repos = memoryHealth?.codebaseMemory?.projects || [];
      return repos.map((r, i) => ({
        label: formatRepoLabel(r),
        count: 1,
        x: i === 0 ? 4 : 144,
        y: 4,
        w: repos.length > 1 ? 132 : 272,
        h: 148,
        fill: i === 0 ? '#2563eb' : '#0891b2',
      }));
    }

    const palette = ['#2563eb', '#0284c7', '#0891b2', '#4f46e5', '#0d9488', '#475569'];
    const total = Math.max(1, sorted.reduce((s, [, c]) => s + c, 0));

    // Clean slice-and-dice 2-column proportional treemap (width 272, height 148)
    const W = 272;
    const H = 148;
    const ox = 4;
    const oy = 4;
    const gap = 4;
    const out: Array<{ label: string; count: number; x: number; y: number; w: number; h: number; fill: string }> = [];

    const first = sorted[0];
    const firstW = Math.max(88, Math.min(168, Math.round((first[1] / total) * W * 1.15)));
    out.push({
      label: first[0],
      count: first[1],
      x: ox,
      y: oy,
      w: firstW - gap / 2,
      h: H,
      fill: palette[0],
    });

    const rest = sorted.slice(1);
    const restTotal = Math.max(1, rest.reduce((s, [, c]) => s + c, 0));
    let curY = oy;
    const rightX = ox + firstW + gap / 2;
    const rightW = W - firstW - gap / 2;
    rest.forEach(([label, count], idx) => {
      const remaining = rest.length - idx;
      const availableH = oy + H - curY - gap * (remaining - 1);
      const rawH =
        idx === rest.length - 1
          ? availableH
          : Math.max(20, Math.round((count / restTotal) * (H - gap * (rest.length - 1))));
      const clampedH = Math.max(18, Math.min(rawH, availableH - 18 * (remaining - 1)));
      out.push({
        label,
        count,
        x: rightX,
        y: curY,
        w: rightW,
        h: clampedH,
        fill: palette[(idx + 1) % palette.length],
      });
      curY += clampedH + gap;
    });
    return out;
  }, [stats, memoryHealth?.codebaseMemory?.projects, formatRepoLabel]);

  return (
    <div className="flex flex-col justify-between flex-1 w-full gap-3">
      <svg
        viewBox="0 0 280 172"
        className={`w-full h-auto ${large ? 'max-w-[680px] mx-auto' : ''}`}
        role="img"
        aria-label="Proportional code symbol structure treemap"
      >
        {tiles.map((t) => (
          <g key={t.label}>
            <title>
              {t.label}: {t.count.toLocaleString()} indexed symbols
            </title>
            <rect
              x={t.x}
              y={t.y}
              width={Math.max(8, t.w)}
              height={Math.max(8, t.h)}
              rx="6"
              fill={t.fill}
              fillOpacity="0.28"
              stroke={t.fill}
              strokeOpacity="0.7"
              strokeWidth="1"
            />
            {t.w > 54 && t.h > 22 && (
              <>
                <text
                  x={t.x + 9}
                  y={t.y + Math.min(18, t.h * 0.48)}
                  className="fill-slate-100 font-medium text-[10px]"
                >
                  {t.label}
                </text>
                {t.h > 36 && (
                  <text
                    x={t.x + 9}
                    y={t.y + Math.min(34, t.h * 0.78)}
                    className="fill-slate-300 font-mono text-[10.5px] font-semibold"
                  >
                    {t.count.toLocaleString()}
                  </text>
                )}
              </>
            )}
          </g>
        ))}
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
        <span>
          <strong className="font-mono text-slate-200">{totalFiles.toLocaleString()}</strong> files ·{' '}
          <strong className="font-mono text-slate-200">{totalNodes.toLocaleString()}</strong> symbols
        </span>
        <span className="font-mono text-slate-400">
          {totalEdges.toLocaleString()} links
        </span>
      </div>
    </div>
  );
}

function DailyActivityVisual({
  cells,
  heatmapWidth,
  heatmapContainerRef,
  getHeatmapSquareClass,
  large = false,
}: {
  cells: DailyActivityCell[];
  heatmapWidth: number;
  heatmapContainerRef: RefObject<HTMLDivElement | null>;
  getHeatmapSquareClass: (count: number) => string;
  large?: boolean;
}) {
  if (!cells || cells.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-xs text-slate-400">
        Activity history populates automatically from repository commits.
      </div>
    );
  }
  const totalWeeks = Math.max(1, Math.floor(cells.length / 7));
  const step = large ? 18 : 15;
  const sqClass = large ? 'w-3.5 h-3.5' : 'w-3 h-3';
  const fitWeeks = heatmapWidth > 0 ? Math.floor((heatmapWidth + 4) / step) : large ? 28 : 14;
  const visibleWeeks = Math.max(8, Math.min(totalWeeks, fitWeeks));
  const visibleCells = cells.slice(-visibleWeeks * 7);
  const columns: DailyActivityCell[][] = [];
  for (let i = 0; i < visibleCells.length; i += 7) {
    columns.push(visibleCells.slice(i, i + 7));
  }
  const sumUpdates = visibleCells.reduce((s, c) => s + (c.count || 0), 0);
  const sumCommits = visibleCells.reduce((s, c) => s + (c.commits || 0), 0);

  return (
    <div className="flex flex-col justify-between flex-1 min-h-0 gap-3">
      <div ref={heatmapContainerRef} className="w-full overflow-hidden flex-1 flex items-center">
        <div
          className="flex items-stretch justify-between gap-1 w-full"
          role="grid"
          aria-label="Daily repository code and ADR activity matrix"
        >
          {columns.map((week, wIdx) => (
            <div key={week[0]?.date || wIdx} className="flex flex-col gap-1 shrink-0">
              {week.map((cell) => (
                <div
                  key={cell.date}
                  title={`${cell.date}: ${cell.count} updates (${cell.codeCount} code · ${cell.docCount} docs/ADRs · ${cell.commits} commits)`}
                  className={`${sqClass} rounded-[2.5px] border transition-colors ${getHeatmapSquareClass(cell.count)}`}
                />
              ))}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400 tabular-nums">
        <span>
          <strong className="font-mono text-slate-200">{sumUpdates.toLocaleString()}</strong> updates ·{' '}
          <strong className="font-mono text-slate-200">{sumCommits.toLocaleString()}</strong> commits ({visibleWeeks}w)
        </span>
        <div className="inline-flex items-center gap-1 text-[11px] text-slate-500 shrink-0">
          <span>Less</span>
          <span className="w-2.5 h-2.5 rounded-[2px] border bg-slate-800/80 border-slate-800" />
          <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-950 border-emerald-800/70" />
          <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-700/80 border-emerald-600/60" />
          <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-500/85 border-emerald-400/70" />
          <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-400 border-emerald-300" />
          <span>More</span>
        </div>
      </div>
    </div>
  );
}

export function EngineeringSnapshot({
  state,
  memoryHealth,
  crateCounts,
  collapsed,
  helpOpen,
  gridMode,
  dailyCollapsed,
  dailyHelpOpen,
  heatmapWidth,
  heatmapContainerRef,
  onToggleCollapse,
  onToggleHelp,
  onToggleGridMode,
  onToggleDailyCollapse,
  onToggleDailyHelp,
  onOpenMemoryExplorer,
  formatRepoLabel,
  getHeatmapSquareClass,
}: EngineeringSnapshotProps) {
  const [activeTab, setActiveTab] = useState<SnapshotTabId>('architecture');

  const totalCrates = memoryHealth?.architectureGraph?.crates ?? state.crates.length;
  const totalDocs = memoryHealth?.architectureGraph?.docs ?? state.documents.length;
  const totalLessons = memoryHealth?.architectureGraph?.lessons ?? 0;
  const repoCount = memoryHealth?.codebaseMemory?.projects?.length ?? 0;

  const layoutToggle = (
    <div
      role="group"
      aria-label="Engineering snapshot layout mode"
      className="inline-flex items-center rounded-md border border-slate-800 bg-slate-950/70 p-0.5 shrink-0"
    >
      <button
        type="button"
        onClick={() => {
          if (gridMode) onToggleGridMode();
        }}
        aria-pressed={!gridMode}
        title="Focus one visual snapshot card at a time"
        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
          !gridMode ? 'bg-slate-800 text-[#e5e9f0]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <PanelTop className="w-3 h-3 shrink-0" />
        <span>Tabs</span>
      </button>
      <button
        type="button"
        onClick={() => {
          if (!gridMode) onToggleGridMode();
        }}
        aria-pressed={gridMode}
        title="Display all three visual cards side by side"
        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
          gridMode ? 'bg-slate-800 text-[#e5e9f0]' : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <LayoutGrid className="w-3 h-3 shrink-0" />
        <span>Grid</span>
      </button>
    </div>
  );

  const renderArchCard = (large: boolean) => (
    <div className={`p-5 rounded-lg border border-slate-800 bg-slate-950/50 flex flex-col justify-between gap-3 ${large ? '' : 'min-h-[300px]'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <span className="text-[13px] font-semibold text-[#e5e9f0] truncate">Architecture Memory</span>
          <span className="text-xs text-slate-400 font-mono tabular-nums hidden xl:inline">
            {totalCrates} modules · {totalDocs} docs · {totalLessons} lessons
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenMemoryExplorer('graph')}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 cursor-pointer shrink-0"
        >
          <Database className="w-3.5 h-3.5" />
          <span>Explore</span>
        </button>
      </div>
      <ArchitectureRingVisual
        state={state}
        memoryHealth={memoryHealth}
        crateCounts={crateCounts}
        large={large}
      />
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-slate-400 xl:hidden tabular-nums">
        <button
          type="button"
          onClick={() => onOpenMemoryExplorer('graph')}
          className="hover:text-slate-200 cursor-pointer"
        >
          {totalCrates} modules
        </button>
        <button
          type="button"
          onClick={() => onOpenMemoryExplorer('docs')}
          className="hover:text-slate-200 cursor-pointer"
        >
          {totalDocs} docs
        </button>
        <button
          type="button"
          onClick={() => onOpenMemoryExplorer('lessons')}
          className="hover:text-slate-200 cursor-pointer"
        >
          {totalLessons} lessons
        </button>
      </div>
    </div>
  );

  const renderCodeCard = (large: boolean) => (
    <div className={`p-5 rounded-lg border border-slate-800 bg-slate-950/50 flex flex-col justify-between gap-3 ${large ? '' : 'min-h-[300px]'}`}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5 min-w-0">
          <span className="text-[13px] font-semibold text-[#e5e9f0] truncate">Code Structure Index</span>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            {repoCount > 0 ? `${repoCount} repos` : 'indexing'}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onOpenMemoryExplorer('activity')}
          className="inline-flex items-center gap-1 text-xs font-medium text-blue-400 hover:text-blue-300 cursor-pointer shrink-0"
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Coverage</span>
        </button>
      </div>
      <CodeTreemapVisual
        memoryHealth={memoryHealth}
        formatRepoLabel={formatRepoLabel}
        large={large}
      />
    </div>
  );

  const tabs: Array<{ id: SnapshotTabId; label: string; icon: typeof Database }> = [
    { id: 'architecture', label: 'Architecture Memory', icon: Database },
    { id: 'code', label: 'Code Structure Index', icon: Layers },
  ];

  return (
    <CollapsibleSectionCard
      id="panel-overview-snapshot"
      title={`${state.activeProject?.name || 'Excalidraw-rs'} Engineering Snapshot`}
      titleClassName="text-sm font-semibold text-[#e5e9f0]"
      explanation="Get a quick visual pulse on how your project is put together. The constellation ring maps your modules and their current status, the treemap shows the shape of your indexed code, and the collapsible activity grid below tracks commit momentum. Switch between Grid (side by side) and Tabs (full-width focus) anytime."
      collapsed={collapsed}
      helpOpen={helpOpen}
      onToggleCollapse={onToggleCollapse}
      onToggleHelp={onToggleHelp}
      rightMeta={
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-slate-400 tabular-nums hidden sm:inline">
            {crateCounts.verified} verified · {crateCounts.written} written · {crateCounts.planned} planned
          </span>
          {layoutToggle}
        </div>
      }
    >
      <div className="p-4 space-y-4">
        {gridMode ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {renderArchCard(false)}
            {renderCodeCard(false)}
          </div>
        ) : (
          <div className="space-y-3">
            <div role="tablist" aria-label="Engineering snapshot views" className="flex flex-wrap items-center gap-1 border-b border-slate-800 pb-2">
              {tabs.map((t) => {
                const Icon = t.icon;
                const active = activeTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setActiveTab(t.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-[#e5e9f0]'
                        : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900/60'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
            {activeTab === 'architecture' && renderArchCard(true)}
            {activeTab === 'code' && renderCodeCard(true)}
          </div>
        )}

        <CollapsibleSectionCard
          id="panel-overview-daily-activity"
          title="Daily Code & Doc Activity"
          titleClassName="text-xs font-semibold text-[#e5e9f0]"
          icon={<Activity className="w-3.5 h-3.5 text-emerald-400" />}
          explanation="Each square represents one day of repository momentum across code changes, documentation updates, and commits. Hover any square to see that day's exact breakdown, or collapse this strip when you want more room for the architecture visuals above."
          collapsed={dailyCollapsed}
          helpOpen={dailyHelpOpen}
          onToggleCollapse={onToggleDailyCollapse}
          onToggleHelp={onToggleDailyHelp}
          rightMeta={
            <span className="text-xs font-mono text-slate-400 shrink-0">
              {state.repoBranch || 'main'}
            </span>
          }
        >
          <div className="p-4">
            <DailyActivityVisual
              cells={state.activityHeatmap || []}
              heatmapWidth={heatmapWidth}
              heatmapContainerRef={heatmapContainerRef}
              getHeatmapSquareClass={getHeatmapSquareClass}
              large
            />
          </div>
        </CollapsibleSectionCard>
      </div>
    </CollapsibleSectionCard>
  );
}
