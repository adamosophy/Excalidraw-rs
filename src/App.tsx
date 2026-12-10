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
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  RefreshCw,
  Search,
  Server,
  Settings,
  Terminal,
  Upload,
  User,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import { CommitChangesPanel } from './components/CommitChangesPanel';
import {
  GitActivitySectionHeader,
  type DateSortDirection,
} from './components/GitActivitySectionHeader';
import { MemoryExplorer, type ExplorerTab } from './components/MemoryExplorer';
import { SpecsEditorPane } from './components/SpecsEditorPane';
import type {
  CrateBuildStatus,
  GatewaySessionStatus,
  McpActivityEvent,
  MemoryHealth,
  MemoryLayerMode,
  PendingChangeFile,
  PendingChangesPayload,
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

function parseGitDateMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

function formatShortDate(iso?: string | null): string {
  if (!iso) return 'Syncing...';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Syncing...';
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(new Date(ms));
  } catch {
    return iso.slice(0, 10);
  }
}

function getHeatmapSquareClass(count: number): string {
  if (count <= 0) return 'bg-slate-800/80 border-slate-800';
  if (count <= 2) return 'bg-emerald-950 border-emerald-800/70';
  if (count <= 6) return 'bg-emerald-700/80 border-emerald-600/60';
  if (count <= 14) return 'bg-emerald-500/85 border-emerald-400/70';
  return 'bg-emerald-400 border-emerald-300';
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
const MODELS_BODY_HEIGHT_KEY = 'mc.sidebar.models.bodyHeight';
const APP_SURFACE_KEY = 'mc.app.surface';
const ACTIVE_TAB_KEY = 'mc.factory.tab';
const SELECTED_DOC_KEY = 'mc.factory.docPath';
const ARCHON_LAST_ROUTE_KEY = 'mc.archon.lastRoute';
const GITHUB_PUSHES_EXPANDED_KEY = 'mc.github.pushesExpanded';
const GITHUB_COMMITS_EXPANDED_KEY = 'mc.github.commitsExpanded';
const GITHUB_PULLS_EXPANDED_KEY = 'mc.github.pullsExpanded';
const GITHUB_WORKFLOWS_EXPANDED_KEY = 'mc.github.workflowsExpanded';
const REMEMBERED_USER_KEY = 'exofactory.rememberedUser';
const REMEMBER_ACCOUNT_PREF_KEY = 'exofactory.rememberAccount';
const DEFAULT_LAYER_PREF_KEY = 'exofactory.defaultMemoryLayer';
const DEFAULT_SIDEBAR_WIDTH = 288;
const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 520;
const DEFAULT_MODELS_BODY_HEIGHT = 240;
const MIN_MODELS_BODY_HEIGHT = 36;
const CLOSE_THRESHOLD_BODY_HEIGHT = 24;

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

function readInitialModelsBodyHeight(): number {
  try {
    const raw = window.localStorage.getItem(MODELS_BODY_HEIGHT_KEY);
    const parsed = raw ? Number(raw) : DEFAULT_MODELS_BODY_HEIGHT;
    if (Number.isFinite(parsed) && parsed >= MIN_MODELS_BODY_HEIGHT) {
      return parsed;
    }
  } catch {
    // Ignore storage unavailability
  }
  return DEFAULT_MODELS_BODY_HEIGHT;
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

function readInitialSurface(): AppSurface {
  try {
    const raw = window.localStorage.getItem(APP_SURFACE_KEY);
    if (raw === 'archon-standalone' || raw === 'factory') return raw;
  } catch {
    // ignore
  }
  return 'factory';
}

function readInitialTab(): TabId {
  try {
    const raw = window.localStorage.getItem(ACTIVE_TAB_KEY) as TabId | null;
    if (raw && NAV_ITEMS.some((n) => n.id === raw)) return raw;
  } catch {
    // ignore
  }
  return 'overview';
}

function readInitialDocPath(): string {
  try {
    return window.localStorage.getItem(SELECTED_DOC_KEY) || '';
  } catch {
    return '';
  }
}

function readInitialArchonSrc(): string {
  try {
    const raw = window.localStorage.getItem(ARCHON_LAST_ROUTE_KEY) || '';
    if (/^\/(console|workflows|legacy|settings)(\/|$)/.test(raw)) {
      return raw;
    }
  } catch {
    // ignore
  }
  return '/archon-ui/';
}

interface RememberedGitHubUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  lastMode: 'oauth' | 'app';
  lastSeenAt: string;
}

function readRememberedGitHubUser(): RememberedGitHubUser | null {
  try {
    const raw = window.localStorage.getItem(REMEMBERED_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<RememberedGitHubUser>;
    if (typeof parsed?.login !== 'string' || !parsed.login) return null;
    return {
      id: typeof parsed.id === 'number' ? parsed.id : 0,
      login: parsed.login,
      name: typeof parsed.name === 'string' ? parsed.name : null,
      avatarUrl: typeof parsed.avatarUrl === 'string' ? parsed.avatarUrl : '',
      lastMode: parsed.lastMode === 'app' ? 'app' : 'oauth',
      lastSeenAt: typeof parsed.lastSeenAt === 'string' ? parsed.lastSeenAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function readDefaultMemoryLayerPref(): MemoryLayerMode {
  try {
    return window.localStorage.getItem(DEFAULT_LAYER_PREF_KEY) === 'overlay' ? 'overlay' : 'canonical';
  } catch {
    return 'canonical';
  }
}

export default function App() {
  const [appSurface, setAppSurface] = useState<AppSurface>(readInitialSurface);
  const [standaloneArchonTabOpen, setStandaloneArchonTabOpen] = useState(true);
  const [activeTab, setActiveTab] = useState<TabId>(readInitialTab);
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
  const [modelsBodyHeight, setModelsBodyHeight] = useState<number>(readInitialModelsBodyHeight);
  const [maxModelsBodyHeight, setMaxModelsBodyHeight] = useState<number>(480);
  const [resizingModelPanel, setResizingModelPanel] = useState(false);
  const asideRef = useRef<HTMLElement | null>(null);
  const navSectionRef = useRef<HTMLDivElement | null>(null);
  const providerSectionRef = useRef<HTMLElement | null>(null);
  const modelsHeaderRef = useRef<HTMLButtonElement | null>(null);
  const modelResizeStartYRef = useRef(0);
  const modelResizeStartBodyHeightRef = useRef(DEFAULT_MODELS_BODY_HEIGHT);
  const modelResizeClosedModelsAtYRef = useRef<number | null>(null);

  const [state, setState] = useState<WorkspaceState | null>(null);
  const [memoryHealth, setMemoryHealth] = useState<MemoryHealth | null>(null);
  const [loading, setLoading] = useState(true);
  const [liveConnected, setLiveConnected] = useState(false);
  const liveConnectedRef = useRef(false);
  const [selectedTier, setSelectedTier] = useState<TierKey>('large');
  const [modelFilter, setModelFilter] = useState('');
  const [savingTier, setSavingTier] = useState(false);
  const [selectedDocPath, setSelectedDocPath] = useState<string>(readInitialDocPath);
  const [diagnosticsExpanded, setDiagnosticsExpanded] = useState(false);
  const heatmapContainerRef = useRef<HTMLDivElement | null>(null);
  const [heatmapWidth, setHeatmapWidth] = useState<number>(0);
  const [explorerOpen, setExplorerOpen] = useState(false);
  const [explorerTab, setExplorerTab] = useState<ExplorerTab>('graph');
  const [archonInitialSrc, setArchonInitialSrc] = useState<string>(readInitialArchonSrc);
  const [archonBurstReady, setArchonBurstReady] = useState(false);
  const [archonStandaloneMounted, setArchonStandaloneMounted] = useState<boolean>(
    () => readInitialSurface() === 'archon-standalone',
  );
  const [previewMounted, setPreviewMounted] = useState<boolean>(
    () => readInitialSurface() === 'factory' && readInitialTab() === 'preview',
  );
  const [archonFrameKey, setArchonFrameKey] = useState(0);
  const [archonRateLimited, setArchonRateLimited] = useState(false);
  const archonRateRetryRef = useRef(0);
  const archonRetryTimerRef = useRef<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [gatewaySession, setGatewaySession] = useState<GatewaySessionStatus | null>(null);
  const [gatewayChecked, setGatewayChecked] = useState(false);
  const [gatewayTokenInput, setGatewayTokenInput] = useState('');
  const [gatewayUnlocking, setGatewayUnlocking] = useState(false);
  const [gatewayUnlockError, setGatewayUnlockError] = useState<string | null>(null);
  const [githubSessionToken, setGithubSessionToken] = useState<string | null>(null);
  const githubSessionRef = useRef<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [deviceFlow, setDeviceFlow] = useState<{
    state: string;
    userCode: string;
    verificationUri: string;
    interval: number;
  } | null>(null);
  const [devicePolling, setDevicePolling] = useState(false);
  const [resumingSession, setResumingSession] = useState(false);
  const [installationBusy, setInstallationBusy] = useState(false);
  const [switchingProject, setSwitchingProject] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [rememberAccountPref, setRememberAccountPref] = useState<boolean>(() =>
    readInitialFlag(REMEMBER_ACCOUNT_PREF_KEY, true),
  );
  const [defaultLayerPref, setDefaultLayerPref] = useState<MemoryLayerMode>(readDefaultMemoryLayerPref);
  const [rememberedUser, setRememberedUser] = useState<RememberedGitHubUser | null>(readRememberedGitHubUser);

  const [pushesExpanded, setPushesExpanded] = useState<boolean>(() =>
    readInitialFlag(GITHUB_PUSHES_EXPANDED_KEY, true),
  );
  const [commitsExpanded, setCommitsExpanded] = useState<boolean>(() =>
    readInitialFlag(GITHUB_COMMITS_EXPANDED_KEY, true),
  );
  const [pullsExpanded, setPullsExpanded] = useState<boolean>(() =>
    readInitialFlag(GITHUB_PULLS_EXPANDED_KEY, true),
  );
  const [workflowsExpanded, setWorkflowsExpanded] = useState<boolean>(() =>
    readInitialFlag(GITHUB_WORKFLOWS_EXPANDED_KEY, true),
  );
  const [pushesFilter, setPushesFilter] = useState('');
  const [pushesSortDir, setPushesSortDir] = useState<DateSortDirection>('desc');
  const [commitsFilter, setCommitsFilter] = useState('');
  const [commitsSortDir, setCommitsSortDir] = useState<DateSortDirection>('desc');
  const [pullsFilter, setPullsFilter] = useState('');
  const [pullsSortDir, setPullsSortDir] = useState<DateSortDirection>('desc');
  const [workflowsFilter, setWorkflowsFilter] = useState('');
  const [workflowsSortDir, setWorkflowsSortDir] = useState<DateSortDirection>('desc');
  const [commitPaneOpen, setCommitPaneOpen] = useState(false);
  const [changesPanelOpen, setChangesPanelOpen] = useState(false);
  const [pendingChanges, setPendingChanges] = useState<PendingChangeFile[]>([]);
  const [pendingTotals, setPendingTotals] = useState({ additions: 0, deletions: 0 });
  const [loadingPendingChanges, setLoadingPendingChanges] = useState(false);
  const [pendingChangesError, setPendingChangesError] = useState<string | null>(null);
  const [commitMessageDraft, setCommitMessageDraft] = useState('');
  const commitDraftDirtyRef = useRef(false);
  const [committing, setCommitting] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [refreshingPulls, setRefreshingPulls] = useState(false);
  const [dispatchingCi, setDispatchingCi] = useState(false);
  const [gitActionNotice, setGitActionNotice] = useState<string | null>(null);
  const [gitActionError, setGitActionError] = useState<string | null>(null);
  const seenPushIdsRef = useRef<Set<string> | null>(null);
  const seenCommitShasRef = useRef<Set<string> | null>(null);
  const seenPullNumbersRef = useRef<Set<number> | null>(null);
  const seenRunIdsRef = useRef<Set<number> | null>(null);
  const [animatingPushIds, setAnimatingPushIds] = useState<Set<string>>(() => new Set());
  const [animatingCommitShas, setAnimatingCommitShas] = useState<Set<string>>(() => new Set());
  const [animatingPullNumbers, setAnimatingPullNumbers] = useState<Set<number>>(() => new Set());
  const [animatingRunIds, setAnimatingRunIds] = useState<Set<number>>(() => new Set());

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

  useEffect(() => {
    if (resizingModelPanel) return;
    try {
      window.localStorage.setItem(MODELS_BODY_HEIGHT_KEY, String(Math.round(modelsBodyHeight)));
    } catch {
      // ignore
    }
  }, [modelsBodyHeight, resizingModelPanel]);

  const recomputeMaxModelsBodyHeight = useCallback(() => {
    const asideEl = asideRef.current;
    if (!asideEl) return;
    const asideH = asideEl.clientHeight;
    const navH = navSectionRef.current?.offsetHeight || 0;
    const providerH = providerSectionRef.current?.offsetHeight || 0;
    const modelsHeaderH = modelsHeaderRef.current?.offsetHeight || 38;
    if (asideH > 0) {
      const available = Math.max(80, asideH - navH - providerH - modelsHeaderH - 12);
      setMaxModelsBodyHeight(available);
    }
  }, []);

  useEffect(() => {
    recomputeMaxModelsBodyHeight();
    const asideEl = asideRef.current;
    const ro =
      typeof ResizeObserver !== 'undefined' && asideEl
        ? new ResizeObserver(() => recomputeMaxModelsBodyHeight())
        : null;
    if (ro && asideEl) ro.observe(asideEl);
    if (ro && navSectionRef.current) ro.observe(navSectionRef.current);
    if (ro && providerSectionRef.current) ro.observe(providerSectionRef.current);
    window.addEventListener('resize', recomputeMaxModelsBodyHeight);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', recomputeMaxModelsBodyHeight);
    };
  }, [recomputeMaxModelsBodyHeight, sidebarCollapsed, providerExpanded, modelsExpanded, appSurface]);

  useEffect(() => {
    if (!diagnosticsExpanded || activeTab !== 'overview' || appSurface !== 'factory') return;
    const el = heatmapContainerRef.current;
    if (!el) return;
    const measure = () => {
      const next = el.clientWidth;
      if (next > 0) setHeatmapWidth(next);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [diagnosticsExpanded, activeTab, appSurface, sidebarWidth, sidebarCollapsed, state?.activityHeatmap?.length]);

  useEffect(() => {
    if (!resizingModelPanel) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'row-resize';

    const handleMove = (e: PointerEvent) => {
      const deltaUp = modelResizeStartYRef.current - e.clientY;
      const targetBodyH = modelResizeStartBodyHeightRef.current + deltaUp;
      if (targetBodyH > CLOSE_THRESHOLD_BODY_HEIGHT) {
        modelResizeClosedModelsAtYRef.current = null;
        const clamped = Math.min(maxModelsBodyHeight, Math.max(MIN_MODELS_BODY_HEIGHT, targetBodyH));
        setModelsExpanded(true);
        try {
          window.localStorage.setItem(MODELS_EXPANDED_KEY, '1');
        } catch {
          // ignore
        }
        setModelsBodyHeight(clamped);
      } else {
        if (modelResizeClosedModelsAtYRef.current === null) {
          modelResizeClosedModelsAtYRef.current = e.clientY;
        }
        setModelsExpanded(false);
        try {
          window.localStorage.setItem(MODELS_EXPANDED_KEY, '0');
        } catch {
          // ignore
        }
        if (e.clientY - modelResizeClosedModelsAtYRef.current > 36) {
          setProviderExpanded(false);
          try {
            window.localStorage.setItem(PROVIDER_EXPANDED_KEY, '0');
          } catch {
            // ignore
          }
        }
      }
    };
    const handleUp = () => {
      setResizingModelPanel(false);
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
  }, [resizingModelPanel, maxModelsBodyHeight]);

  useEffect(() => {
    try {
      window.localStorage.setItem(APP_SURFACE_KEY, appSurface);
    } catch {
      // ignore
    }
  }, [appSurface]);

  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_TAB_KEY, activeTab);
    } catch {
      // ignore
    }
  }, [activeTab]);

  useEffect(() => {
    if (!selectedDocPath) return;
    try {
      window.localStorage.setItem(SELECTED_DOC_KEY, selectedDocPath);
    } catch {
      // ignore
    }
  }, [selectedDocPath]);

  const openMemoryExplorer = (tab: ExplorerTab) => {
    setExplorerTab(tab);
    setExplorerOpen(true);
  };

  const openDocumentInReader = (docPath: string) => {
    setSelectedDocPath(docPath);
    setActiveTab('documents');
    setAppSurface('factory');
  };

  const reopenArchonConsole = () => {
    setArchonInitialSrc(readInitialArchonSrc());
    setStandaloneArchonTabOpen(true);
    setArchonStandaloneMounted(true);
    setAppSurface('archon-standalone');
  };

  const reloadArchonConsole = () => {
    if (archonRetryTimerRef.current !== null) {
      window.clearTimeout(archonRetryTimerRef.current);
      archonRetryTimerRef.current = null;
    }
    archonRateRetryRef.current = 0;
    setArchonRateLimited(false);
    setArchonInitialSrc(readInitialArchonSrc());
    setArchonFrameKey((k) => k + 1);
  };

  const handleArchonFrameLoad = (iframe: HTMLIFrameElement | null) => {
    try {
      const bodyText = iframe?.contentDocument?.body?.innerText?.trim() || '';
      if (bodyText === 'Rate exceeded.' || /^Rate exceeded\b/i.test(bodyText)) {
        setArchonRateLimited(true);
        if (archonRateRetryRef.current < 3) {
          archonRateRetryRef.current += 1;
          const delayMs = 2500 * archonRateRetryRef.current;
          if (archonRetryTimerRef.current !== null) {
            window.clearTimeout(archonRetryTimerRef.current);
          }
          archonRetryTimerRef.current = window.setTimeout(() => {
            setArchonFrameKey((k) => k + 1);
          }, delayMs);
        }
        return;
      }
    } catch {
      // Ignore cross-origin access if frame navigated away
    }
    archonRateRetryRef.current = 0;
    setArchonRateLimited(false);
  };

  const refreshGatewaySession = useCallback(async (): Promise<GatewaySessionStatus | null> => {
    try {
      const resp = await fetch('/api/auth/gateway-session', { cache: 'no-store' });
      if (!resp.ok) return null;
      const data = (await resp.json()) as GatewaySessionStatus;
      setGatewaySession(data);
      return data;
    } catch {
      return null;
    } finally {
      setGatewayChecked(true);
    }
  }, []);

  const loadState = useCallback(async (withMemory = false) => {
    try {
      const token = githubSessionRef.current;
      const headers = token ? { 'X-GitHub-Session': token } : undefined;
      const statePromise = fetch('/api/state', { headers }).then(async (r) => {
        if (r.status === 401) {
          void refreshGatewaySession();
          throw new Error('Authentication required');
        }
        if (!r.ok) throw new Error(`State HTTP ${r.status}`);
        return (await r.json()) as WorkspaceState;
      });
      const memPromise = withMemory
        ? fetch('/api/memory/health', { headers }).then(async (r) => (r.ok ? ((await r.json()) as MemoryHealth) : null))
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
  }, [refreshGatewaySession]);

  useEffect(() => {
    void refreshGatewaySession();
  }, [refreshGatewaySession]);

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) {
        return;
      }
      const data = event.data as { type?: string; sessionToken?: string } | null;
      if (data?.type === 'GITHUB_OAUTH_SUCCESS' && typeof data.sessionToken === 'string' && data.sessionToken) {
        githubSessionRef.current = data.sessionToken;
        setGithubSessionToken(data.sessionToken);
        setAuthNotice(null);
        setGatewayUnlockError(null);
        setGatewaySession((prev) =>
          prev
            ? {
                ...prev,
                authenticated: true,
                authMethod: prev.authMethod || 'github_oauth',
              }
            : prev,
        );
        void loadState(true);
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, [loadState]);

  const handleUnlockGateway = async (e?: { preventDefault: () => void }) => {
    e?.preventDefault();
    const trimmed = gatewayTokenInput.trim();
    if (!trimmed) {
      setGatewayUnlockError('Enter the Operator Access Token to continue.');
      return;
    }
    setGatewayUnlocking(true);
    setGatewayUnlockError(null);
    try {
      const resp = await fetch('/api/auth/gateway-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed }),
      });
      const payload = (await resp.json()) as { ok?: boolean; error?: string };
      if (!resp.ok || !payload.ok) {
        setGatewayUnlockError(payload.error || 'Access denied. Verify your Operator Access Token.');
        return;
      }
      setGatewayTokenInput('');
      await refreshGatewaySession();
      setLoading(true);
      await loadState(true);
    } catch (err) {
      setGatewayUnlockError(err instanceof Error ? err.message : 'Unable to reach ExoFactory host');
    } finally {
      setGatewayUnlocking(false);
    }
  };

  const activeSignedInUser = state?.githubAuth?.user || gatewaySession?.user || null;

  useEffect(() => {
    if (!activeSignedInUser || !rememberAccountPref) return;
    const nextRemembered: RememberedGitHubUser = {
      id: activeSignedInUser.id,
      login: activeSignedInUser.login,
      name: activeSignedInUser.name,
      avatarUrl: activeSignedInUser.avatarUrl,
      lastMode: activeSignedInUser.authMode === 'github_app' ? 'app' : 'oauth',
      lastSeenAt: new Date().toISOString(),
    };
    setRememberedUser(nextRemembered);
    try {
      window.localStorage.setItem(REMEMBERED_USER_KEY, JSON.stringify(nextRemembered));
    } catch {
      // ignore storage unavailability
    }
  }, [activeSignedInUser, rememberAccountPref]);

  useEffect(() => {
    if (!profileMenuOpen && !settingsOpen) return;
    const handlePointerDown = (ev: MouseEvent) => {
      if (profileMenuOpen && profileMenuRef.current && !profileMenuRef.current.contains(ev.target as Node)) {
        setProfileMenuOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        setProfileMenuOpen(false);
        setSettingsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [profileMenuOpen, settingsOpen]);

  const handleForgetRememberedUser = () => {
    setRememberedUser(null);
    try {
      window.localStorage.removeItem(REMEMBERED_USER_KEY);
    } catch {
      // ignore
    }
    void fetch('/api/auth/github/forget', { method: 'POST' }).catch(() => undefined);
  };

  const handleToggleRememberAccount = (enabled: boolean) => {
    setRememberAccountPref(enabled);
    try {
      window.localStorage.setItem(REMEMBER_ACCOUNT_PREF_KEY, enabled ? '1' : '0');
      if (!enabled) {
        window.localStorage.removeItem(REMEMBERED_USER_KEY);
        setRememberedUser(null);
        void fetch('/api/auth/github/forget', { method: 'POST' }).catch(() => undefined);
      }
    } catch {
      // ignore
    }
  };

  const handleSetDefaultLayerPref = (layer: MemoryLayerMode) => {
    setDefaultLayerPref(layer);
    try {
      window.localStorage.setItem(DEFAULT_LAYER_PREF_KEY, layer);
    } catch {
      // ignore
    }
  };

  const handleGatewayLogout = async () => {
    setProfileMenuOpen(false);
    setSettingsOpen(false);
    const token = githubSessionRef.current;
    githubSessionRef.current = null;
    setGithubSessionToken(null);
    try {
      await fetch('/api/auth/gateway-logout', {
        method: 'POST',
        headers: token ? { 'X-GitHub-Session': token } : undefined,
      });
    } catch {
      // ignore transport error
    }
    setState(null);
    setMemoryHealth(null);
    await refreshGatewaySession();
  };

  const handleConnectGitHub = async (
    mode: 'oauth' | 'app' = 'oauth',
    opts?: { loginHint?: string; switchAccount?: boolean },
  ) => {
    setAuthNotice(null);
    setProfileMenuOpen(false);
    try {
      const params = new URLSearchParams({
        openerOrigin: window.location.origin,
        ...(mode === 'app' ? { mode: 'app' } : {}),
        ...(opts?.switchAccount
          ? { switchAccount: '1' }
          : opts?.loginHint
            ? { loginHint: opts.loginHint }
            : {}),
      });
      const resp = await fetch(`/api/auth/github/url?${params.toString()}`);
      const payload = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !payload.url) {
        setAuthNotice(payload.error || 'GitHub OAuth is not configured on the server.');
        return;
      }
      const popup = window.open(payload.url, 'exofactory_github_oauth', 'width=640,height=740');
      if (!popup) {
        setAuthNotice('Allow popups in your browser to sign in with GitHub.');
      }
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Failed to open GitHub authorization');
    }
  };

  const applyGithubSessionToken = (token: string) => {
    githubSessionRef.current = token;
    setGithubSessionToken(token);
    setAuthNotice(null);
    setGatewayUnlockError(null);
    setGatewaySession((prev) =>
      prev
        ? {
            ...prev,
            authenticated: true,
            authMethod: prev.authMethod || 'github_oauth',
          }
        : prev,
    );
    void loadState(true);
  };

  const handleResumeRememberedSession = async () => {
    if (!rememberedUser) {
      await handleConnectGitHub('oauth');
      return;
    }
    setResumingSession(true);
    setAuthNotice(null);
    try {
      const resp = await fetch('/api/auth/github/resume', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ login: rememberedUser.login }),
      });
      const payload = (await resp.json()) as {
        ok?: boolean;
        sessionToken?: string;
        requiresInteractiveGitHub?: boolean;
        error?: string;
      };
      if (resp.ok && payload.ok && payload.sessionToken) {
        applyGithubSessionToken(payload.sessionToken);
        await refreshGatewaySession();
        return;
      }
      if (payload.requiresInteractiveGitHub) {
        const targetMode =
          rememberedUser.lastMode === 'app' && gatewaySession?.appOAuthConfigured
            ? 'app'
            : 'oauth';
        await handleConnectGitHub(targetMode, { loginHint: rememberedUser.login });
        return;
      }
      setAuthNotice(payload.error || 'Could not resume remembered session.');
    } catch {
      const targetMode =
        rememberedUser.lastMode === 'app' && gatewaySession?.appOAuthConfigured
          ? 'app'
          : 'oauth';
      await handleConnectGitHub(targetMode, { loginHint: rememberedUser.login });
    } finally {
      setResumingSession(false);
    }
  };

  const handleStartDeviceFlow = async () => {
    setAuthNotice(null);
    setDeviceFlow(null);
    try {
      const resp = await fetch('/api/auth/github/device/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      });
      const payload = (await resp.json()) as {
        state?: string;
        userCode?: string;
        verificationUri?: string;
        interval?: number;
        error?: string;
      };
      if (!resp.ok || !payload.state || !payload.userCode) {
        setAuthNotice(payload.error || 'GitHub device flow is not configured on the server.');
        return;
      }
      setDeviceFlow({
        state: payload.state,
        userCode: payload.userCode,
        verificationUri: payload.verificationUri || 'https://github.com/login/device',
        interval: Math.max(1, payload.interval || 5),
      });
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Failed to start GitHub device authorization');
    }
  };

  const handlePollDeviceFlow = async () => {
    if (!deviceFlow || devicePolling) return;
    setDevicePolling(true);
    setAuthNotice(null);
    try {
      const resp = await fetch('/api/auth/github/device/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: deviceFlow.state }),
      });
      const payload = (await resp.json()) as {
        status?: string;
        sessionToken?: string;
        error?: string;
        interval?: number;
      };
      if (payload.status === 'success' && payload.sessionToken) {
        setDeviceFlow(null);
        applyGithubSessionToken(payload.sessionToken);
        return;
      }
      if (payload.status === 'authorization_pending' && payload.interval) {
        setDeviceFlow((prev) => (prev ? { ...prev, interval: payload.interval || prev.interval } : prev));
      }
      setAuthNotice(
        payload.error ||
          (payload.status === 'authorization_pending'
            ? 'Open GitHub, enter the code, then check again.'
            : 'GitHub authorization is still pending.'),
      );
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Failed to check GitHub device authorization');
    } finally {
      setDevicePolling(false);
    }
  };

  const handleMintInstallationToken = async () => {
    setInstallationBusy(true);
    setAuthNotice(null);
    try {
      const token = githubSessionRef.current;
      const resp = await fetch('/api/auth/github/installation-token', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'X-GitHub-Session': token } : {}),
        },
        body: '{}',
      });
      const payload = (await resp.json()) as { installationId?: string; token?: string; error?: string };
      if (!resp.ok || !payload.token) {
        setAuthNotice(payload.error || 'GitHub App installation token could not be minted.');
        return;
      }
      setAuthNotice(`Installation ${payload.installationId} token ready.`);
      void loadState(true);
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Failed to mint GitHub App installation token');
    } finally {
      setInstallationBusy(false);
    }
  };

  const handleLogoutGitHub = async () => {
    const token = githubSessionRef.current;
    githubSessionRef.current = null;
    setGithubSessionToken(null);
    try {
      await fetch('/api/auth/github/logout', {
        method: 'POST',
        headers: token ? { 'X-GitHub-Session': token } : undefined,
      });
    } catch {
      // ignore logout transport error
    }
    if (gatewaySession?.gatewayRequired && gatewaySession.authMethod === 'github_oauth') {
      setState(null);
      await refreshGatewaySession();
      return;
    }
    void loadState(true);
  };

  const handleSelectProject = async (projectId: string, nextLayer: MemoryLayerMode) => {
    setSwitchingProject(true);
    try {
      const token = githubSessionRef.current;
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers['X-GitHub-Session'] = token;
      await fetch('/api/projects/select', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          projectId,
          layer: nextLayer,
          branch: state?.repoBranch || 'main',
        }),
      });
      await loadState(true);
    } catch (err) {
      setAuthNotice(err instanceof Error ? err.message : 'Failed to switch project memory volume');
    } finally {
      setSwitchingProject(false);
    }
  };

  // Delay initial iframe mount briefly so Vite dev module requests finish before Archon boots
  useEffect(() => {
    const timer = window.setTimeout(() => setArchonBurstReady(true), 450);
    return () => {
      window.clearTimeout(timer);
      if (archonRetryTimerRef.current !== null) {
        window.clearTimeout(archonRetryTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (appSurface === 'archon-standalone' && standaloneArchonTabOpen) {
      setArchonStandaloneMounted(true);
    } else if (appSurface === 'factory' && activeTab === 'preview') {
      setPreviewMounted(true);
    }
  }, [appSurface, activeTab, standaloneArchonTabOpen]);

  const isGatewayLocked = Boolean(
    gatewayChecked && gatewaySession?.gatewayRequired && !gatewaySession.authenticated,
  );

  // Continuous live updates via SSE (/api/events); only poll when SSE is disconnected
  useEffect(() => {
    if (!gatewayChecked || isGatewayLocked) return;
    void loadState(true);
    let source: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      source = new EventSource('/api/events');
      source.onopen = () => {
        liveConnectedRef.current = true;
        setLiveConnected(true);
      };
      source.addEventListener('snapshot', (ev: MessageEvent<string>) => {
        try {
          const payload = JSON.parse(ev.data) as {
            state?: WorkspaceState;
            memoryHealth?: MemoryHealth;
          };
          if (payload.state) setState(payload.state);
          if (payload.memoryHealth) setMemoryHealth(payload.memoryHealth);
          liveConnectedRef.current = true;
          setLiveConnected(true);
          setErrorMsg(null);
          setLoading(false);
        } catch {
          // ignore malformed snapshot
        }
      });
      source.onerror = () => {
        liveConnectedRef.current = false;
        setLiveConnected(false);
      };
    }

    const fallbackTimer = window.setInterval(() => {
      if (!liveConnectedRef.current) {
        void loadState(true);
      }
    }, 10_000);

    return () => {
      source?.close();
      window.clearInterval(fallbackTimer);
    };
  }, [gatewayChecked, isGatewayLocked, loadState]);

  useEffect(() => {
    if (!state?.documents.length) return;
    if (!selectedDocPath || !state.documents.some((d) => d.path === selectedDocPath)) {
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

  useEffect(() => {
    const serverDraft = state?.github.pendingCommitMessage ?? '';
    if (!commitDraftDirtyRef.current && serverDraft !== commitMessageDraft) {
      setCommitMessageDraft(serverDraft);
    }
  }, [state?.github.pendingCommitMessage, commitMessageDraft]);

  useEffect(() => {
    const pushes = state?.github.pushes || [];
    if (pushes.length === 0) return;
    if (!seenPushIdsRef.current) {
      seenPushIdsRef.current = new Set(pushes.map((p) => p.id));
      return;
    }
    const newlyAdded: string[] = [];
    for (const p of pushes) {
      if (!seenPushIdsRef.current.has(p.id)) {
        seenPushIdsRef.current.add(p.id);
        newlyAdded.push(p.id);
      }
    }
    if (newlyAdded.length > 0) {
      setAnimatingPushIds((prev) => new Set([...prev, ...newlyAdded]));
      window.setTimeout(() => {
        setAnimatingPushIds((prev) => {
          const next = new Set(prev);
          for (const id of newlyAdded) next.delete(id);
          return next;
        });
      }, 650);
    }
  }, [state?.github.pushes]);

  useEffect(() => {
    const commits = state?.github.commits || [];
    if (commits.length === 0) return;
    if (!seenCommitShasRef.current) {
      seenCommitShasRef.current = new Set(commits.map((c) => c.sha));
      return;
    }
    const newlyAdded: string[] = [];
    for (const c of commits) {
      if (!seenCommitShasRef.current.has(c.sha)) {
        seenCommitShasRef.current.add(c.sha);
        newlyAdded.push(c.sha);
      }
    }
    if (newlyAdded.length > 0) {
      setAnimatingCommitShas((prev) => new Set([...prev, ...newlyAdded]));
      window.setTimeout(() => {
        setAnimatingCommitShas((prev) => {
          const next = new Set(prev);
          for (const sha of newlyAdded) next.delete(sha);
          return next;
        });
      }, 650);
    }
  }, [state?.github.commits]);

  const togglePushesExpanded = () => {
    setPushesExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(GITHUB_PUSHES_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleCommitsExpanded = () => {
    setCommitsExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(GITHUB_COMMITS_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const loadPendingChanges = useCallback(async () => {
    setLoadingPendingChanges(true);
    setPendingChangesError(null);
    try {
      const resp = await fetch('/api/github/changes');
      const data = (await resp.json()) as PendingChangesPayload;
      if (!resp.ok || !data.ok) {
        setPendingChangesError(data.error || 'Failed to inspect pending changes');
        return;
      }
      setPendingChanges(data.files || []);
      setPendingTotals({
        additions: data.totalAdditions ?? 0,
        deletions: data.totalDeletions ?? 0,
      });
    } catch (err) {
      setPendingChangesError(
        err instanceof Error ? err.message : 'Failed to inspect pending changes',
      );
    } finally {
      setLoadingPendingChanges(false);
    }
  }, []);

  useEffect(() => {
    if (commitPaneOpen && changesPanelOpen) {
      void loadPendingChanges();
    }
  }, [commitPaneOpen, changesPanelOpen, state?.github.uncommittedCount, loadPendingChanges]);

  const handleToggleCommitPane = () => {
    setGitActionError(null);
    setGitActionNotice(null);
    if (!commitsExpanded) {
      setCommitsExpanded(true);
      try {
        window.localStorage.setItem(GITHUB_COMMITS_EXPANDED_KEY, '1');
      } catch {
        // ignore
      }
    }
    setCommitPaneOpen((prev) => {
      const next = !prev;
      if (next && !commitMessageDraft.trim() && state?.github.pendingCommitMessage) {
        commitDraftDirtyRef.current = false;
        setCommitMessageDraft(state.github.pendingCommitMessage);
      }
      if (!next) {
        setChangesPanelOpen(false);
      }
      return next;
    });
  };

  const handleToggleChangesPanel = () => {
    setChangesPanelOpen((prev) => !prev);
  };

  const handleCommitChanges = async () => {
    const trimmed = commitMessageDraft.trim();
    if (!trimmed) {
      setGitActionError('Please enter a commit message before committing.');
      return;
    }
    setCommitting(true);
    setGitActionError(null);
    setGitActionNotice(null);
    try {
      const resp = await fetch('/api/github/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: trimmed }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        noop?: boolean;
        sha?: string;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setGitActionError(data.error || 'Failed to commit changes');
        return;
      }
      commitDraftDirtyRef.current = false;
      setCommitMessageDraft('');
      setCommitPaneOpen(false);
      setChangesPanelOpen(false);
      setPendingChanges([]);
      setGitActionNotice(
        data.noop
          ? data.message || 'Working tree is already clean.'
          : `Committed ${data.sha || ''} cleanly to main. Click Push in Recent Pushes when ready.`,
      );
      await loadState(false);
    } catch (err) {
      setGitActionError(err instanceof Error ? err.message : 'Git commit failed');
    } finally {
      setCommitting(false);
    }
  };

  const handlePushChanges = async () => {
    setPushing(true);
    setGitActionError(null);
    setGitActionNotice(null);
    if (!pushesExpanded) {
      setPushesExpanded(true);
      try {
        window.localStorage.setItem(GITHUB_PUSHES_EXPANDED_KEY, '1');
      } catch {
        // ignore
      }
    }
    try {
      const resp = await fetch('/api/github/push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        noop?: boolean;
        message?: string;
        push?: { headSha: string; branch: string };
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setGitActionError(data.error || 'Failed to push to GitHub');
        return;
      }
      setGitActionNotice(
        data.noop
          ? data.message || 'Already up to date with origin/main.'
          : `Pushed ${data.push?.headSha || ''} to ${data.push?.branch || 'main'}.`,
      );
      await loadState(false);
    } catch (err) {
      setGitActionError(err instanceof Error ? err.message : 'Git push failed');
    } finally {
      setPushing(false);
    }
  };

  useEffect(() => {
    const pulls = state?.github.pulls || [];
    if (!seenPullNumbersRef.current) {
      seenPullNumbersRef.current = new Set(pulls.map((p) => p.number));
      return;
    }
    const newlyAdded: number[] = [];
    for (const p of pulls) {
      if (!seenPullNumbersRef.current.has(p.number)) {
        seenPullNumbersRef.current.add(p.number);
        newlyAdded.push(p.number);
      }
    }
    if (newlyAdded.length > 0) {
      setAnimatingPullNumbers((prev) => new Set([...prev, ...newlyAdded]));
      window.setTimeout(() => {
        setAnimatingPullNumbers((prev) => {
          const next = new Set(prev);
          for (const num of newlyAdded) next.delete(num);
          return next;
        });
      }, 650);
    }
  }, [state?.github.pulls]);

  useEffect(() => {
    const runs = state?.github.workflowRuns || [];
    if (!seenRunIdsRef.current) {
      seenRunIdsRef.current = new Set(runs.map((r) => r.id));
      return;
    }
    const newlyAdded: number[] = [];
    for (const r of runs) {
      if (!seenRunIdsRef.current.has(r.id)) {
        seenRunIdsRef.current.add(r.id);
        newlyAdded.push(r.id);
      }
    }
    if (newlyAdded.length > 0) {
      setAnimatingRunIds((prev) => new Set([...prev, ...newlyAdded]));
      window.setTimeout(() => {
        setAnimatingRunIds((prev) => {
          const next = new Set(prev);
          for (const id of newlyAdded) next.delete(id);
          return next;
        });
      }, 650);
    }
  }, [state?.github.workflowRuns]);

  const togglePullsExpanded = () => {
    setPullsExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(GITHUB_PULLS_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const toggleWorkflowsExpanded = () => {
    setWorkflowsExpanded((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(GITHUB_WORKFLOWS_EXPANDED_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const handleRefreshPulls = async () => {
    setRefreshingPulls(true);
    setGitActionError(null);
    if (!pullsExpanded) {
      setPullsExpanded(true);
      try {
        window.localStorage.setItem(GITHUB_PULLS_EXPANDED_KEY, '1');
      } catch {
        // ignore
      }
    }
    try {
      await loadState(true);
    } finally {
      setRefreshingPulls(false);
    }
  };

  const handleDispatchCiWorkflow = async () => {
    setDispatchingCi(true);
    setGitActionError(null);
    setGitActionNotice(null);
    if (!workflowsExpanded) {
      setWorkflowsExpanded(true);
      try {
        window.localStorage.setItem(GITHUB_WORKFLOWS_EXPANDED_KEY, '1');
      } catch {
        // ignore
      }
    }
    try {
      const resp = await fetch('/api/github/workflow-run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok) {
        setGitActionError(data.error || 'Failed to dispatch CI workflow');
        return;
      }
      setGitActionNotice(data.message || 'Dispatched CI workflow on main.');
      await loadState(true);
    } catch (err) {
      setGitActionError(err instanceof Error ? err.message : 'Failed to dispatch CI workflow');
    } finally {
      setDispatchingCi(false);
    }
  };

  const opencodeModels = state?.archon.opencodeModels || [];
  const filteredModels = useMemo(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return opencodeModels;
    return opencodeModels.filter((m) => m.toLowerCase().includes(q));
  }, [opencodeModels, modelFilter]);

  const rawPushes = state?.github.pushes || [];
  const filteredSortedPushes = useMemo(() => {
    const q = pushesFilter.trim().toLowerCase();
    const list = q
      ? rawPushes.filter(
          (p) =>
            p.headSha.toLowerCase().includes(q) ||
            p.branch.toLowerCase().includes(q) ||
            p.message.toLowerCase().includes(q) ||
            p.pusher.toLowerCase().includes(q) ||
            (p.timestamp && p.timestamp.toLowerCase().includes(q)),
        )
      : [...rawPushes];
    list.sort((a, b) => {
      const diff = parseGitDateMs(b.timestamp) - parseGitDateMs(a.timestamp);
      return pushesSortDir === 'desc' ? diff : -diff;
    });
    return list;
  }, [rawPushes, pushesFilter, pushesSortDir]);

  const rawCommits = state?.github.commits || [];
  const filteredSortedCommits = useMemo(() => {
    const q = commitsFilter.trim().toLowerCase();
    const list = q
      ? rawCommits.filter(
          (c) =>
            c.sha.toLowerCase().includes(q) ||
            c.message.toLowerCase().includes(q) ||
            c.author.toLowerCase().includes(q) ||
            (c.date && c.date.toLowerCase().includes(q)),
        )
      : [...rawCommits];
    list.sort((a, b) => {
      const diff = parseGitDateMs(b.date) - parseGitDateMs(a.date);
      return commitsSortDir === 'desc' ? diff : -diff;
    });
    return list;
  }, [rawCommits, commitsFilter, commitsSortDir]);

  const rawPulls = state?.github.pulls || [];
  const filteredSortedPulls = useMemo(() => {
    const q = pullsFilter.trim().toLowerCase();
    const list = q
      ? rawPulls.filter(
          (p) =>
            String(p.number).includes(q) ||
            `#${p.number}`.includes(q) ||
            p.title.toLowerCase().includes(q) ||
            p.author.toLowerCase().includes(q),
        )
      : [...rawPulls];
    list.sort((a, b) => {
      const diff = parseGitDateMs(b.updatedAt) - parseGitDateMs(a.updatedAt);
      return pullsSortDir === 'desc' ? diff : -diff;
    });
    return list;
  }, [rawPulls, pullsFilter, pullsSortDir]);

  const rawWorkflowRuns = state?.github.workflowRuns || [];
  const filteredSortedWorkflowRuns = useMemo(() => {
    const q = workflowsFilter.trim().toLowerCase();
    const list = q
      ? rawWorkflowRuns.filter(
          (r) =>
            r.name.toLowerCase().includes(q) ||
            (r.conclusion || r.status).toLowerCase().includes(q) ||
            r.branch.toLowerCase().includes(q),
        )
      : [...rawWorkflowRuns];
    list.sort((a, b) => {
      const diff = parseGitDateMs(b.updatedAt) - parseGitDateMs(a.updatedAt);
      return workflowsSortDir === 'desc' ? diff : -diff;
    });
    return list;
  }, [rawWorkflowRuns, workflowsFilter, workflowsSortDir]);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];
  const crateCounts = state?.crateStatusCounts ||
    memoryHealth?.ladybug.statusCounts || {
      planned: state?.crates.length ?? 10,
      written: 0,
      verified: 0,
    };

  if (!gatewayChecked) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <img
            src="/assets/aistudio/exofactory-banner.webp"
            alt="ExoFactory"
            className="w-44 h-auto block select-none mix-blend-screen opacity-90"
          />
          <p className="text-xs text-slate-400">Checking session...</p>
        </div>
      </div>
    );
  }

  if (isGatewayLocked && gatewaySession) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-xl border border-slate-800 bg-slate-900/70 p-6 space-y-5 shadow-2xl">
          <div className="flex flex-col items-center text-center space-y-2">
            <img
              src="/assets/aistudio/exofactory-banner.webp"
              alt="ExoFactory — Project Overview | Mission Control"
              className="w-56 h-auto block select-none mix-blend-screen"
            />
            <p className="text-xs text-slate-400">
              {rememberedUser
                ? 'Your profile is remembered on this browser.'
                : 'Sign in to access ExoFactory & Archon Console.'}
            </p>
          </div>

          {rememberedUser ? (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3.5 py-2.5">
                <div className="flex items-center gap-3 min-w-0">
                  {rememberedUser.avatarUrl ? (
                    <img
                      src={rememberedUser.avatarUrl}
                      alt={rememberedUser.name || rememberedUser.login}
                      referrerPolicy="no-referrer"
                      className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0"
                    />
                  ) : (
                    <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                      <User className="w-4 h-4 text-slate-300" />
                    </div>
                  )}
                  <div className="min-w-0 text-left">
                    <p className="text-xs font-semibold text-[#e5e9f0] truncate">
                      Welcome back, {rememberedUser.name || rememberedUser.login}
                    </p>
                    <p className="text-[11px] font-mono text-slate-400 truncate">
                      @{rememberedUser.login}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleForgetRememberedUser}
                  className="text-[11px] text-slate-500 hover:text-slate-300 shrink-0"
                >
                  Forget
                </button>
              </div>

              <button
                type="button"
                disabled={resumingSession}
                onClick={() => void handleResumeRememberedSession()}
                className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-600/20 hover:bg-blue-600/30 disabled:opacity-60 text-sm font-medium text-[#e5e9f0] transition-colors"
              >
                <FolderGit2 className="w-4 h-4 text-blue-300" />
                <span>
                  {resumingSession
                    ? `Signing in as ${rememberedUser.name || rememberedUser.login}...`
                    : `Continue as ${rememberedUser.name || rememberedUser.login}`}
                </span>
              </button>

              {(gatewaySession.oauthConfigured || gatewaySession.appOAuthConfigured) && (
                <button
                  type="button"
                  onClick={() => void handleConnectGitHub('oauth', { switchAccount: true })}
                  className="w-full h-9 flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-blue-500/50 text-xs font-medium text-slate-300 transition-colors"
                >
                  <User className="w-3.5 h-3.5 text-slate-400" />
                  <span>Use a different GitHub account</span>
                </button>
              )}
            </div>
          ) : (
            (gatewaySession.oauthConfigured || gatewaySession.appOAuthConfigured) && (
              <button
                type="button"
                onClick={() => void handleConnectGitHub()}
                className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-blue-500/40 bg-blue-600/20 hover:bg-blue-600/30 text-sm font-medium text-[#e5e9f0] transition-colors"
              >
                <FolderGit2 className="w-4 h-4 text-blue-300" />
                <span>Sign in with GitHub</span>
              </button>
            )
          )}

          {gatewaySession.appOAuthConfigured && (
            <button
              type="button"
              onClick={() =>
                void handleConnectGitHub(
                  'app',
                  rememberedUser ? { loginHint: rememberedUser.login } : undefined,
                )
              }
              className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-blue-500/50 text-sm font-medium text-slate-200 transition-colors"
            >
              <FolderGit2 className="w-4 h-4 text-emerald-300" />
              <span>Authorize GitHub App</span>
            </button>
          )}

          {gatewaySession.deviceFlowConfigured && (
            <button
              type="button"
              onClick={() => void handleStartDeviceFlow()}
              className="w-full h-10 flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-900/70 hover:border-blue-500/50 text-sm font-medium text-slate-200 transition-colors"
            >
              <Terminal className="w-4 h-4 text-amber-300" />
              <span>Use device code</span>
            </button>
          )}

          {deviceFlow && (
            <div className="rounded-lg border border-slate-700 bg-slate-950/60 p-3 space-y-2 text-xs">
              <p className="text-slate-300">
                Enter <span className="font-mono font-bold text-amber-300">{deviceFlow.userCode}</span> at{' '}
                <a
                  href={deviceFlow.verificationUri}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-400 hover:text-blue-300"
                >
                  {deviceFlow.verificationUri}
                </a>
                .
              </p>
              <button
                type="button"
                onClick={() => void handlePollDeviceFlow()}
                disabled={devicePolling}
                className="w-full h-8 rounded-md border border-blue-500/40 bg-blue-600/20 hover:bg-blue-600/30 text-slate-100 disabled:opacity-50"
              >
                {devicePolling ? 'Checking...' : 'Check authorization'}
              </button>
            </div>
          )}

          {authNotice && (
            <p className="text-xs text-amber-300 text-center">{authNotice}</p>
          )}

          {!gatewaySession.oauthConfigured &&
            !gatewaySession.appOAuthConfigured &&
            !gatewaySession.deviceFlowConfigured && (
              <form onSubmit={(e) => void handleUnlockGateway(e)} className="space-y-3 pt-2 border-t border-slate-800/80">
                <label htmlFor="exofactory-gateway-token" className="block text-xs font-medium text-slate-300">
                  Operator Access Token
                </label>
                <input
                  id="exofactory-gateway-token"
                  type="password"
                  autoComplete="current-password"
                  value={gatewayTokenInput}
                  onChange={(e) => setGatewayTokenInput(e.target.value)}
                  placeholder="Paste host access token"
                  className="w-full h-9 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                />
                {gatewayUnlockError && (
                  <p className="text-xs text-rose-400">{gatewayUnlockError}</p>
                )}
                <button
                  type="submit"
                  disabled={gatewayUnlocking}
                  className="w-full h-9 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-[#e5e9f0] transition-colors disabled:opacity-60"
                >
                  {gatewayUnlocking ? 'Verifying...' : 'Unlock ExoFactory'}
                </button>
              </form>
            )}
        </div>
      </div>
    );
  }

  const manageReposUrl =
    activeSignedInUser?.manageReposUrl ||
    state?.githubAuth?.installUrl ||
    gatewaySession?.installUrl ||
    null;
  const isUserSignedIn = Boolean(
    activeSignedInUser || (gatewaySession?.gatewayRequired && gatewaySession.authenticated),
  );
  const displayProfileName = activeSignedInUser
    ? activeSignedInUser.name?.trim() || `@${activeSignedInUser.login}`
    : 'Host Operator';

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
            ExoFactory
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
              onClick={reopenArchonConsole}
              className="px-2.5 py-1 rounded text-xs text-slate-400 hover:text-slate-200 hover:bg-slate-900 whitespace-nowrap shrink-0"
            >
              + Archon Console
            </button>
          )}
        </div>

        <div className="flex items-center gap-2.5 text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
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

          <button
            type="button"
            onClick={() => {
              setProfileMenuOpen(false);
              setSettingsOpen(true);
            }}
            title="ExoFactory Settings & Repositories"
            aria-label="Open Settings"
            className="p-1.5 rounded border border-slate-800 text-slate-300 hover:text-white hover:border-slate-700 hover:bg-slate-900 transition-colors shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          {isUserSignedIn && (
            <div ref={profileMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 pl-1.5 pr-2 py-0.5 rounded-full border border-slate-800 bg-slate-900/80 hover:border-slate-700 hover:bg-slate-900 text-slate-200 font-sans text-xs transition-colors whitespace-nowrap shrink-0"
              >
                {activeSignedInUser?.avatarUrl ? (
                  <img
                    src={activeSignedInUser.avatarUrl}
                    alt={displayProfileName}
                    referrerPolicy="no-referrer"
                    className="w-5 h-5 rounded-full object-cover border border-slate-700 shrink-0"
                  />
                ) : (
                  <span className="w-5 h-5 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                    <User className="w-3 h-3 text-slate-300" />
                  </span>
                )}
                <span className="font-medium max-w-[140px] truncate">{displayProfileName}</span>
                <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
              </button>

              {profileMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-64 rounded-xl border border-slate-800 bg-slate-950/95 shadow-2xl py-2 z-50 font-sans backdrop-blur"
                >
                  <div className="px-3.5 py-2 border-b border-slate-800/80 flex items-center gap-2.5">
                    {activeSignedInUser?.avatarUrl ? (
                      <img
                        src={activeSignedInUser.avatarUrl}
                        alt={displayProfileName}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 rounded-full object-cover border border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-slate-300" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#e5e9f0] truncate">
                        {displayProfileName}
                      </p>
                      <p className="text-[11px] font-mono text-slate-400 truncate">
                        {activeSignedInUser
                          ? `@${activeSignedInUser.login}`
                          : 'Operator Access Session'}
                      </p>
                    </div>
                  </div>

                  <div className="py-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setSettingsOpen(true);
                      }}
                      className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2.5"
                    >
                      <Settings className="w-3.5 h-3.5 text-slate-400" />
                      <span>Settings &amp; Preferences</span>
                    </button>

                    {(gatewaySession?.oauthConfigured || gatewaySession?.appOAuthConfigured || state?.githubAuth?.oauthConfigured) && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => void handleConnectGitHub('oauth', { switchAccount: true })}
                        className="w-full px-3.5 py-2 text-left text-xs text-slate-200 hover:bg-slate-900 flex items-center gap-2.5"
                      >
                        <User className="w-3.5 h-3.5 text-slate-400" />
                        <span>Switch GitHub Account</span>
                      </button>
                    )}
                  </div>

                  <div className="pt-1 border-t border-slate-800/80">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() =>
                        void (gatewaySession?.gatewayRequired
                          ? handleGatewayLogout()
                          : handleLogoutGitHub())
                      }
                      className="w-full px-3.5 py-2 text-left text-xs text-rose-300 hover:bg-rose-950/30 flex items-center gap-2.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Surface 1: Standalone Archon Console Tab (Mounted once visited, then kept alive across tab switches) */}
      {standaloneArchonTabOpen && archonStandaloneMounted && archonBurstReady && state?.archon.webReady && (
        <div
          className={
            appSurface === 'archon-standalone'
              ? 'flex-1 min-h-0 flex flex-col bg-slate-950 relative'
              : 'hidden'
          }
        >
          {archonRateLimited && (
            <div className="px-4 py-2.5 bg-amber-950/90 border-b border-amber-500/40 flex items-center justify-between gap-3 text-xs text-amber-200">
              <span>
                Preview gateway rate limit hit during reload — retrying Archon Console automatically...
              </span>
              <button
                type="button"
                onClick={reloadArchonConsole}
                className="px-2.5 py-1 rounded border border-amber-400/50 hover:bg-amber-900/50 text-amber-100 shrink-0"
              >
                Retry Now
              </button>
            </div>
          )}
          <iframe
            key={`standalone-${archonFrameKey}`}
            src={archonInitialSrc}
            title="Archon Standalone Console"
            onLoad={(e) => handleArchonFrameLoad(e.currentTarget)}
            className={`w-full h-full border-0 ${resizingSidebar ? 'pointer-events-none' : ''}`}
          />
        </div>
      )}

      {appSurface === 'archon-standalone' && (!standaloneArchonTabOpen || !state?.archon.webReady || !archonBurstReady) && (
        <div className="flex-1 flex items-center justify-center p-6 text-xs text-slate-400 text-center">
          {state?.hostMode === 'standby'
            ? 'Archon Console is paused in Thin Standby Mode — configure FACTORY_REMOTE_URL and FACTORY_REMOTE_TOKEN to connect Exosystems.net, or run local hydration.'
            : 'Starting Archon Console automatically in the background...'}
        </div>
      )}

      {/* Surface 2: Factory (Mission Control) Shell (Kept mounted so switching tabs never resets Factory state) */}
      <div
        className={
          appSurface === 'factory'
            ? 'flex-1 min-h-0 flex overflow-hidden'
            : 'hidden'
        }
      >
          {/* Resizable & Collapsible Left Sidebar */}
          {!sidebarCollapsed && (
            <>
              <aside
                ref={asideRef}
                style={{ width: `${sidebarWidth}px` }}
                className="shrink-0 bg-slate-900/60 flex flex-col overflow-hidden"
              >
                <div ref={navSectionRef} className="px-3 pt-2.5 pb-2 space-y-2.5 shrink-0 overflow-y-auto min-h-0">
                  <div className="pb-2.5 border-b border-slate-800/70 space-y-2">
                    <img
                      src="/assets/aistudio/exofactory-banner.webp"
                      alt="ExoFactory — Project Overview | Mission Control"
                      referrerPolicy="no-referrer"
                      className="w-full max-w-[352px] h-auto block select-none mix-blend-screen"
                    />

                    <div className="space-y-1.5">
                      <select
                        id="exofactory-project-select"
                        aria-label="Active Factory Project"
                        title={`${state?.activeProject?.repoSlug || 'adamosophy/Excalidraw-rs'} · ${(
                          memoryHealth?.ladybug.volumeKey ||
                          state?.activeProject?.ladybugDb ||
                          'shared:excalidraw-rs'
                        )
                          .replace(/^canonical:/, 'shared:')
                          .replace(/^overlay:/, 'personal:')}`}
                        disabled={switchingProject}
                        value={state?.activeProject?.id || 'excalidraw-rs'}
                        onChange={(e) => void handleSelectProject(e.target.value, state?.memoryLayer || 'canonical')}
                        className="w-full h-7 rounded-md border border-slate-800/90 bg-slate-950/85 px-2 text-xs font-medium text-[#e5e9f0] focus:border-blue-500 focus:outline-none disabled:opacity-60"
                      >
                        {(state?.projects && state.projects.length > 0
                          ? state.projects
                          : [
                              {
                                id: 'excalidraw-rs',
                                name: 'Excalidraw-rs',
                                repoSlug: 'adamosophy/Excalidraw-rs',
                                ladybugDb: 'excalidraw-rs.lbug',
                              },
                            ]
                        ).map((proj) => (
                          <option key={proj.id} value={proj.id}>
                            {proj.name}
                          </option>
                        ))}
                      </select>

                      <div
                        className="grid grid-cols-2 p-0.5 rounded-md border border-slate-800/80 bg-slate-950/90 gap-0.5"
                        role="group"
                        aria-label="Workspace Memory Scope"
                      >
                        <button
                          type="button"
                          disabled={switchingProject}
                          title="Shared project memory across contributors"
                          onClick={() =>
                            void handleSelectProject(state?.activeProject?.id || 'excalidraw-rs', 'canonical')
                          }
                          className={`py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                            (state?.memoryLayer || 'canonical') === 'canonical'
                              ? 'bg-slate-800 text-[#e5e9f0] shadow-xs'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Shared
                        </button>
                        <button
                          type="button"
                          disabled={switchingProject}
                          title="Your personal working workspace"
                          onClick={() =>
                            void handleSelectProject(state?.activeProject?.id || 'excalidraw-rs', 'overlay')
                          }
                          className={`py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                            state?.memoryLayer === 'overlay'
                              ? 'bg-slate-800 text-emerald-300 shadow-xs'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          Personal
                        </button>
                      </div>

                      {!isUserSignedIn && state?.githubAuth && (
                        <div className="space-y-1">
                          {(state.githubAuth.oauthConfigured || state.githubAuth.appOAuthConfigured || rememberedUser) && (
                            <button
                              type="button"
                              disabled={resumingSession}
                              onClick={() =>
                                void (rememberedUser
                                  ? handleResumeRememberedSession()
                                  : handleConnectGitHub('oauth'))
                              }
                              className="w-full h-7 flex items-center justify-center gap-1.5 rounded-md border border-slate-700/90 bg-slate-900/90 hover:border-blue-500/60 hover:text-white disabled:opacity-60 text-[11px] font-medium text-slate-200 transition-colors whitespace-nowrap"
                            >
                              <FolderGit2 className="w-3.5 h-3.5 text-blue-400" />
                              <span>
                                {rememberedUser
                                  ? resumingSession
                                    ? `Signing in as ${rememberedUser.name || rememberedUser.login}...`
                                    : `Continue as ${rememberedUser.name || rememberedUser.login}`
                                  : 'Sign in with GitHub'}
                              </span>
                            </button>
                          )}
                          {state.githubAuth.deviceFlowConfigured && (
                            <button
                              type="button"
                              onClick={() => void handleStartDeviceFlow()}
                              className="w-full h-7 flex items-center justify-center gap-1.5 rounded-md border border-slate-700/90 bg-slate-900/90 hover:border-amber-500/60 hover:text-white text-[11px] font-medium text-slate-200 transition-colors whitespace-nowrap"
                            >
                              <Terminal className="w-3.5 h-3.5 text-amber-400" />
                              <span>Use device code</span>
                            </button>
                          )}
                        </div>
                      )}

                      {deviceFlow && !gatewaySession?.gatewayRequired && (
                        <div className="mt-1 rounded-md border border-slate-700 bg-slate-950/70 p-2 space-y-1 text-[10px]">
                          <p className="text-slate-300 leading-snug">
                            Enter <span className="font-mono font-bold text-amber-300">{deviceFlow.userCode}</span> at{' '}
                            <a
                              href={deviceFlow.verificationUri}
                              target="_blank"
                              rel="noreferrer"
                              className="text-blue-400 hover:text-blue-300"
                            >
                              GitHub device authorization
                            </a>
                            .
                          </p>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => void handlePollDeviceFlow()}
                              disabled={devicePolling}
                              className="flex-1 h-6 rounded border border-blue-500/40 bg-blue-600/20 text-slate-100 disabled:opacity-50"
                            >
                              {devicePolling ? 'Checking...' : 'Check authorization'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeviceFlow(null)}
                              title="Cancel device authorization"
                              className="px-2 h-6 rounded border border-slate-700 text-slate-400 hover:text-rose-300"
                            >
                              <X className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      )}

                      {authNotice && (
                        <p className="text-[10px] text-amber-300 leading-snug">{authNotice}</p>
                      )}
                    </div>
                  </div>

                  <nav className="space-y-0.5" aria-label="Workspace Sections">
                    {NAV_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const isActive = item.id === activeTab;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setActiveTab(item.id)}
                          className={`w-full flex items-center gap-2.5 px-3 py-1.5 text-sm rounded-lg transition-colors whitespace-nowrap shrink-0 ${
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

                {/* Persistently Resizable Parent Model Management Panel (Pinned to Bottom; Only Bottom Pane Resizes) */}
                <div className="mt-auto bg-slate-950/70 shrink-0 flex flex-col">
                  {/* Top Vertical Resize Handle */}
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label="Resize model management panel"
                    title="Drag up or down to resize · double-click to reset"
                    onPointerDown={(e) => {
                      e.preventDefault();
                      modelResizeStartYRef.current = e.clientY;
                      modelResizeStartBodyHeightRef.current = modelsExpanded
                        ? Math.min(modelsBodyHeight, maxModelsBodyHeight)
                        : 0;
                      modelResizeClosedModelsAtYRef.current = modelsExpanded ? null : e.clientY;
                      setResizingModelPanel(true);
                    }}
                    onDoubleClick={() => {
                      setModelsExpanded(true);
                      try {
                        window.localStorage.setItem(MODELS_EXPANDED_KEY, '1');
                      } catch {
                        // ignore
                      }
                      setModelsBodyHeight(Math.min(DEFAULT_MODELS_BODY_HEIGHT, maxModelsBodyHeight));
                    }}
                    className={`group relative h-2.5 -mt-1 z-20 shrink-0 cursor-row-resize select-none touch-none flex items-center justify-center transition-colors ${
                      resizingModelPanel ? 'bg-blue-500/20' : 'hover:bg-blue-500/15'
                    }`}
                  >
                    <div
                      className={`h-px w-full transition-colors ${
                        resizingModelPanel ? 'bg-blue-400' : 'bg-slate-800 group-hover:bg-blue-400'
                      }`}
                    />
                    <div
                      className={`absolute h-1 w-10 rounded-full transition-opacity ${
                        resizingModelPanel
                          ? 'bg-blue-400 opacity-100'
                          : 'bg-slate-600 opacity-70 group-hover:bg-blue-400 group-hover:opacity-100'
                      }`}
                    />
                  </div>

                  {/* Pane 1: Archon Provider (opencode) + Local Decision Model (D) — Fixed Height, Expands Upward */}
                  <section ref={providerSectionRef} className="flex flex-col shrink-0">
                    {providerExpanded && (
                      <div className="px-4 pt-3 pb-2 space-y-2.5 border-b border-slate-800/60">
                        {state &&
                          state.bootstrap.binaries.opencode &&
                          state.archon.opencodeVersion !== 'Not installed' &&
                          !/(?:^|\s)v?2\./.test(state.archon.opencodeVersion) && (
                            <p className="text-[11px] text-amber-400">
                              OpenCode v2.x required (found {state.archon.opencodeVersion}).
                            </p>
                          )}

                        {/* Tier Rows L / M / S + Local Decision Model D */}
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

                          <button
                            type="button"
                            onClick={() => setActiveTab('workflows')}
                            title="Bundled local System-1 Jev-equivalent decision model (SupersonicLabs/Julia-1-ONNX, Apache-2.0) via decision-model MCP — OpenCode free catalog has no Jev-like model"
                            className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border border-slate-800/80 bg-slate-900/50 text-slate-300 hover:border-slate-700 text-left transition-colors"
                          >
                            <span className="text-[11px] font-semibold text-slate-400 w-4 shrink-0">
                              D:
                            </span>
                            <span className="truncate flex-1 text-[11px]">
                              {state?.archon.decision?.model || 'local/julia-1-onnx'}
                            </span>
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                state?.archon.decision?.ready
                                  ? 'bg-emerald-400'
                                  : 'bg-amber-400'
                              }`}
                            />
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={toggleProviderExpanded}
                      aria-expanded={providerExpanded}
                      className="w-full px-3 h-10 flex items-center justify-between gap-1.5 text-left hover:bg-slate-900/70 transition-colors shrink-0"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {providerExpanded ? (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <h2 className="text-xs font-semibold text-slate-200 truncate">
                          Archon Provider ({state?.archon.assistant || 'opencode'})
                        </h2>
                      </div>
                      <div className="flex flex-col items-end justify-center leading-[1.15] gap-0.5 shrink-0">
                        <span className="text-[10px] font-mono tabular-nums text-slate-400 whitespace-nowrap">
                          {state?.archon.opencodeVersion || 'Checking CLI...'}
                        </span>
                        <span
                          title={
                            state?.archon.opencodeUpdatedAt
                              ? `Last updated to ${state.archon.opencodeVersion} on ${new Date(state.archon.opencodeUpdatedAt).toLocaleString()}`
                              : 'Installing or verifying OpenCode runtime'
                          }
                          className={`text-[10px] font-mono tabular-nums whitespace-nowrap ${
                            state?.archon.opencodeUpdatedAt ? 'text-emerald-400' : 'text-amber-400'
                          }`}
                        >
                          {formatShortDate(state?.archon.opencodeUpdatedAt)}
                        </span>
                      </div>
                    </button>
                  </section>

                  {/* Pane 2: Free OpenCode Model Catalog — Header on Top, Resizes & Expands Downward */}
                  <section className="border-t border-slate-800/80 flex flex-col">
                    <button
                      ref={modelsHeaderRef}
                      type="button"
                      onClick={toggleModelsExpanded}
                      aria-expanded={modelsExpanded}
                      className="w-full px-3 h-10 flex items-center justify-between gap-2 text-left text-[11px] text-slate-400 hover:bg-slate-900/70 transition-colors shrink-0"
                    >
                      <span className="inline-flex items-center gap-1.5 font-medium text-slate-300 truncate">
                        {modelsExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        )}
                        <span>Free Models ({opencodeModels.length})</span>
                      </span>
                      <span className="whitespace-nowrap shrink-0">
                        Live · set {selectedTier.toUpperCase()}
                      </span>
                    </button>

                    {modelsExpanded && (
                      <div
                        style={{ height: `${Math.min(modelsBodyHeight, maxModelsBodyHeight)}px` }}
                        className="px-4 pt-2.5 pb-3 flex flex-col gap-2 border-t border-slate-800/60 overflow-hidden"
                      >
                        {opencodeModels.length > 5 && (
                          <div className="relative shrink-0">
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

                        <div className="flex-1 min-h-0 overflow-y-auto space-y-0.5 pr-1">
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
                                ? 'Preparing OpenCode v2.x+ automatically...'
                                : 'Waiting for OpenCode models catalog...'}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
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
                <span className="text-slate-500 whitespace-nowrap">ExoFactory</span>
                <span className="text-slate-600">/</span>
                <span className="text-slate-300 whitespace-nowrap">
                  {state?.activeProject?.name || 'Excalidraw-rs'}
                </span>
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

              <div className="flex items-center gap-3 shrink-0" />
            </header>

            <main className="flex-1 min-h-0 overflow-y-auto p-3 flex flex-col gap-5 w-full">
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
                          ExoFactory Runtime & Memory Status
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-400 tabular-nums">
                        {state.hostMode === 'gateway' && (
                          <>
                            <span className="text-emerald-400">Direct Host</span>
                            <span className="text-slate-700">·</span>
                          </>
                        )}
                        {state.hostMode === 'remote' && (
                          <>
                            <span className={state.remoteConnected ? 'text-emerald-400' : 'text-amber-400'}>
                              Remote · {state.remoteHost || 'exosystems.net'}
                            </span>
                            <span className="text-slate-700">·</span>
                          </>
                        )}
                        {state.hostMode === 'standby' && (
                          <>
                            <span className="text-blue-300">Thin Standby</span>
                            <span className="text-slate-700">·</span>
                          </>
                        )}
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
                            <p className="text-[11px] text-slate-400 font-mono leading-snug line-clamp-2 break-words">
                              L: {state.archon.tiers.large.model.replace('opencode/', '')} · D: julia-1-onnx
                            </p>
                          </div>

                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 space-y-2.5">
                            <div className="flex items-center justify-between text-xs text-slate-400">
                              <span>
                                Project Memory ({state.activeProject?.ladybugDb || 'excalidraw-rs.lbug'})
                              </span>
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

                          <div className="p-4 rounded-lg border border-slate-800 bg-slate-950/50 flex flex-col gap-3">
                            <div className="space-y-2.5">
                              <h3 className="text-sm font-semibold text-[#e5e9f0]">
                                Self-Healing & Environment
                              </h3>
                              <div className="space-y-1.5 text-xs">
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">ExoFactory Host</span>
                                  <span
                                    className={`font-mono ${
                                      state.hostMode === 'gateway'
                                        ? 'text-emerald-400'
                                        : state.hostMode === 'remote'
                                          ? state.remoteConnected
                                            ? 'text-emerald-400'
                                            : 'text-amber-400'
                                          : state.hostMode === 'standby'
                                            ? 'text-blue-300'
                                            : 'text-slate-300'
                                    }`}
                                  >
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
                                  <span className={`font-mono ${state.github.authenticated ? 'text-emerald-400' : 'text-amber-400'}`}>
                                    {state.github.authenticated
                                      ? 'Present'
                                      : state.hostMode === 'gateway' || state.hostMode === 'remote'
                                        ? 'Not set on host'
                                        : 'Not set in container'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">OPENCODE_API_KEY</span>
                                  <span className={`font-mono ${state.github.opencodeKeyPresent ? 'text-emerald-400' : 'text-slate-400'}`}>
                                    {state.github.opencodeKeyPresent
                                      ? 'Present'
                                      : state.hostMode === 'gateway' || state.hostMode === 'remote'
                                        ? 'Optional (Free models active)'
                                        : 'Not set in container'}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between">
                                  <span className="text-slate-400">GEMINI_API_KEY</span>
                                  <span className={`font-mono ${state.github.geminiKeyPresent ? 'text-emerald-400' : 'text-slate-400'}`}>
                                    {state.github.geminiKeyPresent
                                      ? 'Present'
                                      : state.hostMode === 'gateway' || state.hostMode === 'remote'
                                        ? 'Not set on host'
                                        : 'Not set in container'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {state.activityHeatmap && state.activityHeatmap.length > 0 && (() => {
                              const allCells = state.activityHeatmap;
                              const totalWeeks = Math.max(1, Math.floor(allCells.length / 7));
                              // Each 10px square + 4px gap = 14px stride; dynamically fit full container width
                              const fitWeeks =
                                heatmapWidth > 0 ? Math.floor((heatmapWidth + 4) / 14) : 16;
                              const visibleWeeks = Math.max(8, Math.min(totalWeeks, fitWeeks));
                              const visibleCells = allCells.slice(-visibleWeeks * 7);
                              const columns: typeof visibleCells[] = [];
                              for (let i = 0; i < visibleCells.length; i += 7) {
                                columns.push(visibleCells.slice(i, i + 7));
                              }
                              return (
                                <div className="flex-1 flex flex-col justify-center gap-1.5 py-1 min-w-0">
                                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                                    <span className="truncate">
                                      Daily Code &amp; Doc Activity{' '}
                                      <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                                        ({visibleWeeks}w · {visibleWeeks * 7}d)
                                      </span>
                                    </span>
                                    <div className="inline-flex items-center gap-1 text-[10px] text-slate-500 shrink-0">
                                      <span>Less</span>
                                      <span className="w-2.5 h-2.5 rounded-[2px] border bg-slate-800/80 border-slate-800" />
                                      <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-950 border-emerald-800/70" />
                                      <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-700/80 border-emerald-600/60" />
                                      <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-500/85 border-emerald-400/70" />
                                      <span className="w-2.5 h-2.5 rounded-[2px] border bg-emerald-400 border-emerald-300" />
                                      <span>More</span>
                                    </div>
                                  </div>
                                  <div ref={heatmapContainerRef} className="w-full overflow-hidden">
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
                                              className={`w-2.5 h-2.5 rounded-[2px] border transition-colors ${getHeatmapSquareClass(cell.count)}`}
                                            />
                                          ))}
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                </div>
                              );
                            })()}

                            <div className="mt-auto pt-2.5 border-t border-slate-800/80 space-y-1.5 text-xs">
                              {state.toolInventory && (
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="text-slate-400">Tool Inventory (Unpinned)</span>
                                  <button
                                    type="button"
                                    onClick={() => openDocumentInReader('docs/tool-inventory.md')}
                                    className="font-mono text-blue-400 hover:text-blue-300 truncate tabular-nums"
                                  >
                                    {Object.keys(state.toolInventory.tools).length} auto-upgrading ·{' '}
                                    {state.toolInventory.history.length} log entries
                                  </button>
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-400">Auto-Monitor</span>
                                <span className="font-mono text-emerald-400 truncate max-w-xs">
                                  {state.monitor?.healingAction || `${state.bootstrap.status} · ${state.bootstrap.phase}`}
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
                          {state.activeProject?.name || 'Excalidraw-rs'} Architecture Modules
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
                          Auto-upgrading release{' '}
                          <span className="font-mono text-slate-200">
                            {state.archon.tag || (state.archon.revision ? state.archon.revision.slice(0, 7) : 'latest')}
                          </span>
                          {state.archon.revision && (
                            <span className="font-mono text-slate-500">
                              {' '}
                              ({state.archon.revision.slice(0, 7)})
                            </span>
                          )}{' '}
                          · Default assistant{' '}
                          <span className="font-mono text-slate-200">{state.archon.assistant}</span>
                        </p>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-xs font-mono text-slate-400">
                          {state.archon.installed ? 'Checkout Ready' : 'Pending Clone'}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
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

                      <div className="p-3 rounded border border-slate-800 bg-slate-950/60 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-300">Decision Model (D)</span>
                          <span
                            className={`text-[11px] font-mono ${
                              state.archon.decision?.ready ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {state.archon.decision?.ready
                              ? state.archon.decision?.lazyLoad && state.archon.decision?.sessionLoaded === false
                                ? 'Ready (on-demand)'
                                : 'Ready'
                              : state.archon.decision?.filesPresent
                                ? 'Warming'
                                : state.hostMode === 'standby'
                                  ? 'Standby'
                                  : 'Downloading'}
                          </span>
                        </div>
                        <div className="w-full px-2.5 py-1.5 text-xs font-mono rounded bg-slate-900 border border-slate-700 text-slate-100 truncate">
                          {state.archon.decision?.model || 'local/julia-1-onnx'}
                        </div>
                        <p className="text-[11px] text-slate-400">
                          Bundled {state.archon.decision?.params || '144.3M'} System-1 ONNX model (Apache-2.0) via{' '}
                          <span className="font-mono text-slate-300">decision-model</span> MCP (no free Jev model in OpenCode).
                        </p>
                      </div>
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

              {activeTab === 'github' && state && (
                <div className="space-y-6">
                  {state.github.error && (
                    <div className="px-4 py-3 rounded-lg border border-amber-500/40 bg-amber-950/20 text-xs text-amber-200">
                      {state.github.error}
                    </div>
                  )}

                  {gitActionNotice && (
                    <div className="px-4 py-2.5 rounded-lg border border-emerald-500/35 bg-emerald-950/25 flex items-center justify-between gap-3 text-xs text-emerald-300">
                      <span>{gitActionNotice}</span>
                      <button
                        type="button"
                        onClick={() => setGitActionNotice(null)}
                        aria-label="Dismiss notification"
                        className="text-emerald-400 hover:text-emerald-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {gitActionError && (
                    <div className="px-4 py-2.5 rounded-lg border border-rose-500/40 bg-rose-950/25 flex items-center justify-between gap-3 text-xs text-rose-200">
                      <span>{gitActionError}</span>
                      <button
                        type="button"
                        onClick={() => setGitActionError(null)}
                        aria-label="Dismiss error"
                        className="text-rose-400 hover:text-rose-200"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  {/* Collapsible Recent Pushes with Modular Filter/Sort Header & Push Action */}
                  <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                    <GitActivitySectionHeader
                      icon={<Upload className="w-4 h-4" />}
                      title="Recent Pushes"
                      totalCount={rawPushes.length}
                      filteredCount={filteredSortedPushes.length}
                      statusHint={
                        (state.github.aheadCount ?? 0) > 0 ? (
                          <span className="text-[11px] font-mono text-blue-300 tabular-nums shrink-0">
                            · {state.github.aheadCount} ahead
                          </span>
                        ) : undefined
                      }
                      expanded={pushesExpanded}
                      onToggleExpanded={togglePushesExpanded}
                      filterValue={pushesFilter}
                      onFilterChange={(value) => {
                        setPushesFilter(value);
                        if (value.trim() && !pushesExpanded) togglePushesExpanded();
                      }}
                      filterPlaceholder="Filter pushes..."
                      sortDirection={pushesSortDir}
                      onToggleSortDirection={() =>
                        setPushesSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                      }
                      actions={
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="hidden md:inline text-xs font-mono text-slate-500">
                            {state.github.owner}/{state.github.repo}
                          </span>
                          <button
                            type="button"
                            disabled={pushing}
                            onClick={() => void handlePushChanges()}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap disabled:opacity-50 ${
                              (state.github.aheadCount ?? 0) > 0
                                ? 'bg-blue-600 hover:bg-blue-500 text-slate-100'
                                : 'border border-slate-700 text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            <Upload className="w-3.5 h-3.5" />
                            <span>{pushing ? 'Pushing...' : 'Push'}</span>
                          </button>
                        </div>
                      }
                    />

                    {pushesExpanded && (
                      <div className="divide-y divide-slate-800/80">
                        {filteredSortedPushes.length > 0 ? (
                          filteredSortedPushes.map((p) => (
                            <a
                              key={p.id}
                              href={p.url}
                              target="_blank"
                              rel="noreferrer"
                              className={`px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-800/30 text-xs ${
                                animatingPushIds.has(p.id) ? 'mc-row-enter' : ''
                              }`}
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="font-mono text-emerald-300 shrink-0 tabular-nums">
                                  {p.headSha || p.branch}
                                </span>
                                <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                  {p.branch}
                                </span>
                                <span className="text-slate-200 truncate">{p.message}</span>
                              </div>
                              <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                                <span>
                                  {p.commitCount} {p.commitCount === 1 ? 'commit' : 'commits'}
                                </span>
                                <span>{p.pusher}</span>
                                <span className="text-slate-500">{formatRelTime(p.timestamp)}</span>
                              </div>
                            </a>
                          ))
                        ) : rawPushes.length > 0 ? (
                          <div className="px-4 py-4 flex items-center justify-between gap-3 text-xs text-slate-400">
                            <span>No pushes match &ldquo;{pushesFilter.trim()}&rdquo;.</span>
                            <button
                              type="button"
                              onClick={() => setPushesFilter('')}
                              className="text-blue-400 hover:text-blue-300 shrink-0"
                            >
                              Clear filter
                            </button>
                          </div>
                        ) : (
                          <p className="px-4 py-4 text-xs text-slate-400">
                            No recent GitHub push events recorded yet.
                          </p>
                        )}
                      </div>
                    )}
                  </section>

                  {/* Collapsible Recent Commits with Modular Filter/Sort Header & Pre-Populated Inline Commit Pane */}
                  <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                    <GitActivitySectionHeader
                      icon={<GitCommit className="w-4 h-4" />}
                      title="Recent Commits"
                      totalCount={rawCommits.length}
                      filteredCount={filteredSortedCommits.length}
                      statusHint={
                        (state.github.uncommittedCount ?? 0) > 0 ? (
                          <span className="text-[11px] font-mono text-amber-300 tabular-nums shrink-0">
                            · {state.github.uncommittedCount} uncommitted
                          </span>
                        ) : undefined
                      }
                      expanded={commitsExpanded}
                      onToggleExpanded={toggleCommitsExpanded}
                      filterValue={commitsFilter}
                      onFilterChange={(value) => {
                        setCommitsFilter(value);
                        if (value.trim() && !commitsExpanded) toggleCommitsExpanded();
                      }}
                      filterPlaceholder="Filter commits..."
                      sortDirection={commitsSortDir}
                      onToggleSortDirection={() =>
                        setCommitsSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                      }
                      actions={
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="hidden md:inline text-xs font-mono text-slate-500">
                            {state.github.owner}/{state.github.repo}
                          </span>
                          <button
                            type="button"
                            onClick={handleToggleCommitPane}
                            aria-expanded={commitPaneOpen}
                            className={`inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                              commitPaneOpen
                                ? 'bg-slate-800 text-[#e5e9f0] border border-slate-600'
                                : (state.github.uncommittedCount ?? 0) > 0 ||
                                    Boolean(state.github.pendingCommitMessage)
                                  ? 'bg-blue-600 hover:bg-blue-500 text-slate-100'
                                  : 'border border-slate-700 text-slate-200 hover:bg-slate-800'
                            }`}
                          >
                            <GitCommit className="w-3.5 h-3.5" />
                            <span>Commit</span>
                          </button>
                        </div>
                      }
                    />

                    {commitsExpanded && (
                      <>
                        {commitPaneOpen && (
                          <div className="p-4 border-b border-slate-800 bg-slate-950/60 space-y-3">
                            <button
                              type="button"
                              onClick={handleToggleChangesPanel}
                              aria-expanded={changesPanelOpen}
                              className="w-full flex flex-wrap items-center justify-between gap-2 px-1.5 py-1 -mx-1.5 rounded text-xs text-left hover:bg-slate-900/70 transition-colors cursor-pointer"
                            >
                              <span className="inline-flex items-center gap-1.5 font-medium text-[#e5e9f0]">
                                <span>Commit Message</span>
                                <ChevronDown
                                  className={`w-3.5 h-3.5 text-slate-400 transition-transform duration-150 ${
                                    changesPanelOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </span>
                              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                                {(state.github.uncommittedCount ?? 0) > 0
                                  ? `${state.github.uncommittedCount} changed paths on main`
                                  : 'Target branch: main'}
                              </span>
                            </button>

                            {changesPanelOpen && (
                              <CommitChangesPanel
                                files={pendingChanges}
                                loading={loadingPendingChanges}
                                error={pendingChangesError}
                                totalAdditions={pendingTotals.additions}
                                totalDeletions={pendingTotals.deletions}
                              />
                            )}

                            <textarea
                              id="mc-commit-message"
                              aria-label="Commit Message"
                              rows={3}
                              value={commitMessageDraft}
                              onChange={(e) => {
                                commitDraftDirtyRef.current = true;
                                setCommitMessageDraft(e.target.value);
                              }}
                              onKeyDown={(e) => {
                                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !committing) {
                                  e.preventDefault();
                                  void handleCommitChanges();
                                }
                              }}
                              placeholder="Enter commit message (auto-populated when tasks finish)..."
                              className="w-full p-2.5 rounded-md border border-slate-700 bg-slate-900 text-xs font-mono text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500 resize-y"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={committing}
                                onClick={() => {
                                  setCommitPaneOpen(false);
                                  setChangesPanelOpen(false);
                                }}
                                className="px-3 py-1.5 text-xs rounded-md border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-50"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={committing || !commitMessageDraft.trim()}
                                onClick={() => void handleCommitChanges()}
                                className="px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-50"
                              >
                                {committing ? 'Committing...' : 'Commit Changes'}
                              </button>
                            </div>
                          </div>
                        )}

                        <div className="divide-y divide-slate-800/80">
                          {filteredSortedCommits.length > 0 ? (
                            filteredSortedCommits.map((c) => (
                              <a
                                key={c.sha}
                                href={c.url}
                                target="_blank"
                                rel="noreferrer"
                                className={`px-4 py-2.5 flex items-center justify-between gap-4 hover:bg-slate-800/30 text-xs ${
                                  animatingCommitShas.has(c.sha) ? 'mc-row-enter' : ''
                                }`}
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="font-mono text-blue-300 shrink-0 tabular-nums">
                                    {c.sha}
                                  </span>
                                  <span className="text-slate-200 truncate">{c.message}</span>
                                </div>
                                <div className="flex items-center gap-3 shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                                  <span>{c.author}</span>
                                  {c.date && (
                                    <span className="text-slate-500">{formatRelTime(c.date)}</span>
                                  )}
                                </div>
                              </a>
                            ))
                          ) : rawCommits.length > 0 ? (
                            <div className="px-4 py-4 flex items-center justify-between gap-3 text-xs text-slate-400">
                              <span>No commits match &ldquo;{commitsFilter.trim()}&rdquo;.</span>
                              <button
                                type="button"
                                onClick={() => setCommitsFilter('')}
                                className="text-blue-400 hover:text-blue-300 shrink-0"
                              >
                                Clear filter
                              </button>
                            </div>
                          ) : (
                            <p className="px-4 py-4 text-xs text-slate-400">No commits loaded.</p>
                          )}
                        </div>
                      </>
                    )}
                  </section>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                      <GitActivitySectionHeader
                        icon={<GitPullRequest className="w-4 h-4" />}
                        title="Open Pull Requests"
                        totalCount={rawPulls.length}
                        filteredCount={filteredSortedPulls.length}
                        expanded={pullsExpanded}
                        onToggleExpanded={togglePullsExpanded}
                        filterValue={pullsFilter}
                        onFilterChange={(value) => {
                          setPullsFilter(value);
                          if (value.trim() && !pullsExpanded) togglePullsExpanded();
                        }}
                        filterPlaceholder="Filter PRs..."
                        sortDirection={pullsSortDir}
                        onToggleSortDirection={() =>
                          setPullsSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                        }
                        compactControls
                        actions={
                          <button
                            type="button"
                            disabled={refreshingPulls}
                            onClick={() => void handleRefreshPulls()}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
                          >
                            <RefreshCw
                              className={`w-3.5 h-3.5 ${refreshingPulls ? 'animate-spin' : ''}`}
                            />
                            <span>{refreshingPulls ? 'Syncing...' : 'Sync'}</span>
                          </button>
                        }
                      />
                      {pullsExpanded && (
                        <div className="divide-y divide-slate-800/80">
                          {filteredSortedPulls.length > 0 ? (
                            filteredSortedPulls.map((p) => (
                              <a
                                key={p.number}
                                href={p.url}
                                target="_blank"
                                rel="noreferrer"
                                className={`px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/30 text-xs ${
                                  animatingPullNumbers.has(p.number) ? 'mc-row-enter' : ''
                                }`}
                              >
                                <span className="text-slate-200 truncate">
                                  <span className="font-mono text-slate-400 mr-2 tabular-nums">
                                    #{p.number}
                                  </span>
                                  {p.title}
                                </span>
                                <span className="text-slate-400 shrink-0">{p.author}</span>
                              </a>
                            ))
                          ) : rawPulls.length > 0 ? (
                            <div className="px-4 py-4 flex items-center justify-between gap-3 text-xs text-slate-400">
                              <span>No pull requests match &ldquo;{pullsFilter.trim()}&rdquo;.</span>
                              <button
                                type="button"
                                onClick={() => setPullsFilter('')}
                                className="text-blue-400 hover:text-blue-300 shrink-0"
                              >
                                Clear filter
                              </button>
                            </div>
                          ) : (
                            <p className="px-4 py-4 text-xs text-slate-400">
                              No open pull requests.
                            </p>
                          )}
                        </div>
                      )}
                    </section>

                    <section className="rounded-lg border border-slate-800 bg-slate-900/40 overflow-hidden">
                      <GitActivitySectionHeader
                        icon={<GitBranch className="w-4 h-4" />}
                        title="GitHub Actions Workflows"
                        totalCount={rawWorkflowRuns.length}
                        filteredCount={filteredSortedWorkflowRuns.length}
                        expanded={workflowsExpanded}
                        onToggleExpanded={toggleWorkflowsExpanded}
                        filterValue={workflowsFilter}
                        onFilterChange={(value) => {
                          setWorkflowsFilter(value);
                          if (value.trim() && !workflowsExpanded) toggleWorkflowsExpanded();
                        }}
                        filterPlaceholder="Filter workflows..."
                        sortDirection={workflowsSortDir}
                        onToggleSortDirection={() =>
                          setWorkflowsSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'))
                        }
                        compactControls
                        actions={
                          <button
                            type="button"
                            disabled={dispatchingCi}
                            onClick={() => void handleDispatchCiWorkflow()}
                            className="inline-flex items-center gap-1.5 px-3 py-1 text-xs font-medium rounded-md border border-slate-700 text-slate-200 hover:bg-slate-800 transition-colors whitespace-nowrap disabled:opacity-50"
                          >
                            <Play className="w-3.5 h-3.5" />
                            <span>{dispatchingCi ? 'Running...' : 'Run CI'}</span>
                          </button>
                        }
                      />
                      {workflowsExpanded && (
                        <div className="divide-y divide-slate-800/80">
                          {filteredSortedWorkflowRuns.length > 0 ? (
                            filteredSortedWorkflowRuns.map((run) => (
                              <a
                                key={run.id}
                                href={run.url}
                                target="_blank"
                                rel="noreferrer"
                                className={`px-4 py-2.5 flex items-center justify-between gap-3 hover:bg-slate-800/30 text-xs ${
                                  animatingRunIds.has(run.id) ? 'mc-row-enter' : ''
                                }`}
                              >
                                <span className="text-slate-200 truncate">{run.name}</span>
                                <span className="font-mono text-slate-400 shrink-0 tabular-nums">
                                  {run.conclusion || run.status}
                                </span>
                              </a>
                            ))
                          ) : rawWorkflowRuns.length > 0 ? (
                            <div className="px-4 py-4 flex items-center justify-between gap-3 text-xs text-slate-400">
                              <span>
                                No workflows match &ldquo;{workflowsFilter.trim()}&rdquo;.
                              </span>
                              <button
                                type="button"
                                onClick={() => setWorkflowsFilter('')}
                                className="text-blue-400 hover:text-blue-300 shrink-0"
                              >
                                Clear filter
                              </button>
                            </div>
                          ) : (
                            <p className="px-4 py-4 text-xs text-slate-400">
                              No workflow runs returned.
                            </p>
                          )}
                        </div>
                      )}
                    </section>
                  </div>
                </div>
              )}

              {state && (
                <div className={activeTab === 'documents' ? 'flex-1 min-h-0 flex flex-col' : 'hidden'}>
                  <SpecsEditorPane
                    documents={state.documents}
                    selectedDocPath={selectedDocPath}
                    onSelectDoc={(nextPath) => setSelectedDocPath(nextPath)}
                    onDocSynced={() => void loadState(true)}
                  />
                </div>
              )}

              {state && previewMounted && (
                <div className={activeTab === 'preview' ? 'flex-1 min-h-0 flex flex-col gap-3' : 'hidden'}>
                  <div className="p-4 rounded-lg border border-slate-800 bg-slate-900/40 flex items-center justify-between gap-4 shrink-0">
                    <div>
                      <h3 className="text-sm font-semibold text-[#e5e9f0]">
                        {state.activeProject?.name || 'Excalidraw-rs'} Deployed Build
                      </h3>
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
                  {state.pagesStatus && !state.pagesStatus.enabled ? (
                    <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-6 space-y-2">
                      <h4 className="text-sm font-semibold text-[#e5e9f0]">
                        GitHub Pages Site Inactive
                      </h4>
                      <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                        {state.pagesStatus.message ||
                          'GitHub Pages is currently disabled for this repository.'}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-slate-800 bg-white overflow-hidden flex-1 min-h-[28rem]">
                      <iframe
                        src={state.pagesUrl}
                        title={`${state.activeProject?.name || 'Excalidraw-rs'} GitHub Pages App`}
                        className={`w-full h-full border-0 ${resizingSidebar ? 'pointer-events-none' : ''}`}
                      />
                    </div>
                  )}
                </div>
              )}
            </main>
          </div>
      </div>

      <MemoryExplorer
        open={explorerOpen}
        initialTab={explorerTab}
        onClose={() => setExplorerOpen(false)}
        onOpenDocument={openDocumentInReader}
        activity={memoryHealth?.activity ?? null}
        decision={state?.archon.decision ?? null}
        ladybugStats={memoryHealth?.ladybug ?? null}
        sessionToken={githubSessionToken}
      />

      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="exofactory-settings-title"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-slate-800 bg-slate-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Settings className="w-4 h-4 text-blue-400" />
                <h2 id="exofactory-settings-title" className="text-sm font-semibold text-[#e5e9f0]">
                  ExoFactory Settings
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                aria-label="Close Settings"
                className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-5 text-xs">
              {/* Account & GitHub Repositories */}
              <section className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  GitHub Account &amp; Repositories
                </h3>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {activeSignedInUser?.avatarUrl ? (
                        <img
                          src={activeSignedInUser.avatarUrl}
                          alt={displayProfileName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover border border-slate-700 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                          <User className="w-4 h-4 text-slate-300" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#e5e9f0] truncate">
                          {activeSignedInUser ? displayProfileName : 'Not signed in with GitHub'}
                        </p>
                        <p className="text-[11px] font-mono text-slate-400 truncate">
                          {activeSignedInUser
                            ? `@${activeSignedInUser.login} · ${
                                activeSignedInUser.repoGrantScope === 'all'
                                  ? 'All repositories'
                                  : activeSignedInUser.repoGrantScope === 'selected'
                                    ? 'Selected repositories'
                                    : 'OAuth user access'
                              }`
                            : 'Operator Token or local standby session'}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800/80">
                    {manageReposUrl && manageReposUrl.startsWith('https://github.com/') && (
                      <a
                        href={manageReposUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-blue-500/40 bg-blue-600/20 hover:bg-blue-600/30 text-slate-100 font-medium whitespace-nowrap"
                      >
                        <FolderGit2 className="w-3.5 h-3.5 text-blue-300" />
                        <span>Configure GitHub Repositories</span>
                        <ExternalLink className="w-3 h-3 text-blue-300" />
                      </a>
                    )}

                    {(gatewaySession?.appOAuthConfigured || state?.githubAuth?.appOAuthConfigured) && (
                      <button
                        type="button"
                        onClick={() => {
                          setSettingsOpen(false);
                          void handleConnectGitHub(
                            'app',
                            activeSignedInUser ? { loginHint: activeSignedInUser.login } : undefined,
                          );
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:border-emerald-500/50 text-slate-200 whitespace-nowrap"
                      >
                        <FolderGit2 className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Authorize GitHub App</span>
                      </button>
                    )}

                    {state?.githubAuth?.installationTokenConfigured && state.githubAuth.installationId && (
                      <button
                        type="button"
                        onClick={() => void handleMintInstallationToken()}
                        disabled={installationBusy}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-slate-700 bg-slate-900 hover:border-emerald-500/50 text-slate-200 disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 text-emerald-400 ${installationBusy ? 'animate-spin' : ''}`} />
                        <span>Refresh App token</span>
                      </button>
                    )}
                  </div>
                </div>
              </section>

              {/* Persisted Workspace Preferences */}
              <section className="space-y-3">
                <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Browser Preferences
                </h3>
                <div className="rounded-lg border border-slate-800 bg-slate-950/60 divide-y divide-slate-800/80">
                  <div className="px-3.5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-slate-200">Remember GitHub profile after Sign Out</p>
                      <p className="text-[11px] text-slate-400">
                        Keeps your name and avatar on this browser to speed up returning sign-in.
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={rememberAccountPref}
                      onClick={() => handleToggleRememberAccount(!rememberAccountPref)}
                      className={`px-3 py-1 rounded-md border text-[11px] font-medium transition-colors shrink-0 ${
                        rememberAccountPref
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-900 text-slate-400'
                      }`}
                    >
                      {rememberAccountPref ? 'Enabled' : 'Disabled'}
                    </button>
                  </div>

                  <div className="px-3.5 py-3 flex items-center justify-between gap-4">
                    <div>
                      <p className="text-xs font-medium text-slate-200">Default Memory Scope</p>
                      <p className="text-[11px] text-slate-400">
                        Preferred layer when switching projects or starting sessions.
                      </p>
                    </div>
                    <div className="grid grid-cols-2 p-0.5 rounded-md border border-slate-800 bg-slate-900 gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          handleSetDefaultLayerPref('canonical');
                          void handleSelectProject(state?.activeProject?.id || 'excalidraw-rs', 'canonical');
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                          defaultLayerPref === 'canonical'
                            ? 'bg-slate-800 text-[#e5e9f0]'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Shared
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          handleSetDefaultLayerPref('overlay');
                          void handleSelectProject(state?.activeProject?.id || 'excalidraw-rs', 'overlay');
                        }}
                        className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                          defaultLayerPref === 'overlay'
                            ? 'bg-slate-800 text-emerald-300'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        Personal
                      </button>
                    </div>
                  </div>

                  {rememberedUser && (
                    <div className="px-3.5 py-2.5 flex items-center justify-between gap-4">
                      <p className="text-[11px] text-slate-400">
                        Remembered profile: <span className="font-mono text-slate-200">@{rememberedUser.login}</span>
                      </p>
                      <button
                        type="button"
                        onClick={handleForgetRememberedUser}
                        className="text-[11px] text-rose-300 hover:text-rose-200"
                      >
                        Forget profile
                      </button>
                    </div>
                  )}
                </div>
              </section>

              {gatewaySession?.gatewayRequired && (
                <section className="space-y-3">
                  <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Host Operator Access
                  </h3>
                  <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-3">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="text-xs font-medium text-slate-200">
                          Host Secret Elevation
                        </p>
                        <p className="text-[11px] text-slate-400">
                          Optional host-level access token for administrators performing workspace or shared updates outside repository maintainer permissions.
                        </p>
                      </div>
                      <span
                        className={`px-2.5 py-1 rounded-md border text-[11px] font-medium shrink-0 ${
                          gatewaySession.operatorAccess
                            ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {gatewaySession.operatorAccess ? 'Active' : 'Standard'}
                      </span>
                    </div>

                    {!gatewaySession.operatorAccess && (
                      <form onSubmit={(e) => void handleUnlockGateway(e)} className="space-y-2.5 pt-1 border-t border-slate-800/80">
                        <div className="flex items-center gap-2">
                          <input
                            id="exofactory-settings-gateway-token"
                            type="password"
                            autoComplete="current-password"
                            value={gatewayTokenInput}
                            onChange={(e) => setGatewayTokenInput(e.target.value)}
                            placeholder="Paste host operator access token"
                            className="flex-1 h-9 rounded-lg border border-slate-700 bg-slate-950 px-3 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={gatewayUnlocking}
                            className="h-9 px-3.5 rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-medium text-[#e5e9f0] transition-colors disabled:opacity-60 whitespace-nowrap"
                          >
                            {gatewayUnlocking ? 'Verifying...' : 'Verify Host Token'}
                          </button>
                        </div>
                        {gatewayUnlockError && (
                          <p className="text-xs text-rose-400">{gatewayUnlockError}</p>
                        )}
                      </form>
                    )}
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
