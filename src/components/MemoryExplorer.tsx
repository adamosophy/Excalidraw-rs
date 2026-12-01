import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Clock,
  FileText,
  GitBranch,
  Layers,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import type {
  MemoryActivityPayload,
  MemoryCrateNode,
  MemoryGraphPayload,
} from '../types';

export type ExplorerTab = 'graph' | 'docs' | 'lessons' | 'activity';

interface MemoryExplorerProps {
  open: boolean;
  initialTab: ExplorerTab;
  onClose: () => void;
  onOpenDocument: (docPath: string) => void;
  activity: MemoryActivityPayload | null;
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

export function MemoryExplorer({
  open,
  initialTab,
  onClose,
  onOpenDocument,
  activity,
}: MemoryExplorerProps) {
  const [tab, setTab] = useState<ExplorerTab>(initialTab);
  const [graph, setGraph] = useState<MemoryGraphPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [selectedCrateName, setSelectedCrateName] = useState<string>('excalidraw-app');
  const [docSearch, setDocSearch] = useState('');
  const [docKindFilter, setDocKindFilter] = useState<string>('all');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab, open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    fetch('/api/memory/graph')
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
  }, [open, selectedCrateName]);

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
      className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Project Memory Explorer"
    >
      <div className="w-full max-w-[96vw] max-h-[92vh] rounded-xl border border-slate-800 bg-slate-900 flex flex-col overflow-hidden shadow-2xl">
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
        <div className="px-5 pt-2.5 border-b border-slate-800 bg-slate-950/40 flex items-center gap-1 overflow-x-auto shrink-0">
          {(
            [
              { id: 'graph', label: `Architecture Map (${totalCrates})`, icon: Layers },
              { id: 'docs', label: `Indexed Docs (${graph?.docs?.length ?? 0})`, icon: BookOpen },
              { id: 'lessons', label: `Lessons & Guardrails (${graph?.lessons?.length ?? 0})`, icon: ShieldAlert },
              { id: 'activity', label: `Live MCP Activity (${activity?.events.length ?? 0})`, icon: Activity },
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
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5">
          {loading && !graph ? (
            <div className="h-80 rounded-lg border border-slate-800 bg-slate-950/40 animate-pulse" />
          ) : null}

          {tab === 'graph' && graph && (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Interactive 5-layer SVG Dependency Map */}
              <div className="lg:col-span-2 min-w-0 rounded-lg border border-slate-800 bg-slate-950/60 p-3 overflow-x-auto">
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
                  </div>
                </div>

                <svg
                  viewBox={`0 22 ${layout.svgWidth} ${layout.svgHeight - 22}`}
                  className="w-full h-auto sm:min-w-[640px] lg:min-w-0"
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

              {/* Selected Module Inspector */}
              <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 space-y-4">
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
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(activity?.servers || []).map((srv) => (
                  <div
                    key={srv.name}
                    className="p-4 rounded-lg border border-slate-800 bg-slate-950/60 space-y-2"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-sm font-semibold text-[#e5e9f0]">
                        {srv.name}
                      </span>
                      <span
                        className={`text-xs font-mono ${
                          srv.status === 'connected' ? 'text-emerald-400' : 'text-amber-400'
                        }`}
                      >
                        {srv.activeOp ? `Active: ${srv.activeOp.op}` : srv.status}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300">{srv.stateLabel}</p>
                    {srv.lastEvent && (
                      <p className="text-[11px] font-mono text-slate-500 tabular-nums">
                        Last op: {srv.lastEvent.op} · {formatRelativeTime(srv.lastEvent.ts)} (
                        {srv.lastEvent.durationMs}ms)
                      </p>
                    )}
                  </div>
                ))}
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/50 overflow-hidden">
                <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-semibold text-[#e5e9f0]">Recent Memory Operations</span>
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {activity?.events.length ?? 0} recent events
                  </span>
                </div>
                <div className="divide-y divide-slate-800/70">
                  {(activity?.events || []).map((ev) => (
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
                  {(!activity || activity.events.length === 0) && (
                    <p className="p-4 text-xs text-slate-400">
                      Waiting for live MCP activity events...
                    </p>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
