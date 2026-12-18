import { useEffect, useRef, useState } from 'react';
import { Activity, ChevronDown, Cpu, Database, Layers, LayoutGrid, PanelTop } from 'lucide-react';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import type {
  DecisionModelState,
  MemoryActivityPayload,
  MemoryGraphPayload,
  MemoryHealth,
} from '../types';

export type ActivityMetricTabId = 'footprint' | 'coverage' | 'latency' | 'retrieval';

const ACTIVITY_METRIC_TAB_KEY = 'mc.explorer.activityMetricTab';
const DEFAULT_PRIMARY_BAR_THICKNESS_PX = 14;

interface ActivityMetricsTabsProps {
  effectiveActivity: MemoryActivityPayload | null;
  graph: MemoryGraphPayload | null;
  memoryStats?: MemoryHealth['architectureGraph'] | null;
  decision?: DecisionModelState | null;
  totalCrates: number;
  gridMode: boolean;
  onToggleGridMode: () => void;
  isPanelCollapsed: (panelId: string) => boolean;
  isHelpOpen: (panelId: string) => boolean;
  togglePanelCollapsed: (panelId: string) => void;
  togglePanelHelp: (panelId: string) => void;
  getServerDisplayName: (name: string) => string;
  scope?: 'all' | 'project' | 'ops';
}

function readInitialMetricTab(): ActivityMetricTabId {
  try {
    const saved = window.localStorage.getItem(ACTIVITY_METRIC_TAB_KEY);
    if (
      saved === 'footprint' ||
      saved === 'coverage' ||
      saved === 'latency' ||
      saved === 'retrieval'
    ) {
      return saved;
    }
  } catch {
    // Ignore storage unavailability
  }
  return 'footprint';
}

export function ActivityMetricsTabs({
  effectiveActivity,
  graph,
  memoryStats,
  decision,
  totalCrates,
  gridMode,
  onToggleGridMode,
  isPanelCollapsed,
  isHelpOpen,
  togglePanelCollapsed,
  togglePanelHelp,
  getServerDisplayName,
  scope = 'all',
}: ActivityMetricsTabsProps) {
  const [metricTab, setMetricTab] = useState<ActivityMetricTabId>(() => {
    const initial = readInitialMetricTab();
    if (scope === 'project' && (initial === 'latency' || initial === 'retrieval')) return 'footprint';
    if (scope === 'ops' && (initial === 'footprint' || initial === 'coverage')) return 'latency';
    return initial;
  });
  const [barThicknessPx, setBarThicknessPx] = useState<number>(DEFAULT_PRIMARY_BAR_THICKNESS_PX);
  const primaryBarTrackRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = primaryBarTrackRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const syncThickness = () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        const measured = Math.round(el.getBoundingClientRect().height * 10) / 10;
        if (measured > 0) {
          setBarThicknessPx((prev) => (Math.abs(prev - measured) > 0.25 ? measured : prev));
        }
      });
    };

    syncThickness();
    const observer = new ResizeObserver(syncThickness);
    observer.observe(el);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [gridMode, metricTab, effectiveActivity, graph]);

  const selectTab = (next: ActivityMetricTabId) => {
    setMetricTab(next);
    try {
      window.localStorage.setItem(ACTIVITY_METRIC_TAB_KEY, next);
    } catch {
      // Ignore storage unavailability
    }
  };

  const events = effectiveActivity?.events || [];
  const cbmRepos = effectiveActivity?.codebaseStats || [];
  const docsList = graph?.docs || [];

  const docKindCounts = new Map<string, number>();
  for (const d of docsList) {
    docKindCounts.set(d.kind, (docKindCounts.get(d.kind) || 0) + 1);
  }
  const docBars = Array.from(docKindCounts.entries()).sort((a, b) => b[1] - a[1]);
  const maxDocCount = Math.max(1, ...docBars.map((b) => b[1]));

  const edgeTotals = [
    {
      label: 'Module Dependencies',
      count: graph?.dependsOn.length ?? 0,
      color: 'bg-blue-500',
      labelClass: 'text-blue-300',
      valueClass: 'text-blue-200',
    },
    {
      label: 'Governing Specs',
      count: graph?.governs.length ?? 0,
      color: 'bg-emerald-500',
      labelClass: 'text-emerald-300',
      valueClass: 'text-emerald-200',
    },
    {
      label: 'Upstream Reference Links',
      count: graph?.mapsFrom.length ?? 0,
      color: 'bg-amber-500',
      labelClass: 'text-amber-300',
      valueClass: 'text-amber-200',
    },
  ];
  const maxEdgeCount = Math.max(1, ...edgeTotals.map((e) => e.count));

  const visibleDocBars = docBars;
  const rsRepo = cbmRepos.find((r) => r.name.includes('Excalidraw-rs')) || cbmRepos[0] || null;
  const upstreamRepo = cbmRepos.find((r) => r.name.includes('upstream')) || null;
  const maxCbmNodes = Math.max(1, ...cbmRepos.map((r) => r.nodes || 0));

  const baseLeftRows = edgeTotals.length + visibleDocBars.length;
  const visibleLabels = rsRepo ? rsRepo.nodeLabels : [];
  const rightActualRows = cbmRepos.length + visibleLabels.length;
  const totalColumnBarRows = Math.max(baseLeftRows, rightActualRows, 6);

  const leftBottomSlots = Math.max(1, totalColumnBarRows - edgeTotals.length);
  const leftPadCount = Math.max(0, leftBottomSlots - visibleDocBars.length);

  const rightTopSlots = Math.max(1, cbmRepos.length);
  const rightBottomSlots = Math.max(1, totalColumnBarRows - rightTopSlots);
  const rightTopPadCount = Math.max(0, rightTopSlots - cbmRepos.length);
  const rightBottomPadCount = Math.max(0, rightBottomSlots - visibleLabels.length);

  const chartEvents = [...events].slice(0, 24).reverse();
  const maxLatency = Math.max(10, ...chartEvents.map((e) => Math.max(1, e.durationMs || 0)));
  const avgLatency = events.length
    ? Math.round(events.reduce((s, e) => s + (e.durationMs || 0), 0) / events.length)
    : 0;
  const peakLatency = events.length ? Math.max(...events.map((e) => e.durationMs || 0)) : 0;

  let readOps = 0;
  let writeOps = 0;
  let decideOps = 0;
  let controlOps = 0;
  for (const ev of events) {
    const op = (ev.op || '').toLowerCase();
    if (ev.server === 'decision-model' || op.includes('decide')) {
      decideOps += 1;
    } else if (
      op.includes('write') ||
      op.includes('sync') ||
      op.includes('index') ||
      op.includes('update') ||
      op.includes('add')
    ) {
      writeOps += 1;
    } else if (
      op.includes('read') ||
      op.includes('search') ||
      op.includes('get') ||
      op.includes('graph') ||
      op.includes('list') ||
      op.includes('orient') ||
      op.includes('trace')
    ) {
      readOps += 1;
    } else {
      controlOps += 1;
    }
  }
  const totalMix = Math.max(1, readOps + writeOps + decideOps + controlOps);

  const coverageRows =
    effectiveActivity?.moduleCoverage && effectiveActivity.moduleCoverage.length > 0
      ? effectiveActivity.moduleCoverage
      : (graph?.crates || []).map((c) => ({
          name: c.name,
          status: c.status,
          governsDocs: (graph?.governs || []).filter((g) => g.crate === c.name).length,
          upstreamRefs: (graph?.mapsFrom || []).filter((m) => m.crate === c.name).length,
          astFiles: 0,
          astNodes: 0,
          astEdges: 0,
        }));
  const maxSpecs = Math.max(1, ...coverageRows.map((m) => m.governsDocs + m.upstreamRefs));
  const maxAst = Math.max(1, ...coverageRows.map((m) => m.astNodes));
  const writtenOrVerified = coverageRows.filter(
    (m) => m.status === 'written' || m.status === 'verified',
  ).length;

  const rm = effectiveActivity?.retrievalMetrics;
  const memTotal = rm?.totalMemoryCalls ?? 0;
  const memOk = rm?.successfulCalls ?? 0;
  const memErr = rm?.failedCalls ?? 0;
  const hitPct = rm?.hitRatePct ?? null;
  const decisionCalls = rm?.decisionCalls ?? 0;
  const decisionAvgMs = rm?.decisionAvgMs ?? null;
  const avgLookupMs = rm?.avgLookupMs ?? null;
  const totalObserved = memTotal + decisionCalls;
  const offloadPct = totalObserved > 0 ? Math.round((decisionCalls / totalObserved) * 100) : 0;

  const allTabs: Array<{
    id: ActivityMetricTabId;
    panelId: string;
    label: string;
    tabLabel: string;
    icon: typeof Database;
    summary: string;
    explanation: string;
  }> = [
    {
      id: 'footprint',
      panelId: 'panel-dual-footprint',
      label: 'Architecture vs. Code Coverage',
      tabLabel: 'Architecture vs. Code',
      icon: Database,
      summary: `${(memoryStats?.crates ?? totalCrates) + (memoryStats?.docs ?? docsList.length)} architecture nodes · ${cbmRepos.reduce((acc, r) => acc + r.nodes, 0).toLocaleString()} code symbols`,
      explanation:
        'Compares high-level architecture memory in the Architecture & Policy Store (dependencies, governing docs, and upstream mappings) on the left against indexed code symbols (files, symbols, and call graphs) on the right.',
    },
    {
      id: 'coverage',
      panelId: 'panel-module-coverage',
      label: 'Per-Module Spec-to-Code Coverage',
      tabLabel: 'Spec-to-Code Coverage',
      icon: Layers,
      summary: `${writtenOrVerified}/${coverageRows.length} code active`,
      explanation:
        "Shows every Rust module's journey from design spec to verified implementation. The emerald bar reflects governing ADRs and upstream JS/TS mappings; the blue bar shows indexed Rust code symbols extracted from implemented files.",
    },
    {
      id: 'latency',
      panelId: 'panel-latency-mix',
      label: 'Service Latency & Operation Mix',
      tabLabel: 'Latency & Op Mix',
      icon: Activity,
      summary: `avg ${avgLatency}ms · peak ${peakLatency}ms`,
      explanation:
        'Displays call execution durations from oldest to newest across the Architecture & Policy Store, Code Structure Indexer, and local Decision Evaluator, paired with the mix of reads, sync writes, local decisions, and discovery handshakes.',
    },
    {
      id: 'retrieval',
      panelId: 'panel-retrieval-offload',
      label: 'Retrieval & Decision Offload',
      tabLabel: 'Retrieval & Offload',
      icon: Cpu,
      summary: hitPct !== null ? `${hitPct}% hit rate` : 'Idle · ready',
      explanation:
        'Tracks memory lookup success reliability, average retrieval speed, and how many lightweight triage checks are handled by the free local Julia-1-ONNX model instead of consuming heavier LLM or graph calls.',
    },
  ];

  const tabs = allTabs.filter((t) => {
    if (scope === 'project') return t.id === 'footprint' || t.id === 'coverage';
    if (scope === 'ops') return t.id === 'latency' || t.id === 'retrieval';
    return true;
  });

  const activeMeta = tabs.find((t) => t.id === metricTab) || tabs[0];
  const activeTabId = activeMeta.id;
  const tabHelpOpen = isHelpOpen('panel-activity-metrics');

  const renderFootprintBody = () => (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-6 flex-1 min-h-0">
      {/* Left Column: Architecture & Policy Store */}
      <div className="flex flex-col gap-2.5 min-h-0 h-full">
        <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300 shrink-0">
          <span>Architecture &amp; Policy Store</span>
          <span className="font-mono text-slate-400 tabular-nums">
            {docsList.length} docs · {graph?.lessons?.length ?? 0} lessons
          </span>
        </div>
        <div
          className="flex-1 min-h-0 grid gap-2"
          style={{
            gridTemplateRows: `repeat(${edgeTotals.length}, minmax(30px, 1fr)) auto repeat(${leftBottomSlots}, minmax(30px, 1fr))`,
          }}
        >
          {edgeTotals.map((edge, edgeIdx) => (
            <div
              key={edge.label}
              className="h-full min-h-[30px] flex flex-col justify-center gap-1"
            >
              <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                <span className={edge.labelClass}>{edge.label}</span>
                <span className={`font-semibold ${edge.valueClass}`}>{edge.count}</span>
              </div>
              <div
                ref={edgeIdx === 0 ? primaryBarTrackRef : undefined}
                className="h-3.5 shrink-0 rounded-md bg-slate-900 overflow-hidden"
              >
                <div
                  className={`h-full rounded-md transition-all ${edge.color}`}
                  style={{
                    width: `${Math.max(4, Math.round((edge.count / maxEdgeCount) * 100))}%`,
                  }}
                />
              </div>
            </div>
          ))}

          <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-[10px] font-mono leading-tight text-emerald-300/80">
            <span>Document Kinds Indexed</span>
            <span className="text-slate-500 tabular-nums">{docBars.length} kinds</span>
          </div>

          {visibleDocBars.map(([kind, count]) => (
            <div key={kind} className="h-full min-h-[30px] flex flex-col justify-center gap-1">
              <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                <span className="text-emerald-300 truncate">{kind}</span>
                <span className="text-emerald-200 font-semibold">{count}</span>
              </div>
              <div className="h-3.5 shrink-0 rounded-md bg-slate-900 overflow-hidden">
                <div
                  className="h-full rounded-md bg-emerald-400/85 transition-all"
                  style={{ width: `${Math.max(6, Math.round((count / maxDocCount) * 100))}%` }}
                />
              </div>
            </div>
          ))}

          {Array.from({ length: leftPadCount }).map((_, idx) => (
            <div key={`left-pad-${idx}`} aria-hidden="true" className="min-h-[30px]" />
          ))}
        </div>
      </div>

      {/* Right Column: Code Structure Index */}
      <div className="flex flex-col gap-2.5 min-h-0 h-full">
        <div className="flex items-center justify-between text-[11px] font-medium text-blue-300 shrink-0">
          <span>Code Structure Index</span>
          <span className="font-mono text-slate-400 tabular-nums">
            {cbmRepos.reduce((acc, r) => acc + r.files, 0).toLocaleString()} files
          </span>
        </div>
        {cbmRepos.length > 0 ? (
          <div
            className="flex-1 min-h-0 grid gap-2"
            style={{
              gridTemplateRows: `repeat(${rightTopSlots}, minmax(30px, 1fr)) auto repeat(${rightBottomSlots}, minmax(30px, 1fr))`,
            }}
          >
            {cbmRepos.map((repo) => (
              <div
                key={repo.name}
                className="h-full min-h-[30px] flex flex-col justify-center gap-1"
              >
                <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                  <span className="text-slate-200 truncate">{repo.name}</span>
                  <span className="text-slate-400 shrink-0">
                    {repo.nodes.toLocaleString()} symbols · {repo.edges.toLocaleString()} links
                  </span>
                </div>
                <div className="h-3.5 shrink-0 rounded-md bg-slate-900 overflow-hidden">
                  <div
                    className={`h-full rounded-md transition-all ${
                      repo.name.includes('Excalidraw-rs') ? 'bg-blue-500' : 'bg-cyan-500/75'
                    }`}
                    style={{
                      width: `${Math.max(6, Math.round((repo.nodes / maxCbmNodes) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {Array.from({ length: rightTopPadCount }).map((_, idx) => (
              <div key={`rtop-pad-${idx}`} aria-hidden="true" className="min-h-[30px]" />
            ))}

            <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-[10px] font-mono leading-tight text-slate-400">
              <span>Excalidraw-rs Symbols</span>
              <span className="tabular-nums text-slate-500">
                {rsRepo ? `${rsRepo.vectors} indexed vectors` : 'Indexing...'}
                {upstreamRepo ? ` · ${(upstreamRepo.vectors || 0).toLocaleString()} ref` : ''}
              </span>
            </div>

            {visibleLabels.map((nl) => (
              <div
                key={nl.label}
                className="h-full min-h-[30px] flex flex-col justify-center gap-1"
              >
                <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                  <span className="text-blue-300 truncate">{nl.label}</span>
                  <span className="text-blue-200 font-semibold">{nl.count}</span>
                </div>
                <div className="h-3.5 shrink-0 rounded-md bg-slate-900 overflow-hidden">
                  <div
                    className="h-full rounded-md bg-blue-400/85 transition-all"
                    style={{
                      width: `${Math.max(
                        6,
                        Math.round(
                          (nl.count / Math.max(1, rsRepo?.nodeLabels[0]?.count ?? 1)) * 100,
                        ),
                      )}%`,
                    }}
                  />
                </div>
              </div>
            ))}
            {Array.from({ length: rightBottomPadCount }).map((_, idx) => (
              <div key={`rbot-pad-${idx}`} aria-hidden="true" className="min-h-[30px]" />
            ))}
          </div>
        ) : (
          <div className="flex-1 min-h-[200px] flex items-center justify-center rounded border border-slate-800/70 bg-slate-900/30 p-4 text-[11px] text-slate-500">
            Indexing workspace code symbols &amp; call edges...
          </div>
        )}
      </div>
    </div>
  );

  const renderCoverageBody = (columnsClass: string) => (
    <div className="flex-1 min-h-0 flex flex-col justify-between gap-3">
      <div className={columnsClass}>
        {coverageRows.map((mod) => {
          const specTotal = mod.governsDocs + mod.upstreamRefs;
          const specPct = Math.max(
            specTotal > 0 ? 10 : 0,
            Math.round((specTotal / maxSpecs) * 100),
          );
          const astPct =
            mod.astNodes > 0 ? Math.max(8, Math.round((mod.astNodes / maxAst) * 100)) : 0;
          const dotColor =
            mod.status === 'verified'
              ? 'bg-emerald-400'
              : mod.status === 'written'
                ? 'bg-amber-400'
                : 'bg-slate-600';
          return (
            <div key={mod.name} className="space-y-1 text-[10px] font-mono">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-slate-200 truncate">
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                  <span>{mod.name}</span>
                </span>
                <span className="text-slate-400 tabular-nums shrink-0">
                  {mod.governsDocs} ADR · {mod.upstreamRefs} ref · {mod.astFiles} files/
                  {mod.astNodes} symbols
                </span>
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                <div
                  className="rounded-md bg-slate-900 overflow-hidden"
                  style={{ height: `${barThicknessPx}px` }}
                  title={`Spec & Upstream Blueprints: ${mod.governsDocs} governing docs, ${mod.upstreamRefs} upstream refs`}
                >
                  <div
                    className="h-full rounded-md bg-emerald-500/80 transition-all"
                    style={{ width: `${specPct}%` }}
                  />
                </div>
                <div
                  className="rounded-md bg-slate-900 overflow-hidden"
                  style={{ height: `${barThicknessPx}px` }}
                  title={`Indexed Rust Code: ${mod.astFiles} files, ${mod.astNodes} symbols, ${mod.astEdges} links`}
                >
                  <div
                    className="h-full rounded-md bg-blue-400/85 transition-all"
                    style={{ width: `${astPct}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between text-[10px] font-mono pt-2 border-t border-slate-800/70 shrink-0">
        <span className="inline-flex items-center gap-1.5 text-emerald-300">
          <span className="w-2 h-2 rounded-sm bg-emerald-500/80" />
          Left bar: ADRs &amp; Upstream Specs
        </span>
        <span className="inline-flex items-center gap-1.5 text-blue-300">
          <span className="w-2 h-2 rounded-sm bg-blue-400/85" />
          Right bar: Indexed Rust Symbols
        </span>
      </div>
    </div>
  );

  const renderLatencyBody = () => (
    <div className="flex-1 min-h-0 flex flex-col gap-4">
      <div className="flex-1 min-h-[168px] rounded border border-slate-800/80 bg-slate-900/40 p-3 flex flex-col justify-between gap-2.5">
        {chartEvents.length > 0 ? (
          <div
            className="flex-1 min-h-[120px] relative flex items-end gap-1.5 px-1 pt-2 border-b border-slate-700/80"
            role="img"
            aria-label="Recent background service operation latency chart"
          >
            <div className="pointer-events-none absolute inset-x-0 top-1/4 border-t border-dashed border-slate-800" />
            <div className="pointer-events-none absolute inset-x-0 top-2/4 border-t border-dashed border-slate-800" />
            <div className="pointer-events-none absolute inset-x-0 top-3/4 border-t border-dashed border-slate-800" />
            {chartEvents.map((ev) => {
              const normalized = Math.max(0.08, (ev.durationMs || 1) / maxLatency);
              const pct = Math.max(8, Math.round(normalized * 100));
              const barColorClass =
                ev.status === 'error'
                  ? 'bg-rose-400'
                  : ev.server === 'architecture-graph' || ev.server === 'ladybug-memory'
                    ? 'bg-emerald-400'
                    : ev.server === 'codebase-memory'
                      ? 'bg-blue-400'
                      : 'bg-purple-400';
              return (
                <div
                  key={ev.id}
                  className="relative z-10 flex-1 h-full flex items-end justify-center"
                  title={`${getServerDisplayName(ev.server)} · ${ev.op} (${ev.target}): ${ev.durationMs}ms`}
                >
                  <div
                    className={`w-full rounded-t transition-all opacity-90 hover:opacity-100 ${barColorClass}`}
                    style={{ height: `${pct}%`, maxWidth: `${barThicknessPx}px` }}
                  />
                </div>
              );
            })}
          </div>
        ) : (
          <div className="flex-1 min-h-[120px] flex items-center justify-center text-[11px] text-slate-500">
            Awaiting live service telemetry samples...
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono shrink-0">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 text-emerald-300">
              <span className="w-2 h-2 rounded-sm bg-emerald-400" />
              Architecture Store
            </span>
            <span className="inline-flex items-center gap-1 text-blue-300">
              <span className="w-2 h-2 rounded-sm bg-blue-400" />
              Code Structure
            </span>
            <span className="inline-flex items-center gap-1 text-purple-300">
              <span className="w-2 h-2 rounded-sm bg-purple-400" />
              Decision Model
            </span>
          </div>
          <span className="text-slate-500 tabular-nums">Oldest -&gt; Newest</span>
        </div>
      </div>

      <div className="space-y-2 shrink-0">
        <div className="flex items-center justify-between text-[11px] text-slate-300">
          <span>Operation Intent Share</span>
          <span className="font-mono text-slate-400 tabular-nums">
            {events.length} observed calls
          </span>
        </div>
        <div
          className="w-full rounded-md bg-slate-900 overflow-hidden flex"
          style={{ height: `${barThicknessPx}px` }}
        >
          {readOps > 0 && (
            <div
              className="bg-blue-500 h-full"
              style={{ width: `${(readOps / totalMix) * 100}%` }}
              title={`Reads & Graph Queries: ${readOps}`}
            />
          )}
          {writeOps > 0 && (
            <div
              className="bg-emerald-500 h-full"
              style={{ width: `${(writeOps / totalMix) * 100}%` }}
              title={`Writes & Re-indexing: ${writeOps}`}
            />
          )}
          {decideOps > 0 && (
            <div
              className="bg-purple-500 h-full"
              style={{ width: `${(decideOps / totalMix) * 100}%` }}
              title={`Local Triage Decisions: ${decideOps}`}
            />
          )}
          {controlOps > 0 && (
            <div
              className="bg-amber-500 h-full"
              style={{ width: `${(controlOps / totalMix) * 100}%` }}
              title={`Handshake & Discovery: ${controlOps}`}
            />
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] font-mono tabular-nums">
          <div className="inline-flex items-center gap-1.5 text-blue-300">
            <span className="w-2 h-2 rounded-sm bg-blue-500 shrink-0" />
            <span>Reads/Graph:</span>
            <span className="font-semibold text-blue-200">{readOps}</span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-emerald-300">
            <span className="w-2 h-2 rounded-sm bg-emerald-500 shrink-0" />
            <span>Writes/Sync:</span>
            <span className="font-semibold text-emerald-200">{writeOps}</span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-purple-300">
            <span className="w-2 h-2 rounded-sm bg-purple-500 shrink-0" />
            <span>Decisions:</span>
            <span className="font-semibold text-purple-200">{decideOps}</span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-amber-300">
            <span className="w-2 h-2 rounded-sm bg-amber-500 shrink-0" />
            <span>Discovery:</span>
            <span className="font-semibold text-amber-200">{controlOps}</span>
          </div>
        </div>
      </div>
    </div>
  );

  const renderRetrievalBody = (stackedBars: boolean) => (
    <div className="flex-1 min-h-0 flex flex-col justify-between gap-4">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
        <div className="p-2.5 rounded border border-slate-800/80 bg-slate-900/50 space-y-1">
          <div className="text-[10px] text-slate-400">Memory Hit Rate</div>
          <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
            {hitPct !== null ? `${hitPct}%` : '—'}
          </div>
          <div className="text-[10px] font-mono text-slate-500 tabular-nums">
            <span className="text-emerald-300 font-semibold">{memOk} ok</span>
            {' · '}
            <span className="text-rose-300 font-semibold">{memErr} err</span>
          </div>
        </div>
        <div className="p-2.5 rounded border border-slate-800/80 bg-slate-900/50 space-y-1">
          <div className="text-[10px] text-slate-400">Avg Lookup Speed</div>
          <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
            {avgLookupMs !== null ? `${avgLookupMs}ms` : '—'}
          </div>
          <div className="text-[10px] font-mono text-slate-500 tabular-nums">
            {memTotal} calls sampled
          </div>
        </div>
        <div className="p-2.5 rounded border border-slate-800/80 bg-slate-900/50 space-y-1">
          <div className="text-[10px] text-slate-400">Local Triage Offload</div>
          <div className="font-mono text-sm font-semibold text-purple-300 tabular-nums">
            {decisionCalls} ops ({offloadPct}%)
          </div>
          <div className="text-[10px] font-mono text-slate-500 tabular-nums">
            {decisionAvgMs !== null
              ? `${decisionAvgMs}ms CPU ONNX`
              : decision?.warmMs
                ? `warmed ${decision.warmMs}ms`
                : 'Julia-1-ONNX ready'}
          </div>
        </div>
      </div>

      <div className={stackedBars ? 'space-y-3' : 'grid grid-cols-1 md:grid-cols-2 gap-4'}>
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span>
              <span className="text-emerald-300">Retrieval Success</span>
              <span className="text-slate-500"> vs </span>
              <span className="text-rose-300">Fallback Errors</span>
            </span>
            <span className="text-slate-400">{memTotal} total lookups</span>
          </div>
          <div
            className="rounded-md bg-slate-900 overflow-hidden flex"
            style={{ height: `${barThicknessPx}px` }}
          >
            {memOk > 0 && (
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${(memOk / Math.max(1, memTotal)) * 100}%` }}
              />
            )}
            {memErr > 0 && (
              <div
                className="h-full bg-rose-500"
                style={{ width: `${(memErr / Math.max(1, memTotal)) * 100}%` }}
              />
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-emerald-300">
              <span className="w-2 h-2 rounded-sm bg-emerald-500 shrink-0" />
              <span>Success:</span>
              <span className="font-semibold text-emerald-200">{memOk}</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-rose-300">
              <span className="w-2 h-2 rounded-sm bg-rose-500 shrink-0" />
              <span>Errors:</span>
              <span className="font-semibold text-rose-200">{memErr}</span>
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span>
              <span className="text-purple-300">Local System-1 Triage</span>
              <span className="text-slate-500"> vs </span>
              <span className="text-blue-300">Heavy Memory Queries</span>
            </span>
            <span className="text-purple-300 font-semibold">{offloadPct}% offloaded</span>
          </div>
          <div
            className="rounded-md bg-slate-900 overflow-hidden flex"
            style={{ height: `${barThicknessPx}px` }}
          >
            {decisionCalls > 0 && (
              <div className="h-full bg-purple-400" style={{ width: `${offloadPct}%` }} />
            )}
            {memTotal > 0 && (
              <div className="h-full bg-blue-500" style={{ width: `${100 - offloadPct}%` }} />
            )}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-purple-300">
              <span className="w-2 h-2 rounded-sm bg-purple-400 shrink-0" />
              <span>Local Triage:</span>
              <span className="font-semibold text-purple-200">
                {decisionCalls} ({offloadPct}%)
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-blue-300">
              <span className="w-2 h-2 rounded-sm bg-blue-500 shrink-0" />
              <span>Memory Queries:</span>
              <span className="font-semibold text-blue-200">
                {memTotal} ({totalObserved > 0 ? 100 - offloadPct : 0}%)
              </span>
            </span>
          </div>
        </div>
      </div>

      <div className="pt-2 border-t border-slate-800/70 flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
        <span>
          Persisted Git Docs: <span className="text-slate-200">{docsList.length}</span> · Rules:{' '}
          <span className="text-slate-200">{graph?.lessons?.length ?? 0}</span>
        </span>
        <span>
          Indexed Codebases: <span className="text-slate-200">{cbmRepos.length}</span>
        </span>
      </div>
    </div>
  );

  const renderLayoutToggle = (stacked: boolean) => (
    <div
      role="group"
      aria-label="Telemetry layout mode"
      className={
        stacked
          ? 'flex flex-col items-stretch gap-0.5 rounded-md border border-slate-800 bg-slate-950/70 p-0.5 shrink-0'
          : 'inline-flex items-center rounded-md border border-slate-800 bg-slate-950/70 p-0.5 shrink-0'
      }
    >
      <button
        type="button"
        onClick={() => {
          if (gridMode) onToggleGridMode();
        }}
        aria-pressed={!gridMode}
        title="Show one tabbed telemetry panel at a time"
        className={`inline-flex items-center justify-start gap-1.5 px-2 ${
          stacked ? 'py-0.5' : 'py-1'
        } rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
          !gridMode
            ? 'bg-slate-800 text-[#e5e9f0]'
            : 'text-slate-400 hover:text-slate-200'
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
        title="Display telemetry panels in a multi-column grid"
        className={`inline-flex items-center justify-start gap-1.5 px-2 ${
          stacked ? 'py-0.5' : 'py-1'
        } rounded text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
          gridMode
            ? 'bg-slate-800 text-[#e5e9f0]'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        <LayoutGrid className="w-3 h-3 shrink-0" />
        <span>Grid</span>
      </button>
    </div>
  );

  if (gridMode) {
    return (
      <section aria-label={scope === 'project' ? 'Architecture & Code Coverage' : scope === 'ops' ? 'Telemetry' : 'Telemetry Overview'} className="space-y-4">
        <div className="flex items-center justify-between gap-3 px-0.5">
          <h3 className="text-sm font-semibold text-[#e5e9f0] truncate min-w-0">
            {scope === 'project' ? 'Architecture & Code Coverage' : scope === 'ops' ? 'Telemetry' : 'Telemetry Overview'}
          </h3>
          {renderLayoutToggle(false)}
        </div>

        {(scope === 'all' || scope === 'project') && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <CollapsibleSectionCard
              id={allTabs[0].panelId}
              title={allTabs[0].label}
              explanation={allTabs[0].explanation}
              collapsed={isPanelCollapsed(allTabs[0].panelId)}
              helpOpen={isHelpOpen(allTabs[0].panelId)}
              onToggleCollapse={() => togglePanelCollapsed(allTabs[0].panelId)}
              onToggleHelp={() => togglePanelHelp(allTabs[0].panelId)}
              fillHeight
              rightMeta={
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {allTabs[0].summary}
                </span>
              }
            >
              <div className="p-4 flex-1 min-h-0 flex flex-col">{renderFootprintBody()}</div>
            </CollapsibleSectionCard>

            <CollapsibleSectionCard
              id={allTabs[1].panelId}
              title={allTabs[1].label}
              explanation={allTabs[1].explanation}
              collapsed={isPanelCollapsed(allTabs[1].panelId)}
              helpOpen={isHelpOpen(allTabs[1].panelId)}
              onToggleCollapse={() => togglePanelCollapsed(allTabs[1].panelId)}
              onToggleHelp={() => togglePanelHelp(allTabs[1].panelId)}
              fillHeight
              rightMeta={
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {allTabs[1].summary}
                </span>
              }
            >
              <div className="p-4 flex-1 min-h-0 flex flex-col">
                {renderCoverageBody('space-y-2')}
              </div>
            </CollapsibleSectionCard>
          </div>
        )}

        {(scope === 'all' || scope === 'ops') && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            <CollapsibleSectionCard
              id={allTabs[2].panelId}
              title={allTabs[2].label}
              explanation={allTabs[2].explanation}
              collapsed={isPanelCollapsed(allTabs[2].panelId)}
              helpOpen={isHelpOpen(allTabs[2].panelId)}
              onToggleCollapse={() => togglePanelCollapsed(allTabs[2].panelId)}
              onToggleHelp={() => togglePanelHelp(allTabs[2].panelId)}
              fillHeight
              rightMeta={
                <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                  <span>avg {avgLatency}ms</span>
                  <span className="text-slate-600"> · </span>
                  <span>peak {peakLatency}ms</span>
                </div>
              }
            >
              <div className="p-4 flex-1 min-h-0 flex flex-col">{renderLatencyBody()}</div>
            </CollapsibleSectionCard>

            <CollapsibleSectionCard
              id={allTabs[3].panelId}
              title={allTabs[3].label}
              explanation={allTabs[3].explanation}
              collapsed={isPanelCollapsed(allTabs[3].panelId)}
              helpOpen={isHelpOpen(allTabs[3].panelId)}
              onToggleCollapse={() => togglePanelCollapsed(allTabs[3].panelId)}
              onToggleHelp={() => togglePanelHelp(allTabs[3].panelId)}
              fillHeight
              rightMeta={
                <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                  {allTabs[3].summary}
                </span>
              }
            >
              <div className="p-4 flex-1 min-h-0 flex flex-col">{renderRetrievalBody(true)}</div>
            </CollapsibleSectionCard>
          </div>
        )}
      </section>
    );
  }

  return (
    <section
      aria-label="MCP Memory & Telemetry Insights"
      className="rounded-lg border border-slate-800 bg-slate-950/50 overflow-hidden"
    >
      {/* Unified 4-Tab Bar */}
      <div className="px-4 py-1.5 border-b border-slate-800 bg-slate-900/35 flex items-center justify-between gap-3 flex-nowrap">
        <div className="flex-1 min-w-0 flex items-center justify-between gap-2.5">
          <div
            role="tablist"
            aria-label="Memory telemetry views"
            className="flex-1 min-w-0 flex items-center gap-1 overflow-hidden"
          >
            {tabs.map((item, idx) => {
              const Icon = item.icon;
              const active = metricTab === item.id;
              return (
                <button
                  key={item.id}
                  id={`activity-metric-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`activity-metric-panel-${item.id}`}
                  title={item.label}
                  onClick={() => selectTab(item.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight') {
                      e.preventDefault();
                      selectTab(tabs[(idx + 1) % tabs.length].id);
                    } else if (e.key === 'ArrowLeft') {
                      e.preventDefault();
                      selectTab(tabs[(idx - 1 + tabs.length) % tabs.length].id);
                    }
                  }}
                  className={`min-w-0 shrink overflow-hidden inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-blue-500 text-[#e5e9f0]'
                      : 'border-transparent text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate min-w-0">{item.tabLabel}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <span
              className={`text-[11px] font-mono tabular-nums whitespace-nowrap max-[620px]:max-w-[140px] max-[620px]:truncate ${
                metricTab === 'retrieval' ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {activeMeta.summary}
            </span>
            <button
              type="button"
              onClick={() => togglePanelHelp('panel-activity-metrics')}
              aria-expanded={tabHelpOpen}
              aria-controls="activity-metric-help"
              aria-label={
                tabHelpOpen
                  ? `Hide description for ${activeMeta.label}`
                  : `Show description for ${activeMeta.label}`
              }
              title={tabHelpOpen ? 'Hide description' : 'About this chart'}
              className="inline-flex items-center justify-center w-5 h-5 rounded border border-transparent hover:border-slate-700 hover:bg-slate-800/80 text-slate-400 hover:text-blue-300 transition-colors shrink-0 cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  tabHelpOpen ? 'rotate-180 text-blue-300' : ''
                }`}
              />
            </button>
          </div>
        </div>

        <div className="pl-3 border-l border-slate-800/80 flex items-center justify-end shrink-0">
          {renderLayoutToggle(true)}
        </div>
      </div>

      {tabHelpOpen && (
        <div
          id="activity-metric-help"
          role="region"
          aria-label={`${activeMeta.label} description`}
          className="px-4 py-2.5 bg-slate-900/55 border-b border-slate-800 text-xs leading-relaxed text-slate-300"
        >
          {activeMeta.explanation}
        </div>
      )}

      {/* Active Tab Panel */}
      <div
        id={`activity-metric-panel-${activeTabId}`}
        role="tabpanel"
        aria-labelledby={`activity-metric-tab-${activeTabId}`}
        className="p-4"
      >
        {activeTabId === 'footprint' && renderFootprintBody()}
        {activeTabId === 'coverage' &&
          renderCoverageBody('grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-2.5')}
        {activeTabId === 'latency' && renderLatencyBody()}
        {activeTabId === 'retrieval' && renderRetrievalBody(false)}
      </div>
    </section>
  );
}
