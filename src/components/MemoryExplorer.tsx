import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  FileText,
  GitBranch,
  Layers,
  PanelRightClose,
  PanelRightOpen,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  DecisionModelState,
  McpServerActivity,
  MemoryActivityPayload,
  MemoryCrateNode,
  MemoryGraphPayload,
  MemoryHealth,
} from '../types';

export type ExplorerTab = 'graph' | 'docs' | 'lessons' | 'activity';

interface MemoryExplorerProps {
  open: boolean;
  initialTab: ExplorerTab;
  onClose: () => void;
  onOpenDocument: (docPath: string) => void;
  activity: MemoryActivityPayload | null;
  decision?: DecisionModelState | null;
  ladybugStats?: MemoryHealth['ladybug'] | null;
  sessionToken?: string | null;
}

const LAYER_ORDER: Array<{ key: string; label: string; subtitle: string; y: number }> = [
  { key: 'pure', label: 'Layer 0 · Pure Rust Core', subtitle: 'Zero browser dependency', y: 42 },
  { key: 'core', label: 'Layer 1 · Interaction Engine', subtitle: 'Tool & canvas state machine', y: 152 },
  { key: 'collab', label: 'Layer 2 · P2P Sync & Memory', subtitle: 'CRDT, Willow25 & LadybugDB', y: 262 },
  { key: 'web', label: 'Layer 3 · Browser App & IO', subtitle: 'WASM renderer, export & UI', y: 372 },
  { key: 'native', label: 'Native Pinner Daemon', subtitle: 'Desktop/server archive node', y: 482 },
];

function formatRelativeTime(iso: string): string {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  return `${Math.floor(hr / 24)}d ago`;
}

function formatRepoLabel(projectSlug: string): string {
  if (projectSlug.includes('Excalidraw-rs')) return 'Excalidraw-rs';
  if (projectSlug.includes('excalidraw-upstream')) return 'excalidraw-upstream';
  return projectSlug;
}

function getServerMeta(
  srv: McpServerActivity,
  graph: MemoryGraphPayload | null,
  ladybugStats?: MemoryHealth['ladybug'] | null,
  decision?: DecisionModelState | null,
): {
  role: string;
  transport: string;
  scopeLabel: string;
  scopeValue: string;
} {
  if (srv.name === 'ladybug-memory') {
    const crates = ladybugStats?.crates ?? graph?.crates?.length ?? 10;
    const docs = ladybugStats?.docs ?? graph?.docs?.length ?? 0;
    const upstream = ladybugStats?.upstream_packages ?? graph?.mapsFrom?.length ?? 6;
    const lessons = ladybugStats?.lessons ?? graph?.lessons?.length ?? 0;
    const unloadNote =
      ladybugStats?.idleUnloadSec && ladybugStats.idleUnloadSec > 0
        ? ` · auto-unload ${Math.round(ladybugStats.idleUnloadSec / 60)}m`
        : '';
    const rawVol = ladybugStats?.volumeKey || '';
    const volNote = rawVol
      ? `${rawVol.startsWith('overlay:') ? 'Personal workspace' : 'Shared workspace'} · `
      : '';
    return {
      role: 'Embedded property-graph and BM25 operational memory storing Rust crate dependencies, governing ADRs, session notes, and runtime guardrails.',
      transport: 'Streamable HTTP (/mcp) & SSE (/sse) on 127.0.0.1:3177',
      scopeLabel: 'Indexed Knowledge Graph',
      scopeValue: `${volNote}${crates} crates · ${docs} docs · ${upstream} upstream refs · ${lessons} guardrails${unloadNote}`,
    };
  }
  if (srv.name === 'codebase-memory') {
    const repos = (srv.indexedRepos || []).map(formatRepoLabel);
    return {
      role: 'Structural AST, symbol-caller, and Markdown heading indexer giving coding sessions fast code navigation across Excalidraw-rs and upstream Excalidraw.',
      transport: 'Local stdio MCP binary (codebase-memory-mcp)',
      scopeLabel: 'Watched Repositories',
      scopeValue: repos.length > 0 ? repos.join(', ') : 'Awaiting initial index',
    };
  }
  return {
    role: 'Local System-1 non-generative decision classifier routing lightweight classification, triage, and workflow gate checks without calling paid cloud LLMs.',
    transport: 'Streamable HTTP (/mcp), SSE (/sse) & REST (/decide) on 127.0.0.1:3178',
    scopeLabel: 'ONNX Runtime Profile',
    scopeValue: `${decision?.upstream || 'SupersonicLabs/Julia-1-ONNX'} · ${decision?.params || '144.3M'} · ${decision?.backend || 'onnxruntime-cpu'}${
      decision?.warmMs ? ` (warmed in ${decision.warmMs}ms)` : ''
    }`,
  };
}

function LiveStatusLight({
  pulsing,
  healthy,
  warning,
  label,
}: {
  pulsing: boolean;
  healthy: boolean;
  warning?: boolean;
  label: string;
}) {
  const baseColor = warning
    ? 'bg-amber-400'
    : healthy
      ? 'bg-emerald-400'
      : 'bg-rose-400';
  return (
    <span
      role="status"
      aria-label={label}
      title={label}
      className="relative inline-flex items-center justify-center w-2.5 h-2.5 shrink-0"
    >
      {pulsing && (
        <span
          className={`animate-ping absolute inline-flex h-full w-full rounded-full ${baseColor} opacity-80`}
        />
      )}
      <span className={`relative inline-flex rounded-full w-2 h-2 ${baseColor}`} />
    </span>
  );
}

export function MemoryExplorer({
  open,
  initialTab,
  onClose,
  onOpenDocument,
  activity,
  decision,
  ladybugStats,
  sessionToken,
}: MemoryExplorerProps) {
  const [tab, setTab] = useState<ExplorerTab>(initialTab);
  const [graph, setGraph] = useState<MemoryGraphPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedCrateName, setSelectedCrateName] = useState<string>('excalidraw-app');
  const [docSearch, setDocSearch] = useState('');
  const [docKindFilter, setDocKindFilter] = useState<string>('all');
  const [polledActivity, setPolledActivity] = useState<MemoryActivityPayload | null>(activity);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [pulseUntilByServer, setPulseUntilByServer] = useState<Record<string, number>>({});
  const lastSeenEventByServerRef = useRef<Record<string, string>>({});
  const activityFetchInFlightRef = useRef(false);
  const [serversExpanded, setServersExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('mc.explorer.serversExpanded') !== '0';
    } catch {
      return true;
    }
  });
  const [recentOpsExpanded, setRecentOpsExpanded] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('mc.explorer.recentOpsExpanded') !== '0';
    } catch {
      return true;
    }
  });
  const [inspectorCollapsed, setInspectorCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem('mc.explorer.inspectorCollapsed') === '1';
    } catch {
      return false;
    }
  });
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!activity) return;
    setPolledActivity((prev) => {
      if (!prev) return activity;
      if (prev.checkedAt && activity.checkedAt && activity.checkedAt < prev.checkedAt) {
        return prev;
      }
      if (prev.events.length > 0 && activity.events.length === 0) {
        return {
          ...activity,
          events: prev.events,
          retrievalMetrics: prev.retrievalMetrics ?? activity.retrievalMetrics,
        };
      }
      return activity;
    });
  }, [activity]);

  const effectiveActivity = polledActivity || activity;

  useEffect(() => {
    if (!open) return;
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [open]);

  useEffect(() => {
    if (!open || tab !== 'activity') return;
    let cancelled = false;
    const refreshActivity = () => {
      if (activityFetchInFlightRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      activityFetchInFlightRef.current = true;
      fetch('/api/memory/activity', {
        headers: sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined,
      })
        .then(async (r) => (r.ok ? ((await r.json()) as MemoryActivityPayload) : null))
        .then((data) => {
          if (cancelled || !data) return;
          setPolledActivity((prev) => {
            if (!prev) return data;
            if (prev.events.length > 0 && data.events.length === 0) {
              return {
                ...data,
                events: prev.events,
                retrievalMetrics: prev.retrievalMetrics ?? data.retrievalMetrics,
              };
            }
            return data;
          });
        })
        .catch(() => undefined)
        .finally(() => {
          activityFetchInFlightRef.current = false;
        });
    };
    const isSeedFresh =
      activity?.checkedAt ? Date.now() - Date.parse(activity.checkedAt) < 5_000 : false;
    if (!isSeedFresh) {
      refreshActivity();
    }
    const timer = window.setInterval(refreshActivity, 10_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, tab, sessionToken]);

  useEffect(() => {
    const servers = effectiveActivity?.servers || [];
    if (!servers.length) return;
    const now = Date.now();
    const nextPulses: Record<string, number> = {};
    let changed = false;
    for (const srv of servers) {
      const latestId = srv.lastEvent?.id;
      const prevId = lastSeenEventByServerRef.current[srv.name];
      if (latestId && prevId && latestId !== prevId) {
        nextPulses[srv.name] = now + 4500;
        changed = true;
      }
      if (latestId) {
        lastSeenEventByServerRef.current[srv.name] = latestId;
      }
    }
    if (changed) {
      setPulseUntilByServer((prev) => ({ ...prev, ...nextPulses }));
    }
  }, [effectiveActivity]);

  const toggleServersSection = () => {
    setServersExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('mc.explorer.serversExpanded', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleRecentOpsSection = () => {
    setRecentOpsExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('mc.explorer.recentOpsExpanded', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleServerRow = (name: string) => {
    setExpandedServers((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleInspectorCollapsed = () => {
    setInspectorCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('mc.explorer.inspectorCollapsed', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    fetch('/api/memory/graph', {
      headers: sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined,
    })
      .then(async (r) => (await r.json()) as MemoryGraphPayload)
      .then((data) => {
        if (!cancelled) {
          setGraph(data);
          if (data.crates?.length && !data.crates.some((c) => c.name === selectedCrateName)) {
            setSelectedCrateName(data.crates[0].name);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setGraph(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, selectedCrateName, sessionToken]);

  const layout = useMemo(() => {
    const crates = graph?.crates || [];
    const positions = new Map<string, { x: number; y: number; crate: MemoryCrateNode }>();
    const svgWidth = 785;
    const nodeW = 180;
    const nodeH = 54;

    for (const layerMeta of LAYER_ORDER) {
      const members = crates.filter((c) => c.layer === layerMeta.key);
      const count = members.length;
      if (count === 0) continue;
      const gap = 18;
      const totalW = count * nodeW + (count - 1) * gap;
      const startX = Math.max(182, (svgWidth - 178 - totalW) / 2 + 174);
      members.forEach((crate, idx) => {
        positions.set(crate.name, {
          x: startX + idx * (nodeW + gap),
          y: layerMeta.y,
          crate,
        });
      });
    }
    return { positions, svgWidth, svgHeight: 560, nodeW, nodeH };
  }, [graph]);

  const selectedCrate = useMemo(
    () => graph?.crates.find((c) => c.name === selectedCrateName) || null,
    [graph, selectedCrateName],
  );

  const selectedDetails = useMemo(() => {
    if (!graph || !selectedCrate) {
      return { deps: [], dependents: [], upstream: [], docs: [] };
    }
    const deps = graph.dependsOn.filter((e) => e.from === selectedCrate.name).map((e) => e.to);
    const dependents = graph.dependsOn.filter((e) => e.to === selectedCrate.name).map((e) => e.from);
    const upstream = graph.mapsFrom.filter((m) => m.crate === selectedCrate.name);
    const docs = graph.governs.filter((g) => g.crate === selectedCrate.name);
    return { deps, dependents, upstream, docs };
  }, [graph, selectedCrate]);

  const docKinds = useMemo(() => {
    const kinds = new Set<string>();
    for (const d of graph?.docs || []) kinds.add(d.kind);
    return ['all', ...Array.from(kinds).sort()];
  }, [graph]);

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    return (graph?.docs || []).filter((d) => {
      if (docKindFilter !== 'all' && d.kind !== docKindFilter) return false;
      if (!q) return true;
      return (
        d.title.toLowerCase().includes(q) ||
        d.path.toLowerCase().includes(q) ||
        d.excerpt.toLowerCase().includes(q)
      );
    });
  }, [graph, docSearch, docKindFilter]);

  if (!open) return null;

  const crates = graph?.crates || [];
  const verifiedCount = crates.filter((c) => c.status === 'verified').length;
  const writtenCount = crates.filter((c) => c.status === 'written').length;
  const plannedCount = crates.filter((c) => !c.status || c.status === 'planned').length;
  const totalCrates = crates.length;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3"
      role="dialog"
      aria-modal="true"
      aria-label="Project Memory Explorer"
    >
      <div className="w-full h-full rounded-xl border border-slate-800 bg-slate-900 flex flex-col overflow-hidden shadow-2xl">
        {/* Modal Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-4 bg-slate-950/70">
          <div>
            <h2 className="text-base font-semibold text-[#e5e9f0]">
              Project Memory & Architecture Explorer
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
              {totalCrates} planned Rust architecture modules ({verifiedCount} verified passing ·{' '}
              {writtenCount} code written · {plannedCount} planned) · {graph?.docs?.length ?? 0}{' '}
              indexed documents · {graph?.lessons?.length ?? 0} operational guardrails
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Memory Explorer"
            className="p-1.5 rounded-md border border-slate-800 text-slate-400 hover:text-[#e5e9f0] hover:bg-slate-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation Tabs */}
        {(() => {
          const servers = effectiveActivity?.servers || [];
          const anyActive = servers.some((s) => Boolean(s.activeOp));
          const anyRecent = servers.some(
            (s) =>
              (pulseUntilByServer[s.name] || 0) > nowMs ||
              (s.lastEvent?.ts ? nowMs - Date.parse(s.lastEvent.ts) < 6000 : false),
          );
          const anyWarning = servers.some((s) => s.status !== 'connected');
          const allHealthy = servers.length > 0 && servers.every((s) => s.status === 'connected');
          const activityPulsing = anyActive || anyRecent;
          return (
            <div className="px-5 pt-2.5 border-b border-slate-800 bg-slate-950/40 flex items-center gap-1 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'graph', label: `Architecture Map (${totalCrates})`, icon: Layers },
                  { id: 'docs', label: `Indexed Docs (${graph?.docs?.length ?? 0})`, icon: BookOpen },
                  {
                    id: 'lessons',
                    label: `Lessons & Guardrails (${graph?.lessons?.length ?? 0})`,
                    icon: ShieldAlert,
                  },
                  { id: 'activity', label: 'Live MCP Activity', icon: Activity },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`inline-flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-blue-500 text-[#e5e9f0]'
                        : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    <span>{item.label}</span>
                    {item.id === 'activity' && (
                      <LiveStatusLight
                        pulsing={activityPulsing}
                        healthy={allHealthy}
                        warning={anyWarning}
                        label={
                          activityPulsing
                            ? 'Live MCP activity in progress'
                            : allHealthy
                              ? 'All MCP servers connected'
                              : 'One or more MCP servers starting'
                        }
                      />
                    )}
                  </button>
                );
              })}
            </div>
          );
        })()}

        {/* Body */}
        <div
          className={`flex-1 min-h-0 p-5 ${
            tab === 'graph' ? 'lg:overflow-hidden overflow-y-auto' : 'overflow-y-auto'
          }`}
        >
          {loading && !graph ? (
            <div className="h-80 rounded-lg border border-slate-800 bg-slate-950/40 animate-pulse" />
          ) : null}

          {tab === 'graph' && graph && (
            <div
              className={`grid grid-cols-1 ${
                inspectorCollapsed ? '' : 'lg:grid-cols-3'
              } gap-5 lg:h-full min-h-0`}
            >
              {/* Interactive 5-layer SVG Dependency Map */}
              <div
                className={`${
                  inspectorCollapsed ? 'col-span-1' : 'lg:col-span-2'
                } min-w-0 min-h-[420px] lg:h-full flex flex-col rounded-lg border border-slate-800 bg-slate-950/60 p-3 overflow-hidden`}
              >
                <div className="flex items-center justify-between gap-3 flex-nowrap px-1 pb-1 text-xs text-slate-400">
                  <span className="truncate">
                    Click any module to inspect dependencies, upstream parity &amp; governing specs
                  </span>
                  <div className="flex items-center gap-3 text-[11px] whitespace-nowrap shrink-0">
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-400" />
                      Verified
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-amber-400" />
                      Written
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-slate-500" />
                      Planned
                    </span>
                    {inspectorCollapsed && (
                      <button
                        type="button"
                        onClick={toggleInspectorCollapsed}
                        title="Expand Module Inspector"
                        aria-label="Expand Module Inspector"
                        className="ml-1 inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-slate-800 bg-slate-900/70 text-slate-300 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors"
                      >
                        <PanelRightOpen className="w-3.5 h-3.5" />
                        <span className="font-medium">Module Inspector</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-x-auto lg:overflow-hidden pt-1">
                  <svg
                    viewBox={`0 22 ${layout.svgWidth} ${layout.svgHeight - 22}`}
                    preserveAspectRatio="xMidYMid meet"
                    className="w-full h-full max-h-full sm:min-w-[640px] lg:min-w-0"
                    role="img"
                    aria-label="Excalidraw-rs Module Dependency Graph"
                  >
                  {/* Layer guides */}
                  {LAYER_ORDER.map((layer) => (
                    <g key={layer.key}>
                      <line
                        x1={10}
                        y1={layer.y - 12}
                        x2={layout.svgWidth - 10}
                        y2={layer.y - 12}
                        stroke="#1e293b"
                        strokeDasharray="3 4"
                      />
                      <text
                        x={16}
                        y={layer.y + 18}
                        fill="#e2e8f0"
                        fontSize="11"
                        fontWeight="600"
                      >
                        {layer.label}
                      </text>
                      <text x={16} y={layer.y + 34} fill="#64748b" fontSize="10">
                        {layer.subtitle}
                      </text>
                    </g>
                  ))}

                  {/* Dependency Curves */}
                  {graph.dependsOn.map((edge) => {
                    const fromPos = layout.positions.get(edge.from);
                    const toPos = layout.positions.get(edge.to);
                    if (!fromPos || !toPos) return null;
                    const x1 = fromPos.x + layout.nodeW / 2;
                    const y1 = fromPos.y;
                    const x2 = toPos.x + layout.nodeW / 2;
                    const y2 = toPos.y + layout.nodeH;
                    const midY = (y1 + y2) / 2;
                    const isHighlighted =
                      edge.from === selectedCrateName || edge.to === selectedCrateName;
                    return (
                      <path
                        key={`${edge.from}->${edge.to}`}
                        d={`M ${x1} ${y1} C ${x1} ${midY}, ${x2} ${midY}, ${x2} ${y2}`}
                        fill="none"
                        stroke={isHighlighted ? '#60a5fa' : '#334155'}
                        strokeWidth={isHighlighted ? 2 : 1.15}
                        strokeOpacity={isHighlighted ? 0.95 : 0.45}
                      />
                    );
                  })}

                  {/* Module Nodes */}
                  {Array.from(layout.positions.values()).map(({ x, y, crate }) => {
                    const selected = crate.name === selectedCrateName;
                    const connected =
                      selected ||
                      selectedDetails.deps.includes(crate.name) ||
                      selectedDetails.dependents.includes(crate.name);
                    return (
                      <g
                        key={crate.name}
                        transform={`translate(${x}, ${y})`}
                        onClick={() => setSelectedCrateName(crate.name)}
                        className="cursor-pointer"
                      >
                        <rect
                          width={layout.nodeW}
                          height={layout.nodeH}
                          rx={8}
                          fill={selected ? '#172554' : '#0f172a'}
                          stroke={
                            selected ? '#3b82f6' : connected ? '#475569' : '#1e293b'
                          }
                          strokeWidth={selected ? 1.75 : 1}
                        />
                        <circle
                          cx={14}
                          cy={19}
                          r={3.5}
                          fill={
                            crate.status === 'verified'
                              ? '#34d399'
                              : crate.status === 'written'
                                ? '#fbbf24'
                                : '#64748b'
                          }
                        />
                        <text
                          x={24}
                          y={22}
                          fill={selected ? '#e5e9f0' : '#cbd5e1'}
                          fontSize="11.5"
                          fontFamily="monospace"
                          fontWeight="600"
                        >
                          {crate.name}
                        </text>
                        <text x={14} y={40} fill="#94a3b8" fontSize="10">
                          {crate.status === 'verified'
                            ? 'Verified Passing'
                            : crate.status === 'written'
                              ? 'Code Written'
                              : 'Planned'}{' '}
                          · {crate.browserFree ? 'Pure/Native' : 'Browser/WASM'}
                        </text>
                      </g>
                    );
                  })}
                </svg>
                </div>
              </div>

              {/* Collapsible Selected Module Inspector */}
              {!inspectorCollapsed && (
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden flex flex-col lg:h-full min-h-0">
                  <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 bg-slate-900/40 shrink-0">
                    <span className="text-xs font-semibold text-[#e5e9f0]">Module Inspector</span>
                    <button
                      type="button"
                      onClick={toggleInspectorCollapsed}
                      title="Collapse Module Inspector"
                      aria-label="Collapse Module Inspector"
                      aria-expanded={!inspectorCollapsed}
                      className="p-1.5 rounded-md border border-slate-800 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors shrink-0"
                    >
                      <PanelRightClose className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="p-4 space-y-4 flex-1 min-h-0 overflow-y-auto">
                {selectedCrate ? (
                  <>
                    <div className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="font-mono text-sm font-semibold text-[#e5e9f0]">
                          {selectedCrate.name}
                        </h3>
                        <span
                          className={`text-[11px] font-mono ${
                            selectedCrate.status === 'verified'
                              ? 'text-emerald-400'
                              : selectedCrate.status === 'written'
                                ? 'text-amber-400'
                                : 'text-slate-400'
                          }`}
                        >
                          {selectedCrate.status === 'verified'
                            ? 'Verified Passing'
                            : selectedCrate.status === 'written'
                              ? 'Code Written'
                              : 'Planned'}
                        </span>
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {selectedCrate.responsibility}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">
                        {selectedCrate.path} · layer: {selectedCrate.layer}
                      </p>
                    </div>

                    <div className="space-y-2 pt-3 border-t border-slate-800">
                      <h4 className="text-xs font-semibold text-slate-300">
                        Depends On ({selectedDetails.deps.length})
                      </h4>
                      {selectedDetails.deps.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedDetails.deps.map((dep) => (
                            <button
                              key={dep}
                              type="button"
                              onClick={() => setSelectedCrateName(dep)}
                              className="px-2 py-1 rounded border border-slate-800 bg-slate-900 hover:border-slate-700 text-[11px] font-mono text-blue-300"
                            >
                              {dep}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">Foundation module (no internal deps)</p>
                      )}
                    </div>

                    <div className="space-y-2 pt-3 border-t border-slate-800">
                      <h4 className="text-xs font-semibold text-slate-300">
                        Used By ({selectedDetails.dependents.length})
                      </h4>
                      {selectedDetails.dependents.length ? (
                        <div className="flex flex-wrap gap-1.5">
                          {selectedDetails.dependents.map((rev) => (
                            <button
                              key={rev}
                              type="button"
                              onClick={() => setSelectedCrateName(rev)}
                              className="px-2 py-1 rounded border border-slate-800 bg-slate-900 hover:border-slate-700 text-[11px] font-mono text-slate-300"
                            >
                              {rev}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">Top-level deliverable</p>
                      )}
                    </div>

                    {selectedDetails.upstream.length > 0 && (
                      <div className="space-y-1.5 pt-3 border-t border-slate-800">
                        <h4 className="text-xs font-semibold text-slate-300">
                          Reference Design Origin (Upstream)
                        </h4>
                        {selectedDetails.upstream.map((u) => (
                          <div
                            key={u.upstream}
                            className="p-2.5 rounded border border-slate-800 bg-slate-900/60 text-xs space-y-1"
                          >
                            <div className="font-mono text-slate-200">{u.upstream}</div>
                            <div className="text-slate-400">{u.summary}</div>
                          </div>
                        ))}
                      </div>
                    )}

                    <div className="space-y-1.5 pt-3 border-t border-slate-800">
                      <h4 className="text-xs font-semibold text-slate-300">
                        Governing Decisions & Specs ({selectedDetails.docs.length})
                      </h4>
                      {selectedDetails.docs.length ? (
                        <div className="space-y-1">
                          {selectedDetails.docs.map((g) => (
                            <button
                              key={g.doc}
                              type="button"
                              onClick={() => {
                                onOpenDocument(g.doc);
                                onClose();
                              }}
                              className="w-full text-left px-2.5 py-2 rounded border border-slate-800 bg-slate-900/60 hover:bg-slate-800/70 transition-colors"
                            >
                              <div className="text-xs font-medium text-blue-300 truncate">
                                {g.title}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500 truncate">
                                {g.doc}
                              </div>
                            </button>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs text-slate-500">Governed by global PRD & ADR-001</p>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-xs text-slate-400">Select a module from the graph.</p>
                )}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'docs' && graph && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={docSearch}
                    onChange={(e) => setDocSearch(e.target.value)}
                    placeholder="Search indexed ADRs, specs, guides, or session log..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-md text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto">
                  {docKinds.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      onClick={() => setDocKindFilter(kind)}
                      className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                        docKindFilter === kind
                          ? 'bg-slate-800 text-[#e5e9f0]'
                          : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                      }`}
                    >
                      {kind}
                    </button>
                  ))}
                </div>
              </div>

              <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/50">
                {filteredDocs.map((doc) => (
                  <div
                    key={doc.path}
                    className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-800/30"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="text-sm font-medium text-[#e5e9f0] truncate">
                          {doc.title}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                          {doc.kind}
                        </span>
                      </div>
                      <p className="text-xs text-slate-400 line-clamp-1">
                        {doc.excerpt.replace(/\s+/g, ' ').trim()}
                      </p>
                      <p className="text-[11px] font-mono text-slate-500">{doc.path}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onOpenDocument(doc.path);
                        onClose();
                      }}
                      className="px-3 py-1.5 rounded-md border border-slate-700 text-xs font-medium text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      Open Document
                    </button>
                  </div>
                ))}
                {filteredDocs.length === 0 && (
                  <p className="p-4 text-xs text-slate-400">No indexed documents match that filter.</p>
                )}
              </div>
            </div>
          )}

          {tab === 'lessons' && graph && (
            <div className="space-y-3">
              <p className="text-xs text-slate-400">
                Operational guardrails and engineering rules carried automatically across every coding session.
              </p>
              <div className="divide-y divide-slate-800/80 rounded-lg border border-slate-800 bg-slate-950/50">
                {graph.lessons.map((lesson) => (
                  <div key={lesson.id} className="p-4 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                        <span className="font-mono text-xs font-semibold text-[#e5e9f0]">
                          {lesson.id}
                        </span>
                        <span className="text-[11px] font-mono text-slate-400">
                          · {lesson.category}
                        </span>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {lesson.status} · {lesson.createdAt}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed pl-5">{lesson.summary}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'activity' && (
            <div className="space-y-4">
              {/* Top Row: Collapsible MCP Servers (left, drives height) + Recent Memory Operations (right, matches MCP Servers height) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
              {/* Collapsible MCP Servers Summary List */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/50 overflow-hidden">
                <button
                  type="button"
                  onClick={toggleServersSection}
                  aria-expanded={serversExpanded}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/50 transition-colors"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#e5e9f0]">
                    {serversExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>MCP Servers</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {(effectiveActivity?.servers || []).length} configured
                  </span>
                </button>

                {serversExpanded && (
                  <div className="divide-y divide-slate-800/70 border-t border-slate-800">
                    {(effectiveActivity?.servers || []).map((srv) => {
                      const isExpanded = Boolean(expandedServers[srv.name]);
                      const isConnected = srv.status === 'connected';
                      const isWarning =
                        srv.status === 'starting' ||
                        srv.status === 'warming' ||
                        srv.status === 'pending';
                      const hasRecentEvent = srv.lastEvent?.ts
                        ? nowMs - Date.parse(srv.lastEvent.ts) < 6000
                        : false;
                      const isPulsing =
                        Boolean(srv.activeOp) ||
                        hasRecentEvent ||
                        (pulseUntilByServer[srv.name] || 0) > nowMs;
                      const meta = getServerMeta(srv, graph, ladybugStats, decision);
                      const statusLabel = srv.activeOp
                        ? `${srv.name}: active (${srv.activeOp.op})`
                        : isPulsing
                          ? `${srv.name}: recent MCP operation`
                          : `${srv.name}: ${srv.status}`;

                      return (
                        <div key={srv.name}>
                          <button
                            type="button"
                            onClick={() => toggleServerRow(srv.name)}
                            aria-expanded={isExpanded}
                            className="w-full px-4 py-2.5 flex items-center justify-between gap-4 text-left hover:bg-slate-900/60 transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              {isExpanded ? (
                                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              ) : (
                                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              )}
                              <span className="font-mono text-xs font-semibold text-[#e5e9f0] shrink-0">
                                {srv.name}
                              </span>
                              <span className="text-xs text-slate-400 truncate">
                                {srv.stateLabel}
                              </span>
                            </div>

                            <div className="flex items-center gap-3 shrink-0">
                              {srv.lastEvent && (
                                <span className="hidden sm:inline text-[11px] font-mono text-slate-500 tabular-nums">
                                  {srv.lastEvent.op} · {formatRelativeTime(srv.lastEvent.ts)}
                                </span>
                              )}
                              <LiveStatusLight
                                pulsing={isPulsing}
                                healthy={isConnected}
                                warning={isWarning}
                                label={statusLabel}
                              />
                            </div>
                          </button>

                          {isExpanded && (
                            <div className="px-4 py-3.5 bg-slate-900/45 border-t border-slate-800/60 space-y-3">
                              <p className="text-xs text-slate-300 leading-relaxed">{meta.role}</p>

                              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                                <div className="p-2.5 rounded border border-slate-800/80 bg-slate-950/60 space-y-1">
                                  <div className="text-[11px] font-medium text-slate-400">
                                    Transport &amp; Endpoint
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-200 break-words">
                                    {meta.transport}
                                  </div>
                                </div>
                                <div className="p-2.5 rounded border border-slate-800/80 bg-slate-950/60 space-y-1">
                                  <div className="text-[11px] font-medium text-slate-400">
                                    {meta.scopeLabel}
                                  </div>
                                  <div className="text-[11px] text-slate-200 break-words">
                                    {meta.scopeValue}
                                  </div>
                                </div>
                                <div className="p-2.5 rounded border border-slate-800/80 bg-slate-950/60 space-y-1">
                                  <div className="text-[11px] font-medium text-slate-400">
                                    Last Operation
                                  </div>
                                  <div className="font-mono text-[11px] text-slate-200 tabular-nums">
                                    {srv.lastEvent
                                      ? `${srv.lastEvent.op} · ${srv.lastEvent.target} (${srv.lastEvent.durationMs}ms · ${formatRelativeTime(srv.lastEvent.ts)})`
                                      : 'No operations recorded yet'}
                                  </div>
                                </div>
                              </div>

                              {srv.recentEvents.length > 0 && (
                                <div className="space-y-1">
                                  <div className="text-[11px] font-medium text-slate-400">
                                    Recent Calls on {srv.name}
                                  </div>
                                  <div className="divide-y divide-slate-800/50 rounded border border-slate-800/80 bg-slate-950/50">
                                    {srv.recentEvents.slice(0, 4).map((ev) => (
                                      <div
                                        key={ev.id}
                                        className="px-3 py-1.5 flex items-center justify-between gap-3 text-[11px]"
                                      >
                                        <div className="flex items-center gap-2.5 min-w-0">
                                          <span className="font-mono text-blue-300 shrink-0">
                                            {ev.op}
                                          </span>
                                          <span className="text-slate-300 truncate">
                                            {ev.target}
                                          </span>
                                        </div>
                                        <span className="font-mono text-slate-500 shrink-0 tabular-nums">
                                          {ev.durationMs}ms · {formatRelativeTime(ev.ts)}
                                        </span>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Collapsible Recent Memory Operations (matches MCP Servers height on desktop without stretching collapsed headers) */}
              <div className={serversExpanded && recentOpsExpanded ? 'lg:relative lg:h-full' : ''}>
                <div
                  className={`rounded-lg border border-slate-800 bg-slate-950/50 overflow-hidden flex flex-col ${
                    serversExpanded && recentOpsExpanded ? 'lg:absolute lg:inset-0' : ''
                  }`}
                >
                <button
                  type="button"
                  onClick={toggleRecentOpsSection}
                  aria-expanded={recentOpsExpanded}
                  className="w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/50 transition-colors shrink-0"
                >
                  <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#e5e9f0]">
                    {recentOpsExpanded ? (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                    )}
                    <span>Recent Memory Operations</span>
                  </span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {effectiveActivity?.events.length ?? 0} recent events
                  </span>
                </button>

                {recentOpsExpanded && (
                  <div
                    className={`divide-y divide-slate-800/70 border-t border-slate-800 overflow-y-auto ${
                      serversExpanded ? 'max-h-60 lg:max-h-none lg:flex-1 lg:min-h-0' : 'max-h-48'
                    }`}
                  >
                    {(effectiveActivity?.events || []).map((ev) => (
                      <div
                        key={ev.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <GitBranch className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="font-mono text-slate-400 w-28 shrink-0 truncate">
                            {ev.server}
                          </span>
                          <span className="font-mono font-medium text-blue-300 shrink-0">
                            {ev.op}
                          </span>
                          <span className="text-slate-300 truncate">{ev.target}</span>
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-slate-500 tabular-nums">
                          <span>{ev.durationMs}ms</span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            {formatRelativeTime(ev.ts)}
                          </span>
                        </div>
                      </div>
                    ))}
                    {(!effectiveActivity || effectiveActivity.events.length === 0) && (
                      <p className="p-4 text-xs text-slate-400">
                        Waiting for live MCP activity events...
                      </p>
                    )}
                  </div>
                )}
                </div>
              </div>
              </div>
              {/* Dual-Memory Visual Insights: stays anchored in remaining viewport height */}
              {(() => {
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
                    label: 'DEPENDS_ON',
                    count: graph?.dependsOn.length ?? 0,
                    color: 'bg-blue-500',
                    labelClass: 'text-blue-300',
                    valueClass: 'text-blue-200',
                  },
                  {
                    label: 'GOVERNS',
                    count: graph?.governs.length ?? 0,
                    color: 'bg-emerald-500',
                    labelClass: 'text-emerald-300',
                    valueClass: 'text-emerald-200',
                  },
                  {
                    label: 'MAPS_FROM',
                    count: graph?.mapsFrom.length ?? 0,
                    color: 'bg-amber-500',
                    labelClass: 'text-amber-300',
                    valueClass: 'text-amber-200',
                  },
                ];
                const maxEdgeCount = Math.max(1, ...edgeTotals.map((e) => e.count));

                const chartEvents = [...events].slice(0, 24).reverse();
                const maxLatency = Math.max(10, ...chartEvents.map((e) => Math.max(1, e.durationMs || 0)));
                const avgLatency = events.length
                  ? Math.round(events.reduce((s, e) => s + (e.durationMs || 0), 0) / events.length)
                  : 0;
                const peakLatency = events.length
                  ? Math.max(...events.map((e) => e.durationMs || 0))
                  : 0;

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
                const rsRepo =
                  cbmRepos.find((r) => r.name.includes('Excalidraw-rs')) || cbmRepos[0] || null;
                const upstreamRepo =
                  cbmRepos.find((r) => r.name.includes('upstream')) || null;
                const maxCbmNodes = Math.max(1, ...cbmRepos.map((r) => r.nodes || 0));

                return (
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
                    {/* Chart 1 (Row 1 Left): Dual-Memory Footprint (LadybugDB Graph + Codebase Memory AST) */}
                    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4 flex flex-col gap-4 h-full">
                      <div className="flex items-center justify-between gap-3 shrink-0">
                        <div>
                          <h4 className="text-xs font-semibold text-[#e5e9f0]">
                            Dual-Memory Footprint &amp; Coverage
                          </h4>
                          <p className="text-[11px] text-slate-400">
                            LadybugDB operational graph vs Codebase Memory structural AST SQLite indexes
                          </p>
                        </div>
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                          {(ladybugStats?.crates ?? totalCrates) + (ladybugStats?.docs ?? docsList.length)} graph nodes ·{' '}
                          {cbmRepos.reduce((acc, r) => acc + r.nodes, 0).toLocaleString()} AST nodes
                        </span>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1 min-h-0">
                        {/* LadybugDB Coverage */}
                        <div className="flex flex-col gap-3 min-h-0 h-full">
                          <div className="flex items-center justify-between text-[11px] font-medium text-emerald-300 shrink-0">
                            <span>LadybugDB Knowledge Graph</span>
                            <span className="font-mono text-slate-400 tabular-nums">
                              {docsList.length} docs · {graph?.lessons?.length ?? 0} lessons
                            </span>
                          </div>
                          <div
                            className="flex flex-col gap-2 min-h-0"
                            style={{ flexGrow: Math.max(1, edgeTotals.length), flexBasis: 0 }}
                          >
                            {edgeTotals.map((edge) => (
                              <div key={edge.label} className="flex-1 flex flex-col gap-1 min-h-[24px]">
                                <div className="flex items-center justify-between text-[10px] font-mono tabular-nums shrink-0">
                                  <span className={edge.labelClass}>{edge.label}</span>
                                  <span className={`font-semibold ${edge.valueClass}`}>{edge.count}</span>
                                </div>
                                <div className="flex-1 min-h-[8px] rounded-md bg-slate-900 overflow-hidden">
                                  <div
                                    className={`h-full rounded-md transition-all ${edge.color}`}
                                    style={{ width: `${Math.max(4, Math.round((edge.count / maxEdgeCount) * 100))}%` }}
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                          {docBars.length > 0 && (() => {
                            const visibleDocBars = docBars.slice(0, 5);
                            return (
                              <div
                                className="pt-2 border-t border-slate-800/70 flex flex-col gap-2 min-h-0"
                                style={{ flexGrow: visibleDocBars.length, flexBasis: 0 }}
                              >
                                <div className="text-[10px] font-mono text-emerald-300/80 shrink-0">
                                  Document Kinds Indexed
                                </div>
                                {visibleDocBars.map(([kind, count]) => (
                                  <div key={kind} className="flex-1 flex flex-col gap-1 min-h-[24px]">
                                    <div className="flex items-center justify-between text-[10px] font-mono tabular-nums shrink-0">
                                      <span className="text-emerald-300 truncate">{kind}</span>
                                      <span className="text-emerald-200 font-semibold">{count}</span>
                                    </div>
                                    <div className="flex-1 min-h-[8px] rounded-md bg-slate-900 overflow-hidden">
                                      <div
                                        className="h-full rounded-md bg-emerald-400/85 transition-all"
                                        style={{ width: `${Math.round((count / maxDocCount) * 100)}%` }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                        </div>

                        {/* Codebase Memory AST Footprint */}
                        <div className="flex flex-col gap-3 min-h-0 h-full">
                          <div className="flex items-center justify-between text-[11px] font-medium text-blue-300 shrink-0">
                            <span>Codebase Memory AST Index</span>
                            <span className="font-mono text-slate-400 tabular-nums">
                              {cbmRepos.reduce((acc, r) => acc + r.files, 0).toLocaleString()} files
                            </span>
                          </div>
                          {cbmRepos.length > 0 ? (
                            <div className="flex-1 flex flex-col gap-3 min-h-0">
                              <div
                                className="flex flex-col gap-2 min-h-0"
                                style={{ flexGrow: Math.max(1, cbmRepos.length), flexBasis: 0 }}
                              >
                                {cbmRepos.map((repo) => (
                                  <div key={repo.name} className="flex-1 flex flex-col gap-1 min-h-[28px]">
                                    <div className="flex items-center justify-between text-[10px] font-mono tabular-nums shrink-0">
                                      <span className="text-slate-200 truncate">{repo.name}</span>
                                      <span className="text-slate-400 shrink-0">
                                        {repo.nodes.toLocaleString()}n · {repo.edges.toLocaleString()}e
                                      </span>
                                    </div>
                                    <div className="flex-1 min-h-[10px] rounded-md bg-slate-900 overflow-hidden">
                                      <div
                                        className={`h-full rounded-md transition-all ${
                                          repo.name.includes('Excalidraw-rs') ? 'bg-blue-500' : 'bg-cyan-500/75'
                                        }`}
                                        style={{ width: `${Math.max(6, Math.round((repo.nodes / maxCbmNodes) * 100))}%` }}
                                      />
                                    </div>
                                  </div>
                                ))}
                              </div>

                              {rsRepo && rsRepo.nodeLabels.length > 0 && (() => {
                                const visibleLabels = rsRepo.nodeLabels.slice(0, 5);
                                return (
                                  <div
                                    className="pt-2 border-t border-slate-800/70 flex flex-col gap-2 min-h-0"
                                    style={{ flexGrow: visibleLabels.length, flexBasis: 0 }}
                                  >
                                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 shrink-0">
                                      <span>Excalidraw-rs Symbols</span>
                                      <span>
                                        {rsRepo.vectors} vecs{upstreamRepo ? ` · ${(upstreamRepo.vectors || 0).toLocaleString()} ref` : ''}
                                      </span>
                                    </div>
                                    {visibleLabels.map((nl) => (
                                      <div key={nl.label} className="flex-1 flex flex-col gap-1 min-h-[24px]">
                                        <div className="flex items-center justify-between text-[10px] font-mono tabular-nums shrink-0">
                                          <span className="text-blue-300 truncate">{nl.label}</span>
                                          <span className="text-blue-200 font-semibold">{nl.count}</span>
                                        </div>
                                        <div className="flex-1 min-h-[8px] rounded-md bg-slate-900 overflow-hidden">
                                          <div
                                            className="h-full rounded-md bg-blue-400/85 transition-all"
                                            style={{
                                              width: `${Math.max(
                                                6,
                                                Math.round((nl.count / Math.max(1, rsRepo.nodeLabels[0].count)) * 100),
                                              )}%`,
                                            }}
                                          />
                                        </div>
                                      </div>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          ) : (
                            <p className="text-[11px] text-slate-500">
                              Indexing workspace AST nodes &amp; call edges...
                            </p>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Chart 2 (Row 1 Right): Per-Module Spec-to-Code Coverage */}
                    {(() => {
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
                      const maxSpecs = Math.max(
                        1,
                        ...coverageRows.map((m) => m.governsDocs + m.upstreamRefs),
                      );
                      const maxAst = Math.max(1, ...coverageRows.map((m) => m.astNodes));
                      const writtenOrVerified = coverageRows.filter(
                        (m) => m.status === 'written' || m.status === 'verified',
                      ).length;

                      return (
                        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4 space-y-3">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h4 className="text-xs font-semibold text-[#e5e9f0]">
                                Per-Module Spec-to-Code Coverage
                              </h4>
                              <p className="text-[11px] text-slate-400">
                                Governing specs &amp; upstream references vs indexed Rust AST symbols per module
                              </p>
                            </div>
                            <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                              {writtenOrVerified}/{coverageRows.length} code active
                            </span>
                          </div>

                          <div className="space-y-2">
                            {coverageRows.map((mod) => {
                              const specTotal = mod.governsDocs + mod.upstreamRefs;
                              const specPct = Math.max(
                                specTotal > 0 ? 10 : 0,
                                Math.round((specTotal / maxSpecs) * 100),
                              );
                              const astPct =
                                mod.astNodes > 0
                                  ? Math.max(8, Math.round((mod.astNodes / maxAst) * 100))
                                  : 0;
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
                                      {mod.governsDocs} ADR · {mod.upstreamRefs} ref · {mod.astFiles}f/{mod.astNodes}n
                                    </span>
                                  </div>
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <div
                                      className="h-1.5 rounded-full bg-slate-900 overflow-hidden"
                                      title={`Spec & Upstream Blueprints: ${mod.governsDocs} governing docs, ${mod.upstreamRefs} upstream refs`}
                                    >
                                      <div
                                        className="h-full rounded-full bg-emerald-500/80"
                                        style={{ width: `${specPct}%` }}
                                      />
                                    </div>
                                    <div
                                      className="h-1.5 rounded-full bg-slate-900 overflow-hidden"
                                      title={`Codebase Memory Rust AST: ${mod.astFiles} files, ${mod.astNodes} symbols, ${mod.astEdges} edges`}
                                    >
                                      <div
                                        className="h-full rounded-full bg-blue-400/85"
                                        style={{ width: `${astPct}%` }}
                                      />
                                    </div>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                          <div className="flex items-center justify-between text-[10px] font-mono pt-1 border-t border-slate-800/70">
                            <span className="inline-flex items-center gap-1.5 text-emerald-300">
                              <span className="w-2 h-2 rounded-sm bg-emerald-500/80" />
                              Left bar: ADRs &amp; Upstream Specs
                            </span>
                            <span className="inline-flex items-center gap-1.5 text-blue-300">
                              <span className="w-2 h-2 rounded-sm bg-blue-400/85" />
                              Right bar: Indexed Rust AST
                            </span>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Chart 3 (Row 2 Left): Live MCP Latency Timeline & Operation Mix */}
                    <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4 space-y-4">
                      <div className="flex items-center justify-between gap-3">
                        <div>
                          <h4 className="text-xs font-semibold text-[#e5e9f0]">
                            Live MCP Latency &amp; Operation Mix
                          </h4>
                          <p className="text-[11px] text-slate-400">
                            Call execution duration &amp; read/write/decision balance across memory &amp; triage servers
                          </p>
                        </div>
                        <div className="text-right font-mono text-[11px] text-slate-300 tabular-nums shrink-0">
                          <span>avg {avgLatency}ms</span>
                          <span className="text-slate-600"> · </span>
                          <span>peak {peakLatency}ms</span>
                        </div>
                      </div>

                      {/* SVG Latency Bar Chart */}
                      <div className="rounded border border-slate-800/80 bg-slate-900/40 p-2.5">
                        {chartEvents.length > 0 ? (
                          <svg
                            viewBox="0 0 360 96"
                            className="w-full h-24"
                            role="img"
                            aria-label="Recent MCP operation latency chart"
                          >
                            <line x1="0" y1="24" x2="360" y2="24" stroke="#1e293b" strokeDasharray="3 3" />
                            <line x1="0" y1="54" x2="360" y2="54" stroke="#1e293b" strokeDasharray="3 3" />
                            <line x1="0" y1="84" x2="360" y2="84" stroke="#334155" />
                            {chartEvents.map((ev, idx) => {
                              const slotW = 360 / Math.max(chartEvents.length, 1);
                              const barW = Math.max(4, Math.min(12, slotW * 0.68));
                              const barX = idx * slotW + (slotW - barW) / 2;
                              const normalized = Math.max(0.08, (ev.durationMs || 1) / maxLatency);
                              const barH = Math.round(normalized * 72);
                              const barY = 84 - barH;
                              const fill =
                                ev.status === 'error'
                                  ? '#f87171'
                                  : ev.server === 'ladybug-memory'
                                    ? '#34d399'
                                    : ev.server === 'codebase-memory'
                                      ? '#60a5fa'
                                      : '#c084fc';
                              return (
                                <rect
                                  key={ev.id}
                                  x={barX}
                                  y={barY}
                                  width={barW}
                                  height={barH}
                                  rx={2}
                                  fill={fill}
                                  fillOpacity={0.9}
                                >
                                  <title>{`${ev.server} · ${ev.op} (${ev.target}): ${ev.durationMs}ms`}</title>
                                </rect>
                              );
                            })}
                          </svg>
                        ) : (
                          <div className="h-24 flex items-center justify-center text-[11px] text-slate-500">
                            Awaiting live MCP telemetry samples...
                          </div>
                        )}
                        <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono">
                          <div className="flex items-center gap-3">
                            <span className="inline-flex items-center gap-1 text-emerald-300">
                              <span className="w-2 h-2 rounded-sm bg-emerald-400" />
                              ladybug-memory
                            </span>
                            <span className="inline-flex items-center gap-1 text-blue-300">
                              <span className="w-2 h-2 rounded-sm bg-blue-400" />
                              codebase-memory
                            </span>
                            <span className="inline-flex items-center gap-1 text-purple-300">
                              <span className="w-2 h-2 rounded-sm bg-purple-400" />
                              decision-model
                            </span>
                          </div>
                          <span className="text-slate-500 tabular-nums">Oldest -&gt; Newest</span>
                        </div>
                      </div>

                      {/* Proportional Intent Stacked Bar */}
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-[11px] text-slate-300">
                          <span>Operation Intent Share</span>
                          <span className="font-mono text-slate-400 tabular-nums">
                            {events.length} observed calls
                          </span>
                        </div>
                        <div className="h-2.5 w-full rounded-full bg-slate-900 overflow-hidden flex">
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

                    {/* Chart 4: Cross-Session Retrieval Hit Rate & Decision Offload */}
                    {(() => {
                      const rm = effectiveActivity?.retrievalMetrics;
                      const memTotal = rm?.totalMemoryCalls ?? 0;
                      const memOk = rm?.successfulCalls ?? 0;
                      const memErr = rm?.failedCalls ?? 0;
                      const hitPct = rm?.hitRatePct ?? null;
                      const decisionCalls = rm?.decisionCalls ?? 0;
                      const decisionAvgMs = rm?.decisionAvgMs ?? null;
                      const avgLookupMs = rm?.avgLookupMs ?? null;
                      const totalObserved = memTotal + decisionCalls;
                      const offloadPct =
                        totalObserved > 0 ? Math.round((decisionCalls / totalObserved) * 100) : 0;

                      return (
                        <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-4 space-y-4">
                          <div className="flex items-center justify-between gap-3">
                            <div>
                              <h4 className="text-xs font-semibold text-[#e5e9f0]">
                                Cross-Session Retrieval &amp; Decision Offload
                              </h4>
                              <p className="text-[11px] text-slate-400">
                                Memory lookup reliability, persistent cross-session continuity &amp; Julia-1-ONNX offload
                              </p>
                            </div>
                            <span className="text-[11px] font-mono text-emerald-400 tabular-nums shrink-0">
                              {hitPct !== null ? `${hitPct}% hit rate` : 'Idle · ready'}
                            </span>
                          </div>

                          <div className="grid grid-cols-3 gap-2.5 text-xs">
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

                          <div className="space-y-3">
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between text-[10px] font-mono tabular-nums">
                                <span>
                                  <span className="text-emerald-300">Retrieval Success</span>
                                  <span className="text-slate-500"> vs </span>
                                  <span className="text-rose-300">Fallback Errors</span>
                                </span>
                                <span className="text-slate-400">{memTotal} total lookups</span>
                              </div>
                              <div className="h-2 rounded-full bg-slate-900 overflow-hidden flex">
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
                              <div className="h-2 rounded-full bg-slate-900 overflow-hidden flex">
                                {decisionCalls > 0 && (
                                  <div
                                    className="h-full bg-purple-400"
                                    style={{ width: `${offloadPct}%` }}
                                  />
                                )}
                                {memTotal > 0 && (
                                  <div
                                    className="h-full bg-blue-500"
                                    style={{ width: `${100 - offloadPct}%` }}
                                  />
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

                            <div className="pt-1 border-t border-slate-800/70 flex items-center justify-between text-[10px] font-mono text-slate-400 tabular-nums">
                              <span>
                                Persisted Git Docs: <span className="text-slate-200">{docsList.length}</span> · Rules:{' '}
                                <span className="text-slate-200">{graph?.lessons?.length ?? 0}</span>
                              </span>
                              <span>
                                CBM Projects: <span className="text-slate-200">{cbmRepos.length}</span>
                              </span>
                            </div>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                );
              })()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
