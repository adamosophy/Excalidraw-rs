import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  Check,
  CheckCircle2,
  Clock,
  Database,
  Edit3,
  ExternalLink,
  Eye,
  FileCode,
  FileText,
  GitBranch,
  History,
  Layers,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  ShieldAlert,
  Terminal,
  ChevronDown,
  ChevronRight,
  X,
} from 'lucide-react';
import { useUserHeaderState } from '../hooks/useUserHeaderState';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import { MarkdownViewer } from './MarkdownViewer';
import type {
  DecisionModelState,
  McpServerActivity,
  MemoryActivityPayload,
  MemoryCrateNode,
  MemoryGraphPayload,
  MemoryHealth,
  MemoryLayerMode,
  OpenQuestionItem,
  SessionContextPayload,
  SessionEventRecord,
  SessionEventsPayload,
  SessionSqlPayload,
  SessionSqlPreset,
  SessionStreamStatus,
  SessionVisibility,
} from '../types';

export type ExplorerTab = 'graph' | 'docs' | 'lessons' | 'activity' | 'session';

interface MemoryExplorerProps {
  open: boolean;
  initialTab: ExplorerTab;
  onClose: () => void;
  onOpenDocument: (docPath: string) => void;
  activity: MemoryActivityPayload | null;
  decision?: DecisionModelState | null;
  memoryStats?: MemoryHealth['architectureGraph'] | null;
  sessionToken?: string | null;
  userIdentityKey?: string | null;
  activeRepoId?: string;
  activeBranch?: string;
  activeLayer?: MemoryLayerMode;
}

const DOC_STATUS_OPTIONS = [
  'accepted',
  'proposed',
  'active',
  'draft',
  'review',
  'deprecated',
  'superseded',
  'rejected',
  'archived',
] as const;

function getDocStatusSelectClasses(status: string): string {
  const s = (status || '').toLowerCase();
  if (s === 'accepted' || s === 'active') {
    return 'border-emerald-500/40 bg-emerald-950/35 text-emerald-300';
  }
  if (s === 'proposed' || s === 'draft' || s === 'review') {
    return 'border-amber-500/40 bg-amber-950/35 text-amber-300';
  }
  if (s === 'deprecated' || s === 'rejected') {
    return 'border-rose-500/40 bg-rose-950/35 text-rose-300';
  }
  return 'border-slate-700 bg-slate-900 text-slate-300';
}

const LAYER_ORDER: Array<{ key: string; label: string; subtitle: string; y: number }> = [
  { key: 'pure', label: 'Layer 0 · Pure Rust Core', subtitle: 'Zero browser dependency', y: 42 },
  { key: 'core', label: 'Layer 1 · Interaction Engine', subtitle: 'Tool & canvas state machine', y: 152 },
  { key: 'collab', label: 'Layer 2 · P2P Sync & Memory', subtitle: 'CRDT, Willow25 & Architecture Memory', y: 262 },
  { key: 'web', label: 'Layer 3 · Browser App & IO', subtitle: 'WASM renderer, export & UI', y: 372 },
  { key: 'native', label: 'Native Pinner Daemon', subtitle: 'Desktop/server archive node', y: 482 },
];

const FALLBACK_SQL_PRESETS: SessionSqlPreset[] = [
  {
    id: 'recent_events',
    label: 'Recent Session Events',
    description: 'Latest shared and personal session turns, commits, and decisions.',
    sql: "SELECT id, repo_id, visibility, branch,\n       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n       action_type, title, status, workflow_id, created_at\nFROM session_events\nORDER BY created_at DESC",
  },
  {
    id: 'chat_history',
    label: 'Chat & Decision History',
    description: 'Prompts, decisions, and open questions captured across AI Studio and OpenCode.',
    sql: "SELECT id,\n       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n       action_type, title, summary, created_at\nFROM session_events\nWHERE action_type IN ('chat-turn', 'turn', 'decision', 'discussion')\nORDER BY created_at DESC",
  },
  {
    id: 'by_author',
    label: 'Events by Author',
    description: 'Event counts and most recent activity grouped by contributor and visibility.',
    sql: "SELECT COALESCE(NULLIF(github_login, ''), author_email) AS author,\n       visibility,\n       COUNT(*) AS total_events,\n       MAX(created_at) AS latest_event_at\nFROM session_events\nGROUP BY author, visibility\nORDER BY total_events DESC, author ASC",
  },
  {
    id: 'by_action_type',
    label: 'Action Breakdown',
    description: 'Counts grouped by action type, completion status, and visibility.',
    sql: 'SELECT action_type, status, visibility,\n       COUNT(*) AS event_count,\n       MAX(created_at) AS latest_at\nFROM session_events\nGROUP BY action_type, status, visibility\nORDER BY event_count DESC, action_type ASC',
  },
  {
    id: 'recent_decisions',
    label: 'Recent Decisions',
    description: 'Captured architectural decisions, discussions, and document status updates.',
    sql: "SELECT id, repo_id, branch,\n       COALESCE(NULLIF(github_login, ''), author_email) AS author,\n       action_type, title, summary, status, created_at\nFROM session_events\nWHERE action_type IN ('decision', 'discussion', 'chat-turn', 'turn', 'doc_status', 'doc-edit')\nORDER BY created_at DESC",
  },
  {
    id: 'dbos_workflows',
    label: 'DBOS Workflows',
    description: 'Durable DBOS workflow executions recorded in this environment.',
    sql: "SELECT workflow_id AS workflow_uuid,\n       action_type AS name,\n       status,\n       durable_via_dbos,\n       created_at\nFROM session_events\nWHERE COALESCE(workflow_id, '') <> ''\nORDER BY id DESC",
  },
];

const ACTION_TYPE_LABELS: Record<string, string> = {
  'chat-turn': 'Chat Turns',
  decision: 'Architectural Decisions',
  discussion: 'Design Discussions',
  work: 'Work / Implementation',
  turn: 'Session Turns',
  'ci-check': 'CI Checks',
  ci_run: 'CI Runs',
  'doc-edit': 'Doc Edits',
  doc_save: 'Doc Saves',
  doc_status: 'Doc Statuses',
  git_commit: 'Commits',
  git_push: 'Pushes',
  'tool-upgrade': 'Tool Upgrades',
  tool_upgrade: 'Tool Upgrades (Legacy)',
  schema: 'Schema Changes',
  compaction: 'Compaction Snapshots',
  note: 'Notes',
};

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

function getServerDisplayName(name: string): string {
  if (name === 'architecture-graph' || name === 'ladybug-memory') {
    return 'Architecture & Policy Store';
  }
  if (name === 'codebase-memory') {
    return 'Code Structure Indexer';
  }
  if (name === 'decision-model') {
    return 'Decision Evaluator';
  }
  return name;
}

function getServerMeta(
  srv: McpServerActivity,
  graph: MemoryGraphPayload | null,
  memoryStats?: MemoryHealth['architectureGraph'] | null,
  decision?: DecisionModelState | null,
): {
  role: string;
  transport: string;
  scopeLabel: string;
  scopeValue: string;
} {
  if (srv.name === 'architecture-graph' || srv.name === 'ladybug-memory') {
    const crates = memoryStats?.crates ?? graph?.crates?.length ?? 10;
    const docs = memoryStats?.docs ?? graph?.docs?.length ?? 0;
    const upstream = memoryStats?.upstream_packages ?? graph?.mapsFrom?.length ?? 6;
    const lessons = memoryStats?.lessons ?? graph?.lessons?.length ?? 0;
    const unloadNote =
      memoryStats?.idleUnloadSec && memoryStats.idleUnloadSec > 0
        ? ` · auto-unload ${Math.round(memoryStats.idleUnloadSec / 60)}m`
        : '';
    const rawVol = memoryStats?.volumeKey || '';
    const volNote = rawVol
      ? `${rawVol.startsWith('overlay:') ? 'Personal workspace' : 'Shared workspace'} · `
      : '';
    return {
      role: 'Embedded property-graph and full-text operational memory storing module dependencies, governing ADRs, session notes, and runtime guardrails.',
      transport: 'Streamable HTTP (/mcp) & SSE (/sse) on 127.0.0.1:3177',
      scopeLabel: 'Indexed Architecture Store',
      scopeValue: `${volNote}${crates} modules · ${docs} docs · ${upstream} upstream refs · ${lessons} guardrails${unloadNote}`,
    };
  }
  if (srv.name === 'codebase-memory') {
    const repos = (srv.indexedRepos || []).map(formatRepoLabel);
    return {
      role: 'Structural code-symbol, caller, and Markdown heading indexer giving coding sessions fast navigation across Excalidraw-rs and upstream Excalidraw.',
      transport: 'Local stdio service (codebase-memory-mcp)',
      scopeLabel: 'Watched Repositories',
      scopeValue: repos.length > 0 ? repos.join(', ') : 'Awaiting initial index',
    };
  }
  return {
    role: 'Local Decision Evaluator routing lightweight classification, triage, and workflow gate checks without calling paid cloud LLMs.',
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
  memoryStats,
  sessionToken,
  userIdentityKey = null,
  activeRepoId = 'excalidraw-rs',
  activeBranch = 'main',
  activeLayer = 'canonical',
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
  const {
    isCollapsed: isHeaderCollapsed,
    setCollapsed: setHeaderCollapsed,
    toggleCollapsed: toggleHeaderCollapsed,
    isHelpOpen: isHeaderHelpOpen,
    toggleHelp: toggleHeaderHelp,
  } = useUserHeaderState({
    userIdentityKey,
    sessionToken,
    enabled: open,
    defaultCollapsed: {
      'panel-session-capture': true,
      'panel-session-sql': true,
    },
  });
  const inspectorCollapsed = isHeaderCollapsed('panel-module-inspector', false);
  const [expandedServers, setExpandedServers] = useState<Record<string, boolean>>({});

  // Indexed Docs inline split-viewer & status editor state
  const [selectedDocPath, setSelectedDocPath] = useState<string | null>(null);
  const [docPaneOpen, setDocPaneOpen] = useState(false);
  const [docListCollapsed, setDocListCollapsed] = useState(false);
  const [docViewMode, setDocViewMode] = useState<'rendered' | 'raw' | 'edit'>('rendered');
  const [docContent, setDocContent] = useState('');
  const [loadedDocPath, setLoadedDocPath] = useState('');
  const [docDraft, setDocDraft] = useState('');
  const [docLoading, setDocLoading] = useState(false);
  const [docSaving, setDocSaving] = useState(false);
  const [docSaveNotice, setDocSaveNotice] = useState<string | null>(null);
  const [docSaveError, setDocSaveError] = useState<string | null>(null);
  const [updatingStatusByPath, setUpdatingStatusByPath] = useState<Record<string, boolean>>({});
  const [statusUpdateError, setStatusUpdateError] = useState<string | null>(null);

  // DBOS Session Stream state
  const [sessionStatus, setSessionStatus] = useState<SessionStreamStatus | null>(null);
  const [sessionContext, setSessionContext] = useState<SessionContextPayload | null>(null);
  const [sessionEvents, setSessionEvents] = useState<SessionEventRecord[]>([]);
  const [sessionNextCursor, setSessionNextCursor] = useState<number | null>(null);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [sessionLoadingMore, setSessionLoadingMore] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [sessionQuery, setSessionQuery] = useState('');
  const [sessionVisibility, setSessionVisibility] = useState<'all' | SessionVisibility>('all');
  const [sessionActionFilter, setSessionActionFilter] = useState<string>('all');
  const [sessionAuthorFilter, setSessionAuthorFilter] = useState<string>('all');
  const [sessionSort, setSessionSort] = useState<'newest' | 'oldest' | 'author' | 'action' | 'status'>('newest');
  const [expandedSessionEvents, setExpandedSessionEvents] = useState<Record<string, boolean>>({});
  const [compactionBannerOpen, setCompactionBannerOpen] = useState(false);

  // Interactive Open Questions state
  const [openQuestionsList, setOpenQuestionsList] = useState<OpenQuestionItem[]>([]);
  const [openQuestionsUnresolvedCount, setOpenQuestionsUnresolvedCount] = useState(0);
  const [showResolvedQuestions, setShowResolvedQuestions] = useState(false);
  const [openQuestionsLoading, setOpenQuestionsLoading] = useState(false);
  const [openQuestionsError, setOpenQuestionsError] = useState<string | null>(null);
  const [questionAnswerDrafts, setQuestionAnswerDrafts] = useState<Record<string, string>>({});
  const [questionWorkflowFlags, setQuestionWorkflowFlags] = useState<Record<string, boolean>>({});
  const [resolvingQuestionKey, setResolvingQuestionKey] = useState<string | null>(null);
  const captureSectionRef = useRef<HTMLDivElement | null>(null);

  // Record Session Event composer state
  const [newActionType, setNewActionType] = useState<string>('chat-turn');
  const [newVisibility, setNewVisibility] = useState<SessionVisibility>(
    activeLayer === 'overlay' ? 'personal' : 'shared',
  );
  const [newTitle, setNewTitle] = useState('');
  const [newSummary, setNewSummary] = useState('');
  const [newUserPrompt, setNewUserPrompt] = useState('');
  const [newDecisions, setNewDecisions] = useState('');
  const [newOpenQuestions, setNewOpenQuestions] = useState('');
  const [newFilesInput, setNewFilesInput] = useState('');
  const [recordingEvent, setRecordingEvent] = useState(false);
  const [recordNotice, setRecordNotice] = useState<string | null>(null);
  const [recordError, setRecordError] = useState<string | null>(null);

  // Read-only SQL Workbench state
  const [sqlText, setSqlText] = useState(FALLBACK_SQL_PRESETS[0].sql);
  const [selectedSqlPresetId, setSelectedSqlPresetId] = useState<string | null>('recent_events');
  const [activeSqlPresetDesc, setActiveSqlPresetDesc] = useState<string | null>(
    FALLBACK_SQL_PRESETS[0].description,
  );
  const [sqlRunning, setSqlRunning] = useState(false);
  const [sqlResult, setSqlResult] = useState<SessionSqlPayload | null>(null);
  const [sqlError, setSqlError] = useState<string | null>(null);
  const [sqlPage, setSqlPage] = useState(1);
  const sqlResultsCollapsed = isHeaderCollapsed('panel-sql-results', false);
  const [sqlFilterColumn, setSqlFilterColumn] = useState<string>('all');
  const [sqlFilterText, setSqlFilterText] = useState<string>('');
  const [sqlCategoryFilters, setSqlCategoryFilters] = useState<Record<string, string>>({});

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

  const isPanelCollapsed = (id: string) => isHeaderCollapsed(id);
  const isHelpOpen = (id: string) => isHeaderHelpOpen(id);

  const togglePanelCollapsed = (id: string) => {
    toggleHeaderCollapsed(id);
  };

  const togglePanelHelp = (id: string) => {
    toggleHeaderHelp(id);
  };

  const toggleServerRow = (name: string) => {
    setExpandedServers((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  const toggleInspectorCollapsed = () => {
    toggleHeaderCollapsed('panel-module-inspector', false);
  };

  const fetchMemoryGraph = useCallback(
    (showSpinner = false) => {
      if (showSpinner) setLoading(true);
      return fetch('/api/memory/graph', {
        headers: sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined,
      })
        .then(async (r) => (await r.json()) as MemoryGraphPayload)
        .then((data) => {
          setGraph(data);
          setSelectedCrateName((prevCrate) =>
            data.crates?.length && !data.crates.some((c) => c.name === prevCrate)
              ? data.crates[0].name
              : prevCrate,
          );
          return data;
        })
        .catch(() => {
          if (showSpinner) setGraph(null);
          return null;
        })
        .finally(() => {
          if (showSpinner) setLoading(false);
        });
    },
    [sessionToken],
  );

  useEffect(() => {
    if (!open) return;
    void fetchMemoryGraph(!graph);
  }, [open, fetchMemoryGraph]);

  useEffect(() => {
    setNewVisibility(activeLayer === 'overlay' ? 'personal' : 'shared');
  }, [activeLayer]);

  const fetchSessionStream = useCallback(
    async (opts?: { append?: boolean; beforeId?: number | null }) => {
      const append = Boolean(opts?.append);
      if (append) {
        setSessionLoadingMore(true);
      } else {
        setSessionLoading(true);
      }
      setSessionError(null);
      try {
        const qs = new URLSearchParams({
          repoId: activeRepoId,
          visibility: sessionVisibility,
          sort: sessionSort,
          limit: '30',
        });
        if (sessionActionFilter !== 'all') qs.set('actionType', sessionActionFilter);
        if (sessionAuthorFilter !== 'all') qs.set('author', sessionAuthorFilter);
        if (sessionQuery.trim()) qs.set('q', sessionQuery.trim());
        if (append && opts?.beforeId) qs.set('beforeId', String(opts.beforeId));

        const headers = sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined;
        const [evRes, statusRes] = await Promise.all([
          fetch(`/api/session/events?${qs.toString()}`, { headers }),
          append
            ? Promise.resolve(null)
            : fetch(`/api/session/status?repoId=${encodeURIComponent(activeRepoId)}`, { headers }),
        ]);

        const evData = (await evRes.json()) as SessionEventsPayload;
        if (!evRes.ok || !evData.ok) {
          throw new Error(evData.error || 'Failed to load session stream');
        }
        setSessionEvents((prev) => (append ? [...prev, ...(evData.events || [])] : evData.events || []));
        setSessionNextCursor(evData.nextBeforeId ?? null);

        if (statusRes) {
          const stData = (await statusRes.json()) as SessionStreamStatus;
          if (statusRes.ok && stData.ok) {
            setSessionStatus(stData);
          }
        }
      } catch (err) {
        setSessionError(err instanceof Error ? err.message : 'Unable to load session stream');
      } finally {
        setSessionLoading(false);
        setSessionLoadingMore(false);
      }
    },
    [
      activeRepoId,
      sessionVisibility,
      sessionActionFilter,
      sessionAuthorFilter,
      sessionSort,
      sessionQuery,
      sessionToken,
    ],
  );

  const fetchOpenQuestions = useCallback(
    async (includeResolvedOverride?: boolean) => {
      setOpenQuestionsLoading(true);
      setOpenQuestionsError(null);
      try {
        const includeResolved =
          typeof includeResolvedOverride === 'boolean'
            ? includeResolvedOverride
            : showResolvedQuestions;
        const qs = new URLSearchParams({
          repoId: activeRepoId,
          visibility: sessionVisibility,
          branch: activeBranch,
          includeResolved: includeResolved ? '1' : '0',
        });
        const headers = sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined;
        const res = await fetch(`/api/session/open-questions?${qs.toString()}`, { headers });
        const payload = (await res.json()) as {
          ok?: boolean;
          openQuestions?: OpenQuestionItem[];
          unresolvedCount?: number;
          error?: string;
        };
        if (!res.ok || !payload.ok) {
          throw new Error(payload.error || 'Failed to load open questions');
        }
        setOpenQuestionsList(payload.openQuestions || []);
        setOpenQuestionsUnresolvedCount(payload.unresolvedCount ?? 0);
      } catch (err) {
        setOpenQuestionsError(
          err instanceof Error ? err.message : 'Unable to load open questions',
        );
      } finally {
        setOpenQuestionsLoading(false);
      }
    },
    [activeRepoId, activeBranch, sessionVisibility, showResolvedQuestions, sessionToken],
  );

  useEffect(() => {
    if (!open || tab !== 'session') return;
    void fetchSessionStream({ append: false });
    void fetchOpenQuestions();
  }, [open, tab, fetchSessionStream, fetchOpenQuestions]);

  const handleLoadCompactionContext = async () => {
    setSessionError(null);
    try {
      const qs = new URLSearchParams({
        repoId: activeRepoId,
        visibility: sessionVisibility,
        branch: activeBranch,
        limit: '12',
      });
      const res = await fetch(`/api/session/context?${qs.toString()}`, {
        headers: sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined,
      });
      const payload = (await res.json()) as SessionContextPayload;
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to load recovery context');
      }
      setSessionContext(payload);
      setCompactionBannerOpen(true);
    } catch (err) {
      setSessionError(err instanceof Error ? err.message : 'Context recovery failed');
    }
  };

  const handleRecordSessionEvent = async () => {
    const cleanTitle = newTitle.trim();
    if (!cleanTitle) {
      setRecordError('Title is required.');
      return;
    }
    setRecordingEvent(true);
    setRecordError(null);
    setRecordNotice(null);
    try {
      const files = newFilesInput
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean);
      const res = await fetch('/api/session/events', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { 'X-GitHub-Session': sessionToken } : {}),
        },
        body: JSON.stringify({
          repoId: activeRepoId,
          branch: activeBranch,
          visibility: newVisibility,
          actionType: newActionType,
          title: cleanTitle,
          summary: newSummary.trim() || cleanTitle,
          ...(newUserPrompt.trim() ? { userPrompt: newUserPrompt.trim() } : {}),
          ...(newDecisions.trim() ? { decisions: newDecisions.trim() } : {}),
          ...(newOpenQuestions.trim() ? { openQuestions: newOpenQuestions.trim() } : {}),
          filesChanged: files,
        }),
      });
      const payload = (await res.json()) as {
        ok?: boolean;
        event?: SessionEventRecord;
        error?: string;
      };
      if (!res.ok || !payload.ok || !payload.event) {
        throw new Error(payload.error || 'Failed to record session entry');
      }
      setNewTitle('');
      setNewSummary('');
      setNewUserPrompt('');
      setNewDecisions('');
      setNewOpenQuestions('');
      setNewFilesInput('');
      setRecordNotice(
        `Recorded ${payload.event.visibility} ${payload.event.actionType} entry (${payload.event.eventId}).`,
      );
      void fetchSessionStream({ append: false });
      if (payload.event.visibility === 'shared' && payload.event.actionType === 'decision') {
        void fetchMemoryGraph(false);
      }
    } catch (err) {
      setRecordError(err instanceof Error ? err.message : 'Failed to record entry');
    } finally {
      setRecordingEvent(false);
    }
  };

  const handleResolveOpenQuestion = async (item: OpenQuestionItem) => {
    const answer = (questionAnswerDrafts[item.questionKey] || '').trim();
    if (!answer) {
      setOpenQuestionsError('Enter an answer or decision before resolving this open question.');
      return;
    }
    setResolvingQuestionKey(item.questionKey);
    setOpenQuestionsError(null);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers['X-GitHub-Session'] = sessionToken;
      const inferredDoc =
        item.docPath ||
        (item.filesChanged || []).find((f) => f.toLowerCase().endsWith('.md')) ||
        '';
      const res = await fetch('/api/session/open-questions/resolve', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          parentEventId: item.eventId,
          question: item.question,
          answer,
          docPath: inferredDoc,
          repoId: item.repoId || activeRepoId,
          branch: item.branch || activeBranch,
          visibility: item.visibility || 'shared',
          updateWorkflow: Boolean(questionWorkflowFlags[item.questionKey]),
        }),
      });
      const payload = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Failed to resolve open question');
      }
      setQuestionAnswerDrafts((prev) => {
        const next = { ...prev };
        delete next[item.questionKey];
        return next;
      });
      await Promise.all([
        fetchOpenQuestions(),
        fetchSessionStream({ append: false }),
        fetchMemoryGraph(false),
      ]);
    } catch (err) {
      setOpenQuestionsError(
        err instanceof Error ? err.message : 'Unable to resolve open question',
      );
    } finally {
      setResolvingQuestionKey(null);
    }
  };

  const toggleSqlResultsCollapsed = () => {
    toggleHeaderCollapsed('panel-sql-results', false);
  };

  const setSqlResultsExpanded = (expanded: boolean) => {
    setHeaderCollapsed('panel-sql-results', !expanded);
  };

  const handleLoadSqlPreset = (preset: SessionSqlPreset) => {
    setSqlText(preset.sql);
    setSelectedSqlPresetId(preset.id);
    setActiveSqlPresetDesc(preset.description);
    setSqlError(null);
  };

  const handleRunSql = async (targetPage = 1) => {
    const cleanSql = sqlText.trim();
    if (!cleanSql) return;
    setSqlRunning(true);
    setSqlError(null);
    try {
      const res = await fetch('/api/session/sql', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { 'X-GitHub-Session': sessionToken } : {}),
        },
        body: JSON.stringify({ query: cleanSql, page: targetPage, pageSize: 200 }),
      });
      const payload = (await res.json()) as SessionSqlPayload;
      if (!res.ok || !payload.ok) {
        throw new Error(payload.error || 'Read-only SQL query failed');
      }
      if (payload.sql) setSqlText(payload.sql);
      setSqlResult(payload);
      setSqlPage(payload.page ?? targetPage);
      setSqlResultsExpanded(true);
      if (targetPage === 1) {
        setSqlCategoryFilters({});
        setSqlFilterColumn('all');
        setSqlFilterText('');
      }
    } catch (err) {
      setSqlError(err instanceof Error ? err.message : 'SQL execution failed');
    } finally {
      setSqlRunning(false);
    }
  };

  const sessionSqlPresets = useMemo(
    () =>
      sessionStatus?.presetDefinitions && sessionStatus.presetDefinitions.length > 0
        ? sessionStatus.presetDefinitions
        : FALLBACK_SQL_PRESETS,
    [sessionStatus],
  );

  const sessionActionOptions = useMemo(() => {
    const base = [
      'chat-turn',
      'decision',
      'discussion',
      'work',
      'turn',
      'ci-check',
      'ci_run',
      'doc-edit',
      'doc_save',
      'doc_status',
      'git_commit',
      'git_push',
      'tool-upgrade',
      'tool_upgrade',
      'schema',
      'compaction',
      'note',
    ];
    const dynamic = sessionStatus?.distinctActions || [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const act of [...dynamic, ...base]) {
      const norm = act.trim().toLowerCase();
      if (norm && !seen.has(norm)) {
        seen.add(norm);
        out.push(norm);
      }
    }
    return out;
  }, [sessionStatus]);

  const categoricalSqlFilterCols = useMemo(() => {
    if (!sqlResult?.columns?.length || !sqlResult?.rows?.length) return [];
    const candidates: Array<{ col: string; values: Array<{ val: string; count: number }> }> = [];
    for (const col of sqlResult.columns) {
      const counts = new Map<string, number>();
      let invalid = false;
      for (const row of sqlResult.rows) {
        const raw = row[col];
        if (raw === null || raw === undefined || raw === '') continue;
        if (typeof raw === 'object') {
          invalid = true;
          break;
        }
        const str = String(raw);
        if (str.length > 48) {
          invalid = true;
          break;
        }
        counts.set(str, (counts.get(str) || 0) + 1);
        if (counts.size > 25) {
          invalid = true;
          break;
        }
      }
      if (!invalid && counts.size >= 2 && counts.size <= 25) {
        const values = Array.from(counts.entries())
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([val, count]) => ({ val, count }));
        candidates.push({ col, values });
      }
    }
    return candidates;
  }, [sqlResult]);

  const filteredSqlRows = useMemo(() => {
    const rows = sqlResult?.rows ?? [];
    if (!rows.length) return [];
    const activeCatEntries = Object.entries(sqlCategoryFilters).filter(([, v]) => Boolean(v));
    const q = sqlFilterText.trim().toLowerCase();
    if (!activeCatEntries.length && !q) return rows;

    return rows.filter((row) => {
      for (const [col, selectedVal] of activeCatEntries) {
        const cell = row[col];
        const cellStr = cell === null || cell === undefined ? '' : String(cell);
        if (cellStr !== selectedVal) return false;
      }
      if (!q) return true;
      if (sqlFilterColumn !== 'all') {
        const cell = row[sqlFilterColumn];
        return (cell === null || cell === undefined ? '' : String(cell)).toLowerCase().includes(q);
      }
      return sqlResult!.columns.some((col) => {
        const cell = row[col];
        return (cell === null || cell === undefined ? '' : String(cell)).toLowerCase().includes(q);
      });
    });
  }, [sqlResult, sqlCategoryFilters, sqlFilterColumn, sqlFilterText]);

  const hasActiveSqlClientFilters = Boolean(
    sqlFilterText.trim() ||
      sqlFilterColumn !== 'all' ||
      Object.values(sqlCategoryFilters).some((v) => Boolean(v)),
  );

  const loadInlineDocument = useCallback(
    async (docPath: string) => {
      setDocLoading(true);
      setDocSaveNotice(null);
      setDocSaveError(null);
      try {
        const res = await fetch(`/api/documents/file?path=${encodeURIComponent(docPath)}`, {
          headers: sessionToken ? { 'X-GitHub-Session': sessionToken } : undefined,
        });
        const data = res.ok
          ? ((await res.json()) as { content?: string })
          : { content: 'Document unavailable.' };
        const text = typeof data.content === 'string' ? data.content : 'Document unavailable.';
        setLoadedDocPath(docPath);
        setDocContent(text);
        setDocDraft(text);
      } catch {
        setLoadedDocPath(docPath);
        setDocContent('Failed to read document.');
        setDocDraft('Failed to read document.');
      } finally {
        setDocLoading(false);
      }
    },
    [sessionToken],
  );

  const handleCloseDocPane = () => {
    setDocPaneOpen(false);
    setDocListCollapsed(false);
  };

  const handleToggleDocRow = (docPath: string) => {
    if (docPaneOpen && selectedDocPath === docPath) {
      handleCloseDocPane();
      return;
    }
    setSelectedDocPath(docPath);
    setDocPaneOpen(true);
    setDocViewMode('rendered');
    void loadInlineDocument(docPath);
  };

  const openDocInIndexedDocs = (docPath: string) => {
    setTab('docs');
    setSelectedDocPath(docPath);
    setDocPaneOpen(true);
    setDocListCollapsed(false);
    setDocViewMode('rendered');
    void loadInlineDocument(docPath);
  };

  const handleSaveInlineDoc = async () => {
    if (!selectedDocPath) return;
    setDocSaving(true);
    setDocSaveError(null);
    setDocSaveNotice(null);
    try {
      const resp = await fetch('/api/documents/file', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { 'X-GitHub-Session': sessionToken } : {}),
        },
        body: JSON.stringify({ path: selectedDocPath, content: docDraft }),
      });
      const payload = (await resp.json()) as { ok?: boolean; synced?: boolean; error?: string };
      if (!resp.ok || !payload.ok) {
        setDocSaveError(payload.error || 'Failed to save document');
        return;
      }
      setDocContent(docDraft);
      setDocSaveNotice(
        payload.synced ? 'Saved & synced to memory graph' : 'Saved; memory watcher will sync shortly',
      );
      void fetchMemoryGraph(false);
    } catch (err) {
      setDocSaveError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setDocSaving(false);
    }
  };

  const handleDocStatusChange = async (docPath: string, nextStatus: string) => {
    const normalized = nextStatus.trim().toLowerCase();
    if (!normalized) return;
    const todayIso = new Date().toISOString().slice(0, 10);
    setStatusUpdateError(null);
    setUpdatingStatusByPath((prev) => ({ ...prev, [docPath]: true }));
    setGraph((prev) =>
      prev
        ? {
            ...prev,
            docs: prev.docs.map((d) =>
              d.path === docPath
                ? { ...d, status: normalized, statusChangedAt: todayIso }
                : d,
            ),
          }
        : prev,
    );

    try {
      const resp = await fetch('/api/documents/status', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { 'X-GitHub-Session': sessionToken } : {}),
        },
        body: JSON.stringify({ path: docPath, status: normalized }),
      });
      const payload = (await resp.json()) as {
        ok?: boolean;
        status?: string;
        statusChangedAt?: string;
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        setStatusUpdateError(payload.error || `Failed to update status for ${docPath}`);
        void fetchMemoryGraph(false);
        return;
      }
      setGraph((prev) =>
        prev
          ? {
              ...prev,
              docs: prev.docs.map((d) =>
                d.path === docPath
                  ? {
                      ...d,
                      status: payload.status || normalized,
                      statusChangedAt: payload.statusChangedAt || todayIso,
                    }
                  : d,
              ),
            }
          : prev,
      );
      if (docPaneOpen && selectedDocPath === docPath) {
        void loadInlineDocument(docPath);
      }
      void fetchMemoryGraph(false);
    } catch (err) {
      setStatusUpdateError(err instanceof Error ? err.message : 'Status update failed');
      void fetchMemoryGraph(false);
    } finally {
      setUpdatingStatusByPath((prev) => {
        const next = { ...prev };
        delete next[docPath];
        return next;
      });
    }
  };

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
                  { id: 'session', label: 'Session Stream', icon: History },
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
                            ? 'Background service activity in progress'
                            : allHealthy
                              ? 'All background services connected'
                              : 'One or more background services starting'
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
            tab === 'graph' || (tab === 'docs' && docPaneOpen && Boolean(selectedDocPath))
              ? 'overflow-y-auto lg:overflow-hidden lg:flex lg:flex-col'
              : 'overflow-y-auto'
          }`}
        >
          {loading && !graph ? (
            <div className="h-80 rounded-lg border border-slate-800 bg-slate-950/40 animate-pulse" />
          ) : null}

          {tab === 'graph' && graph && (
            <div
              className={`grid grid-cols-1 ${
                inspectorCollapsed ? '' : 'lg:grid-cols-3'
              } gap-5 lg:flex-1 lg:h-full lg:min-h-0`}
            >
              {/* Interactive 5-layer SVG Dependency Map */}
              <div
                className={`${
                  inspectorCollapsed ? 'col-span-1' : 'lg:col-span-2'
                } min-w-0 min-h-[260px] sm:min-h-[340px] lg:min-h-0 lg:h-full flex flex-col rounded-lg border border-slate-800 bg-slate-950/60 p-3 overflow-hidden`}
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
                    className="w-full h-auto lg:h-full max-h-full sm:min-w-[640px] lg:min-w-0"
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
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 lg:overflow-hidden flex flex-col lg:h-full lg:min-h-0">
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
                  <div className="p-4 space-y-4 lg:flex-1 lg:min-h-0 lg:overflow-y-auto">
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

          {tab === 'docs' && graph && (() => {
            const isDocDirty = docViewMode === 'edit' && docDraft !== docContent;
            const splitActive = docPaneOpen && Boolean(selectedDocPath);
            const showDocList = !(splitActive && docListCollapsed);
            const useTwoColGrid = splitActive && showDocList;
            const selectedDocSummary =
              selectedDocPath
                ? (graph.docs || []).find((d) => d.path === selectedDocPath) || null
                : null;

            return (
              <div
                className={`grid grid-cols-1 ${
                  useTwoColGrid ? 'lg:grid-cols-2' : ''
                } gap-4 ${splitActive ? 'lg:flex-1 lg:min-h-0' : ''}`}
              >
                {showDocList && (
                  <CollapsibleSectionCard
                    id="panel-indexed-docs"
                    title="Indexed Documents"
                    icon={<BookOpen className="w-3.5 h-3.5 text-blue-300 shrink-0" />}
                    explanation="Browse, filter, preview, and update workflow statuses across all architecture ADRs, specifications, guides, and session notes indexed in Architecture & Policy Memory. Click any row to open it beside this list, and click that row again to close it."
                    collapsed={isPanelCollapsed('panel-indexed-docs')}
                    helpOpen={isHelpOpen('panel-indexed-docs')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-indexed-docs')}
                    onToggleHelp={() => togglePanelHelp('panel-indexed-docs')}
                    className={splitActive ? 'lg:min-h-0' : ''}
                    rightMeta={
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {filteredDocs.length} of {graph.docs.length} docs
                      </span>
                    }
                  >
                    <div className="px-4 py-3 border-b border-slate-800/80 bg-slate-950/35 space-y-2.5 shrink-0">
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="relative flex-1 min-w-[200px]">
                          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            value={docSearch}
                            onChange={(e) => setDocSearch(e.target.value)}
                            placeholder="Search indexed ADRs, specs, guides, or session log..."
                            className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-md text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <div className="flex items-center gap-1 overflow-x-auto">
                          {docKinds.map((kind) => (
                            <button
                              key={kind}
                              type="button"
                              onClick={() => setDocKindFilter(kind)}
                              className={`px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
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
                      {statusUpdateError && (
                        <p className="text-[11px] text-rose-300">{statusUpdateError}</p>
                      )}
                    </div>

                    <div
                      className={`divide-y divide-slate-800/80 ${
                        splitActive ? 'flex-1 min-h-0 overflow-y-auto' : ''
                      }`}
                    >
                      {filteredDocs.map((doc) => {
                        const isOpenRow = docPaneOpen && selectedDocPath === doc.path;
                        const currentStatus = (doc.status || 'active').toLowerCase();
                        const statusOptions = DOC_STATUS_OPTIONS.includes(
                          currentStatus as (typeof DOC_STATUS_OPTIONS)[number],
                        )
                          ? [...DOC_STATUS_OPTIONS]
                          : [currentStatus, ...DOC_STATUS_OPTIONS];
                        const isUpdatingStatus = Boolean(updatingStatusByPath[doc.path]);

                        return (
                          <div
                            key={doc.path}
                            role="button"
                            tabIndex={0}
                            aria-pressed={isOpenRow}
                            onClick={(e) => {
                              if ((e.target as HTMLElement).closest('select, option, button, a')) {
                                return;
                              }
                              handleToggleDocRow(doc.path);
                            }}
                            onKeyDown={(e) => {
                              if (e.target !== e.currentTarget) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                handleToggleDocRow(doc.path);
                              }
                            }}
                            className={`p-3.5 flex items-center justify-between gap-4 cursor-pointer transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-blue-500 ${
                              isOpenRow
                                ? 'bg-blue-950/35 border-l-2 border-l-blue-400'
                                : 'hover:bg-slate-800/35'
                            }`}
                          >
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-center gap-2">
                                <FileText
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isOpenRow ? 'text-blue-300' : 'text-slate-400'
                                  }`}
                                />
                                <span
                                  className={`text-sm font-medium truncate ${
                                    isOpenRow ? 'text-blue-200' : 'text-[#e5e9f0]'
                                  }`}
                                >
                                  {doc.title}
                                </span>
                                <span className="text-[11px] font-mono text-slate-400 shrink-0">
                                  {doc.kind}
                                </span>
                              </div>
                              <p className="text-xs text-slate-400 line-clamp-1">
                                {doc.excerpt.replace(/\s+/g, ' ').trim()}
                              </p>
                              <p className="text-[11px] font-mono text-slate-500 truncate">
                                {doc.path}
                              </p>
                            </div>

                            <div
                              onClick={(e) => e.stopPropagation()}
                              onMouseDown={(e) => e.stopPropagation()}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="flex flex-col items-end gap-1 shrink-0"
                            >
                              <select
                                aria-label={`Status for ${doc.title}`}
                                value={currentStatus}
                                disabled={isUpdatingStatus}
                                onChange={(e) => void handleDocStatusChange(doc.path, e.target.value)}
                                className={`px-2 py-1 rounded border text-[11px] font-mono capitalize cursor-pointer focus:outline-none focus:border-blue-400 disabled:opacity-50 ${getDocStatusSelectClasses(
                                  currentStatus,
                                )}`}
                              >
                                {statusOptions.map((st) => (
                                  <option
                                    key={st}
                                    value={st}
                                    className="bg-slate-900 text-slate-200 capitalize"
                                  >
                                    {st}
                                  </option>
                                ))}
                              </select>
                              <span
                                className="text-[10px] font-mono text-slate-400 tabular-nums"
                                title="Date status was last changed"
                              >
                                {isUpdatingStatus ? 'Updating...' : doc.statusChangedAt || '—'}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                      {filteredDocs.length === 0 && (
                        <p className="p-4 text-xs text-slate-400">
                          No indexed documents match that filter.
                        </p>
                      )}
                    </div>
                  </CollapsibleSectionCard>
                )}

                {splitActive && selectedDocPath && (
                  <CollapsibleSectionCard
                    id="panel-indexed-doc-viewer"
                    title={selectedDocPath}
                    titleClassName="font-mono"
                    explanation="Inline document viewer and editor. Toggle between formatted Rendered Markdown, Raw text, or Edit mode to save changes directly to the workspace and re-sync Architecture & Policy Memory without leaving Explorer."
                    collapsed={isPanelCollapsed('panel-indexed-doc-viewer')}
                    helpOpen={isHelpOpen('panel-indexed-doc-viewer')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-indexed-doc-viewer')}
                    onToggleHelp={() => togglePanelHelp('panel-indexed-doc-viewer')}
                    className="lg:min-h-0"
                    leftControls={
                      <div
                        className="flex items-center gap-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => setDocListCollapsed((prev) => !prev)}
                          title={
                            docListCollapsed
                              ? 'Show Indexed Docs list'
                              : 'Collapse Indexed Docs list'
                          }
                          aria-label={
                            docListCollapsed
                              ? 'Show Indexed Docs list'
                              : 'Collapse Indexed Docs list'
                          }
                          aria-expanded={!docListCollapsed}
                          className="p-1.5 rounded-md border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors"
                        >
                          {docListCollapsed ? (
                            <PanelLeftOpen className="w-3.5 h-3.5" />
                          ) : (
                            <PanelLeftClose className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={handleCloseDocPane}
                          title="Close document viewer"
                          aria-label="Close document viewer"
                          className="p-1.5 rounded-md border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors"
                        >
                          <PanelRightClose className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    }
                    rightMeta={
                      <div
                        className="flex flex-wrap items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {selectedDocSummary && (
                          <span className="hidden sm:inline text-[11px] font-mono text-slate-400 capitalize tabular-nums">
                            {selectedDocSummary.status}
                          </span>
                        )}
                        {isDocDirty && (
                          <span className="text-[11px] font-medium text-amber-400 whitespace-nowrap">
                            · Unsaved
                          </span>
                        )}
                        <div className="inline-flex items-center p-0.5 rounded-md border border-slate-800 bg-slate-950">
                          {(
                            [
                              { id: 'rendered', label: 'Rendered', icon: Eye },
                              { id: 'raw', label: 'Raw', icon: FileCode },
                              { id: 'edit', label: 'Edit', icon: Edit3 },
                            ] as const
                          ).map((item) => {
                            const ModeIcon = item.icon;
                            const active = docViewMode === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => {
                                  if (item.id === 'edit' && !isDocDirty) {
                                    setDocDraft(docContent);
                                  }
                                  setDocViewMode(item.id);
                                }}
                                className={`inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-slate-800 text-[#e5e9f0]'
                                    : 'text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                <ModeIcon className="w-3 h-3" />
                                <span>{item.label}</span>
                              </button>
                            );
                          })}
                        </div>
                        {docViewMode === 'edit' && (
                          <>
                            <button
                              type="button"
                              disabled={!isDocDirty || docSaving}
                              onClick={() => {
                                setDocDraft(docContent);
                                setDocSaveNotice(null);
                                setDocSaveError(null);
                              }}
                              title="Discard unsaved changes"
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Discard</span>
                            </button>
                            <button
                              type="button"
                              disabled={!isDocDirty || docSaving}
                              onClick={() => void handleSaveInlineDoc()}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-40 whitespace-nowrap"
                            >
                              <Save className="w-3 h-3" />
                              <span>{docSaving ? 'Saving...' : 'Save'}</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            onOpenDocument(selectedDocPath);
                            onClose();
                          }}
                          title="Open in full Specs & Log editor"
                          aria-label="Open in full Specs & Log editor"
                          className="p-1.5 rounded border border-slate-800 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                        </button>
                      </div>
                    }
                  >
                    {docSaveNotice && (
                      <div className="px-4 py-2 border-b border-emerald-500/30 bg-emerald-950/25 flex items-center gap-2 text-xs text-emerald-300 shrink-0">
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{docSaveNotice}</span>
                      </div>
                    )}
                    {docSaveError && (
                      <div className="px-4 py-2 border-b border-rose-500/40 bg-rose-950/30 text-xs text-rose-200 shrink-0">
                        {docSaveError}
                      </div>
                    )}
                    <div className="p-5 flex-1 min-h-0 overflow-y-auto flex flex-col">
                      {docLoading || loadedDocPath !== selectedDocPath ? (
                        <p className="text-xs text-slate-400">Loading document...</p>
                      ) : docViewMode === 'edit' ? (
                        <div className="space-y-2 flex-1 flex flex-col min-h-0">
                          <textarea
                            value={docDraft}
                            onChange={(e) => {
                              setDocDraft(e.target.value);
                              setDocSaveNotice(null);
                            }}
                            onKeyDown={(e) => {
                              if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                                e.preventDefault();
                                if (isDocDirty && !docSaving) void handleSaveInlineDoc();
                              }
                            }}
                            spellCheck={false}
                            aria-label={`Edit ${selectedDocPath}`}
                            className="w-full flex-1 min-h-[20rem] p-3.5 rounded-lg border border-slate-800 bg-slate-950 text-xs font-mono text-slate-100 leading-relaxed focus:outline-none focus:border-blue-500 resize-y"
                          />
                          <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums shrink-0">
                            <span>Saving updates workspace &amp; re-syncs Architecture &amp; Policy Memory automatically.</span>
                            <span>{docDraft.split('\n').length} lines · Ctrl/Cmd+S to save</span>
                          </div>
                        </div>
                      ) : docViewMode === 'raw' ? (
                        <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap leading-relaxed">
                          {docContent}
                        </pre>
                      ) : (
                        <MarkdownViewer
                          content={docContent}
                          docPath={loadedDocPath || selectedDocPath}
                          onNavigateDoc={(nextPath) => {
                            setSelectedDocPath(nextPath);
                            setDocPaneOpen(true);
                            void loadInlineDocument(nextPath);
                          }}
                        />
                      )}
                    </div>
                  </CollapsibleSectionCard>
                )}
              </div>
            );
          })()}

          {tab === 'lessons' && graph && (
            <CollapsibleSectionCard
              id="panel-lessons"
              title="Lessons & Operational Guardrails"
              icon={<ShieldAlert className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              explanation="Verified engineering constraints and operational rules carried automatically across every coding session so mistakes are never repeated."
              collapsed={isPanelCollapsed('panel-lessons')}
              helpOpen={isHelpOpen('panel-lessons')}
              onToggleCollapse={() => togglePanelCollapsed('panel-lessons')}
              onToggleHelp={() => togglePanelHelp('panel-lessons')}
              rightMeta={
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {graph.lessons.length} recorded
                </span>
              }
            >
              <div className="divide-y divide-slate-800/80">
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
            </CollapsibleSectionCard>
          )}

          {tab === 'activity' && (() => {
            const serversCollapsed = isPanelCollapsed('panel-mcp-servers');
            const recentOpsCollapsed = isPanelCollapsed('panel-recent-ops');
            const bothTopExpanded = !serversCollapsed && !recentOpsCollapsed;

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
            const rsRepo =
              cbmRepos.find((r) => r.name.includes('Excalidraw-rs')) || cbmRepos[0] || null;
            const upstreamRepo =
              cbmRepos.find((r) => r.name.includes('upstream')) || null;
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

            const chartEvents = [...events].reverse();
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
              <div className="space-y-4">
                {/* Row 1: MCP Servers + Recent Memory Operations */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  <CollapsibleSectionCard
                    id="panel-mcp-servers"
                    title="MCP Servers"
                    icon={<Server className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                    explanation="Shows the real-time connection health, transport endpoints, and indexed scopes of ExoFactory's three MCP servers: Architecture & Policy Store, Code Structure Indexer, and the local Decision Evaluator. Expand any MCP server row to inspect its latest operations."
                    collapsed={serversCollapsed}
                    helpOpen={isHelpOpen('panel-mcp-servers')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-mcp-servers')}
                    onToggleHelp={() => togglePanelHelp('panel-mcp-servers')}
                    fillHeight
                    rightMeta={
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {(effectiveActivity?.servers || []).length} configured
                      </span>
                    }
                  >
                    <div className="divide-y divide-slate-800/70">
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
                        const displayName = getServerDisplayName(srv.name);
                        const meta = getServerMeta(srv, graph, memoryStats, decision);
                        const statusLabel = srv.activeOp
                          ? `${displayName}: active (${srv.activeOp.op})`
                          : isPulsing
                            ? `${displayName}: recent service operation`
                            : `${displayName}: ${srv.status}`;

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
                                <span className="text-xs font-semibold text-[#e5e9f0] shrink-0">
                                  {displayName}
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
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </CollapsibleSectionCard>

                  <div className={bothTopExpanded ? 'lg:relative lg:h-full' : ''}>
                    <CollapsibleSectionCard
                      id="panel-recent-ops"
                      title="Recent Memory Operations"
                      icon={<Activity className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                      explanation="Live chronological audit trail of every read query, document sync, code structure lookup, and triage decision handled by the background services. This confirms active agent grounding in real time without tailing raw logs."
                      collapsed={recentOpsCollapsed}
                      helpOpen={isHelpOpen('panel-recent-ops')}
                      onToggleCollapse={() => togglePanelCollapsed('panel-recent-ops')}
                      onToggleHelp={() => togglePanelHelp('panel-recent-ops')}
                      expandedClassName={bothTopExpanded ? 'lg:absolute lg:inset-0' : ''}
                      fillHeight
                      rightMeta={
                        <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                          {events.length} recent events
                        </span>
                      }
                    >
                      <div
                        className={`divide-y divide-slate-800/70 overflow-y-auto ${
                          !serversCollapsed
                            ? 'max-h-60 lg:max-h-none lg:flex-1 lg:min-h-0'
                            : 'max-h-48'
                        }`}
                      >
                        {events.map((ev) => (
                          <div
                            key={ev.id}
                            className="px-4 py-2.5 flex items-center justify-between gap-4 text-xs"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <GitBranch className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span className="text-slate-400 w-36 shrink-0 truncate">
                                {getServerDisplayName(ev.server)}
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
                        {events.length === 0 && (
                          <p className="p-4 text-xs text-slate-400">
                            Waiting for live background service events...
                          </p>
                        )}
                      </div>
                    </CollapsibleSectionCard>
                  </div>
                </div>

                {/* Row 2: Dual-Memory Footprint & Coverage + Per-Module Spec-to-Code Coverage */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  <CollapsibleSectionCard
                    id="panel-dual-footprint"
                    title="Dual-Memory Footprint & Coverage"
                    explanation="Compares high-level architecture memory in the Architecture & Policy Store (dependencies, governing docs, and upstream mappings) on the left against indexed code symbols (files, symbols, and call graphs) on the right. Balanced equal-height bars let you spot indexing gaps at a glance."
                    collapsed={isPanelCollapsed('panel-dual-footprint')}
                    helpOpen={isHelpOpen('panel-dual-footprint')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-dual-footprint')}
                    onToggleHelp={() => togglePanelHelp('panel-dual-footprint')}
                    fillHeight
                    rightMeta={
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {(memoryStats?.crates ?? totalCrates) + (memoryStats?.docs ?? docsList.length)} architecture nodes ·{' '}
                        {cbmRepos.reduce((acc, r) => acc + r.nodes, 0).toLocaleString()} code symbols
                      </span>
                    }
                  >
                    <div className="p-4 flex-1 min-h-0 flex flex-col">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 flex-1 min-h-0">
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
                            {edgeTotals.map((edge) => (
                              <div
                                key={edge.label}
                                className="h-full min-h-[30px] flex flex-col justify-center gap-1"
                              >
                                <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                                  <span className={edge.labelClass}>{edge.label}</span>
                                  <span className={`font-semibold ${edge.valueClass}`}>{edge.count}</span>
                                </div>
                                <div className="flex-1 min-h-[10px] rounded-md bg-slate-900 overflow-hidden">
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
                              <span className="text-slate-500 tabular-nums">
                                {docBars.length} kinds
                              </span>
                            </div>

                            {visibleDocBars.map(([kind, count]) => (
                              <div
                                key={kind}
                                className="h-full min-h-[30px] flex flex-col justify-center gap-1"
                              >
                                <div className="flex items-center justify-between text-[10px] font-mono leading-tight tabular-nums shrink-0">
                                  <span className="text-emerald-300 truncate">{kind}</span>
                                  <span className="text-emerald-200 font-semibold">{count}</span>
                                </div>
                                <div className="flex-1 min-h-[10px] rounded-md bg-slate-900 overflow-hidden">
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
                                  <div className="flex-1 min-h-[10px] rounded-md bg-slate-900 overflow-hidden">
                                    <div
                                      className={`h-full rounded-md transition-all ${
                                        repo.name.includes('Excalidraw-rs')
                                          ? 'bg-blue-500'
                                          : 'bg-cyan-500/75'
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
                                  <div className="flex-1 min-h-[10px] rounded-md bg-slate-900 overflow-hidden">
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
                            <div className="flex-1 flex items-center justify-center rounded border border-slate-800/70 bg-slate-900/30 p-4 text-[11px] text-slate-500">
                              Indexing workspace code symbols &amp; call edges...
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  </CollapsibleSectionCard>

                  <CollapsibleSectionCard
                    id="panel-module-coverage"
                    title="Per-Module Spec-to-Code Coverage"
                    explanation="Shows every Rust module's journey from design spec to verified implementation. The emerald bar reflects governing ADRs and upstream JS/TS mappings; the blue bar shows indexed Rust code symbols extracted from implemented files."
                    collapsed={isPanelCollapsed('panel-module-coverage')}
                    helpOpen={isHelpOpen('panel-module-coverage')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-module-coverage')}
                    onToggleHelp={() => togglePanelHelp('panel-module-coverage')}
                    fillHeight
                    rightMeta={
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {writtenOrVerified}/{coverageRows.length} code active
                      </span>
                    }
                  >
                    <div className="p-4 flex-1 min-h-0 flex flex-col justify-between gap-3">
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
                                  {mod.governsDocs} ADR · {mod.upstreamRefs} ref · {mod.astFiles} files/{mod.astNodes} symbols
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
                                  title={`Indexed Rust Code: ${mod.astFiles} files, ${mod.astNodes} symbols, ${mod.astEdges} links`}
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
                  </CollapsibleSectionCard>
                </div>

                {/* Row 3: Service Latency & Operation Mix + Cross-Session Retrieval & Decision Offload */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
                  <CollapsibleSectionCard
                    id="panel-latency-mix"
                    title="Service Latency & Operation Mix"
                    explanation="Displays call execution durations from oldest to newest across the Architecture & Policy Store, Code Structure Indexer, and local Decision Evaluator, paired with the mix of reads, sync writes, local decisions, and discovery handshakes."
                    collapsed={isPanelCollapsed('panel-latency-mix')}
                    helpOpen={isHelpOpen('panel-latency-mix')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-latency-mix')}
                    onToggleHelp={() => togglePanelHelp('panel-latency-mix')}
                    fillHeight
                    rightMeta={
                      <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                        <span>avg {avgLatency}ms</span>
                        <span className="text-slate-600"> · </span>
                        <span>peak {peakLatency}ms</span>
                      </div>
                    }
                  >
                    <div className="p-4 flex-1 min-h-0 flex flex-col gap-4">
                      {/* Responsive Flexbox Latency Bar Chart (stretches to fill vertical card space) */}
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
                                    className={`w-full max-w-[14px] rounded-t transition-all opacity-90 hover:opacity-100 ${barColorClass}`}
                                    style={{ height: `${pct}%` }}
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

                      {/* Proportional Intent Stacked Bar */}
                      <div className="space-y-2 shrink-0">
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
                  </CollapsibleSectionCard>

                  <CollapsibleSectionCard
                    id="panel-retrieval-offload"
                    title="Cross-Session Retrieval & Decision Offload"
                    explanation="Tracks memory lookup success reliability, average retrieval speed, and how many lightweight triage checks are handled by the free local Julia-1-ONNX model instead of consuming heavier LLM or graph calls."
                    collapsed={isPanelCollapsed('panel-retrieval-offload')}
                    helpOpen={isHelpOpen('panel-retrieval-offload')}
                    onToggleCollapse={() => togglePanelCollapsed('panel-retrieval-offload')}
                    onToggleHelp={() => togglePanelHelp('panel-retrieval-offload')}
                    fillHeight
                    rightMeta={
                      <span className="text-[11px] font-mono text-emerald-400 tabular-nums">
                        {hitPct !== null ? `${hitPct}% hit rate` : 'Idle · ready'}
                      </span>
                    }
                  >
                    <div className="p-4 flex-1 min-h-0 flex flex-col justify-between gap-4">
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
                    </div>
                  </CollapsibleSectionCard>
                </div>
              </div>
            );
          })()}

          {tab === 'session' && (
            <div className="space-y-4">
              {/* Top DBOS Engine & Compaction Context Strip */}
              <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#e5e9f0]">
                    <Database className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>DBOS Durable Session Stream</span>
                    <span className="text-slate-600">·</span>
                    <span className="font-mono text-[11px] text-emerald-300">
                      {sessionStatus?.engine === 'postgres' ? 'PostgreSQL + DBOS' : 'SQLite WAL + DBOS'}
                    </span>
                    {sessionStatus?.dbosSdkActive && (
                      <>
                        <span className="text-slate-600">·</span>
                        <span className="font-mono text-[11px] text-blue-300">
                          Checkpointing Active
                        </span>
                      </>
                    )}
                  </div>
                  <p className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {sessionStatus
                      ? `${sessionStatus.totalEvents} events (${sessionStatus.sharedEvents} shared · ${sessionStatus.personalEvents} personal) · repo ${sessionStatus.repoId} · latest ${
                          sessionStatus.latestEventAt
                            ? formatRelativeTime(sessionStatus.latestEventAt)
                            : 'none yet'
                        }`
                      : `Scoping durable turn history for ${activeRepoId} (${activeBranch})`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleLoadCompactionContext()}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Recover Context</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setHeaderCollapsed('panel-session-capture', false);
                      window.setTimeout(() => {
                        captureSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }, 40);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 transition-colors whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Record Entry</span>
                  </button>
                </div>
              </div>

              {compactionBannerOpen && sessionContext && (
                <div className="p-4 rounded-lg border border-blue-500/35 bg-blue-950/20 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-blue-200">
                      Post-Compaction Context Recovery ({sessionContext.recentEvents.length} recent turns ·{' '}
                      {sessionContext.recentDecisions.length} decisions ·{' '}
                      {sessionContext.openQuestions.length} open questions)
                    </span>
                    <button
                      type="button"
                      onClick={() => setCompactionBannerOpen(false)}
                      aria-label="Close compaction recovery summary"
                      className="text-slate-400 hover:text-slate-200"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  {sessionContext.recentDecisions.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-slate-300">Recent Architectural Decisions</div>
                      <ul className="space-y-1 text-xs text-slate-300">
                        {sessionContext.recentDecisions.map((d) => (
                          <li key={d.eventId}>
                            <span className="font-mono text-emerald-300">{d.title}</span> — {d.summary}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {sessionContext.openQuestions.length > 0 && (
                    <div className="space-y-1">
                      <div className="text-[11px] font-medium text-amber-300">Open Questions</div>
                      <ul className="space-y-1 text-xs text-amber-100">
                        {sessionContext.openQuestions.map((q, idx) => (
                          <li key={`${q.eventId}-${idx}`}>• {q.question}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* 1. Interactive Open Questions Tracker */}
              <CollapsibleSectionCard
                id="panel-open-questions"
                title="Open Questions"
                icon={<ShieldAlert className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
                explanation="Review every unresolved question captured across AI sessions, type your answer or decision directly, and mark it resolved. Answers are permanently saved in the Session Stream and optionally recorded against the linked specification document."
                collapsed={isPanelCollapsed('panel-open-questions')}
                helpOpen={isHelpOpen('panel-open-questions')}
                onToggleCollapse={() => togglePanelCollapsed('panel-open-questions')}
                onToggleHelp={() => togglePanelHelp('panel-open-questions')}
                rightMeta={
                  <div
                    className="flex items-center gap-2.5"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showResolvedQuestions}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setShowResolvedQuestions(next);
                          void fetchOpenQuestions(next);
                        }}
                        className="rounded border-slate-700 bg-slate-950 text-blue-500"
                      />
                      <span>Show resolved</span>
                    </label>
                    <span className="text-[11px] font-mono text-amber-300 tabular-nums">
                      {openQuestionsUnresolvedCount} open
                    </span>
                  </div>
                }
              >
                <div className="divide-y divide-slate-800/75">
                  {openQuestionsError && (
                    <div className="px-4 py-2.5 bg-rose-950/25 text-xs text-rose-200">
                      {openQuestionsError}
                    </div>
                  )}
                  {openQuestionsLoading && openQuestionsList.length === 0 ? (
                    <p className="p-4 text-xs text-slate-400">Loading open questions...</p>
                  ) : openQuestionsList.length === 0 ? (
                    <p className="p-4 text-xs text-slate-400">
                      {showResolvedQuestions
                        ? 'No open or resolved questions recorded for this repository yet.'
                        : 'No unresolved open questions right now.'}
                    </p>
                  ) : (
                    openQuestionsList.map((item) => {
                      const draft = questionAnswerDrafts[item.questionKey] ?? '';
                      const isResolving = resolvingQuestionKey === item.questionKey;
                      const mdFiles = (item.filesChanged || []).filter((f) =>
                        f.toLowerCase().endsWith('.md'),
                      );
                      const docTargets = Array.from(
                        new Set([...(item.docPath ? [item.docPath] : []), ...mdFiles]),
                      );
                      return (
                        <div key={item.questionKey} className="p-4 space-y-2.5">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="space-y-1 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                                <span
                                  className={
                                    item.resolved
                                      ? 'text-emerald-300 font-semibold'
                                      : 'text-amber-300 font-semibold'
                                  }
                                >
                                  {item.resolved ? 'Resolved' : 'Open'}
                                </span>
                                <span className="text-slate-600">·</span>
                                <span className="text-slate-400">{item.eventTitle}</span>
                                <span className="text-slate-600">·</span>
                                <span className="text-slate-500">
                                  {item.author} · {item.branch} · {formatRelativeTime(item.createdAt)}
                                </span>
                              </div>
                              <p className="text-xs font-medium text-[#e5e9f0] leading-relaxed">
                                {item.question}
                              </p>
                            </div>
                          </div>

                          {docTargets.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-slate-500">Linked Docs:</span>
                              {docTargets.map((doc) => (
                                <button
                                  key={doc}
                                  type="button"
                                  onClick={() => openDocInIndexedDocs(doc)}
                                  className="px-2 py-0.5 rounded border border-slate-800 bg-slate-950 font-mono text-blue-300 hover:border-blue-500/60 hover:text-blue-200 transition-colors"
                                >
                                  {doc}
                                </button>
                              ))}
                            </div>
                          )}

                          {item.resolved ? (
                            <div className="p-2.5 rounded border border-emerald-500/25 bg-emerald-950/15 space-y-1 text-xs">
                              <div className="text-[11px] font-semibold text-emerald-300">
                                Recorded Decision ({item.resolvedBy || 'Owner'} ·{' '}
                                {item.resolvedAt ? formatRelativeTime(item.resolvedAt) : 'saved'})
                              </div>
                              <p className="text-slate-200 whitespace-pre-wrap">{item.answer}</p>
                            </div>
                          ) : (
                            <div className="space-y-2 pt-1">
                              <textarea
                                rows={2}
                                value={draft}
                                onChange={(e) =>
                                  setQuestionAnswerDrafts((prev) => ({
                                    ...prev,
                                    [item.questionKey]: e.target.value,
                                  }))
                                }
                                placeholder="Type your answer or architectural ruling..."
                                className="w-full p-2.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 resize-y"
                              />
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={Boolean(questionWorkflowFlags[item.questionKey])}
                                    onChange={(e) =>
                                      setQuestionWorkflowFlags((prev) => ({
                                        ...prev,
                                        [item.questionKey]: e.target.checked,
                                      }))
                                    }
                                    className="rounded border-slate-700 bg-slate-950 text-blue-500"
                                  />
                                  <span>Append ruling to linked specification doc / workflow note</span>
                                </label>
                                <button
                                  type="button"
                                  disabled={isResolving || !draft.trim()}
                                  onClick={() => void handleResolveOpenQuestion(item)}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>
                                    {isResolving ? 'Recording...' : 'Resolve & Record Decision'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              </CollapsibleSectionCard>

              {/* 2. Session Timeline & Full-Text Search */}
              <CollapsibleSectionCard
                id="panel-session-feed"
                title="Session Timeline & Full-Text Search"
                icon={<History className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                explanation={
                  <div className="space-y-1.5">
                    <p>
                      Follow every milestone in chronological order across sessions—combining manual entries with automatic captures whenever commits, pushes, builds, or document updates occur.
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-slate-300/90">
                      <li>
                        <strong className="text-slate-200">Search &amp; Filter:</strong> Search across titles, rationales, captured prompts, decisions, open questions, changed files, and contributors, or narrow by visibility (
                        <strong>Shared + My Personal</strong>, <strong>Shared Only</strong>,{' '}
                        <strong>Personal Only</strong>), author, entry type, and sort order.
                      </li>
                      <li>
                        <strong className="text-slate-200">Context Recovery &amp; Linked Docs:</strong> Pair this feed with{' '}
                        <strong>Recover Context</strong> at the top whenever resuming work, click any Markdown file chip to read that document inline, or click any row to inspect full prompt/decision details.
                      </li>
                    </ul>
                  </div>
                }
                collapsed={isPanelCollapsed('panel-session-feed')}
                helpOpen={isHelpOpen('panel-session-feed')}
                onToggleCollapse={() => togglePanelCollapsed('panel-session-feed')}
                onToggleHelp={() => togglePanelHelp('panel-session-feed')}
                rightMeta={
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {sessionEvents.length} loaded
                  </span>
                }
              >
                <div className="px-4 py-3 border-b border-slate-800/80 bg-slate-950/35 flex flex-wrap items-center gap-2.5">
                  <div className="relative flex-1 min-w-[200px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={sessionQuery}
                      onChange={(e) => setSessionQuery(e.target.value)}
                      placeholder="Search turns, decisions, prompts, files, authors..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-md text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <select
                    value={sessionVisibility}
                    onChange={(e) => setSessionVisibility(e.target.value as 'all' | SessionVisibility)}
                    aria-label="Filter visibility"
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">Shared + My Personal</option>
                    <option value="shared">Shared Only</option>
                    <option value="personal">Personal Only</option>
                  </select>
                  <select
                    value={sessionAuthorFilter}
                    onChange={(e) => setSessionAuthorFilter(e.target.value)}
                    aria-label="Filter author"
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Authors</option>
                    {(sessionStatus?.authors || []).map((a) => (
                      <option key={a.author} value={a.author}>
                        {a.author} ({a.count})
                      </option>
                    ))}
                  </select>
                  <select
                    value={sessionActionFilter}
                    onChange={(e) => setSessionActionFilter(e.target.value)}
                    aria-label="Filter entry type"
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                  >
                    <option value="all">All Types</option>
                    {sessionActionOptions.map((act) => (
                      <option key={act} value={act}>
                        {ACTION_TYPE_LABELS[act] || act}
                      </option>
                    ))}
                  </select>
                  <select
                    value={sessionSort}
                    onChange={(e) =>
                      setSessionSort(
                        e.target.value as 'newest' | 'oldest' | 'author' | 'action' | 'status',
                      )
                    }
                    aria-label="Sort timeline"
                    className="px-2.5 py-1.5 text-xs rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                  >
                    <option value="newest">Sort: Newest</option>
                    <option value="oldest">Sort: Oldest</option>
                    <option value="author">Sort: Author</option>
                    <option value="action">Sort: Action</option>
                    <option value="status">Sort: Status</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => void fetchSessionStream({ append: false })}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs rounded border border-slate-800 text-slate-300 hover:bg-slate-800 transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${sessionLoading ? 'animate-spin' : ''}`} />
                    <span>Refresh</span>
                  </button>
                </div>

                {sessionError && (
                  <div className="px-4 py-2.5 border-b border-rose-500/40 bg-rose-950/25 text-xs text-rose-200">
                    {sessionError}
                  </div>
                )}

                <div className="divide-y divide-slate-800/75">
                  {sessionEvents.map((ev) => {
                    const meta = (ev.metadata || {}) as Record<string, unknown>;
                    const userPrompt = typeof meta.userPrompt === 'string' ? meta.userPrompt.trim() : '';
                    const decisions =
                      Array.isArray(meta.decisions)
                        ? meta.decisions.map((d) => String(d)).filter(Boolean).join('\n')
                        : typeof meta.decisions === 'string'
                          ? meta.decisions.trim()
                          : '';
                    const assistantSummary =
                      typeof meta.assistantSummary === 'string' ? meta.assistantSummary.trim() : '';
                    const openQuestions =
                      Array.isArray(meta.openQuestions)
                        ? meta.openQuestions.map((q) => String(q)).filter(Boolean).join('\n')
                        : typeof meta.openQuestions === 'string'
                          ? meta.openQuestions.trim()
                          : '';
                    const hasDetails = Boolean(
                      userPrompt || decisions || assistantSummary || openQuestions || ev.workflowId,
                    );
                    const isExpanded = Boolean(expandedSessionEvents[ev.eventId]);

                    return (
                      <div key={ev.eventId} className="p-4 space-y-1.5 hover:bg-slate-900/35">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            {hasDetails && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSessionEvents((prev) => ({
                                    ...prev,
                                    [ev.eventId]: !prev[ev.eventId],
                                  }))
                                }
                                aria-expanded={isExpanded}
                                aria-label={isExpanded ? 'Hide session details' : 'Expand session details'}
                                className="text-slate-400 hover:text-slate-200 shrink-0"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronRight className="w-3.5 h-3.5" />
                                )}
                              </button>
                            )}
                            <span
                              className={`w-2 h-2 rounded-full shrink-0 ${
                                ev.visibility === 'personal' ? 'bg-blue-400' : 'bg-emerald-400'
                              }`}
                              title={ev.visibility === 'personal' ? 'Personal workspace' : 'Shared workspace'}
                            />
                            <span className="font-mono text-[11px] text-blue-300 shrink-0">
                              {ev.actionType}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                if (!hasDetails) return;
                                setExpandedSessionEvents((prev) => ({
                                  ...prev,
                                  [ev.eventId]: !prev[ev.eventId],
                                }));
                              }}
                              className={`text-xs font-semibold text-[#e5e9f0] truncate text-left ${
                                hasDetails ? 'hover:text-blue-300 cursor-pointer' : 'cursor-default'
                              }`}
                            >
                              {ev.title}
                            </button>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
                            <span>{ev.githubLogin || ev.authorEmail}</span>
                            <span className="text-slate-600">·</span>
                            <span>{ev.branch}</span>
                            <span className="text-slate-600">·</span>
                            <span>{formatRelativeTime(ev.createdAt)}</span>
                          </div>
                        </div>
                        <p className="text-xs text-slate-300 leading-relaxed pl-4 whitespace-pre-wrap">
                          {ev.summary}
                        </p>
                        {ev.filesChanged && ev.filesChanged.length > 0 && (
                          <div className="pl-4 flex flex-wrap gap-1.5 text-[11px] font-mono">
                            {ev.filesChanged.map((fp) => {
                              const isMd = fp.toLowerCase().endsWith('.md');
                              return isMd ? (
                                <button
                                  key={fp}
                                  type="button"
                                  onClick={() => openDocInIndexedDocs(fp)}
                                  title={`Open ${fp} in Indexed Docs`}
                                  className="px-1.5 py-0.5 rounded border border-slate-800 bg-slate-950/70 text-blue-300 hover:border-blue-500/60 hover:text-blue-200 transition-colors"
                                >
                                  {fp}
                                </button>
                              ) : (
                                <span
                                  key={fp}
                                  className="px-1.5 py-0.5 rounded border border-slate-800/70 bg-slate-950/40 text-slate-400"
                                >
                                  {fp}
                                </span>
                              );
                            })}
                          </div>
                        )}
                        {isExpanded && hasDetails && (
                          <div className="ml-4 mt-2 p-3 rounded border border-slate-800/90 bg-slate-950/70 space-y-2 text-xs">
                            {userPrompt && (
                              <div>
                                <div className="text-[11px] font-semibold text-blue-300">Prompt / Request</div>
                                <p className="text-slate-300 whitespace-pre-wrap mt-0.5">{userPrompt}</p>
                              </div>
                            )}
                            {decisions && (
                              <div>
                                <div className="text-[11px] font-semibold text-emerald-300">Decisions</div>
                                <p className="text-slate-300 whitespace-pre-wrap mt-0.5">{decisions}</p>
                              </div>
                            )}
                            {assistantSummary && (
                              <div>
                                <div className="text-[11px] font-semibold text-slate-300">Outcome Details</div>
                                <p className="text-slate-300 whitespace-pre-wrap mt-0.5">{assistantSummary}</p>
                              </div>
                            )}
                            {openQuestions && (
                              <div>
                                <div className="text-[11px] font-semibold text-amber-300">Open Questions</div>
                                <p className="text-amber-100 whitespace-pre-wrap mt-0.5">{openQuestions}</p>
                              </div>
                            )}
                            <div className="pt-1 border-t border-slate-800/80 flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
                              <span>Event: {ev.eventId}</span>
                              {ev.workflowId && <span>Workflow: {ev.workflowId}</span>}
                              <span>
                                DBOS Checkpointed: {ev.durableViaDbos ? 'Yes' : 'Fallback'}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {!sessionLoading && sessionEvents.length === 0 && (
                    <p className="p-6 text-xs text-slate-400 text-center">
                      No durable session events match the current filters yet.
                    </p>
                  )}
                </div>

                {sessionNextCursor !== null && (
                  <div className="p-3 border-t border-slate-800/75 flex justify-center">
                    <button
                      type="button"
                      disabled={sessionLoadingMore}
                      onClick={() => void fetchSessionStream({ append: true, beforeId: sessionNextCursor })}
                      className="px-3 py-1.5 text-xs font-medium rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                    >
                      {sessionLoadingMore ? 'Loading older entries...' : 'Load older entries'}
                    </button>
                  </div>
                )}
              </CollapsibleSectionCard>

              {/* 3. Read-Only SQL Analytics Workbench */}
              <CollapsibleSectionCard
                id="panel-session-sql"
                title="Read-Only Session SQL Analytics"
                icon={<Terminal className="w-3.5 h-3.5 text-purple-300 shrink-0" />}
                explanation={
                  <div className="space-y-1.5">
                    <p>
                      Run live read-only analytical queries across your project&apos;s session history to inspect team activity, track decision velocity, and paginate across milestones, contributors, and DBOS workflows.
                    </p>
                    <ul className="list-disc pl-4 space-y-1 text-slate-300/90">
                      <li>
                        <strong className="text-slate-200">Manual Presets &amp; Expanding Editor:</strong> Click any preset button to load its SQL into the editor for review or customization, then click blue{' '}
                        <strong>Run SQL Query</strong> to execute up to 200 rows per page.
                      </li>
                      <li>
                        <strong className="text-slate-200">Dynamic Column Filters &amp; Safe Reporting:</strong> Returned result sets automatically inspect categorical columns to create quick dropdown filters alongside targeted column search. Every query runs under strict read-only database isolation so records can never be modified or deleted from this panel.
                      </li>
                    </ul>
                  </div>
                }
                collapsed={isPanelCollapsed('panel-session-sql')}
                helpOpen={isHelpOpen('panel-session-sql')}
                onToggleCollapse={() => togglePanelCollapsed('panel-session-sql')}
                onToggleHelp={() => togglePanelHelp('panel-session-sql')}
                rightMeta={
                  sqlResult ? (
                    <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                      {sqlResult.totalRows ?? sqlResult.rowCount} rows · {sqlResult.durationMs}ms
                    </span>
                  ) : undefined
                }
              >
                <div className="p-4 space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-400">Presets:</span>
                    {sessionSqlPresets.map((preset) => {
                      const active = selectedSqlPresetId === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.description}
                          onClick={() => handleLoadSqlPreset(preset)}
                          className={`px-2.5 py-1 text-[11px] font-medium rounded border transition-colors ${
                            active
                              ? 'border-blue-500/60 bg-blue-950/50 text-blue-200'
                              : 'border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                  {activeSqlPresetDesc && (
                    <p className="text-[11px] text-slate-400">{activeSqlPresetDesc}</p>
                  )}
                  <textarea
                    rows={sqlResult && !sqlResultsCollapsed ? 3 : 6}
                    value={sqlText}
                    onChange={(e) => {
                      setSqlText(e.target.value);
                      if (selectedSqlPresetId) {
                        setSelectedSqlPresetId(null);
                        setActiveSqlPresetDesc(null);
                      }
                    }}
                    spellCheck={false}
                    aria-label="Read-only SQL query"
                    className="w-full p-2.5 text-xs font-mono rounded border border-slate-700 bg-slate-950 text-slate-100 focus:outline-none focus:border-blue-500 resize-y transition-all"
                  />
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 tabular-nums">
                      Read-only SELECT / WITH only · up to 200 rows per page
                    </span>
                    <button
                      type="button"
                      disabled={sqlRunning || !sqlText.trim()}
                      onClick={() => void handleRunSql(1)}
                      className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50"
                    >
                      {sqlRunning ? 'Running...' : 'Run SQL Query'}
                    </button>
                  </div>
                  {sqlError && (
                    <div className="p-2.5 rounded border border-rose-500/40 bg-rose-950/25 text-xs text-rose-200">
                      {sqlError}
                    </div>
                  )}
                  {sqlResult && (
                    <div className="rounded border border-slate-800 bg-slate-950/70 overflow-hidden">
                      {(() => {
                        const pageSize = sqlResult.pageSize ?? 200;
                        const currentPage = sqlResult.page ?? sqlPage;
                        const totalRows = sqlResult.totalRows ?? sqlResult.rowCount;
                        const totalPages = sqlResult.totalPages ?? 1;
                        const startRow =
                          sqlResult.rowCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
                        const endRow =
                          sqlResult.rowCount === 0 ? 0 : startRow + sqlResult.rowCount - 1;
                        return (
                          <>
                            <button
                              type="button"
                              onClick={toggleSqlResultsCollapsed}
                              aria-expanded={!sqlResultsCollapsed}
                              className="w-full px-3 py-2 border-b border-slate-800 bg-slate-900/75 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-slate-900 transition-colors"
                            >
                              <div className="flex items-center gap-2 text-xs font-medium text-slate-200">
                                {sqlResultsCollapsed ? (
                                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                )}
                                <span>Query Results</span>
                              </div>
                              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                                {startRow}–{endRow} of {totalRows} rows ({filteredSqlRows.length} shown) ·{' '}
                                {sqlResult.durationMs}ms ·{' '}
                                {sqlResult.engine === 'postgres' ? 'PostgreSQL READ ONLY' : 'SQLite READ ONLY'}
                              </span>
                            </button>

                            {!sqlResultsCollapsed && (
                              <div className="space-y-0">
                                {sqlResult.rows.length > 0 && (
                                  <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-950/45 flex flex-wrap items-center gap-2">
                                    {categoricalSqlFilterCols.map(({ col, values }) => (
                                      <select
                                        key={col}
                                        value={sqlCategoryFilters[col] || ''}
                                        aria-label={`Filter column ${col}`}
                                        onChange={(e) => {
                                          const val = e.target.value;
                                          setSqlCategoryFilters((prev) => {
                                            const next = { ...prev };
                                            if (val) next[col] = val;
                                            else delete next[col];
                                            return next;
                                          });
                                        }}
                                        className="px-2 py-1 text-[11px] font-mono rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500 max-w-[190px]"
                                      >
                                        <option value="">{col}: all</option>
                                        {values.map(({ val, count }) => (
                                          <option key={val} value={val}>
                                            {val} ({count})
                                          </option>
                                        ))}
                                      </select>
                                    ))}
                                    <select
                                      value={sqlFilterColumn}
                                      aria-label="Target column filter"
                                      onChange={(e) => setSqlFilterColumn(e.target.value)}
                                      className="px-2 py-1 text-[11px] font-mono rounded border border-slate-800 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                                    >
                                      <option value="all">All columns</option>
                                      {sqlResult.columns.map((col) => (
                                        <option key={col} value={col}>
                                          {col}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="text"
                                      value={sqlFilterText}
                                      onChange={(e) => setSqlFilterText(e.target.value)}
                                      placeholder="Filter returned rows..."
                                      className="flex-1 min-w-[160px] px-2.5 py-1 text-[11px] font-mono rounded border border-slate-800 bg-slate-950 text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                                    />
                                    {hasActiveSqlClientFilters && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSqlCategoryFilters({});
                                          setSqlFilterColumn('all');
                                          setSqlFilterText('');
                                        }}
                                        className="px-2 py-1 text-[11px] font-medium rounded border border-slate-700 text-slate-300 hover:bg-slate-800"
                                      >
                                        Clear
                                      </button>
                                    )}
                                  </div>
                                )}

                                {sqlResult.columns.length > 0 && filteredSqlRows.length > 0 ? (
                                  <div className="max-h-72 overflow-auto">
                                    <table className="w-full text-left border-collapse text-[11px] font-mono tabular-nums">
                                      <thead className="sticky top-0 z-10 bg-slate-900">
                                        <tr className="border-b border-slate-800 text-slate-300">
                                          {sqlResult.columns.map((col) => (
                                            <th key={col} className="px-3 py-2 font-semibold whitespace-nowrap">
                                              {col}
                                            </th>
                                          ))}
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-slate-800/60 text-slate-300">
                                        {filteredSqlRows.map((row, rIdx) => (
                                          <tr key={rIdx} className="hover:bg-slate-900/40">
                                            {sqlResult.columns.map((col) => (
                                              <td key={col} className="px-3 py-1.5 max-w-[260px] truncate">
                                                {row[col] === null || row[col] === undefined
                                                  ? '—'
                                                  : typeof row[col] === 'object'
                                                    ? JSON.stringify(row[col])
                                                    : String(row[col])}
                                              </td>
                                            ))}
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                ) : (
                                  <p className="p-4 text-xs text-slate-400 text-center">
                                    {sqlResult.rows.length === 0
                                      ? 'Query returned 0 rows.'
                                      : 'No rows match the active column filters.'}
                                  </p>
                                )}

                                {totalPages > 1 && (
                                  <div className="px-3 py-2 border-t border-slate-800 bg-slate-900/45 flex items-center justify-between gap-2 text-xs">
                                    <button
                                      type="button"
                                      disabled={sqlRunning || currentPage <= 1}
                                      onClick={() => void handleRunSql(currentPage - 1)}
                                      className="px-2.5 py-1 rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                                    >
                                      Previous
                                    </button>
                                    <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                      Page {currentPage} of {totalPages}
                                    </span>
                                    <button
                                      type="button"
                                      disabled={sqlRunning || currentPage >= totalPages}
                                      onClick={() => void handleRunSql(currentPage + 1)}
                                      className="px-2.5 py-1 rounded border border-slate-700 text-slate-200 hover:bg-slate-800 disabled:opacity-40"
                                    >
                                      Next
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        );
                      })()}
                    </div>
                  )}
                </div>
              </CollapsibleSectionCard>

              {/* 4. Record Session Turn / Decision */}
              <div ref={captureSectionRef}>
                <CollapsibleSectionCard
                  id="panel-session-capture"
                  title="Record Session Turn or Decision"
                  icon={<Plus className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
                  explanation={
                    <div className="space-y-1.5">
                      <p>
                        Save a permanent note, summary, or architectural decision as project work progresses—without editing repository files or creating merge conflicts across teammates.
                      </p>
                      <ul className="list-disc pl-4 space-y-1 text-slate-300/90">
                        <li>
                          <strong className="text-slate-200">Shared vs. Personal:</strong> Choose{' '}
                          <strong>Shared</strong> for team-wide repository decisions and handoff summaries, or{' '}
                          <strong>Personal</strong> for private branch notes and work-in-progress experiments.
                        </li>
                        <li>
                          <strong className="text-slate-200">Related Files &amp; Rationale:</strong> List affected files and capture why an approach was chosen—plus any unresolved questions—so collaborators and subsequent sessions pick up with full context immediately.
                        </li>
                      </ul>
                    </div>
                  }
                  collapsed={isPanelCollapsed('panel-session-capture')}
                  helpOpen={isHelpOpen('panel-session-capture')}
                  onToggleCollapse={() => togglePanelCollapsed('panel-session-capture')}
                  onToggleHelp={() => togglePanelHelp('panel-session-capture')}
                  rightMeta={
                    <span className="text-[11px] font-mono text-slate-400">
                      {newVisibility === 'personal' ? 'Personal workspace' : 'Shared workspace'} · {activeBranch}
                    </span>
                  }
                >
                  <div className="p-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Entry Type</label>
                        <select
                          value={newActionType}
                          onChange={(e) => setNewActionType(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                        >
                          <option value="chat-turn">Chat Turn</option>
                          <option value="decision">Architectural Decision</option>
                          <option value="discussion">Design Discussion</option>
                          <option value="work">Work / Implementation</option>
                          <option value="turn">Session Turn</option>
                          <option value="note">Note</option>
                          <option value="compaction">Compaction Snapshot</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Visibility Layer</label>
                        <select
                          value={newVisibility}
                          onChange={(e) => setNewVisibility(e.target.value as SessionVisibility)}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 focus:outline-none focus:border-blue-500"
                        >
                          <option value="shared">Shared (Team Repository Stream)</option>
                          <option value="personal">Personal (Private Branch Notes)</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">Related Files (comma separated)</label>
                        <input
                          type="text"
                          value={newFilesInput}
                          onChange={(e) => setNewFilesInput(e.target.value)}
                          placeholder="e.g. docs/adr/005-factory/005-dbos-session-stream.md"
                          className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Title</label>
                      <input
                        type="text"
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        placeholder="Short plain-English summary of decision or session turn..."
                        className="w-full px-3 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Details &amp; Rationale</label>
                      <textarea
                        rows={3}
                        value={newSummary}
                        onChange={(e) => setNewSummary(e.target.value)}
                        placeholder="Record context, choices made, or implementation outcome for collaborators and future sessions..."
                        className="w-full p-2.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500 resize-y"
                      />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Prompt / Request (optional)
                        </label>
                        <input
                          type="text"
                          value={newUserPrompt}
                          onChange={(e) => setNewUserPrompt(e.target.value)}
                          placeholder="Owner prompt or question addressed..."
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Key Decisions (optional)
                        </label>
                        <input
                          type="text"
                          value={newDecisions}
                          onChange={(e) => setNewDecisions(e.target.value)}
                          placeholder="Agreed choices or ADR outcome..."
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Open Questions (optional)
                        </label>
                        <input
                          type="text"
                          value={newOpenQuestions}
                          onChange={(e) => setNewOpenQuestions(e.target.value)}
                          placeholder="Remaining owner questions..."
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-slate-700 bg-slate-950 text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>
                    {recordError && <p className="text-xs text-rose-300">{recordError}</p>}
                    {recordNotice && <p className="text-xs text-emerald-300">{recordNotice}</p>}
                    <div className="flex justify-end">
                      <button
                        type="button"
                        disabled={recordingEvent || !newTitle.trim()}
                        onClick={() => void handleRecordSessionEvent()}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>{recordingEvent ? 'Saving...' : 'Save to DBOS Stream'}</span>
                      </button>
                    </div>
                  </div>
                </CollapsibleSectionCard>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
