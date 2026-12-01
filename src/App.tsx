import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Database,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Globe,
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Server,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { MemoryExplorer, type ExplorerTab } from './components/MemoryExplorer';
import { SpecsEditorPane } from './components/SpecsEditorPane';
import type {
  CrateBuildStatus,
  McpActivityEvent,
  MemoryHealth,
  TabId,
  WorkspaceState,
} from './types';

function formatRepoLabel(projectSlug: string): string {
  if (projectSlug.includes('Excalidraw-rs')) return 'Excalidraw-rs';
  if (projectSlug.includes('excalidraw-upstream')) return 'excalidraw-upstream';
  return projectSlug;
}

function formatRelTime(iso?: string): string {
  if (!iso) return '—';
  const diffSec = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (diffSec < 5) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`;
}

function getCrateStatusBadge(status: CrateBuildStatus): {
  dotClass: string;
  textClass: string;
  label: string;
} {
  if (status === 'verified') {
    return {
      dotClass: 'bg-emerald-400',
      textClass: 'text-emerald-400',
      label: 'Verified Passing',
    };
  }
  if (status === 'written') {
    return {
      dotClass: 'bg-amber-400',
      textClass: 'text-amber-400',
      label: 'Code Written',
    };
  }
  return {
    dotClass: 'bg-slate-500',
    textClass: 'text-slate-400',
    label: 'Planned',
  };
}

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'workflows', label: 'Archon Runs', icon: Wrench },
  { id: 'archon-ui', label: 'Archon UI', icon: Server },
  { id: 'github', label: 'GitHub & CI', icon: FolderGit2 },
  { id: 'documents', label: 'Specs & Log', icon: BookOpen },
  { id: 'preview', label: 'Pages App', icon: Globe },
];

type TierKey = 'large' | 'medium' | 'small';
type AppSurface = 'factory' | 'archon-standalone';

const SIDEBAR_WIDTH_KEY = 'mc.sidebar.width';
const SIDEBAR_COLLAPSED_KEY = 'mc.sidebar.collapsed';
const PROVIDER_EXPANDED_KEY = 'mc.sidebar.provider.expanded';
const MODELS_EXPANDED_KEY = 'mc.sidebar.models.expanded';
const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 520;

function readInitialSidebarWidth(): number {
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_KEY);
    const parsed = raw ? Number(raw) : DEFAULT_SIDEBAR_WIDTH;
    if (Number.isFinite(parsed)) {
      return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, parsed));
    }
  } catch {
    // Ignore storage unavailability
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function readInitialFlag(key: string, fallback = false): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === '1') return true;
    if (raw === '0') return false;
    return fallback;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [appSurface, setAppSurface] = useState<AppSurface>('factory');
  const [standaloneArchonTabOpen, setStandaloneArchonTabOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [sidebarWidth, setSidebarWidth] = useState<number>(readInitialSidebarWidth);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    readInitialFlag(SIDEBAR_COLLAPSED_KEY, false),
  );
  const [providerExpanded, setProviderExpanded] = useState<boolean>(() =>
    readInitialFlag(PROVIDER_EXPANDED_KEY, false),
  );
  const [modelsExpanded, setModelsExpanded] = useState<boolean>(() =>
    readInitialFlag(MODELS_EXPANDED_KEY, false),
  );
  const [resizingSidebar, setResizingSidebar] = useState(false);
  const resizeStartXRef = useRef(0);
  const resizeStartWidthRef = useRef(DEFAULT_SIDEBAR_WIDTH);

  const [state, setState] = useState<WorkspaceState | null>(null);
  const [memoryHealth, setMemoryHealth] = useState<MemoryHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const [selectedTier, setSelectedTier] = useState<TierKey>('large');
  const [modelFilter, setModelFilter] = useState('');
  const [savingTier, setSavingTier] = useState(false);
  const [selectedDocPath, setSelectedDocPath] = useState<string>('');
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [explorerTab, setExplorerTab] = useState<ExplorerTab>('graph');
  const [archonFrameKey, setArchonFrameKey] = useState(0);
  const [archonFrameLoading, setArchonFrameLoading] = useState(false);
  const [archonFrameSlow, setArchonFrameSlow] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleProviderExpanded = () => {
    setProviderExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(PROVIDER_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleModelsExpanded = () => {
    setModelsExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(MODELS_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  useEffect(() => {
    if (!resizingSidebar) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';

    const handleMove = (e: PointerEvent) => {
      const delta = e.clientX - resizeStartXRef.current;
      const nextWidth = Math.min(
        MAX_SIDEBAR_WIDTH,
        Math.max(MIN_SIDEBAR_WIDTH, resizeStartWidthRef.current + delta),
      );
      setSidebarWidth(nextWidth);
    };
    const handleUp = () => {
      setResizingSidebar(false);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [resizingSidebar]);

  useEffect(() => {
    if (resizingSidebar) return;
    try {
      window.localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
    } catch {
      // ignore
    }
  }, [sidebarWidth, resizingSidebar]);

  const openMemoryExplorer = (tab: ExplorerTab) => {
    setExplorerTab(tab);
    setExplorerOpen(true);
  };

  const openDocumentInReader = (docPath: string) => {
    setSelectedDocPath(docPath);
    setActiveTab('documents');
    setAppSurface('factory');
  };

  const openArchonInAppTab = () => {
    setStandaloneArchonTabOpen(true);
    setAppSurface('archon-standalone');
  };

  const loadState = useCallback(async (withMemory = false) => {
    try {
      const statePromise = fetch('/api/state').then(async (r) => {
        if (!r.ok) throw new Error(`State HTTP ${r.status}`);
        return (await r.json()) as WorkspaceState;
      });
      const memPromise = withMemory
        ? fetch('/api/memory/health').then(async (r) => (r.ok ? ((await r.json()) as MemoryHealth) : null))
        : Promise.resolve(null);

      const [nextState, nextMem] = await Promise.all([statePromise, memPromise]);
      setState(nextState);
      if (nextMem) setMemoryHealth(nextMem);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to load workspace state');
    } finally {
      setLoading(false);
    }
  }, []);

  // Continuous live-ish updates via SSE (/api/events) with automatic fallback polling
  useEffect(() => {
    void loadState(true);
    let source: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      source = new EventSource('/api/events');
      source.onopen = () => setLiveConnected(true);
      source.addEventListener('snapshot', (ev: MessageEvent<string>) => {
        try {
          const payload = JSON.parse(ev.data) as {
            state?: WorkspaceState;
            memoryHealth?: MemoryHealth;
          };
          if (payload.state) setState(payload.state);
          if (payload.memoryHealth) setMemoryHealth(payload.memoryHealth);
          setLiveConnected(true);
          setErrorMsg(null);
          setLoading(false);
        } catch {
          // ignore malformed snapshot
        }
      });
      source.onerror = () => {
        setLiveConnected(false);
      };
    }

    const fallbackTimer = window.setInterval(() => {
      void loadState(true);
    }, 8_000);

    return () => {
      source?.close();
      window.clearInterval(fallbackTimer);
    };
  }, [loadState]);

  const archonSurfaceVisible =
    appSurface === 'archon-standalone' || (appSurface === 'factory' && activeTab === 'archon-ui');

  useEffect(() => {
    if (!archonSurfaceVisible || !state?.archon.webReady) {
      setArchonFrameLoading(false);
      setArchonFrameSlow(false);
      return;
    }
    setArchonFrameLoading(true);
    setArchonFrameSlow(false);
    const timer = window.setTimeout(() => {
      setArchonFrameSlow(true);
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [archonSurfaceVisible, archonFrameKey, state?.archon.webReady]);

  useEffect(() => {
    if (!selectedDocPath && state?.documents.length) {
      setSelectedDocPath(state.documents[0].path);
    }
  }, [selectedDocPath, state?.documents]);

  const handleAssignModel = async (tier: TierKey, model: string) => {
    setSavingTier(true);
    try {
      const resp = await fetch('/api/archon/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tier, model }),
      });
      if (!resp.ok) {
        const err = (await resp.json()) as { error?: string };
        setErrorMsg(err.error || 'Failed to update Archon tier');
        return;
      }
      await loadState(false);
    } finally {
      setSavingTier(false);
    }
  };

  const opencodeModels = state?.archon.opencodeModels || [];
  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return opencodeModels;
    return opencodeModels.filter((m) => m.toLowerCase().includes(q));
  }, [opencodeModels, modelFilter]);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const crateCounts = state?.crateStatusCounts ||
    memoryHealth?.ladybug.statusCounts || {
      planned: state?.crates.length ?? 10,
      written: 0,
      verified: 0,
    };

  return (
    <div className="min-h-screen h-screen bg-slate-950 text-slate-100 flex flex-col overflow-hidden">
      {/* Top-Level Workspace Switcher Outside the Factory */}
      <div className="h-9 px-3 border-b border-slate-800 bg-slate-950 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-1 min-w-0">
          <button
            type="button"
            onClick={() => setAppSurface('factory')}
            className={`px-3 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              appSurface === 'factory'
                ? 'bg-slate-800 text-[#e5e9f0]'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            Excalidraw-rs Factory
          </button>

          {standaloneArchonTabOpen && (
            <div
              className={`inline-flex items-center rounded transition-colors ${
                appSurface === 'archon-standalone'
                  ? 'bg-slate-800 text-[#e5e9f0]'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
              }`}
            >
              <button
                type="button"
                onClick={() => setAppSurface('archon-standalone')}
                className="inline-flex items-center gap-1.5 pl-3 pr-2 py-1 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <Server className="w-3 h-3" />
                <span>Archon Console</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setStandaloneArchonTabOpen(false);
                  if (appSurface === 'archon-standalone') setAppSurface('factory');
                }}
                aria-label="Close Archon Console tab"
                className="pr-2 pl-0.5 py-1 text-slate-500 hover:text-slate-200"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {!standaloneArchonTabOpen && (
            <button
              type="button"
              onClick={openArchonInAppTab}
              className="px-2.5 py-1 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-900 whitespace-nowrap shrink-0"
            >
              + Archon Console
            </button>
          )}
        </div>

        <div className="flex items-center gap-3 text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
          {state?.monitor?.selfHealingActive && state.monitor.healingAction ? (
            <span className="text-amber-300 truncate max-w-xs">
              Self-healing: {state.monitor.healingAction}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  liveConnected ? 'bg-emerald-400' : 'bg-amber-400'
                }`}
              />
              <span>Live Monitor</span>
              {state?.updatedAt && (
                <span className="text-slate-500">· {formatRelTime(state.updatedAt)}</span>
              )}
            </span>
          )}
        </div>
      </div>

      {/* Surface 1: Standalone Archon Console Tab (Completely Outside the Factory Chrome) */}
      {appSurface === 'archon-standalone' ? (
        <div className="flex-1 min-h-0 flex flex-col bg-slate-950">
          {state?.archon.webReady ? (
            <iframe
              key={`standalone-${archonFrameKey}`}
              src="/archon-ui/"
              title="Archon Standalone Console"
              onLoad={() => {
                setArchonFrameLoading(false);
                setArchonFrameSlow(false);
              }}
              className={`w-full h-full border-0 ${resizingSidebar ? 'pointer-events-none' : ''}`}
            />
          ) : (
            <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-400">
              Starting Archon Console automatically in the background...
            </div>
          )}
        </div>
      ) : (
        /* Surface 2: Factory (Mission Control) Shell */
        <div className="flex-1 min-h-0 flex overflow-hidden">
          {/* Resizable & Collapsible Left Sidebar */}
          {!sidebarCollapsed && (
            <>
              <aside
                style={{ width: `${sidebarWidth}px` }}
                className="shrink-0 bg-slate-900/60 flex flex-col overflow-y-auto"
              >
                <div className="p-4 space-y-6 shrink-0">
                  <div className="px-2 pt-1">
                    <h1 className="font-display text-lg font-semibold tracking-tight text-[#e5e9f0]">
                      Excalidraw-rs
                    </h1>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Software Factory · Mission Control
                    </p>
                  </div>

                  <nav className="space-y-1" aria-label="Workspace Sections">
                    {NAV_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const isActive = item.id === activeTab;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveTab(item.id)}
                          className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                            isActive
                              ? 'bg-slate-800 text-[#e5e9f0] font-medium'
                              : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/50'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </nav>
                </div>

                {/* Bottom-Stacked Collapsible Panes (Expand Upward) */}
                <div className="mt-auto border-t border-slate-800 bg-slate-950/70 shrink-0 flex flex-col">
                  {/* Pane 1: Archon Provider (opencode) */}
                  <section className="flex flex-col">
                    {providerExpanded && (
                      <div className="px-4 pt-3 pb-2 space-y-2.5 border-b border-slate-800/60">
                        {state && !state.archon.opencodeV2Valid && state.bootstrap.binaries.opencode && (
                          <p className="text-[11px] text-amber-400">
                            OpenCode v2.x required (found {state.archon.opencodeVersion}).
                          </p>
                        )}

                        {/* Tier Rows L / M / S */}
                        <div className="space-y-1 text-xs font-mono">
                          {(
                            [
                              ['large', 'L', state?.archon.tiers.large.model],
                              ['medium', 'M', state?.archon.tiers.medium.model],
                              ['small', 'S', state?.archon.tiers.small.model],
                            ] as const
                          ).map(([key, badge, model]) => {
                            const isSelected = selectedTier === key;
                            return (
                              <button
                                key={key}
                                type="button"
                                onClick={() => setSelectedTier(key)}
                                className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-left transition-colors ${
                                  isSelected
                                    ? 'border-blue-500/60 bg-blue-500/10 text-slate-100'
                                    : 'border-slate-800/80 bg-slate-900/50 text-slate-300 hover:border-slate-700'
                                }`}
                              >
                                <span className="text-[11px] font-semibold text-slate-400 w-4 shrink-0">
                                  {badge}:
                                </span>
                                <span className="truncate flex-1 text-[11px]" title={model || 'Unassigned'}>
                                  {model || 'Unassigned'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={toggleProviderExpanded}
                      aria-expanded={providerExpanded}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-900/70 transition-colors"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {providerExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <h2 className="text-xs font-semibold text-slate-200 truncate">
                            Archon Provider ({state?.archon.assistant || 'opencode'})
                          </h2>
                          <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5 truncate">
                            {state?.archon.opencodeVersion || 'Checking CLI...'}
                          </p>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-emerald-400 whitespace-nowrap shrink-0">
                        Auto-sync
                      </span>
                    </button>
                  </section>

                  {/* Pane 2: Free OpenCode Model Catalog */}
                  <section className="border-t border-slate-800/80 flex flex-col">
                    {modelsExpanded && (
                      <div className="px-4 pt-3 pb-2 space-y-2 border-b border-slate-800/60">
                        {opencodeModels.length > 5 && (
                          <div className="relative">
                            <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                            <input
                              type="text"
                              value={modelFilter}
                              onChange={(e) => setModelFilter(e.target.value)}
                              placeholder="Filter opencode models..."
                              className="w-full pl-6 pr-2 py-1 text-[11px] bg-slate-900 border border-slate-800 rounded text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        )}

                        <div className="max-h-40 overflow-y-auto space-y-0.5 pr-1">
                          {filteredModels.length > 0 ? (
                            filteredModels.map((modelId) => {
                              const isAssigned =
                                state?.archon.tiers.large.model === modelId ||
                                state?.archon.tiers.medium.model === modelId ||
                                state?.archon.tiers.small.model === modelId;
                              return (
                                <button
                                  key={modelId}
                                  type="button"
                                  disabled={savingTier}
                                  onClick={() => void handleAssignModel(selectedTier, modelId)}
                                  className={`w-full text-left px-2 py-1 rounded text-[11px] font-mono truncate transition-colors ${
                                    isAssigned
                                      ? 'bg-slate-800 text-blue-300'
                                      : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
                                  }`}
                                  title={`Assign ${modelId} to ${selectedTier} tier`}
                                >
                                  {modelId}
                                </button>
                              );
                            })
                          ) : (
                            <p className="text-[11px] text-slate-500 py-1.5">
                              {state?.bootstrap.status === 'running'
                                ? 'Preparing OpenCode v2.4.3 automatically...'
                                : 'Waiting for OpenCode models catalog...'}
                            </p>
                          )}
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={toggleModelsExpanded}
                      aria-expanded={modelsExpanded}
                      className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-left text-[11px] text-slate-400 hover:bg-slate-900/70 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 font-medium text-slate-300 truncate">
                        {modelsExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span>Free Models ({opencodeModels.length})</span>
                      </span>
                      <span className="whitespace-nowrap shrink-0">
                        Live · set {selectedTier.toUpperCase()}
                      </span>
                    </button>
                  </section>
                </div>
              </aside>

              {/* Persistent Full-Height Sidebar Splitter */}
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label="Resize left navigation sidebar"
                title="Drag to resize sidebar · double-click to reset"
                onPointerDown={(e) => {
                  e.preventDefault();
                  resizeStartXRef.current = e.clientX;
                  resizeStartWidthRef.current = sidebarWidth;
                  setResizingSidebar(true);
                }}
                onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
                className={`group relative w-2.5 -ml-1 z-30 shrink-0 cursor-col-resize select-none touch-none flex items-center justify-center transition-colors ${
                  resizingSidebar ? 'bg-blue-500/20' : 'hover:bg-blue-500/15'
                }`}
              >
                <div
                  className={`w-px h-full transition-colors ${
                    resizingSidebar ? 'bg-blue-400' : 'bg-slate-800 group-hover:bg-blue-400'
                  }`}
                />
                <div
                  className={`absolute w-1 h-10 rounded-full transition-opacity ${
                    resizingSidebar
                      ? 'bg-blue-400 opacity-100'
                      : 'bg-slate-600 opacity-70 group-hover:bg-blue-400 group-hover:opacity-100'
                  }`}
                />
              </div>
            </>
          )}

          {/* Main Content */}
          <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
            {/* Top Bar Contract */}
            <header className="h-14 px-5 border-b border-slate-800 flex items-center justify-between gap-6 shrink-0 bg-slate-950/90">
              <div className="flex items-center gap-2.5 text-sm min-w-0">
                <button
                  type="button"
                  onClick={toggleSidebarCollapsed}
                  title={sidebarCollapsed ? 'Expand navigation bar' : 'Collapse navigation bar'}
                  aria-label={sidebarCollapsed ? 'Expand navigation bar' : 'Collapse navigation bar'}
                  className="p-1.5 rounded-md border border-slate-800 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors shrink-0"
                >
                  {sidebarCollapsed ? (
                    <PanelLeftOpen className="w-4 h-4" />
                  ) : (
                    <PanelLeftClose className="w-4 h-4" />
                  )}
                </button>
                <span className="text-slate-400 whitespace-nowrap">Excalidraw-rs</span>
                <span className="text-slate-600">/</span>
                <span className="font-medium text-[#e5e9f0] whitespace-nowrap">{activeNav.label}</span>
                {state?.repoBranch && (
                  <>
                    <span className="text-slate-700 mx-1">·</span>
                    <span className="font-mono text-xs text-slate-400 whitespace-nowrap tabular-nums">
                      {state.repoBranch}
                      {state.repoHeadSha ? ` @ ${state.repoHeadSha}` : ''}
                    </span>
                  </>
                )}
              </div>

              <div className="flex items-center gap-3 shrink-0">
                <button
                  type="button"
                  onClick={openArchonInAppTab}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span>Archon App Tab</span>
                </button>
              </div>
            </header>

            <main className="flex-1 overflow-y-auto p-5 sm:p-6 space-y-6 w-full">
              {errorMsg && (
                <div className="px-4 py-3 rounded-lg border border-red-500/40 bg-red-950/30 text-sm text-red-200">
                  {errorMsg}
                </div>
              )}

              {loading && !state ? (
                <div className="space-y-4">
                  <div className="h-24 rounded-lg bg-slate-900 border border-slate-800 animate-pulse" />
                  <div className="h-64 rounded-lg bg-slate-900 border border-slate-800 animate-pulse" />
                </div>
              ) : null}

              {activeTab === 'overview' && state && (
                <div className="space-y-6">
                  {/* Collapsible Runtime, Memory & Environment Pane */}
                  <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setDiagnosticsExpanded((prev) => !prev)}
                      aria-expanded={diagnosticsExpanded}
                      className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-left hover:bg-slate-800/30 transition-colors"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {diagnosticsExpanded ? (
                          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                        )}
                        <span className="text-sm font-semibold text-[#e5e9f0]">
                          Factory Runtime & Memory Status
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-400 tabular-nums">
                        <span>{state.archon.opencodeVersion}</span>
                        <span className="text-slate-700">·</span>
                        <span>
                          LadybugDB:{' '}
                          {memoryHealth?.ladybug.ok
                            ? `${memoryHealth.ladybug.crates ?? 0} modules · ${memoryHealth.ladybug.docs ?? 0} docs`
                            : 'starting'}
                        </span>
                        <span className="text-slate-700">·</span>
                        <span>
                          Codebase Memory:{' '}
                          {memoryHealth?.codebaseMemory.ok
                            ? `${memoryHealth.codebaseMemory.projects.length} repos`
                            : 'pending'}
                        </span>
                        <span className="text-slate-700">·</span>
                        <span>
                          MCPs:{' '}
                          {memoryHealth?.mcpServers.filter((s) => s.status === 'connected').length ?? 0}/
                          {memoryHealth?.mcpServers.length ?? 0}
                        </span>
                      </div>
                    </button>

                    {diagnosticsExpanded && (
                      <div className="p-4 pt-3 border-t border-slate-800 space-y-4">
                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-2">
                            <div className="flex items-center justify-between text-xs text-slate-400">
                              <span>OpenCode Runtime</span>
                              <Terminal className="w-4 h-4 text-slate-500" />
                            </div>
                            <p className="font-mono text-base font-semibold text-[#e5e9f0] tabular-nums">
                              {state.archon.opencodeVersion}
                            </p>
                            <p className="text-xs font-medium text-blue-300 tabular-nums">
                              {opencodeModels.length} Free OpenCode models
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono truncate">
                              {state.archon.opencodeV2Valid
                                ? `v2 verified · L: ${state.archon.tiers.large.model.replace('opencode/', '')}`
                                : 'Requires OpenCode v2.x (v2.4.3)'}
                            </p>
                          </div>

                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-2.5">
                            <div className="flex items-center justify-between text-xs text-slate-400">
                              <span>Project Memory (LadybugDB)</span>
                              <button
                                type="button"
                                onClick={() => openMemoryExplorer('graph')}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                              >
                                <Database className="w-3.5 h-3.5" />
                                <span>Explore Graph</span>
                              </button>
                            </div>
                            {memoryHealth?.ladybug.ok ? (
                              <>
                                <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                                  <button
                                    type="button"
                                    onClick={() => openMemoryExplorer('graph')}
                                    className="p-2 rounded border border-slate-800 bg-slate-900/70 hover:border-blue-500/60 text-left transition-colors"
                                  >
                                    <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
                                      {memoryHealth.ladybug.crates ?? 0}
                                    </div>
                                    <div className="text-[11px] text-slate-400">Modules</div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openMemoryExplorer('docs')}
                                    className="p-2 rounded border border-slate-800 bg-slate-900/70 hover:border-blue-500/60 text-left transition-colors"
                                  >
                                    <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
                                      {memoryHealth.ladybug.docs ?? 0}
                                    </div>
                                    <div className="text-[11px] text-slate-400">Docs</div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openMemoryExplorer('lessons')}
                                    className="p-2 rounded border border-slate-800 bg-slate-900/70 hover:border-blue-500/60 text-left transition-colors"
                                  >
                                    <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
                                      {memoryHealth.ladybug.lessons ?? 0}
                                    </div>
                                    <div className="text-[11px] text-slate-400">Lessons</div>
                                  </button>
                                </div>
                                <p className="text-[11px] text-slate-400 tabular-nums">
                                  {crateCounts.verified} verified · {crateCounts.written} code written ·{' '}
                                  {crateCounts.planned} planned
                                </p>
                              </>
                            ) : (
                              <>
                                <p className="font-mono text-base font-semibold text-[#e5e9f0]">
                                  Starting / Self-healing
                                </p>
                                <p className="text-xs text-slate-400">
                                  {memoryHealth?.ladybug.error || 'Waiting for supervised daemon'}
                                </p>
                              </>
                            )}
                          </div>

                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-2">
                            <div className="flex items-center justify-between text-xs text-slate-400">
                              <span>Codebase Memory MCP</span>
                              <button
                                type="button"
                                onClick={() => openMemoryExplorer('activity')}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-400 hover:text-blue-300"
                              >
                                <Layers className="w-3.5 h-3.5" />
                                <span>Live Activity</span>
                              </button>
                            </div>
                            <p className="font-mono text-base font-semibold text-[#e5e9f0] tabular-nums">
                              {memoryHealth?.codebaseMemory.ok
                                ? `${memoryHealth.codebaseMemory.projects.length} indexed repos`
                                : 'Pending index'}
                            </p>
                            <p
                              className="text-xs text-slate-400 truncate"
                              title={memoryHealth?.codebaseMemory.projects.join(', ') || ''}
                            >
                              {memoryHealth?.codebaseMemory.ok
                                ? memoryHealth.codebaseMemory.projects.map(formatRepoLabel).join(' · ') ||
                                  'Initialized'
                                : memoryHealth?.codebaseMemory.error || 'Waiting for binary'}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-3">
                            <div className="flex items-center justify-between">
                              <h3 className="text-sm font-semibold text-[#e5e9f0]">
                                OpenCode MCP Servers · Live Activity
                              </h3>
                              <button
                                type="button"
                                onClick={() => openMemoryExplorer('activity')}
                                className="text-[11px] font-medium text-blue-400 hover:text-blue-300"
                              >
                                Full Feed
                              </button>
                            </div>
                            {memoryHealth?.mcpServers.length ? (
                              <div className="space-y-3">
                                <div className="divide-y divide-slate-800/80">
                                  {memoryHealth.mcpServers.map((srv) => {
                                    const connected = srv.status === 'connected';
                                    const srvAct = memoryHealth.activity?.servers.find(
                                      (a) => a.name === srv.name,
                                    );
                                    const lastEv = srvAct?.lastEvent;
                                    return (
                                      <div key={srv.name} className="py-2 space-y-1 text-xs">
                                        <div className="flex items-center justify-between gap-2">
                                          <span className="font-mono font-medium text-slate-200">
                                            {srv.name}
                                          </span>
                                          <span
                                            className={`inline-flex items-center gap-1.5 font-mono ${
                                              connected ? 'text-emerald-400' : 'text-amber-400'
                                            }`}
                                          >
                                            {connected ? (
                                              <CheckCircle2 className="w-3.5 h-3.5" />
                                            ) : (
                                              <XCircle className="w-3.5 h-3.5" />
                                            )}
                                            {srvAct?.activeOp
                                              ? `active: ${srvAct.activeOp.op}`
                                              : srv.status}
                                          </span>
                                        </div>
                                        <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400 tabular-nums">
                                          <span className="truncate">
                                            {srvAct?.stateLabel || 'Ready'}
                                          </span>
                                          {lastEv && (
                                            <span className="font-mono text-slate-500 shrink-0">
                                              last: {lastEv.op} · {formatRelTime(lastEv.ts)} (
                                              {lastEv.durationMs}ms)
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>

                                {memoryHealth.activity && memoryHealth.activity.events.length > 0 && (
                                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                                    <div className="text-[11px] font-medium text-slate-400">
                                      Recent Operations
                                    </div>
                                    <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                                      {memoryHealth.activity.events
                                        .slice(0, 5)
                                        .map((ev: McpActivityEvent) => (
                                          <div
                                            key={ev.id}
                                            className="flex items-center justify-between gap-2 text-[11px] font-mono"
                                          >
                                            <span className="text-slate-300 truncate">
                                              <span className="text-slate-500">{ev.server}:</span>{' '}
                                              <span className="text-blue-300">{ev.op}</span>{' '}
                                              <span className="text-slate-400">({ev.target})</span>
                                            </span>
                                            <span className="text-slate-500 shrink-0 tabular-nums">
                                              {formatRelTime(ev.ts)}
                                            </span>
                                          </div>
                                        ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            ) : (
                              <p className="text-xs text-slate-400">
                                Automatic MCP monitoring will populate as OpenCode and LadybugDB settle.
                              </p>
                            )}
                          </div>

                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-3">
                            <h3 className="text-sm font-semibold text-[#e5e9f0]">
                              Self-Healing & Environment
                            </h3>
                            <div className="space-y-1.5 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">Auto-Monitor</span>
                                <span className="font-mono text-emerald-400 truncate max-w-xs">
                                  {state.monitor?.healingAction || `${state.bootstrap.status} · ${state.bootstrap.phase}`}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">GITHUB_PAT</span>
                                <span className={`font-mono ${state.github.authenticated ? 'text-emerald-400' : 'text-amber-400'}`}>
                                  {state.github.authenticated ? 'Present' : 'Not set in container env'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">OPENCODE_API_KEY</span>
                                <span className={`font-mono ${state.github.opencodeKeyPresent ? 'text-emerald-400' : 'text-amber-400'}`}>
                                  {state.github.opencodeKeyPresent ? 'Present' : 'Not set in container env'}
                                </span>
                              </div>
                              <div className="flex items-center justify-between">
                                <span className="text-slate-400">GEMINI_API_KEY</span>
                                <span className={`font-mono ${state.github.geminiKeyPresent ? 'text-emerald-400' : 'text-amber-400'}`}>
                                  {state.github.geminiKeyPresent ? 'Present' : 'Not set in container env'}
                                </span>
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </section>

                  {/* Rust Workspace Architecture Modules Table with 3-State Lights */}
                  <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-sm font-semibold text-[#e5e9f0]">
                          Excalidraw-rs Architecture Modules
                        </h3>
                        <p className="text-xs text-slate-400 mt-0.5 tabular-nums">
                          {crateCounts.verified} verified passing · {crateCounts.written} code written ·{' '}
                          {crateCounts.planned} planned · indexed in LadybugDB
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => openMemoryExplorer('graph')}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          Interactive Dependency Map
                        </button>
                        <button
                          type="button"
                          onClick={() => openMemoryExplorer('docs')}
                          className="px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
                        >
                          Browse {memoryHealth?.ladybug.docs ?? state.documents.length} Docs
                        </button>
                      </div>
                    </div>
                    <div className="divide-y divide-slate-800/80">
                      {state.crates.map((crate) => {
                        const badge = getCrateStatusBadge(crate.status);
                        return (
                          <div
                            key={crate.name}
                            className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-800/30 text-xs"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span
                                className={`w-2 h-2 rounded-full shrink-0 ${badge.dotClass}`}
                                title={badge.label}
                              />
                              <span className="font-mono font-medium text-blue-300 w-36 shrink-0">
                                {crate.name}
                              </span>
                              <span className="text-slate-300">{crate.purpose}</span>
                            </div>
                            <div className="flex items-center gap-4 shrink-0">
                              <span className={`text-[11px] font-mono ${badge.textClass}`}>
                                {badge.label}
                              </span>
                              <span className="font-mono text-[11px] text-slate-500">
                                {crate.path}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                </div>
              )}

              {activeTab === 'workflows' && state && (
                <div className="space-y-6">
                  <section className="p-5 rounded-lg border border-slate-800 bg-slate-900/40 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h3 className="text-base font-semibold text-[#e5e9f0]">Archon Orchestrator Configuration</h3>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Pinned revision <span className="font-mono">{state.archon.revision}</span> · Default assistant{' '}
                          <span className="font-mono text-slate-200">{state.archon.assistant}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono text-slate-400">
                          {state.archon.installed ? 'Checkout Ready' : 'Pending Clone'}
                        </span>
                        <button
                          type="button"
                          onClick={openArchonInAppTab}
                          className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 transition-colors whitespace-nowrap shrink-0"
                        >
                          Open Archon App Tab
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      {(
                        [
                          ['large', 'Large Tier (L)', state.archon.tiers.large.model],
                          ['medium', 'Medium Tier (M)', state.archon.tiers.medium.model],
                          ['small', 'Small Tier (S)', state.archon.tiers.small.model],
                        ] as const
                      ).map(([tierKey, title, currentModel]) => (
                        <div key={tierKey} className="p-3 rounded border border-slate-800 bg-slate-950/60 space-y-2">
                          <label className="block text-xs font-medium text-slate-300">{title}</label>
                          <select
                            value={currentModel}
                            disabled={savingTier || opencodeModels.length === 0}
                            onChange={(e) => void handleAssignModel(tierKey, e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-blue-500"
                          >
                            {opencodeModels.map((m) => (
                              <option key={m} value={m}>
                                {m}
                              </option>
                            ))}
                          </select>
                        </div>
                      ))}
                    </div>

                    <div>
                      <h4 className="text-xs font-medium text-slate-400 mb-2">Active config.yaml</h4>
                      <pre className="text-xs font-mono text-slate-200 bg-slate-950 p-3.5 rounded border border-slate-800 overflow-x-auto">
                        {state.archon.configText}
                      </pre>
                    </div>
                  </section>
                </div>
              )}

              {activeTab === 'archon-ui' && state && (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-semibold text-[#e5e9f0]">Archon Web Console</h3>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {state.archon.webReady
                          ? `Live workflow & execution console (${archonFrameLoading ? 'connecting...' : 'ready'})`
                          : 'Archon server & prebuilt web UI are starting automatically...'}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {state.archon.webReady && (
                        <>
                          <button
                            type="button"
                            onClick={() => setArchonFrameKey((k) => k + 1)}
                            className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                          >
                            Reload Console
                          </button>
                          <button
                            type="button"
                            onClick={openArchonInAppTab}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 whitespace-nowrap shrink-0"
                          >
                            <Maximize2 className="w-3.5 h-3.5" />
                            <span>Switch to App Tab</span>
                          </button>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveTab('overview')}
                        className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                      >
                        Back to Overview
                      </button>
                    </div>
                  </div>

                  {archonFrameLoading && archonFrameSlow && state.archon.webReady && (
                    <div className="px-4 py-3 rounded-lg border border-amber-500/40 bg-amber-950/20 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
                      <span>
                        The embedded Archon Console is taking longer than expected inside the preview frame.
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setArchonFrameKey((k) => k + 1)}
                          className="px-2.5 py-1 rounded border border-amber-400/50 hover:bg-amber-900/40 text-amber-100"
                        >
                          Retry Frame
                        </button>
                        <button
                          type="button"
                          onClick={openArchonInAppTab}
                          className="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-400/50 hover:bg-amber-500/30 text-amber-100"
                        >
                          Open Archon App Tab
                        </button>
                      </div>
                    </div>
                  )}

                  {state.archon.webReady ? (
                    <div className="rounded-lg border border-slate-800 bg-slate-950 overflow-hidden h-[calc(100vh-12rem)] min-h-[36rem]">
                      <iframe
                        key={archonFrameKey}
                        src="/archon-ui/"
                        title="Archon Web UI"
                        onLoad={() => {
                          setArchonFrameLoading(false);
                          setArchonFrameSlow(false);
                        }}
                        className={`w-full h-full border-0 ${resizingSidebar ? 'pointer-events-none' : ''}`}
                      />
                    </div>
                  ) : (
                    <div className="p-6 rounded-lg border border-slate-800 bg-slate-900/40 text-xs text-slate-300 space-y-2">
                      <p>Archon Web UI is initializing automatically in the background.</p>
                    </div>
                  )}
                </div>
              )}

              {activeTab === 'github' && state && (
                <div className="space-y-6">
                  {state.github.error && (
                    <div className="px-4 py-3 rounded-lg border border-amber-500/40 bg-amber-950/20 text-xs text-amber-200">
                      {state.github.error}
                    </div>
                  )}

                  <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <GitCommit className="w-4 h-4 text-slate-400" />
                        <h3 className="text-sm font-semibold text-[#e5e9f0]">Recent Commits</h3>
                      </div>
                      <span className="text-xs font-mono text-slate-400">
                        {state.github.owner}/{state.github.repo}
                      </span>
                    </div>
                    <div className="divide-y divide-slate-800/80">
                      {state.github.commits.length > 0 ? (
                        state.github.commits.map((c) => (
                          <a
                            key={c.sha}
                            href={c.url}
                            target="_blank"
                            rel="noreferrer"
                            className="px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-800/30 text-xs"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <span className="font-mono text-blue-300 shrink-0 tabular-nums">{c.sha}</span>
                              <span className="text-slate-200 truncate">{c.message}</span>
                            </div>
                            <span className="text-slate-400 shrink-0">{c.author}</span>
                          </a>
                        ))
                      ) : (
                        <p className="px-4 py-4 text-xs text-slate-400">No commits loaded.</p>
                      )}
                    </div>
                  </section>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2">
                        <GitPullRequest className="w-4 h-4 text-slate-400" />
                        <h3 className="text-sm font-semibold text-[#e5e9f0]">Open Pull Requests</h3>
                      </div>
                      <div className="divide-y divide-slate-800/80">
                        {state.github.pulls.length > 0 ? (
                          state.github.pulls.map((p) => (
                            <a
                              key={p.number}
                              href={p.url}
                              target="_blank"
                              rel="noreferrer"
                              className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/30 text-xs"
                            >
                              <span className="text-slate-200 truncate">
                                <span className="font-mono text-slate-400 mr-2">#{p.number}</span>
                                {p.title}
                              </span>
                              <span className="text-slate-400 shrink-0">{p.author}</span>
                            </a>
                          ))
                        ) : (
                          <p className="px-4 py-4 text-xs text-slate-400">No open pull requests.</p>
                        )}
                      </div>
                    </section>

                    <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                      <div className="px-4 py-3 border-b border-slate-800 flex items-center gap-2">
                        <GitBranch className="w-4 h-4 text-slate-400" />
                        <h3 className="text-sm font-semibold text-[#e5e9f0]">GitHub Actions Workflows</h3>
                      </div>
                      <div className="divide-y divide-slate-800/80">
                        {state.github.workflowRuns.length > 0 ? (
                          state.github.workflowRuns.map((run) => (
                            <a
                              key={run.id}
                              href={run.url}
                              target="_blank"
                              rel="noreferrer"
                              className="px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/30 text-xs"
                            >
                              <span className="text-slate-200 truncate">{run.name}</span>
                              <span className="font-mono text-slate-400 shrink-0">
                                {run.conclusion || run.status}
                              </span>
                            </a>
                          ))
                        ) : (
                          <p className="px-4 py-4 text-xs text-slate-400">No workflow runs returned.</p>
                        )}
                      </div>
                    </section>
                  </div>
                </div>
              )}

              {activeTab === 'documents' && state && (
                <SpecsEditorPane
                  documents={state.documents}
                  selectedDocPath={selectedDocPath}
                  onSelectDoc={(nextPath) => setSelectedDocPath(nextPath)}
                  onDocSynced={() => void loadState(true)}
                />
              )}

              {activeTab === 'preview' && state && (
                <div className="space-y-4">
                  <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 flex items-center justify-between gap-4">
                    <div>
                      <h3 className="text-sm font-semibold text-[#e5e9f0]">Excalidraw-rs Deployed Build</h3>
                      <p className="text-xs font-mono text-slate-400 mt-0.5">{state.pagesUrl}</p>
                    </div>
                    <a
                      href={state.pagesUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <span>Open Site</span>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                  <div className="rounded-lg border border-slate-800 bg-white overflow-hidden h-[calc(100vh-12rem)] min-h-[36rem]">
                    <iframe
                      src={state.pagesUrl}
                      title="Excalidraw-rs GitHub Pages App"
                      className={`w-full h-full border-0 ${resizingSidebar ? 'pointer-events-none' : ''}`}
                    />
                  </div>
                </div>
              )}
            </main>
          </div>
        </div>
      )}

      <MemoryExplorer
        open={explorerOpen}
        initialTab={explorerTab}
        onClose={() => setExplorerOpen(false)}
        onOpenDocument={openDocumentInReader}
        activity={memoryHealth?.activity ?? null}
      />
    </div>
  );
}
