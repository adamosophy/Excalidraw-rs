import { useState, type FormEvent } from 'react';
import { Database, KeyRound, Plus, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { PoolEntrySummary, ProviderPoolState } from '../types';

export interface ProviderPoolPanelProps {
  pool: ProviderPoolState | null | undefined;
  readOnly?: boolean;
  onRefresh: () => Promise<void> | void;
  onSaveEntry: (payload: {
    entryId?: string;
    serviceKind: 'inference' | 'database';
    provider: string;
    label: string;
    secret?: string;
    priority: number;
    enabled?: boolean;
    status?: string;
  }) => Promise<boolean>;
  onDeleteEntry: (entryId: string) => Promise<void>;
  onSyncNodes: () => Promise<void>;
}

const KNOWN_PROVIDERS = [
  { id: 'opencode', label: 'OpenCode' },
  { id: 'nvidia', label: 'NVIDIA' },
  { id: 'openrouter', label: 'OpenRouter' },
  { id: 'custom', label: 'Custom Provider' },
];

function getStatusBadgeClass(status: string, enabled: boolean): string {
  if (!enabled || status === 'disabled') {
    return 'border-slate-700 bg-slate-900/70 text-slate-400';
  }
  if (status === 'healthy') {
    return 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300';
  }
  if (status === 'rate_limited') {
    return 'border-amber-500/40 bg-amber-950/35 text-amber-300';
  }
  if (status === 'exhausted' || status === 'offline') {
    return 'border-rose-500/40 bg-rose-950/35 text-rose-300';
  }
  return 'border-slate-700 bg-slate-900/60 text-slate-300';
}

function formatStatusLabel(entry: PoolEntrySummary): string {
  if (!entry.enabled) return 'Paused';
  if (entry.status === 'rate_limited') return 'Cooldown';
  if (entry.status === 'exhausted') return 'Exhausted';
  if (entry.status === 'offline') return 'Offline';
  return 'Healthy';
}

export function ProviderPoolPanel({
  pool,
  readOnly = false,
  onRefresh,
  onSaveEntry,
  onDeleteEntry,
  onSyncNodes,
}: ProviderPoolPanelProps) {
  const [selectedProvider, setSelectedProvider] = useState('opencode');
  const [customProvider, setCustomProvider] = useState('');
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [priority, setPriority] = useState('20');
  const [submitting, setSubmitting] = useState(false);
  const [syncingNodes, setSyncingNodes] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const entries = pool?.entries || [];
  const inferenceEntries = entries.filter((e) => e.serviceKind === 'inference');
  const databaseEntries = entries.filter((e) => e.serviceKind === 'database');
  const providerGroups = pool?.providers || [];

  const handleAddKey = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;
    const resolvedProvider =
      selectedProvider === 'custom'
        ? customProvider.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
        : selectedProvider;
    if (!resolvedProvider || !label.trim() || !secret.trim()) return;
    setSubmitting(true);
    try {
      const ok = await onSaveEntry({
        serviceKind: 'inference',
        provider: resolvedProvider,
        label: label.trim(),
        secret: secret.trim(),
        priority: Math.max(1, Math.min(999, Number(priority) || 20)),
        enabled: true,
        status: 'healthy',
      });
      if (ok) {
        setLabel('');
        setSecret('');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTriggerSync = async () => {
    if (readOnly || syncingNodes) return;
    setSyncingNodes(true);
    try {
      await onSyncNodes();
    } finally {
      setSyncingNodes(false);
    }
  };

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="p-4 space-y-5">
      {/* Provider Capacity Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {providerGroups.map((grp) => (
            <div
              key={grp.provider}
              className="px-3 py-1.5 rounded border border-slate-800 bg-slate-900/60 flex items-center gap-2 text-xs"
            >
              <span className="font-medium text-slate-200">{grp.label}</span>
              <span
                className={`font-mono text-[11px] tabular-nums ${
                  grp.healthyKeys > 0 ? 'text-emerald-400' : 'text-slate-400'
                }`}
              >
                {grp.healthyKeys}/{grp.totalKeys} active
              </span>
              {grp.coolingDownKeys > 0 && (
                <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                  · {grp.coolingDownKeys} cooldown
                </span>
              )}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-mono text-slate-400">
            Registry: {pool?.source === 'coordinator' ? `Coordinator (${pool.nodeId || 'pg-alibaba-01'})` : 'Host Store'}
          </span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void handleRefresh()}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Two-Column Pool Layout: Inference Keys + Database Cluster */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
        {/* Inference Key Pool */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-400" />
              <h4 className="text-xs font-semibold text-[#e5e9f0]">Inference API Key Slots</h4>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {inferenceEntries.length} configured
            </span>
          </div>

          {inferenceEntries.length === 0 ? (
            <div className="px-3 py-4 rounded border border-slate-800/80 bg-slate-900/30 text-xs text-slate-400">
              No pooled inference keys registered yet. Add OpenCode, NVIDIA, or OpenRouter keys below for automatic mid-session rotation.
            </div>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-0.5">
              {inferenceEntries.map((entry) => (
                <div
                  key={entry.entryId}
                  className="px-3 py-2 rounded border border-slate-800 bg-slate-900/45 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-200 truncate">{entry.label}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono uppercase text-slate-300">
                        {entry.provider}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${getStatusBadgeClass(
                          entry.status,
                          entry.enabled,
                        )}`}
                      >
                        {formatStatusLabel(entry)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
                      <span>{entry.secretPreview || '****'}</span>
                      <span>Priority {entry.priority}</span>
                      {entry.failureCount > 0 && (
                        <span className="text-amber-300">{entry.failureCount} failures</span>
                      )}
                      {entry.secretSource === 'env' && <span>Host Env</span>}
                    </div>
                  </div>
                  {!readOnly && entry.secretSource !== 'env' && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void onSaveEntry({
                            entryId: entry.entryId,
                            serviceKind: 'inference',
                            provider: entry.provider,
                            label: entry.label,
                            priority: entry.priority,
                            enabled: !entry.enabled,
                            status: !entry.enabled ? 'healthy' : 'disabled',
                          })
                        }
                        className="px-2 py-1 rounded border border-slate-700 text-[11px] text-slate-200 hover:bg-slate-800"
                      >
                        {entry.enabled ? 'Pause' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remove ${entry.label}`}
                        onClick={() => void onDeleteEntry(entry.entryId)}
                        className="p-1 rounded border border-slate-800 text-slate-400 hover:text-rose-300 hover:border-rose-500/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}

          {!readOnly && (
            <form onSubmit={(e) => void handleAddKey(e)} className="pt-2 border-t border-slate-800/80 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={selectedProvider}
                  onChange={(e) => setSelectedProvider(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-blue-500"
                >
                  {KNOWN_PROVIDERS.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                {selectedProvider === 'custom' ? (
                  <input
                    type="text"
                    placeholder="Provider slug (e.g. groq)"
                    value={customProvider}
                    onChange={(e) => setCustomProvider(e.target.value)}
                    required
                    className="px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                ) : (
                  <input
                    type="text"
                    placeholder="Slot label (e.g. Key 2)"
                    value={label}
                    onChange={(e) => setLabel(e.target.value)}
                    required
                    className="px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                )}
              </div>
              {selectedProvider === 'custom' && (
                <input
                  type="text"
                  placeholder="Slot label (e.g. Key 1)"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  required
                  className="w-full px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="API Key (stored encrypted server-side)"
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  required
                  className="flex-1 min-w-[180px] px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
                <input
                  type="number"
                  min={1}
                  max={999}
                  title="Priority (lower selects first)"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value)}
                  className="w-20 px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="submit"
                  disabled={submitting || !label.trim() || !secret.trim()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Saving...' : 'Add Key'}</span>
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Keys are AES-256-GCM encrypted on the host coordinator and never returned to the browser.</span>
              </div>
            </form>
          )}
        </div>

        {/* Database Pool & Recovery Peers */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-emerald-400" />
              <h4 className="text-xs font-semibold text-[#e5e9f0]">PostgreSQL 18 Cluster Pool</h4>
            </div>
            {!readOnly && (
              <button
                type="button"
                disabled={syncingNodes || !pool?.coordinatorConfigured}
                title={
                  pool?.coordinatorConfigured
                    ? 'Synchronize active Neon databases to standby backup peer'
                    : 'Configure the shared pool coordinator on the gateway host to trigger remote backup sync'
                }
                onClick={() => void handleTriggerSync()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingNodes ? 'animate-spin' : ''}`} />
                <span>{syncingNodes ? 'Syncing...' : 'Sync Backup Peer'}</span>
              </button>
            )}
          </div>

          <div className="space-y-2">
            {databaseEntries.map((db) => {
              const pct =
                typeof db.usageRatio === 'number' && Number.isFinite(db.usageRatio)
                  ? `${Math.round(db.usageRatio * 100)}% compute`
                  : null;
              const pgVer =
                db.metadata && typeof db.metadata.pgVersion === 'string'
                  ? `PG ${db.metadata.pgVersion}`
                  : 'PG 18';
              return (
                <div
                  key={db.entryId}
                  className="px-3 py-2.5 rounded border border-slate-800 bg-slate-900/45 flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-slate-100">{db.label}</span>
                      <span className="px-1.5 py-0.5 rounded bg-slate-800 text-[10px] font-mono text-slate-300">
                        {db.provider} · {pgVer}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded border text-[10px] font-medium ${getStatusBadgeClass(
                          db.status,
                          db.enabled,
                        )}`}
                      >
                        {formatStatusLabel(db)}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-400">
                      <span>{db.roleOrTier || 'pool-node'}</span>
                      <span>Priority {db.priority}</span>
                      {pct && <span>{pct}</span>}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
