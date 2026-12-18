import { useMemo, useState, type FormEvent } from 'react';
import {
  Database,
  Filter,
  KeyRound,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import type { PoolEntrySummary, ProviderPoolState } from '../types';

export interface ProviderPoolPanelProps {
  pool: ProviderPoolState | null | undefined;
  readOnly?: boolean;
  chipsCollapsed: boolean;
  chipsHelpOpen: boolean;
  onToggleChipsCollapsed: () => void;
  onToggleChipsHelp: () => void;
  onRefresh: () => Promise<void> | void;
  onSaveEntry: (payload: {
    entryId?: string;
    serviceKind: 'inference' | 'database';
    provider: string;
    label: string;
    roleOrTier?: string;
    endpointUrl?: string;
    secret?: string;
    priority: number;
    enabled?: boolean;
    status?: string;
    metadata?: Record<string, unknown>;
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

function formatProviderLabel(provider: string): string {
  const lower = provider.toLowerCase();
  if (lower === 'opencode') return 'OpenCode';
  if (lower === 'nvidia') return 'NVIDIA';
  if (lower === 'openrouter') return 'OpenRouter';
  if (lower === 'neon') return 'Neon';
  if (lower === 'postgresql' || lower === 'postgres') return 'PostgreSQL';
  return provider.charAt(0).toUpperCase() + provider.slice(1);
}

function ProviderAvatar({
  provider,
  kind = 'inference',
  size = 'sm',
}: {
  provider: string;
  kind?: 'inference' | 'database';
  size?: 'xs' | 'sm';
}) {
  const p = provider.toLowerCase();
  const box = size === 'xs' ? 'w-4 h-4' : 'w-5 h-5';
  const glyph = size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3';

  if (p === 'opencode') {
    return (
      <span
        aria-hidden="true"
        className={`${box} rounded bg-slate-800 border border-slate-600/80 inline-flex items-center justify-center shrink-0`}
      >
        <svg viewBox="0 0 16 16" className={glyph} fill="none">
          <rect x="2.5" y="2.5" width="11" height="11" rx="2" stroke="#e2e8f0" strokeWidth="1.8" />
          <rect x="6" y="6" width="4" height="4" rx="0.5" fill="#60a5fa" />
        </svg>
      </span>
    );
  }
  if (p === 'nvidia') {
    return (
      <span
        aria-hidden="true"
        className={`${box} rounded bg-[#142900] border border-[#76b900]/50 inline-flex items-center justify-center shrink-0`}
      >
        <svg viewBox="0 0 16 16" className={glyph} fill="none">
          <path
            d="M2.2 8.2C3.6 5.2 6.2 3.8 9.2 4.3c2.2.35 3.6 1.7 4.6 3.5-1.4 2.8-4.1 4.2-7.1 3.7-2-.3-3.5-1.5-4.5-3.3Z"
            stroke="#76b900"
            strokeWidth="1.5"
          />
          <circle cx="8.2" cy="8" r="1.8" fill="#76b900" />
        </svg>
      </span>
    );
  }
  if (p === 'openrouter') {
    return (
      <span
        aria-hidden="true"
        className={`${box} rounded bg-indigo-950/80 border border-indigo-400/50 inline-flex items-center justify-center shrink-0`}
      >
        <svg viewBox="0 0 16 16" className={glyph} fill="none">
          <path
            d="M2.5 8h4.5l3-4h3.5M7 8l3 4h3.5"
            stroke="#a5b4fc"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="2.5" cy="8" r="1.2" fill="#a5b4fc" />
        </svg>
      </span>
    );
  }
  if (p === 'neon') {
    return (
      <span
        aria-hidden="true"
        className={`${box} rounded bg-emerald-950/80 border border-emerald-400/50 inline-flex items-center justify-center shrink-0`}
      >
        <svg viewBox="0 0 16 16" className={glyph} fill="none">
          <path
            d="M3 12.5V3.5l10 9V3.5"
            stroke="#34d399"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    );
  }
  if (p === 'postgresql' || p === 'postgres') {
    return (
      <span
        aria-hidden="true"
        className={`${box} rounded bg-sky-950/80 border border-sky-400/50 inline-flex items-center justify-center shrink-0`}
      >
        <Database className={`${glyph} text-sky-300`} />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`${box} rounded bg-slate-800 border border-slate-700 inline-flex items-center justify-center shrink-0`}
    >
      {kind === 'database' ? (
        <Database className={`${glyph} text-slate-300`} />
      ) : (
        <KeyRound className={`${glyph} text-slate-300`} />
      )}
    </span>
  );
}

function getStatusDotClass(status: string, enabled: boolean): string {
  if (!enabled || status === 'disabled') return 'bg-slate-500';
  if (status === 'healthy') return 'bg-emerald-400';
  if (status === 'rate_limited') return 'bg-amber-400';
  if (status === 'exhausted' || status === 'offline') return 'bg-rose-400';
  return 'bg-slate-400';
}

function getStatusBadgeClass(status: string, enabled: boolean): string {
  if (!enabled || status === 'disabled') {
    return 'border-slate-700 bg-slate-900/70 text-slate-400';
  }
  if (status === 'rate_limited') {
    return 'border-amber-500/40 bg-amber-950/35 text-amber-300';
  }
  if (status === 'exhausted' || status === 'offline') {
    return 'border-rose-500/40 bg-rose-950/35 text-rose-300';
  }
  return 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300';
}

function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes >= 10 * 1024 ** 3 ? 0 : 1)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(bytes >= 100 * 1024 ** 2 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${Math.round(bytes)} B`;
}

function getQuotaPctColorClass(pct: number): string {
  if (pct >= 90) return 'text-rose-400';
  if (pct >= 75) return 'text-orange-400';
  if (pct >= 60) return 'text-amber-300';
  return 'text-blue-400';
}

function formatStatusLabel(entry: PoolEntrySummary): string {
  if (!entry.enabled) return 'Paused';
  if (entry.status === 'rate_limited') return 'Cooldown';
  if (entry.status === 'exhausted') {
    const pct =
      typeof entry.usageRatio === 'number' && Number.isFinite(entry.usageRatio)
        ? Math.min(100, Math.max(0, Math.round(entry.usageRatio * 100)))
        : 100;
    return `${pct}%`;
  }
  if (entry.status === 'offline') return 'Offline';
  return 'Healthy';
}

function getCleanEntryTitle(entry: PoolEntrySummary): string {
  return entry.label;
}

export function ProviderPoolPanel({
  pool,
  readOnly = false,
  chipsCollapsed,
  chipsHelpOpen,
  onToggleChipsCollapsed,
  onToggleChipsHelp,
  onRefresh,
  onSaveEntry,
  onDeleteEntry,
  onSyncNodes,
}: ProviderPoolPanelProps) {
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);
  const [editingEntryId, setEditingEntryId] = useState<string | null>(null);
  const [editingEnabled, setEditingEnabled] = useState(true);
  const [editingStatus, setEditingStatus] = useState('healthy');
  const [selectedProvider, setSelectedProvider] = useState('opencode');
  const [customProvider, setCustomProvider] = useState('');
  const [label, setLabel] = useState('');
  const [secret, setSecret] = useState('');
  const [priority, setPriority] = useState('20');
  const [submitting, setSubmitting] = useState(false);

  const [editingDb, setEditingDb] = useState<PoolEntrySummary | null>(null);
  const [addingDb, setAddingDb] = useState(false);
  const [dbProvider, setDbProvider] = useState('neon');
  const [dbLabel, setDbLabel] = useState('');
  const [dbRole, setDbRole] = useState('serverless-pool');
  const [dbEndpoint, setDbEndpoint] = useState('');
  const [dbProjectId, setDbProjectId] = useState('');
  const [dbBranch, setDbBranch] = useState('main');
  const [dbSecret, setDbSecret] = useState('');
  const [dbPriority, setDbPriority] = useState('50');
  const [dbEnabled, setDbEnabled] = useState(true);
  const [savingDb, setSavingDb] = useState(false);

  const [syncingNodes, setSyncingNodes] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const entries = pool?.entries || [];
  const inferenceEntries = useMemo(
    () => entries.filter((e) => e.serviceKind === 'inference'),
    [entries],
  );
  const databaseEntries = useMemo(
    () => entries.filter((e) => e.serviceKind === 'database'),
    [entries],
  );

  const filterChips = useMemo(() => {
    const byProvider = new Map<
      string,
      { provider: string; label: string; kind: 'inference' | 'database'; active: number; total: number; cooldown: number }
    >();

    for (const grp of pool?.providers || []) {
      const key = grp.provider.toLowerCase();
      byProvider.set(key, {
        provider: key,
        label: grp.label || formatProviderLabel(key),
        kind: 'inference',
        active: grp.healthyKeys,
        total: grp.totalKeys,
        cooldown: grp.coolingDownKeys,
      });
    }

    for (const e of inferenceEntries) {
      const key = e.provider.toLowerCase();
      if (!byProvider.has(key)) {
        const groupRows = inferenceEntries.filter((r) => r.provider.toLowerCase() === key);
        byProvider.set(key, {
          provider: key,
          label: formatProviderLabel(key),
          kind: 'inference',
          active: groupRows.filter((r) => r.enabled && r.status === 'healthy').length,
          total: groupRows.length,
          cooldown: groupRows.filter((r) => r.enabled && r.status === 'rate_limited').length,
        });
      }
    }

    for (const db of databaseEntries) {
      const key = db.provider.toLowerCase();
      const existing = byProvider.get(key);
      const isHealthy = db.enabled && db.status === 'healthy';
      if (existing) {
        existing.total += 1;
        if (isHealthy) existing.active += 1;
      } else {
        byProvider.set(key, {
          provider: key,
          label: formatProviderLabel(key),
          kind: 'database',
          active: isHealthy ? 1 : 0,
          total: 1,
          cooldown: 0,
        });
      }
    }

    return Array.from(byProvider.values());
  }, [pool?.providers, inferenceEntries, databaseEntries]);

  const activeSet = useMemo(() => new Set(selectedProviders), [selectedProviders]);
  const hasFilter = activeSet.size > 0;

  const visibleInference = useMemo(
    () =>
      hasFilter
        ? inferenceEntries.filter((e) => activeSet.has(e.provider.toLowerCase()))
        : inferenceEntries,
    [inferenceEntries, activeSet, hasFilter],
  );

  const visibleDatabases = useMemo(
    () =>
      hasFilter
        ? databaseEntries.filter((e) => activeSet.has(e.provider.toLowerCase()))
        : databaseEntries,
    [databaseEntries, activeSet, hasFilter],
  );

  const toggleProviderChip = (providerKey: string) => {
    setSelectedProviders((prev) =>
      prev.includes(providerKey)
        ? prev.filter((k) => k !== providerKey)
        : [...prev, providerKey],
    );
  };

  const startEditInference = (entry: PoolEntrySummary) => {
    if (readOnly || entry.secretSource === 'env') return;
    const norm = entry.provider.toLowerCase();
    const isKnown = KNOWN_PROVIDERS.some((p) => p.id !== 'custom' && p.id === norm);
    setEditingEntryId(entry.entryId);
    setEditingEnabled(entry.enabled);
    setEditingStatus(entry.status || (entry.enabled ? 'healthy' : 'disabled'));
    setSelectedProvider(isKnown ? norm : 'custom');
    setCustomProvider(isKnown ? '' : norm);
    setLabel(entry.label);
    setPriority(String(entry.priority ?? 20));
    setSecret('');
  };

  const resetInferenceForm = () => {
    setEditingEntryId(null);
    setEditingEnabled(true);
    setEditingStatus('healthy');
    setSelectedProvider('opencode');
    setCustomProvider('');
    setLabel('');
    setSecret('');
    setPriority('20');
  };

  const handleSaveInference = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || submitting) return;
    const resolvedProvider =
      selectedProvider === 'custom'
        ? customProvider.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
        : selectedProvider;
    const trimmedLabel = label.trim();
    const trimmedSecret = secret.trim();
    if (!resolvedProvider || !trimmedLabel) return;
    if (!editingEntryId && !trimmedSecret) return;
    setSubmitting(true);
    try {
      const ok = await onSaveEntry({
        ...(editingEntryId ? { entryId: editingEntryId } : {}),
        serviceKind: 'inference',
        provider: resolvedProvider,
        label: trimmedLabel,
        ...(trimmedSecret ? { secret: trimmedSecret } : {}),
        priority: Math.max(1, Math.min(999, Number(priority) || 20)),
        enabled: editingEntryId ? editingEnabled : true,
        status: editingEntryId ? editingStatus : 'healthy',
      });
      if (ok) {
        resetInferenceForm();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const startEditDb = (db: PoolEntrySummary) => {
    if (readOnly) return;
    setAddingDb(false);
    setEditingDb(db);
    setDbProvider(db.provider.toLowerCase());
    setDbLabel(db.label);
    setDbRole(db.roleOrTier || 'pool-node');
    setDbEndpoint(db.endpointUrl || '');
    setDbProjectId(typeof db.metadata?.projectId === 'string' ? db.metadata.projectId : '');
    setDbBranch(typeof db.metadata?.branchName === 'string' ? db.metadata.branchName : 'main');
    setDbSecret('');
    setDbPriority(String(db.priority ?? 50));
    setDbEnabled(db.enabled);
  };

  const startAddDb = () => {
    if (readOnly) return;
    setEditingDb(null);
    setAddingDb(true);
    setDbProvider('neon');
    setDbLabel('');
    setDbRole('serverless-pool');
    setDbEndpoint('');
    setDbProjectId('');
    setDbBranch('main');
    setDbSecret('');
    setDbPriority('60');
    setDbEnabled(true);
  };

  const closeDbForm = () => {
    setEditingDb(null);
    setAddingDb(false);
    setDbSecret('');
  };

  const handleSaveDb = async (e: FormEvent) => {
    e.preventDefault();
    if (readOnly || (!editingDb && !addingDb) || savingDb) return;
    const cleanLabel = dbLabel.trim();
    if (!cleanLabel) return;
    const trimmedSecret = dbSecret.trim();
    if (addingDb && dbProvider === 'neon' && !dbProjectId.trim()) return;
    setSavingDb(true);
    try {
      const metadata: Record<string, unknown> = editingDb?.metadata ? { ...editingDb.metadata } : {};
      if (dbProvider === 'neon') {
        if (dbProjectId.trim()) metadata.projectId = dbProjectId.trim();
        if (dbBranch.trim()) metadata.branchName = dbBranch.trim();
      }
      const ok = await onSaveEntry({
        ...(editingDb ? { entryId: editingDb.entryId } : {}),
        serviceKind: 'database',
        provider: dbProvider,
        label: cleanLabel,
        roleOrTier: dbRole.trim() || (dbProvider === 'neon' ? 'serverless-pool' : 'pool-node'),
        ...(dbEndpoint.trim() ? { endpointUrl: dbEndpoint.trim() } : {}),
        ...(trimmedSecret ? { secret: trimmedSecret } : {}),
        ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
        priority: Math.max(1, Math.min(999, Number(dbPriority) || 50)),
        enabled: dbEnabled,
        status: dbEnabled
          ? editingDb && editingDb.status !== 'disabled'
            ? editingDb.status
            : 'healthy'
          : 'disabled',
      });
      if (ok) {
        closeDbForm();
      }
    } finally {
      setSavingDb(false);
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
    <div className="p-4 space-y-4">
      {/* Collapsible Multi-Select Provider Filter Chips (canonical ExoFactory header, DB-persisted) */}
      <CollapsibleSectionCard
        id="panel-pool-provider-chips"
        title="Providers"
        icon={<Filter className="w-3.5 h-3.5 text-slate-300" />}
        explanation="Pick one or more providers to narrow down the API keys and database nodes shown below. The counts on each chip show how many entries are currently healthy out of the total registered."
        collapsed={chipsCollapsed}
        helpOpen={chipsHelpOpen}
        onToggleCollapse={onToggleChipsCollapsed}
        onToggleHelp={onToggleChipsHelp}
        titleSuffix={
          hasFilter ? (
            <span className="text-[11px] font-mono text-blue-300 tabular-nums">
              · {activeSet.size} selected
            </span>
          ) : undefined
        }
        rightMeta={
          <div className="flex items-center gap-2 shrink-0">
            {hasFilter && (
              <button
                type="button"
                onClick={() => setSelectedProviders([])}
                className="text-[11px] text-slate-300 hover:text-white underline underline-offset-2 cursor-pointer"
              >
                Clear
              </button>
            )}
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {filterChips.length} providers · {entries.length} entries
            </span>
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void handleRefresh()}
              aria-label="Refresh pool status"
              title="Refresh"
              className="inline-flex items-center justify-center p-1 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      >
        <div
          id="pool-provider-chips-body"
          role="group"
          aria-label="Filter entries by provider"
          className="px-3.5 py-3 flex flex-wrap items-center gap-2"
        >
          {filterChips.map((chip) => {
            const selected = activeSet.has(chip.provider);
            return (
              <button
                key={chip.provider}
                type="button"
                aria-pressed={selected}
                onClick={() => toggleProviderChip(chip.provider)}
                className={`px-2.5 py-1.5 rounded-md border flex items-center gap-2 text-xs transition-colors cursor-pointer ${
                  selected
                    ? 'border-blue-500/70 bg-blue-600/20 text-[#e5e9f0]'
                    : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700 hover:bg-slate-800/70'
                }`}
              >
                <ProviderAvatar provider={chip.provider} kind={chip.kind} size="xs" />
                <span className="font-medium">{chip.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    chip.active > 0 ? 'text-emerald-400' : 'text-slate-500'
                  }`}
                >
                  {chip.active}/{chip.total}
                </span>
                {chip.cooldown > 0 && (
                  <span className="font-mono text-[11px] text-amber-300 tabular-nums">
                    · {chip.cooldown}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </CollapsibleSectionCard>

      {/* Stacked Pool Layout: Inference API Keys first, PostgreSQL Cluster Pool below */}
      <div className="space-y-4">
        {/* Inference Key Pool */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-400" />
              <h4 className="text-xs font-semibold text-[#e5e9f0]">Inference API Keys</h4>
            </div>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {hasFilter
                ? `${visibleInference.length}/${inferenceEntries.length}`
                : `${inferenceEntries.length}`}
            </span>
          </div>

          {visibleInference.length === 0 ? (
            <div className="px-3 py-4 rounded border border-slate-800/80 bg-slate-900/30 text-xs text-slate-400">
              {hasFilter
                ? 'No inference keys match the selected providers.'
                : 'No pooled inference keys registered yet.'}
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
              {visibleInference.map((entry) => {
                const isHealthy = entry.enabled && entry.status === 'healthy';
                const statusLabel = formatStatusLabel(entry);
                const isEditable = !readOnly && entry.secretSource !== 'env';
                const isSelected = editingEntryId === entry.entryId;
                return (
                  <div
                    key={entry.entryId}
                    role={isEditable ? 'button' : undefined}
                    tabIndex={isEditable ? 0 : undefined}
                    onClick={isEditable ? () => startEditInference(entry) : undefined}
                    onKeyDown={
                      isEditable
                        ? (ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              startEditInference(entry);
                            }
                          }
                        : undefined
                    }
                    title={isEditable ? 'Click to edit key' : undefined}
                    className={`px-3 py-2 rounded border flex items-center justify-between gap-2 text-xs transition-colors ${
                      isSelected
                        ? 'border-blue-500/80 bg-blue-950/25'
                        : isEditable
                          ? 'border-slate-800 bg-slate-900/45 hover:border-slate-700 hover:bg-slate-900/80 cursor-pointer'
                          : 'border-slate-800 bg-slate-900/45'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <ProviderAvatar provider={entry.provider} kind="inference" />
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
                        <span className="text-[13px] font-semibold text-slate-100 truncate">
                          {getCleanEntryTitle(entry)}
                        </span>
                        <span className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          {entry.secretPreview || '****'}
                        </span>
                        <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                          P{entry.priority}
                        </span>
                        {entry.failureCount > 0 && (
                          <span className="text-xs font-mono text-amber-300 tabular-nums whitespace-nowrap">
                            {entry.failureCount} err
                          </span>
                        )}
                        {entry.secretSource === 'env' && (
                          <span className="text-xs text-slate-500 whitespace-nowrap">host env</span>
                        )}
                        {isHealthy ? (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 self-center ${getStatusDotClass(
                              entry.status,
                              entry.enabled,
                            )}`}
                            title={statusLabel}
                            aria-label={statusLabel}
                          />
                        ) : (
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[11px] font-medium shrink-0 self-center ${getStatusBadgeClass(
                              entry.status,
                              entry.enabled,
                            )}`}
                          >
                            {statusLabel}
                          </span>
                        )}
                      </div>
                    </div>
                    {isEditable && (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          aria-label={
                            entry.enabled ? `Pause ${entry.label}` : `Resume ${entry.label}`
                          }
                          title={entry.enabled ? 'Pause' : 'Resume'}
                          onClick={(ev) => {
                            ev.stopPropagation();
                            void onSaveEntry({
                              entryId: entry.entryId,
                              serviceKind: 'inference',
                              provider: entry.provider,
                              label: entry.label,
                              priority: entry.priority,
                              enabled: !entry.enabled,
                              status: !entry.enabled ? 'healthy' : 'disabled',
                            });
                          }}
                          className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-600 hover:bg-slate-800/80 transition-colors cursor-pointer"
                        >
                          {entry.enabled ? (
                            <Pause className="w-3.5 h-3.5" />
                          ) : (
                            <Play className="w-3.5 h-3.5 text-emerald-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          aria-label={`Remove ${entry.label}`}
                          title="Remove"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            if (editingEntryId === entry.entryId) resetInferenceForm();
                            void onDeleteEntry(entry.entryId);
                          }}
                          className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-rose-300 hover:border-rose-500/40 hover:bg-rose-950/30 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {!readOnly && (
            <form
              onSubmit={(e) => void handleSaveInference(e)}
              className="pt-2 border-t border-slate-800/80 space-y-2"
            >
              {editingEntryId && (
                <div className="flex items-center justify-between gap-2 text-[11px] text-blue-300">
                  <span className="truncate font-medium">Editing: {label || editingEntryId}</span>
                  <button
                    type="button"
                    onClick={resetInferenceForm}
                    className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                  >
                    <X className="w-3 h-3" />
                    <span>Cancel</span>
                  </button>
                </div>
              )}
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
                    placeholder="Key label (e.g. Key 2)"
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
                  placeholder="Key label (e.g. Key 1)"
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
                  placeholder={editingEntryId ? 'Leave blank to keep existing key' : 'API Key'}
                  value={secret}
                  onChange={(e) => setSecret(e.target.value)}
                  required={!editingEntryId}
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
                  disabled={submitting || !label.trim() || (!editingEntryId && !secret.trim())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {editingEntryId ? (
                    <Save className="w-3.5 h-3.5" />
                  ) : (
                    <Plus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {submitting ? 'Saving...' : editingEntryId ? 'Save Changes' : 'Add Key'}
                  </span>
                </button>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>Encrypted at rest; never returned to the browser.</span>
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
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={startAddDb}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Node</span>
                </button>
                <button
                  type="button"
                  disabled={syncingNodes || !pool?.coordinatorConfigured}
                  title={
                    pool?.coordinatorConfigured
                      ? 'Copy active Neon databases to the standby backup peer'
                      : 'Pool coordinator is not connected'
                  }
                  onClick={() => void handleTriggerSync()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncingNodes ? 'animate-spin' : ''}`} />
                  <span>{syncingNodes ? 'Syncing...' : 'Sync Backup Peer'}</span>
                </button>
              </div>
            )}
          </div>

          {visibleDatabases.length === 0 ? (
            <div className="px-3 py-4 rounded border border-slate-800/80 bg-slate-900/30 text-xs text-slate-400">
              {hasFilter
                ? 'No database nodes match the selected providers.'
                : 'No database nodes registered yet.'}
            </div>
          ) : (
            <div className="space-y-2">
              {visibleDatabases.map((db) => {
                const isHealthy = db.enabled && db.status === 'healthy';
                const statusLabel = formatStatusLabel(db);
                const isQuotaExhausted = db.enabled && db.status === 'exhausted';
                const rawPct =
                  typeof db.usageRatio === 'number' && Number.isFinite(db.usageRatio)
                    ? Math.min(100, Math.max(0, Math.round(db.usageRatio * 100)))
                    : isQuotaExhausted
                      ? 100
                      : null;
                const pgVer =
                  db.metadata && typeof db.metadata.pgVersion === 'string'
                    ? `PG ${db.metadata.pgVersion}`
                    : 'PG 18';
                const storageBytes =
                  db.metadata && typeof db.metadata.storageBytes === 'number'
                    ? db.metadata.storageBytes
                    : null;
                const writtenBytes =
                  db.metadata && typeof db.metadata.writtenBytes === 'number'
                    ? db.metadata.writtenBytes
                    : null;
                const ramLimitGb =
                  db.metadata && typeof db.metadata.ramLimitGb === 'number'
                    ? db.metadata.ramLimitGb
                    : null;
                const isSelectedDb = editingDb?.entryId === db.entryId;
                return (
                  <div
                    key={db.entryId}
                    role={!readOnly ? 'button' : undefined}
                    tabIndex={!readOnly ? 0 : undefined}
                    onClick={!readOnly ? () => startEditDb(db) : undefined}
                    onKeyDown={
                      !readOnly
                        ? (ev) => {
                            if (ev.key === 'Enter' || ev.key === ' ') {
                              ev.preventDefault();
                              startEditDb(db);
                            }
                          }
                        : undefined
                    }
                    title={!readOnly ? 'Click to edit node settings' : undefined}
                    className={`px-3 py-2.5 rounded border flex items-center justify-between gap-2 text-xs transition-colors ${
                      isSelectedDb
                        ? 'border-blue-500/80 bg-blue-950/25'
                        : !readOnly
                          ? 'border-slate-800 bg-slate-900/45 hover:border-slate-700 hover:bg-slate-900/80 cursor-pointer'
                          : 'border-slate-800 bg-slate-900/45'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <ProviderAvatar provider={db.provider} kind="database" />
                      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 min-w-0">
                        <span className="text-[13px] font-mono font-semibold text-slate-100 truncate">
                          {db.label}
                        </span>
                        <span className="text-xs font-mono text-slate-400 whitespace-nowrap">
                          {pgVer}
                        </span>
                        <span className="text-xs text-slate-400 whitespace-nowrap">
                          {db.roleOrTier || 'pool-node'}
                        </span>
                        <span className="text-xs font-mono text-slate-500 tabular-nums whitespace-nowrap">
                          P{db.priority}
                        </span>
                        {rawPct !== null && (
                          <span
                            className={`text-xs font-mono font-semibold tabular-nums whitespace-nowrap ${getQuotaPctColorClass(
                              rawPct,
                            )}`}
                            title="Monthly compute usage"
                          >
                            {rawPct}% compute
                          </span>
                        )}
                        {storageBytes !== null && storageBytes > 0 && (
                          <span
                            className="text-xs font-mono text-slate-300 tabular-nums whitespace-nowrap"
                            title="Logical storage used across branches"
                          >
                            {formatBytesShort(storageBytes)} storage
                          </span>
                        )}
                        {writtenBytes !== null && writtenBytes > 0 && (
                          <span
                            className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap"
                            title="Written data this billing period"
                          >
                            {formatBytesShort(writtenBytes)} written
                          </span>
                        )}
                        {ramLimitGb !== null && ramLimitGb > 0 && (
                          <span
                            className="text-xs font-mono text-slate-400 tabular-nums whitespace-nowrap"
                            title="Autoscaling RAM ceiling"
                          >
                            {ramLimitGb} GB RAM max
                          </span>
                        )}
                        {isHealthy ? (
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 self-center ${getStatusDotClass(
                              db.status,
                              db.enabled,
                            )}`}
                            title={statusLabel}
                            aria-label={statusLabel}
                          />
                        ) : !isQuotaExhausted ? (
                          <span
                            className={`px-1.5 py-0.5 rounded border text-[11px] font-medium shrink-0 self-center ${getStatusBadgeClass(
                              db.status,
                              db.enabled,
                            )}`}
                          >
                            {statusLabel}
                          </span>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {!readOnly && (editingDb || addingDb) && (
            <form
              onSubmit={(e) => void handleSaveDb(e)}
              className="pt-2.5 border-t border-slate-800/80 space-y-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-blue-300">
                <span className="truncate font-medium">
                  {editingDb ? `Editing node: ${editingDb.label}` : 'Add database node'}
                </span>
                <button
                  type="button"
                  onClick={closeDbForm}
                  className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-100 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Cancel</span>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <select
                  value={dbProvider}
                  disabled={Boolean(editingDb)}
                  onChange={(e) => setDbProvider(e.target.value)}
                  className="px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-blue-500 disabled:opacity-60"
                >
                  <option value="neon">Neon</option>
                  <option value="postgresql">PostgreSQL</option>
                </select>
                <input
                  type="text"
                  value={dbLabel}
                  onChange={(e) => setDbLabel(e.target.value)}
                  placeholder="Node label (e.g. neon-eu-03)"
                  required
                  className="px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  value={dbRole}
                  onChange={(e) => setDbRole(e.target.value)}
                  placeholder="Role (e.g. serverless-pool)"
                  className="px-2.5 py-1.5 text-xs rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
                {dbProvider === 'neon' ? (
                  <input
                    type="text"
                    value={dbProjectId}
                    onChange={(e) => setDbProjectId(e.target.value)}
                    placeholder="Neon Project ID"
                    required={addingDb}
                    className="px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                ) : (
                  <input
                    type="text"
                    value={dbEndpoint}
                    onChange={(e) => setDbEndpoint(e.target.value)}
                    placeholder="Connection URL (postgresql://...)"
                    className="px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                )}
              </div>
              {dbProvider === 'neon' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={dbBranch}
                    onChange={(e) => setDbBranch(e.target.value)}
                    placeholder="Branch name (default: main)"
                    className="px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={dbSecret}
                    onChange={(e) => setDbSecret(e.target.value)}
                    placeholder={editingDb ? 'Leave blank to keep API key' : 'Neon API key (optional if shared)'}
                    className="px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="number"
                  min={1}
                  max={999}
                  title="Priority (lower selects first)"
                  value={dbPriority}
                  onChange={(e) => setDbPriority(e.target.value)}
                  className="w-20 px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-blue-500"
                />
                <button
                  type="button"
                  onClick={() => setDbEnabled((v) => !v)}
                  aria-pressed={dbEnabled}
                  title={dbEnabled ? 'Pause node' : 'Enable node'}
                  className="p-1.5 rounded border border-slate-700 text-slate-300 hover:bg-slate-800 cursor-pointer"
                >
                  {dbEnabled ? (
                    <Pause className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5 text-emerald-400" />
                  )}
                </button>
                <button
                  type="submit"
                  disabled={savingDb || !dbLabel.trim() || (addingDb && dbProvider === 'neon' && !dbProjectId.trim())}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50 cursor-pointer"
                >
                  {editingDb ? <Save className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{savingDb ? 'Saving...' : editingDb ? 'Save Changes' : 'Add Node'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
