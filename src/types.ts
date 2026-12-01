export type TabId = 'overview' | 'workflows' | 'archon-ui' | 'github' | 'documents' | 'preview';

export interface ArchonTierConfig {
  provider: string;
  model: string;
}

export interface ArchonTiers {
  large: ArchonTierConfig;
  medium: ArchonTierConfig;
  small: ArchonTierConfig;
}

export interface ArchonState {
  installed: boolean;
  revision: string;
  assistant: string;
  opencodeVersion: string;
  opencodeV2Valid: boolean;
  opencodeModels: string[];
  tiers: ArchonTiers;
  configText: string;
  webReady?: boolean;
  webPort?: number;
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

export interface MemoryHealth {
  ok: boolean;
  checkedAt: string;
  ladybug: {
    ok: boolean;
    dbPath?: string;
    crates?: number;
    docs?: number;
    lessons?: number;
    error?: string;
  };
  codebaseMemory: {
    ok: boolean;
    projects: string[];
    error?: string;
  };
  mcpServers: McpServerStatus[];
}

export interface CrateSummary {
  name: string;
  path: string;
  purpose: string;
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

export interface GitHubState {
  owner: string;
  repo: string;
  authenticated: boolean;
  opencodeKeyPresent: boolean;
  geminiKeyPresent: boolean;
  error?: string;
  commits: GitHubCommit[];
  pulls: GitHubPull[];
  workflowRuns: GitHubWorkflowRun[];
}

export interface WorkspaceState {
  updatedAt: string;
  repoDirExists: boolean;
  upstreamDirExists: boolean;
  repoBranch: string | null;
  repoHeadSha: string | null;
  bootstrap: BootstrapStatus;
  archon: ArchonState;
  crates: CrateSummary[];
  documents: RepoDocItem[];
  github: GitHubState;
  pagesUrl: string;
}
