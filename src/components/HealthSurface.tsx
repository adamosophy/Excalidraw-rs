import { useEffect, useState } from 'react';
import {
  Activity,
  ArrowUpCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Database,
  ExternalLink,
  RotateCcw,
  Server,
  ShieldCheck,
  Terminal,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { ActivityMetricsTabs } from './ActivityMetricsTabs';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import { ProviderPoolPanel } from './ProviderPoolPanel';
import type {
  McpActivityEvent,
  McpServerActivity,
  MemoryHealth,
  ProviderPoolState,
  WorkspaceState,
} from '../types';

interface HealthSessionStatus {
  ok: boolean;
  engine?: string;
  postgresNodeId?: string | null;
  dbosSdkActive?: boolean;
  totalEvents?: number;
}

export interface HealthSurfaceProps {
  state: WorkspaceState | null;
  memoryHealth: MemoryHealth | null;
  pool: ProviderPoolState | null | undefined;
  readOnlyPool?: boolean;
  sessionToken?: string | null;
  opencodeModelsCount: number;
  upgradingToolId: string | null;
  upgradeNotice: string | null;
  upgradeError: string | null;
  onDismissUpgradeNotice: () => void;
  onDismissUpgradeError: () => void;
  onApproveUpgrade: (toolId: string) => Promise<void> | void;
  archonRestarting: boolean;
  onRestartArchon: () => Promise<void> | void;
  onOpenDocument: (docPath: string) => void;
  onRefreshPool: () => Promise<void> | void;
  onSavePoolEntry: (payload: {
    entryId?: string;
    serviceKind: 'inference' | 'database';
    provider: string;
    label: string;
    secret?: string;
    priority: number;
    enabled?: boolean;
    status?: string;
  }) => Promise<boolean>;
  onDeletePoolEntry: (entryId: string) => Promise<void>;
  onSyncPoolNodes: () => Promise<void>;
  isHeaderCollapsed: (panelId: string, fallback?: boolean) => boolean;
  isHeaderHelpOpen: (panelId: string) => boolean;
  toggleHeaderCollapsed: (panelId: string, fallback?: boolean) => void;
  toggleHeaderHelp: (panelId: string) => void;
  getServiceDisplayName: (name: string) => string;
  formatRelTime: (iso?: string) => string;
}

function getServiceDetails(
  srv: McpServerActivity,
  memoryHealth: MemoryHealth | null,
  state: WorkspaceState | null,
): { role: string; transport: string; scope: string } {
  if (srv.name === 'architecture-graph' || srv.name === 'ladybug-memory') {
    const g = memoryHealth?.architectureGraph;
    return {
      role: 'Embedded property-graph and full-text operational memory storing module dependencies, governing ADRs, and guardrails.',
      transport: 'Streamable HTTP (/mcp) & SSE (/sse) on 127.0.0.1:3177',
      scope: `${g?.crates ?? 0} modules · ${g?.docs ?? 0} docs · ${g?.lessons ?? 0} lessons`,
    };
  }
  if (srv.name === 'codebase-memory') {
    const repos = srv.indexedRepos || memoryHealth?.codebaseMemory?.projects || [];
    return {
      role: 'Structural code-symbol, caller, and Markdown heading indexer for active and reference repositories.',
      transport: 'Local stdio service',
      scope: repos.length > 0 ? repos.join(', ') : 'Awaiting index',
    };
  }
  const d = state?.archon.decision;
  return {
    role: 'Local Decision Evaluator handling lightweight classification and triage checks on CPU.',
    transport: 'Streamable HTTP (/mcp), SSE (/sse) & REST (/decide) on 127.0.0.1:3178',
    scope: `${d?.params || '144.3M'} · ${d?.backend || 'onnxruntime-cpu'}${d?.warmMs ? ` (${d.warmMs}ms)` : ''}`,
  };
}

export function HealthSurface({
  state,
  memoryHealth,
  pool,
  readOnlyPool = false,
  sessionToken = null,
  opencodeModelsCount,
  upgradingToolId,
  upgradeNotice,
  upgradeError,
  onDismissUpgradeNotice,
  onDismissUpgradeError,
  onApproveUpgrade,
  archonRestarting,
  onRestartArchon,
  onOpenDocument,
  onRefreshPool,
  onSavePoolEntry,
  onDeletePoolEntry,
  onSyncPoolNodes,
  isHeaderCollapsed,
  isHeaderHelpOpen,
  toggleHeaderCollapsed,
  toggleHeaderHelp,
  getServiceDisplayName,
  formatRelTime,
}: HealthSurfaceProps) {
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});
  const [sessionStatus, setSessionStatus] = useState<HealthSessionStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    const headers: Record<string, string> = {};
    if (sessionToken) headers['X-GitHub-Session'] = sessionToken;
    fetch('/api/session/status', {
      cache: 'no-store',
      headers: Object.keys(headers).length ? headers : undefined,
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: HealthSessionStatus | null) => {
        if (!cancelled && data && data.ok) {
          setSessionStatus(data);
        }
      })
      .catch(() => {
        // Non-blocking health read
      });
    return () => {
      cancelled = true;
    };
  }, [sessionToken, state?.updatedAt]);

  if (!state) {
    return (
      <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4">
        <div className="h-24 rounded-lg bg-slate-900 border border-slate-800 animate-pulse" />
        <div className="h-64 rounded-lg bg-slate-900 border border-slate-800 animate-pulse" />
      </div>
    );
  }

  const queuedUpgrades = state.queuedUpgrades || [];
  const tools = state.toolInventory ? Object.entries(state.toolInventory.tools) : [];
  const history = state.toolInventory?.history || [];
  const effectiveMcpServers =
    memoryHealth?.activity?.servers ||
    memoryHealth?.mcpServers.map((s) => ({
      name: s.name,
      status: s.status,
      stateLabel: s.status === 'connected' ? 'Ready' : s.status,
      indexedRepos: memoryHealth?.codebaseMemory?.projects || [],
      activeOp: null,
      lastEvent: null,
      recentEvents: [],
    })) ||
    [];
  const recentEvents = memoryHealth?.activity?.events || [];

  const upgradesCollapsed = isHeaderCollapsed('panel-health-upgrades', false);
  const servicesCollapsed = isHeaderCollapsed('panel-health-services', false);
  const poolCollapsed = isHeaderCollapsed('panel-health-pool', false);
  const runtimeCollapsed = isHeaderCollapsed('panel-health-runtime', false);
  const poolChipsCollapsed = isHeaderCollapsed('panel-pool-provider-chips', false);

  const connectedCount = effectiveMcpServers.filter((s) => s.status === 'connected').length;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
      {upgradeNotice && (
        <div className="px-4 py-2.5 rounded-lg border border-emerald-500/35 bg-emerald-950/25 flex items-center justify-between gap-3 text-xs text-emerald-300">
          <span>{upgradeNotice}</span>
          <button
            type="button"
            onClick={onDismissUpgradeNotice}
            aria-label="Dismiss upgrade notice"
            className="text-emerald-400 hover:text-emerald-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {upgradeError && (
        <div className="px-4 py-2.5 rounded-lg border border-rose-500/40 bg-rose-950/25 flex items-center justify-between gap-3 text-xs text-rose-200">
          <span>{upgradeError}</span>
          <button
            type="button"
            onClick={onDismissUpgradeError}
            aria-label="Dismiss upgrade error"
            className="text-rose-400 hover:text-rose-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 1. Component Inventory & Upgrade Queue (Sole Upgrade Surface) */}
      <CollapsibleSectionCard
        id="panel-health-upgrades"
        title="Component Inventory & Upgrade Queue"
        icon={<Wrench className="w-4 h-4 text-amber-400" />}
        explanation="Central queue for reviewing and approving component updates across ExoFactory's memory services, session engine, evaluator, orchestrator, and runtime tools, together with the full historical upgrade log."
        collapsed={upgradesCollapsed}
        helpOpen={isHeaderHelpOpen('panel-health-upgrades')}
        onToggleCollapse={() => toggleHeaderCollapsed('panel-health-upgrades', false)}
        onToggleHelp={() => toggleHeaderHelp('panel-health-upgrades')}
        rightMeta={
          <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums">
            {queuedUpgrades.length > 0 && (
              <span className="text-amber-300">{queuedUpgrades.length} awaiting approval</span>
            )}
            <span className="text-slate-400">
              {tools.length} tracked · {history.length} logged
            </span>
          </div>
        }
      >
        <div className="p-4 space-y-4">
          {queuedUpgrades.length > 0 ? (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/20 divide-y divide-amber-500/20">
              {queuedUpgrades.map((upg) => (
                <div
                  key={upg.toolId}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <ArrowUpCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="font-semibold text-[#e5e9f0]">{upg.toolName}</span>
                      <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                        {upg.currentVersion} -&gt; {upg.availableVersion}
                      </span>
                      {upg.releaseUrl && (
                        <a
                          href={upg.releaseUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-blue-300 hover:text-blue-200"
                        >
                          <span>Notes</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-400 pl-5">
                      {upg.upstream} · detected {formatRelTime(upg.detectedAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={upgradingToolId === upg.toolId}
                    onClick={() => void onApproveUpgrade(upg.toolId)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 text-xs font-medium disabled:opacity-50 shrink-0 cursor-pointer"
                  >
                    <ArrowUpCircle className="w-3.5 h-3.5" />
                    <span>
                      {upgradingToolId === upg.toolId ? 'Upgrading...' : 'Approve & Upgrade'}
                    </span>
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="px-3.5 py-2.5 rounded-lg border border-slate-800 bg-slate-900/35 flex items-center gap-2 text-xs text-slate-400">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>All tracked components are up to date.</span>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Tracked Components</span>
                <button
                  type="button"
                  onClick={() => onOpenDocument('docs/tool-inventory.md')}
                  className="text-[11px] font-mono text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Inventory log
                </button>
              </div>
              {tools.length > 0 ? (
                <div className="divide-y divide-slate-800/70 max-h-64 overflow-y-auto">
                  {tools.map(([id, info]) => {
                    const pending = queuedUpgrades.find((u) => u.toolId === id);
                    return (
                      <div
                        key={id}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-200 truncate">{info.name || id}</div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            {info.upstream || id}
                          </div>
                        </div>
                        <div className="text-right font-mono text-[11px] shrink-0 tabular-nums">
                          <div className={pending ? 'text-amber-300' : 'text-slate-300'}>
                            {info.version || 'installed'}
                            {pending ? ` -> ${pending.availableVersion}` : ''}
                          </div>
                          {info.updatedAt && (
                            <div className="text-slate-500">{formatRelTime(info.updatedAt)}</div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-3.5 text-xs text-slate-400">No inventory entries recorded yet.</div>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">Upgrade History</span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {history.length}
                </span>
              </div>
              {history.length > 0 ? (
                <div className="divide-y divide-slate-800/70 max-h-64 overflow-y-auto">
                  {[...history]
                    .reverse()
                    .slice(0, 40)
                    .map((entry, idx) => (
                      <div
                        key={`${entry.toolId}-${entry.timestamp}-${idx}`}
                        className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-slate-200 truncate">
                            {entry.toolName || entry.toolId}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400 truncate">
                            {entry.fromVersion ? `${entry.fromVersion} -> ` : ''}
                            {entry.toVersion || entry.reason}
                          </div>
                        </div>
                        <span className="text-[11px] font-mono text-slate-500 shrink-0 tabular-nums">
                          {formatRelTime(entry.timestamp)}
                        </span>
                      </div>
                    ))}
                </div>
              ) : (
                <div className="p-3.5 text-xs text-slate-400">No historical upgrades logged yet.</div>
              )}
            </div>
          </div>
        </div>
      </CollapsibleSectionCard>

      {/* 2. Background Services & Live Telemetry */}
      <CollapsibleSectionCard
        id="panel-health-services"
        title="MCP Services & Live Telemetry"
        icon={<Server className="w-4 h-4 text-emerald-400" />}
        explanation="Live status for ExoFactory's background MCP services, durable session storage engine, recent service operations, and operational latency/offload metrics."
        collapsed={servicesCollapsed}
        helpOpen={isHeaderHelpOpen('panel-health-services')}
        onToggleCollapse={() => toggleHeaderCollapsed('panel-health-services', false)}
        onToggleHelp={() => toggleHeaderHelp('panel-health-services')}
        rightMeta={
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {connectedCount}/{effectiveMcpServers.length} connected
          </span>
        }
      >
        <div className="p-4 space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
            {/* MCP Services + DBOS Session Engine */}
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs">
                <span className="font-semibold text-slate-200">MCP Services · Live Activity</span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {effectiveMcpServers.length + 1} engines
                </span>
              </div>
              <div className="divide-y divide-slate-800/70">
                {effectiveMcpServers.map((srv) => {
                  const connected = srv.status === 'connected';
                  const isExpanded = Boolean(expandedServers[srv.name]);
                  const details = getServiceDetails(srv, memoryHealth, state);
                  return (
                    <div key={srv.name}>
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedServers((prev) => ({ ...prev, [srv.name]: !prev[srv.name] }))
                        }
                        aria-expanded={isExpanded}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left hover:bg-slate-900/55 transition-colors text-xs cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span className="font-medium text-slate-200 truncate">
                            {getServiceDisplayName(srv.name)}
                          </span>
                          <span className="text-[11px] text-slate-400 truncate hidden sm:inline">
                            {srv.stateLabel}
                          </span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-[11px] shrink-0 ${
                            connected ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {connected ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{srv.activeOp ? srv.activeOp.op : srv.status}</span>
                        </span>
                      </button>
                      {isExpanded && (
                        <div className="px-4 py-3 bg-slate-900/45 border-t border-slate-800/60 space-y-2 text-xs">
                          <p className="text-slate-300 leading-relaxed">{details.role}</p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                            <div className="p-2 rounded border border-slate-800 bg-slate-950/60 font-mono text-slate-300 break-words">
                              {details.transport}
                            </div>
                            <div className="p-2 rounded border border-slate-800 bg-slate-950/60 text-slate-300 break-words">
                              {details.scope}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}

                {/* DBOS Session Engine Row */}
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span className="font-medium text-slate-200 truncate">
                      Durable Session Engine
                    </span>
                    <span className="text-[11px] font-mono text-slate-400 truncate">
                      {sessionStatus?.engine === 'postgres'
                        ? sessionStatus.postgresNodeId || 'PostgreSQL'
                        : 'SQLite WAL fallback'}
                    </span>
                  </div>
                  <span
                    className={`inline-flex items-center gap-1.5 font-mono text-[11px] shrink-0 ${
                      sessionStatus?.engine === 'postgres'
                        ? 'text-emerald-400'
                        : sessionStatus?.ok
                          ? 'text-amber-300'
                          : 'text-slate-400'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>
                      {sessionStatus
                        ? sessionStatus.engine === 'postgres'
                          ? 'PostgreSQL'
                          : 'SQLite'
                        : 'checking'}
                    </span>
                  </span>
                </div>
              </div>
            </div>

            {/* Recent Service Operations */}
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 overflow-hidden flex flex-col">
              <div className="px-3.5 py-2 border-b border-slate-800 flex items-center justify-between text-xs shrink-0">
                <span className="font-semibold text-slate-200 inline-flex items-center gap-2">
                  <Activity className="w-3.5 h-3.5 text-blue-400" />
                  <span>Recent Service Operations</span>
                </span>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {recentEvents.length}
                </span>
              </div>
              <div className="divide-y divide-slate-800/70 max-h-64 overflow-y-auto flex-1">
                {recentEvents.map((ev: McpActivityEvent) => (
                  <div
                    key={ev.id}
                    className="px-3.5 py-2 flex items-center justify-between gap-3 text-[11px] font-mono"
                  >
                    <div className="min-w-0 truncate text-slate-300">
                      <span className="text-slate-500">{getServiceDisplayName(ev.server)}:</span>{' '}
                      <span className="text-blue-300">{ev.op}</span>{' '}
                      <span className="text-slate-400">{ev.target}</span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0 text-slate-500 tabular-nums">
                      <span>{ev.durationMs}ms</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatRelTime(ev.ts)}
                      </span>
                    </div>
                  </div>
                ))}
                {recentEvents.length === 0 && (
                  <div className="p-3.5 text-xs text-slate-400">
                    Waiting for background service events...
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Operational Latency & Offload Telemetry (14px unified bars) */}
          <ActivityMetricsTabs
            scope="ops"
            effectiveActivity={memoryHealth?.activity ?? null}
            graph={null}
            memoryStats={memoryHealth?.architectureGraph ?? null}
            decision={state.archon.decision ?? null}
            totalCrates={state.crates.length}
            gridMode={isHeaderCollapsed('panel-health-telemetry-grid', false)}
            onToggleGridMode={() => toggleHeaderCollapsed('panel-health-telemetry-grid', false)}
            isPanelCollapsed={(id) => isHeaderCollapsed(id, false)}
            isHelpOpen={isHeaderHelpOpen}
            togglePanelCollapsed={(id) => toggleHeaderCollapsed(id, false)}
            togglePanelHelp={toggleHeaderHelp}
            getServerDisplayName={getServiceDisplayName}
          />
        </div>
      </CollapsibleSectionCard>

      {/* 3. Provider & Database Pool */}
      <CollapsibleSectionCard
        id="panel-health-pool"
        title="Provider & Database Pool"
        icon={<Database className="w-4 h-4 text-blue-400" />}
        explanation="Encrypted multi-key inference pool with automatic mid-session rotation and PostgreSQL 18 cluster failover."
        collapsed={poolCollapsed}
        helpOpen={isHeaderHelpOpen('panel-health-pool')}
        onToggleCollapse={() => toggleHeaderCollapsed('panel-health-pool', false)}
        onToggleHelp={() => toggleHeaderHelp('panel-health-pool')}
        rightMeta={
          <span className="text-[11px] font-mono text-slate-400 tabular-nums">
            {pool?.entries.length ?? 0} entries
          </span>
        }
      >
        <ProviderPoolPanel
          pool={pool}
          readOnly={readOnlyPool}
          chipsCollapsed={poolChipsCollapsed}
          onToggleChipsCollapsed={() => toggleHeaderCollapsed('panel-pool-provider-chips', false)}
          onRefresh={onRefreshPool}
          onSaveEntry={onSavePoolEntry}
          onDeleteEntry={onDeletePoolEntry}
          onSyncNodes={onSyncPoolNodes}
        />
      </CollapsibleSectionCard>

      {/* 4. Runtime, Host & Credential Readiness */}
      <CollapsibleSectionCard
        id="panel-health-runtime"
        title="Runtime, Host & Credential Readiness"
        icon={<Terminal className="w-4 h-4 text-slate-300" />}
        explanation="Host connectivity mode, installed execution runtime version, credential readiness flags, and self-healing monitor status."
        collapsed={runtimeCollapsed}
        helpOpen={isHeaderHelpOpen('panel-health-runtime')}
        onToggleCollapse={() => toggleHeaderCollapsed('panel-health-runtime', false)}
        onToggleHelp={() => toggleHeaderHelp('panel-health-runtime')}
        rightMeta={
          <span className="text-[11px] font-mono text-slate-400">
            {state.hostMode === 'gateway'
              ? 'Direct Host'
              : state.hostMode === 'remote'
                ? `Remote · ${state.remoteHost || 'exosystems.net'}`
                : state.hostMode === 'standby'
                  ? 'Thin Standby'
                  : 'Local Runtime'}
          </span>
        }
      >
        <div className="p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
          <div className="p-3.5 rounded-lg border border-slate-800 bg-slate-950/60 space-y-2.5 text-xs">
            <div className="flex items-center justify-between">
              <h4 className="font-semibold text-[#e5e9f0]">Agent Execution Runtime</h4>
              {state.hostMode !== 'standby' && (
                <button
                  type="button"
                  disabled={archonRestarting}
                  onClick={() => void onRestartArchon()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-slate-700 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <RotateCcw className={`w-3 h-3 ${archonRestarting ? 'animate-spin' : ''}`} />
                  <span>{archonRestarting ? 'Restarting...' : 'Restart Orchestrator'}</span>
                </button>
              )}
            </div>
            <div className="font-mono text-sm font-semibold text-[#e5e9f0] tabular-nums">
              {state.archon.opencodeVersion}
            </div>
            <div className="text-[11px] text-blue-300 tabular-nums">
              {opencodeModelsCount} Free Tier Models available
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              L: {state.archon.tiers.large.model} · D: local/julia-1-onnx
            </div>
            <div className="pt-2 border-t border-slate-800/80 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-slate-400">Service Monitor</span>
              <span className="font-mono text-emerald-400 truncate">
                {state.monitor?.healingAction || `${state.bootstrap.status} · ${state.bootstrap.phase}`}
              </span>
            </div>
          </div>

          <div className="p-3.5 rounded-lg border border-slate-800 bg-slate-950/60 space-y-2 text-xs">
            <h4 className="font-semibold text-[#e5e9f0] mb-2">Environment &amp; Credentials</h4>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Host Mode</span>
              <span className="font-mono text-emerald-400">
                {state.hostMode === 'gateway'
                  ? 'Direct Host (exosystems.net)'
                  : state.hostMode === 'remote'
                    ? `Remote (${state.remoteHost || 'exosystems.net'})`
                    : state.hostMode === 'standby'
                      ? 'Thin Standby'
                      : 'Local Container'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">GITHUB_PAT</span>
              <span
                className={`font-mono ${
                  state.github.authenticated ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                {state.github.authenticated ? 'Present' : 'Not set'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">OPENCODE_API_KEY</span>
              <span
                className={`font-mono ${
                  state.github.opencodeKeyPresent ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {state.github.opencodeKeyPresent ? 'Present' : 'Pool / optional'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">GEMINI_API_KEY</span>
              <span
                className={`font-mono ${
                  state.github.geminiKeyPresent ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {state.github.geminiKeyPresent ? 'Present' : 'Not set'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">Pool Coordinator</span>
              <span
                className={`font-mono ${
                  pool?.coordinatorReachable
                    ? 'text-emerald-400'
                    : pool?.coordinatorConfigured
                      ? 'text-amber-400'
                      : 'text-slate-400'
                }`}
              >
                {pool?.coordinatorReachable
                  ? `Connected (${pool.nodeId || 'pg-alibaba-01'})`
                  : pool?.coordinatorConfigured
                    ? 'Unreachable'
                    : 'Local host store'}
              </span>
            </div>
          </div>
        </div>
      </CollapsibleSectionCard>
    </div>
  );
}
