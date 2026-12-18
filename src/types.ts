export type TabId = 'overview' | 'workflows' | 'github' | 'documents' | 'preview';

export interface ArchonTierConfig {
  provider: string;
  model: string;
}

export interface ArchonTiers {
  large: ArchonTierConfig;
  medium: ArchonTierConfig;
  small: ArchonTierConfig;
}

export interface DecisionModelState {
  ok: boolean;
  ready: boolean;
  filesPresent: boolean;
  model: string;
  upstream: string;
  params: string;
  license: string;
  backend: string;
  warmMs?: number | null;
  sessionLoaded?: boolean;
  lazyLoad?: boolean;
  idleUnloadSec?: number;
  error?: string | null;
}

export interface ArchonStartupEvent {
  ts: string;
  stage: string;
  status: 'done' | 'active' | 'pending' | 'error';
  message: string;
  detail?: string;
}

export interface ArchonStartupStatus {
  ok: boolean;
  ready: boolean;
  stage: string;
  checkoutDir?: string;
  tag?: string;
  revision?: string;
  pid?: number | null;
  systemdState?: string;
  memoryBytes?: number | null;
  error?: string | null;
  logTail: string[];
  events: ArchonStartupEvent[];
}

export interface ArchonState {
  installed: boolean;
  tag?: string;
  revision: string;
  assistant: string;
  opencodeVersion: string;
  opencodeUpdatedAt?: string | null;
  opencodeModels: string[];
  tiers: ArchonTiers;
  configText: string;
  webReady?: boolean;
  webPort?: number;
  decision?: DecisionModelState;
  startup?: ArchonStartupStatus;
}

export interface ToolInventoryEntry {
  id: string;
  name: string;
  upstream: string;
  role: string;
  version: string;
  rawTag?: string;
  revision?: string;
  updatedAt?: string;
  releaseUrl?: string;
}

export interface ToolUpgradeHistoryEntry {
  timestamp: string;
  toolId: string;
  toolName: string;
  fromVersion: string;
  toVersion: string;
  upstream: string;
  reason: string;
  releaseUrl?: string;
}

export interface ToolInventorySummary {
  policy: string;
  lastCheckedAt: string;
  tools: Record<string, ToolInventoryEntry>;
  history: ToolUpgradeHistoryEntry[];
}

export interface QueuedUpgradeItem {
  toolId: string;
  toolName: string;
  currentVersion: string;
  availableVersion: string;
  upstream: string;
  releaseUrl?: string;
  detectedAt: string;
}

export interface BootstrapStatus {
  status: 'idle' | 'running' | 'ready' | 'error';
  phase: string;
  logTail: string[];
  binaries: {
    opencode: string | null;
    codebaseMemory: string | null;
    gh: string | null;
    uv: string | null;
    jq: string | null;
  };
}

export interface McpServerStatus {
  name: string;
  status: string;
  detail: string;
}

export interface McpActivityEvent {
  id: string;
  server: string;
  ts: string;
  op: string;
  target: string;
  status: 'ok' | 'error' | string;
  durationMs: number;
  detail?: string;
}

export interface McpActiveOp {
  id: number | string;
  op: string;
  target: string;
  startedAt: string;
}

export interface McpServerActivity {
  name: string;
  status: string;
  stateLabel: string;
  activeOp: McpActiveOp | null;
  lastEvent: McpActivityEvent | null;
  indexedRepos?: string[];
  recentEvents: McpActivityEvent[];
}

export interface CodebaseRepoStats {
  name: string;
  files: number;
  nodes: number;
  edges: number;
  vectors: number;
  nodeLabels: Array<{ label: string; count: number }>;
  edgeTypes: Array<{ type: string; count: number }>;
}

export interface ModuleCoverageItem {
  name: string;
  status: CrateBuildStatus;
  governsDocs: number;
  upstreamRefs: number;
  astFiles: number;
  astNodes: number;
  astEdges: number;
}

export interface RetrievalMetrics {
  totalMemoryCalls: number;
  successfulCalls: number;
  failedCalls: number;
  hitRatePct: number | null;
  decisionCalls: number;
  decisionAvgMs: number | null;
  avgLookupMs: number | null;
}

export interface MemoryActivityPayload {
  ok: boolean;
  checkedAt: string;
  servers: McpServerActivity[];
  events: McpActivityEvent[];
  codebaseStats?: CodebaseRepoStats[];
  moduleCoverage?: ModuleCoverageItem[];
  retrievalMetrics?: RetrievalMetrics;
}

export type CrateBuildStatus = 'planned' | 'written' | 'verified';

export interface CrateStatusCounts {
  planned: number;
  written: number;
  verified: number;
}

export interface MemoryCrateNode {
  name: string;
  path: string;
  layer: string;
  browserFree: boolean;
  responsibility: string;
  implemented: boolean;
  status: CrateBuildStatus;
}

export interface MemoryDepEdge {
  from: string;
  to: string;
}

export interface MemoryUpstreamMap {
  crate: string;
  upstream: string;
  summary: string;
}

export interface MemoryGovernsEdge {
  doc: string;
  title: string;
  kind: string;
  crate: string;
}

export interface MemoryDocSummary {
  path: string;
  kind: string;
  title: string;
  status: string;
  statusChangedAt?: string | null;
  excerpt: string;
}

export interface MemoryLesson {
  id: string;
  category: string;
  summary: string;
  status: string;
  createdAt: string;
}

export interface MemoryGraphPayload {
  ok: boolean;
  crates: MemoryCrateNode[];
  dependsOn: MemoryDepEdge[];
  mapsFrom: MemoryUpstreamMap[];
  governs: MemoryGovernsEdge[];
  docs: MemoryDocSummary[];
  lessons: MemoryLesson[];
  error?: string;
}

export interface MemoryHealth {
  ok: boolean;
  checkedAt: string;
  architectureGraph: {
    ok: boolean;
    dbPath?: string;
    volumeKey?: string;
    layer?: MemoryLayerMode;
    sessionLoaded?: boolean;
    idleUnloadSec?: number;
    maxOpenDbs?: number;
    openVolumes?: number;
    crates?: number;
    implementedCrates?: number;
    statusCounts?: CrateStatusCounts;
    docs?: number;
    upstream_packages?: number;
    lessons?: number;
    error?: string;
  };
  codebaseMemory: {
    ok: boolean;
    projects: string[];
    error?: string;
  };
  mcpServers: McpServerStatus[];
  activity?: MemoryActivityPayload;
}

export interface CrateSummary {
  name: string;
  path: string;
  purpose: string;
  status: CrateBuildStatus;
}

export interface RepoDocItem {
  path: string;
  title: string;
  kind: string;
}

export interface GitHubCommit {
  sha: string;
  message: string;
  author: string;
  date: string;
  url: string;
}

export interface GitHubPull {
  number: number;
  title: string;
  state: string;
  author: string;
  updatedAt: string;
  url: string;
}

export interface GitHubWorkflowRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
  branch: string;
  updatedAt: string;
  url: string;
}

export interface GitHubPushEvent {
  id: string;
  pusher: string;
  ref: string;
  branch: string;
  headSha: string;
  beforeSha?: string;
  commitCount: number;
  message: string;
  timestamp: string;
  url: string;
}

export type PendingChangeStatus = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked';

export interface PendingSideBySideRow {
  type: 'hunk' | 'context' | 'change' | 'truncated';
  hunkHeader?: string;
  leftLine?: number | null;
  leftText?: string;
  leftKind?: 'context' | 'remove' | 'empty';
  rightLine?: number | null;
  rightText?: string;
  rightKind?: 'context' | 'add' | 'empty';
}

export interface PendingChangeFile {
  path: string;
  previousPath?: string;
  status: PendingChangeStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  truncated?: boolean;
  rows: PendingSideBySideRow[];
}

export interface PendingChangesPayload {
  ok: boolean;
  branch: string;
  files: PendingChangeFile[];
  totalAdditions: number;
  totalDeletions: number;
  error?: string;
}

export interface GitHubState {
  owner: string;
  repo: string;
  authenticated: boolean;
  opencodeKeyPresent: boolean;
  geminiKeyPresent: boolean;
  error?: string;
  commits: GitHubCommit[];
  pushes?: GitHubPushEvent[];
  aheadCount?: number;
  uncommittedCount?: number;
  changedFiles?: string[];
  pendingCommitMessage?: string;
  pulls: GitHubPull[];
  workflowRuns: GitHubWorkflowRun[];
}

export interface MonitorStatus {
  autoSyncEnabled: boolean;
  selfHealingActive: boolean;
  healingAction: string | null;
  lastUpstreamCheckAt: string | null;
  lastMemorySyncAt: string | null;
}

export interface DailyActivityCell {
  date: string;
  count: number;
  codeCount: number;
  docCount: number;
  commits: number;
  mcpEvents: number;
}

export interface GitHubPagesStatus {
  enabled: boolean;
  visibility?: string;
  url: string;
  message?: string;
}

export type MemoryLayerMode = 'canonical' | 'overlay';

export interface ProjectMemoryProfile {
  id: string;
  name: string;
  repoSlug: string;
  githubRepoId?: string;
  defaultBranch?: string;
  memoryStoreId: string;
  cbmDbPath?: string;
  canWriteCanonical?: boolean;
  source?: 'bootstrap' | 'oauth' | 'github_app';
}

export interface GitHubAuthUser {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  authMode: 'oauth' | 'github_app';
  installationsCount: number;
  repoGrantScope: 'all' | 'selected' | 'oauth';
  manageReposUrl?: string | null;
}

export interface GitHubAuthStatus {
  configured: boolean;
  oauthConfigured: boolean;
  appOAuthConfigured: boolean;
  deviceFlowConfigured: boolean;
  installationTokenConfigured: boolean;
  appWebhookConfigured: boolean;
  appConfigured: boolean;
  appSlug: string | null;
  callbackUrl: string;
  installUrl: string | null;
  authenticated: boolean;
  user: GitHubAuthUser | null;
  installationId: string | null;
  installationTokenPresent?: boolean;
}

export interface GitHubInstallationTokenStatus {
  configured: boolean;
  installationId: string | null;
  hasToken: boolean;
  token: string | null;
  expiresAt: string | null;
  expired: boolean;
}

export interface MemoryVolumeSlot {
  volumeKey: string;
  layer: MemoryLayerMode;
  dbPath: string;
  lastUsedAt: string;
  idleSec: number;
  loaded: boolean;
}

export interface MemoryVolumesSummary {
  ok: boolean;
  idleUnloadSec: number;
  maxOpenDbs: number;
  openCount: number;
  openVolumes: MemoryVolumeSlot[];
  knownVolumes: string[];
}

export interface GatewaySessionStatus {
  ok: boolean;
  gatewayRequired: boolean;
  authenticated: boolean;
  authMethod: 'bearer' | 'cookie' | 'github_oauth' | null;
  oauthConfigured: boolean;
  appOAuthConfigured?: boolean;
  deviceFlowConfigured?: boolean;
  installationTokenConfigured?: boolean;
  appWebhookConfigured?: boolean;
  appConfigured: boolean;
  installUrl: string | null;
  installationId?: string | null;
  operatorAccess?: boolean;
  isOwner?: boolean;
  rememberedIsOwner?: boolean;
  user?: GitHubAuthUser | null;
}

export type SessionVisibility = 'shared' | 'personal';

export interface SessionEventRecord {
  id: number;
  eventId: string;
  workflowId: string;
  repoId: string;
  branch: string;
  visibility: SessionVisibility;
  authorEmail: string;
  githubLogin: string;
  sessionId: string;
  actionType: string;
  title: string;
  summary: string;
  filesChanged: string[];
  status: string;
  metadata: Record<string, unknown>;
  durableViaDbos: boolean;
  createdAt: string;
  score?: number | null;
}

export interface OpenQuestionItem {
  questionKey: string;
  eventId: string;
  eventTitle?: string;
  question: string;
  author: string;
  githubLogin?: string;
  authorEmail?: string;
  repoId: string;
  branch: string;
  visibility: SessionVisibility;
  filesChanged: string[];
  createdAt: string;
  resolved: boolean;
  answer?: string;
  resolutionDecisionId?: string;
  resolvedBy?: string;
  resolvedAt?: string | null;
  docPath?: string;
}

export interface SessionSqlPreset {
  id: string;
  label: string;
  description: string;
  sql: string;
}

export interface SessionStreamStatus {
  ok: boolean;
  engine: 'sqlite' | 'postgres' | string;
  postgresSource?: string;
  dbosSdkActive: boolean;
  dbosSdkInstalled?: boolean;
  sqlitePath?: string;
  error?: string | null;
  repoId: string;
  totalEvents: number;
  sharedEvents: number;
  personalEvents: number;
  dbosCheckpointedEvents: number;
  latestEventAt: string | null;
  authors: Array<{ author: string; count: number; last_seen: string }>;
  distinctActions?: string[];
  presets: string[];
  presetDefinitions?: SessionSqlPreset[];
}

export interface SessionContextPayload {
  ok: boolean;
  status: SessionStreamStatus;
  recentEvents: SessionEventRecord[];
  recentDecisions: SessionEventRecord[];
  openQuestions: OpenQuestionItem[];
  unresolvedOpenQuestionCount?: number;
  error?: string;
}

export interface SessionEventsPayload {
  ok: boolean;
  events: SessionEventRecord[];
  nextBeforeId: number | null;
  engine?: string;
  dbosSdkActive?: boolean;
  error?: string;
}

export interface SessionSqlPayload {
  ok: boolean;
  engine?: string;
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  page?: number;
  pageSize?: number;
  totalRows?: number;
  totalPages?: number;
  truncated: boolean;
  durationMs: number;
  sql?: string;
  error?: string;
}

export interface UserPreferencesPayload {
  ok: boolean;
  userKey?: string;
  preferences: Record<string, unknown>;
  error?: string;
}

export type PoolServiceKind = 'database' | 'inference';

export interface PoolEntrySummary {
  entryId: string;
  serviceKind: PoolServiceKind | string;
  provider: string;
  label: string;
  roleOrTier?: string | null;
  priority: number;
  enabled: boolean;
  status: string;
  secretPreview?: string | null;
  secretSource?: 'env' | 'encrypted' | 'none' | string;
  endpointUrl?: string | null;
  metadata?: Record<string, unknown>;
  usageRatio?: number | null;
  quotaResetAt?: string | null;
  cooldownUntil?: string | null;
  nextProbeAt?: string | null;
  failureCount: number;
  lastError?: string | null;
  lastUsedAt?: string | null;
  lastSuccessAt?: string | null;
  lastCheckedAt?: string | null;
  updatedAt?: string | null;
}

export interface PoolEventItem {
  id: number | string;
  entryId: string;
  eventKind: string;
  fromStatus?: string | null;
  toStatus?: string | null;
  detail?: string | null;
  createdAt: string;
}

export interface ProviderPoolGroupSummary {
  provider: string;
  label: string;
  totalKeys: number;
  healthyKeys: number;
  coolingDownKeys: number;
}

export interface ProviderPoolState {
  ok: boolean;
  source: 'coordinator' | 'local' | 'remote' | string;
  nodeId?: string | null;
  coordinatorConfigured: boolean;
  coordinatorReachable: boolean;
  entries: PoolEntrySummary[];
  events: PoolEventItem[];
  providers: ProviderPoolGroupSummary[];
  error?: string | null;
}

export interface WorkspaceState {
  updatedAt: string;
  repoDirExists: boolean;
  upstreamDirExists: boolean;
  repoBranch: string | null;
  repoHeadSha: string | null;
  activeProject?: ProjectMemoryProfile;
  projects?: ProjectMemoryProfile[];
  memoryLayer?: MemoryLayerMode;
  activeBranch?: string;
  githubAuth?: GitHubAuthStatus;
  memoryVolumes?: MemoryVolumesSummary;
  bootstrap: BootstrapStatus;
  monitor: MonitorStatus;
  archon: ArchonState;
  crates: CrateSummary[];
  crateStatusCounts: CrateStatusCounts;
  documents: RepoDocItem[];
  github: GitHubState;
  pagesUrl: string;
  pagesStatus?: GitHubPagesStatus;
  activityHeatmap?: DailyActivityCell[];
  toolInventory?: ToolInventorySummary;
  queuedUpgrades?: QueuedUpgradeItem[];
  providerPool?: ProviderPoolState;
  hostMode?: 'gateway' | 'remote' | 'local' | 'standby';
  remoteHost?: string | null;
  remoteConnected?: boolean;
}
