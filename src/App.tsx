import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Database,
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommit,
  GitPullRequest,
  Globe,
  Layers,
  RefreshCw,
  Search,
  Server,
  Terminal,
  Wrench,
  XCircle,
} from 'lucide-react';
import type { MemoryHealth, TabId, WorkspaceState } from './types';

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: typeof Activity }> = [
  { id: 'overview', label: 'Overview', icon: Activity },
  { id: 'workflows', label: 'Archon Runs', icon: Wrench },
  { id: 'archon-ui', label: 'Archon UI', icon: Server },
  { id: 'github', label: 'GitHub & CI', icon: FolderGit2 },
  { id: 'documents', label: 'Specs & Log', icon: BookOpen },
  { id: 'preview', label: 'Pages App', icon: Globe },
];

type TierKey = 'large' | 'medium' | 'small';

export default function App() {
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [state, setState] = useState<WorkspaceState | null>(null);
  const [memoryHealth, setMemoryHealth] = useState<MemoryHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [rehydrating, setRehydrating] = useState(false);
  const [selectedTier, setSelectedTier] = useState<TierKey>('large');
  const [modelFilter, setModelFilter] = useState('');
  const [savingTier, setSavingTier] = useState(false);
  const [selectedDocPath, setSelectedDocPath] = useState<string>('');
  const [docContent, setDocContent] = useState<string>('');
  const [docLoading, setDocLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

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

  useEffect(() => {
    void loadState(true);
    const timer = window.setInterval(() => {
      void loadState(false);
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [loadState]);

  useEffect(() => {
    if (!selectedDocPath && state?.documents.length) {
      setSelectedDocPath(state.documents[0].path);
    }
  }, [selectedDocPath, state?.documents]);

  useEffect(() => {
    if (!selectedDocPath) return;
    let cancelled = false;
    setDocLoading(true);
    fetch(`/api/documents/file?path=${encodeURIComponent(selectedDocPath)}`)
      .then(async (r) => (r.ok ? ((await r.json()) as { content: string }) : { content: 'Document unavailable.' }))
      .then((data) => {
        if (!cancelled) setDocContent(data.content);
      })
      .catch(() => {
        if (!cancelled) setDocContent('Failed to read document.');
      })
      .finally(() => {
        if (!cancelled) setDocLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDocPath]);

  const handleManualRefresh = async () => {
    setRefreshing(true);
    try {
      await fetch('/api/archon/models/refresh', { method: 'POST' });
      await loadState(true);
    } finally {
      setRefreshing(false);
    }
  };

  const handleRehydrate = async () => {
    setRehydrating(true);
    try {
      await fetch('/api/rehydrate', { method: 'POST' });
      await loadState(true);
    } finally {
      setRehydrating(false);
    }
  };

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

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Sidebar */}
      <aside className="w-72 shrink-0 border-r border-slate-800 bg-slate-900/60 flex flex-col justify-between">
        <div className="p-4 space-y-6">
          <div className="px-2 pt-1">
            <h1 className="font-display text-lg font-semibold tracking-tight text-white">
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
                      ? 'bg-slate-800 text-white font-medium'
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

        {/* Bottom-left Archon Provider (opencode) + OpenCode Models Catalog */}
        <div className="p-4 border-t border-slate-800 bg-slate-950/70 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold text-slate-200">
                Archon Provider ({state?.archon.assistant || 'opencode'})
              </h2>
              <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
                {state?.archon.opencodeVersion || 'Checking CLI...'}
              </p>
            </div>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              title="Refresh OpenCode models and status"
              className="p-1.5 rounded-md border border-slate-800 text-slate-400 hover:text-white hover:border-slate-700 transition-colors disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>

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

          {/* Live OpenCode Model Catalog */}
          <div className="pt-2 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span className="font-medium text-slate-300">
                Free Models ({opencodeModels.length})
              </span>
              <span>Live · set {selectedTier.toUpperCase()}</span>
            </div>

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

            <div className="max-h-36 overflow-y-auto space-y-0.5 pr-1">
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
                    ? 'Installing OpenCode v2.4.3 in background...'
                    : 'No OpenCode models returned yet.'}
                </p>
              )}
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Top Bar Contract */}
        <header className="h-14 px-6 border-b border-slate-800 flex items-center justify-between gap-8 shrink-0 bg-slate-950/90">
          <div className="flex items-center gap-2 text-sm min-w-0">
            <span className="text-slate-400 whitespace-nowrap">Excalidraw-rs</span>
            <span className="text-slate-600">/</span>
            <span className="font-medium text-white whitespace-nowrap">{activeNav.label}</span>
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
              onClick={handleRehydrate}
              disabled={rehydrating || state?.bootstrap.status === 'running'}
              className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              {state?.bootstrap.status === 'running' || rehydrating
                ? 'Bootstrapping...'
                : 'Rehydrate Runtime'}
            </button>
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={refreshing}
              className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              Refresh Status
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6 space-y-6 max-w-6xl w-full">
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
              {/* Runtime & Memory Summary Row */}
              <section className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>OpenCode Runtime</span>
                    <Terminal className="w-4 h-4 text-slate-500" />
                  </div>
                  <p className="font-mono text-base font-semibold text-white tabular-nums">
                    {state.archon.opencodeVersion}
                  </p>
                  <p className="text-xs text-slate-400">
                    {state.archon.opencodeV2Valid
                      ? `v2 verified · ${opencodeModels.length} OpenCode models`
                      : 'Requires OpenCode v2.x (v2.4.3)'}
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>LadybugDB Memory MCP</span>
                    <Database className="w-4 h-4 text-slate-500" />
                  </div>
                  <p className="font-mono text-base font-semibold text-white tabular-nums">
                    {memoryHealth?.ladybug.ok
                      ? `${memoryHealth.ladybug.crates ?? 0} crates · ${memoryHealth.ladybug.docs ?? 0} docs`
                      : 'Starting / Offline'}
                  </p>
                  <p className="text-xs text-slate-400">
                    {memoryHealth?.ladybug.ok
                      ? `${memoryHealth.ladybug.lessons ?? 0} lessons · /mcp & /sse on :3177`
                      : memoryHealth?.ladybug.error || 'Waiting for supervised daemon'}
                  </p>
                </div>

                <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-2">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Codebase Memory MCP</span>
                    <Layers className="w-4 h-4 text-slate-500" />
                  </div>
                  <p className="font-mono text-base font-semibold text-white tabular-nums">
                    {memoryHealth?.codebaseMemory.ok
                      ? `${memoryHealth.codebaseMemory.projects.length} indexed repos`
                      : 'Pending index'}
                  </p>
                  <p className="text-xs text-slate-400 truncate">
                    {memoryHealth?.codebaseMemory.ok
                      ? memoryHealth.codebaseMemory.projects.join(', ') || 'Initialized'
                      : memoryHealth?.codebaseMemory.error || 'Waiting for binary'}
                  </p>
                </div>
              </section>

              {/* Environment & MCP Connection Status */}
              <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-white">OpenCode MCP Servers</h3>
                    <Server className="w-4 h-4 text-slate-500" />
                  </div>
                  {memoryHealth?.mcpServers.length ? (
                    <div className="divide-y divide-slate-800/80">
                      {memoryHealth.mcpServers.map((srv) => {
                        const connected = srv.status === 'connected';
                        return (
                          <div key={srv.name} className="py-2 flex items-center justify-between text-xs">
                            <span className="font-mono text-slate-200">{srv.name}</span>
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
                              {srv.status}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-slate-400">
                      MCP probe runs on Refresh Status once OpenCode v2.4.3 and LadybugDB daemon are up.
                    </p>
                  )}
                </div>

                <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-3">
                  <h3 className="text-sm font-semibold text-white">Container Environment & Bootstrap</h3>
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-400">Bootstrap Phase</span>
                      <span className="font-mono text-slate-200 truncate max-w-xs">
                        {state.bootstrap.status} · {state.bootstrap.phase}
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
              </section>

              {/* Bootstrap Logs if any */}
              {state.bootstrap.logTail.length > 0 && (
                <section className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 space-y-2">
                  <h3 className="text-sm font-semibold text-white">Rehydration Log</h3>
                  <pre className="text-[11px] font-mono text-slate-300 bg-slate-950 p-3 rounded border border-slate-800 max-h-48 overflow-y-auto whitespace-pre-wrap">
                    {state.bootstrap.logTail.join('\n')}
                  </pre>
                </section>
              )}

              {/* Rust Workspace Crates Table */}
              <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-white">Excalidraw-rs Workspace Crates</h3>
                  <span className="text-xs font-mono text-slate-400 tabular-nums">
                    {state.crates.length} crates
                  </span>
                </div>
                <div className="divide-y divide-slate-800/80">
                  {state.crates.map((crate) => (
                    <div
                      key={crate.name}
                      className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 hover:bg-slate-800/30 text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="font-mono font-medium text-blue-300 w-32 shrink-0">
                          {crate.name}
                        </span>
                        <span className="text-slate-300">{crate.purpose}</span>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0">
                        {crate.path}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          )}

          {activeTab === 'workflows' && state && (
            <div className="space-y-6">
              <section className="p-5 rounded-lg border border-slate-800 bg-slate-900/40 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base font-semibold text-white">Archon Orchestrator Configuration</h3>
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
                      onClick={() => setActiveTab('archon-ui')}
                      className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0"
                    >
                      Open Archon UI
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
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">Archon Web Console</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {state.archon.webReady
                      ? `Live workflow monitor proxied from :${state.archon.webPort ?? 3090}`
                      : 'Archon server & prebuilt web UI are starting in the background...'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('overview')}
                  className="px-3 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 whitespace-nowrap shrink-0"
                >
                  Back to Factory Overview
                </button>
              </div>
              {state.archon.webReady ? (
                <div className="rounded-lg border border-slate-800 bg-slate-950 overflow-hidden h-[42rem]">
                  <iframe
                    src="/archon-ui/"
                    title="Archon Web UI"
                    className="w-full h-full border-0"
                  />
                </div>
              ) : (
                <div className="p-6 rounded-lg border border-slate-800 bg-slate-900/40 text-xs text-slate-300 space-y-2">
                  <p>Archon Web UI is still initializing on port {state.archon.webPort ?? 3090}.</p>
                  <p className="text-slate-400">
                    Click Refresh Status in a few seconds once background setup completes.
                  </p>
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
                    <h3 className="text-sm font-semibold text-white">Recent Commits</h3>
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
                    <h3 className="text-sm font-semibold text-white">Open Pull Requests</h3>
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
                    <h3 className="text-sm font-semibold text-white">GitHub Actions Workflows</h3>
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
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 min-h-[32rem]">
              <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800">
                  <h3 className="text-sm font-semibold text-white">Specs, ADRs & Session Log</h3>
                </div>
                <div className="divide-y divide-slate-800/80 max-h-[36rem] overflow-y-auto">
                  {state.documents.map((doc) => {
                    const active = doc.path === selectedDocPath;
                    return (
                      <button
                        key={doc.path}
                        type="button"
                        onClick={() => setSelectedDocPath(doc.path)}
                        className={`w-full px-4 py-2.5 text-left transition-colors ${
                          active ? 'bg-slate-800 text-white' : 'hover:bg-slate-800/40 text-slate-300'
                        }`}
                      >
                        <div className="text-xs font-medium truncate">{doc.title}</div>
                        <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                          {doc.kind} · {doc.path}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>

              <section className="lg:col-span-2 rounded-lg border border-slate-800 bg-slate-900/40 flex flex-col overflow-hidden">
                <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-mono text-slate-300 truncate">{selectedDocPath}</span>
                </div>
                <div className="p-4 flex-1 overflow-y-auto max-h-[36rem]">
                  {docLoading ? (
                    <p className="text-xs text-slate-400">Loading document...</p>
                  ) : (
                    <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap leading-relaxed">
                      {docContent}
                    </pre>
                  )}
                </div>
              </section>
            </div>
          )}

          {activeTab === 'preview' && state && (
            <div className="space-y-4">
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 flex items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-semibold text-white">Excalidraw-rs Deployed Build</h3>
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
              <div className="rounded-lg border border-slate-800 bg-white overflow-hidden h-[38rem]">
                <iframe
                  src={state.pagesUrl}
                  title="Excalidraw-rs GitHub Pages App"
                  className="w-full h-full border-0"
                />
              </div>
            </div>
          )}
        </main>
      </div>
    </div>
  );
}
