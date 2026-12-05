import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer as createViteServer } from 'vite';
import type {
  ArchonTiers,
  BootstrapStatus,
  CodebaseRepoStats,
  CrateBuildStatus,
  CrateStatusCounts,
  CrateSummary,
  DailyActivityCell,
  DecisionModelState,
  GitHubCommit,
  GitHubPagesStatus,
  GitHubPull,
  GitHubPushEvent,
  GitHubWorkflowRun,
  McpActivityEvent,
  McpServerActivity,
  McpServerStatus,
  MemoryActivityPayload,
  MemoryCrateNode,
  MemoryDepEdge,
  MemoryDocSummary,
  MemoryGraphPayload,
  MemoryGovernsEdge,
  MemoryHealth,
  MemoryLesson,
  MemoryUpstreamMap,
  ModuleCoverageItem,
  MonitorStatus,
  PendingChangeFile,
  PendingChangesPayload,
  PendingChangeStatus,
  PendingSideBySideRow,
  RepoDocItem,
  RetrievalMetrics,
  ToolInventorySummary,
  WorkspaceState,
} from './src/types';

const execFileAsync = promisify(execFile);

const PORT = 3000;
const ARCHON_WEB_PORT = 3090;
const GITHUB_OWNER = 'adamosophy';
const GITHUB_REPO = 'Excalidraw-rs';

// Keep ALL runtime checkouts, DBs, and mutable configs outside /app/applet
const RUNTIME_DIR = '/root/.factory-runtime';
const REPO_DIR = path.join(RUNTIME_DIR, 'Excalidraw-rs');
const CACHE_DIR = '/root/.factory-cache';
const SEED_DIR = path.resolve(import.meta.dirname, 'scripts/factory');
const UPSTREAM_DIR = path.join(CACHE_DIR, 'excalidraw-upstream');
const ARCHON_CACHE_DIR = path.join(CACHE_DIR, 'archon');
const ARCHON_CURRENT_JSON = path.join(ARCHON_CACHE_DIR, 'current.json');
const ARCHON_CONFIG = path.join(RUNTIME_DIR, 'archon-home/config.yaml');
const OPENCODE_CONFIG = path.join(RUNTIME_DIR, 'opencode-config/opencode.jsonc');
const SEED_ARCHON_CONFIG = path.join(SEED_DIR, 'archon-config.yaml');
const REHYDRATE_SCRIPT = path.join(RUNTIME_DIR, 'rehydrate.sh');
const REHYDRATE_LOG = path.join(CACHE_DIR, 'rehydrate.log');
const ARCHON_WEB_LOG = path.join(CACHE_DIR, 'archon-web.log');
const FACTORY_ENV = path.join(os.homedir(), '.factory-env');
const LADYBUG_HOST = '127.0.0.1';
const LADYBUG_PORT = 3177;
const LADYBUG_BASE_URL = `http://${LADYBUG_HOST}:${LADYBUG_PORT}`;
const LADYBUG_HEALTH_URL = `${LADYBUG_BASE_URL}/health`;
const LADYBUG_ACTIVITY_URL = `${LADYBUG_BASE_URL}/activity`;
const LADYBUG_GRAPH_URL = `${LADYBUG_BASE_URL}/graph`;
const LADYBUG_SYNC_URL = `${LADYBUG_BASE_URL}/sync`;
const LADYBUG_PID_FILE = '/tmp/ladybug-mcp.pid';
const LADYBUG_VENV_PY = path.join(CACHE_DIR, 'ladybug-venv/bin/python');
const LADYBUG_MCP_SCRIPT = path.join(RUNTIME_DIR, 'bin/ladybug_memory_mcp.py');
const LADYBUG_LOG_FILE = path.join(CACHE_DIR, 'ladybug-memory/mcp-sse.log');
const DECISION_HOST = '127.0.0.1';
const DECISION_PORT = 3178;
const DECISION_BASE_URL = `http://${DECISION_HOST}:${DECISION_PORT}`;
const DECISION_HEALTH_URL = `${DECISION_BASE_URL}/health`;
const DECISION_ACTIVITY_URL = `${DECISION_BASE_URL}/activity`;
const DECISION_DECIDE_URL = `${DECISION_BASE_URL}/decide`;
const DECISION_VENV_PY = path.join(CACHE_DIR, 'decision-venv/bin/python');
const DECISION_MCP_SCRIPT = path.join(RUNTIME_DIR, 'bin/decision_mcp.py');
const DECISION_MODEL_DIR = path.join(CACHE_DIR, 'decision-model/julia-1-onnx');
const DECISION_LOG_FILE = path.join(CACHE_DIR, 'decision-model/mcp-sse.log');
const CBM_ACTIVITY_DB = path.join(os.homedir(), '.cache/codebase-memory-mcp/activity.db');
const CBM_REPO_DB = path.join(
  os.homedir(),
  '.cache/codebase-memory-mcp/root-.factory-runtime-Excalidraw-rs.db',
);
const CBM_UPSTREAM_DB = path.join(
  os.homedir(),
  '.cache/codebase-memory-mcp/root-.factory-cache-excalidraw-upstream.db',
);
const ACTIVITY_HISTORY_FILE = path.join(CACHE_DIR, 'activity-history.json');
const PENDING_COMMIT_FILE = path.join(CACHE_DIR, 'pending-commit-message.txt');
const LOCAL_PUSHES_FILE = path.join(CACHE_DIR, 'recent-pushes.json');
const UPGRADED_FLAG_FILE = '/tmp/factory-upgraded.flag';

interface ArchonRuntimePaths {
  tag: string;
  revision: string;
  checkoutDir: string;
  webDist: string;
  updatedAt: string | null;
}

function getArchonRuntimePaths(): ArchonRuntimePaths {
  try {
    if (fs.existsSync(ARCHON_CURRENT_JSON)) {
      const parsed = JSON.parse(fs.readFileSync(ARCHON_CURRENT_JSON, 'utf-8')) as Partial<ArchonRuntimePaths>;
      const checkoutDir = parsed.checkoutDir || (parsed.revision ? path.join(ARCHON_CACHE_DIR, parsed.revision) : '');
      const webDist = parsed.webDist || (checkoutDir ? path.join(checkoutDir, 'packages/web/dist') : '');
      if (checkoutDir && fs.existsSync(checkoutDir)) {
        return {
          tag: parsed.tag || '',
          revision: parsed.revision || path.basename(checkoutDir),
          checkoutDir,
          webDist,
          updatedAt: parsed.updatedAt || null,
        };
      }
    }
  } catch {
    // fallback below
  }

  try {
    const consumerFile = path.join(REPO_DIR, '.factory/consumer.json');
    if (fs.existsSync(consumerFile)) {
      const consumer = JSON.parse(fs.readFileSync(consumerFile, 'utf-8')) as {
        revision?: string;
        source?: string;
      };
      const checkoutDir = consumer.source || (consumer.revision ? path.join(ARCHON_CACHE_DIR, consumer.revision) : '');
      if (checkoutDir && fs.existsSync(checkoutDir)) {
        return {
          tag: '',
          revision: consumer.revision || path.basename(checkoutDir),
          checkoutDir,
          webDist: path.join(checkoutDir, 'packages/web/dist'),
          updatedAt: null,
        };
      }
    }
  } catch {
    // fallback below
  }

  try {
    if (fs.existsSync(ARCHON_CACHE_DIR)) {
      const dirs = fs
        .readdirSync(ARCHON_CACHE_DIR, { withFileTypes: true })
        .filter((d) => d.isDirectory() && d.name !== 'current')
        .map((d) => {
          const full = path.join(ARCHON_CACHE_DIR, d.name);
          return { name: d.name, full, mtime: fs.statSync(full).mtimeMs };
        })
        .sort((a, b) => b.mtime - a.mtime);
      for (const d of dirs) {
        if (fs.existsSync(path.join(d.full, 'packages/web/dist/index.html'))) {
          return {
            tag: '',
            revision: d.name,
            checkoutDir: d.full,
            webDist: path.join(d.full, 'packages/web/dist'),
            updatedAt: null,
          };
        }
      }
    }
  } catch {
    // fallback empty
  }

  return {
    tag: '',
    revision: '',
    checkoutDir: '',
    webDist: '',
    updatedAt: null,
  };
}

const BASE_WORKSPACE_CRATES: Array<
  Omit<CrateSummary, 'status'> & { layer: string; browserFree: boolean }
> = [
  {
    name: 'excalidraw-math',
    path: 'crates/excalidraw-math',
    layer: 'pure',
    browserFree: true,
    purpose: 'Phantom-typed 2D geometry, bounding boxes, coordinate spaces (pure Rust)',
  },
  {
    name: 'excalidraw-model',
    path: 'crates/excalidraw-model',
    layer: 'pure',
    browserFree: true,
    purpose: 'Scene elements, typed IDs, undo/redo snapshots, .excalidraw schema (pure Rust)',
  },
  {
    name: 'excalidraw-rough',
    path: 'crates/excalidraw-rough',
    layer: 'pure',
    browserFree: true,
    purpose: 'Deterministic RoughJS-parity procedural geometry seeded by Element.seed',
  },
  {
    name: 'excalidraw-engine',
    path: 'crates/excalidraw-engine',
    layer: 'core',
    browserFree: true,
    purpose: 'Tool state machine, pointer interaction, spatial hit-testing, bindings',
  },
  {
    name: 'excalidraw-sync',
    path: 'crates/excalidraw-sync',
    layer: 'collab',
    browserFree: false,
    purpose: 'Loro CRDT + Willow25 delta sync, peer presence, wasm32/relay adapters',
  },
  {
    name: 'excalidraw-memory',
    path: 'crates/excalidraw-memory',
    layer: 'collab',
    browserFree: false,
    purpose: 'LadybugDB collaborative operational memory, contextual proposals, latecomer orientation',
  },
  {
    name: 'excalidraw-pinner',
    path: 'crates/excalidraw-pinner',
    layer: 'native',
    browserFree: true,
    purpose: 'Native iroh-willow pinner daemon with embedded LadybugDB (lbug)',
  },
  {
    name: 'excalidraw-render',
    path: 'crates/excalidraw-render',
    layer: 'web',
    browserFree: false,
    purpose: 'Browser Canvas2D stroke/fill renderer over web-sys',
  },
  {
    name: 'excalidraw-io',
    path: 'crates/excalidraw-io',
    layer: 'web',
    browserFree: false,
    purpose: 'JSON, SVG, PNG export and IndexedDB/OPFS browser persistence',
  },
  {
    name: 'excalidraw-app',
    path: 'crates/excalidraw-app',
    layer: 'web',
    browserFree: false,
    purpose: 'Static Leptos CSR WASM application shell, inspector, and keyboard shortcuts',
  },
];

const BASE_CRATE_DEPS: MemoryDepEdge[] = [
  { from: 'excalidraw-model', to: 'excalidraw-math' },
  { from: 'excalidraw-rough', to: 'excalidraw-math' },
  { from: 'excalidraw-rough', to: 'excalidraw-model' },
  { from: 'excalidraw-engine', to: 'excalidraw-math' },
  { from: 'excalidraw-engine', to: 'excalidraw-model' },
  { from: 'excalidraw-sync', to: 'excalidraw-model' },
  { from: 'excalidraw-memory', to: 'excalidraw-model' },
  { from: 'excalidraw-memory', to: 'excalidraw-sync' },
  { from: 'excalidraw-pinner', to: 'excalidraw-sync' },
  { from: 'excalidraw-pinner', to: 'excalidraw-memory' },
  { from: 'excalidraw-render', to: 'excalidraw-math' },
  { from: 'excalidraw-render', to: 'excalidraw-model' },
  { from: 'excalidraw-render', to: 'excalidraw-rough' },
  { from: 'excalidraw-io', to: 'excalidraw-model' },
  { from: 'excalidraw-app', to: 'excalidraw-engine' },
  { from: 'excalidraw-app', to: 'excalidraw-render' },
  { from: 'excalidraw-app', to: 'excalidraw-io' },
  { from: 'excalidraw-app', to: 'excalidraw-sync' },
  { from: 'excalidraw-app', to: 'excalidraw-memory' },
];

const BASE_UPSTREAM_MAPPINGS: MemoryUpstreamMap[] = [
  {
    crate: 'excalidraw-math',
    upstream: 'packages/math',
    summary: '2D vector, segment, ellipse, and bounding-box geometry',
  },
  {
    crate: 'excalidraw-model',
    upstream: 'packages/element',
    summary: 'Scene element schemas, groups, frames, and scene mutations',
  },
  {
    crate: 'excalidraw-rough',
    upstream: 'packages/excalidraw/renderer/renderElement.ts',
    summary: 'Deterministic RoughJS generator caching and stroke paths',
  },
  {
    crate: 'excalidraw-engine',
    upstream: 'packages/excalidraw/components/App.tsx',
    summary: 'Pointer tool state machines, selection, and arrow binding',
  },
  {
    crate: 'excalidraw-render',
    upstream: 'packages/excalidraw/renderer',
    summary: 'Interactive Canvas2D static and interactive canvas rendering',
  },
  {
    crate: 'excalidraw-io',
    upstream: 'packages/excalidraw/data',
    summary: 'Scene JSON, PNG, and SVG serialization and export',
  },
];

const BASE_SEED_LESSONS: Array<Omit<MemoryLesson, 'createdAt'>> = [
  {
    id: 'opencode-v2-required',
    category: 'tooling',
    summary:
      'Auto-upgrade to the latest OpenCode v2.x+ release (anomalyco/opencode tarball with SHA256 verification) and reject v1.x installers.',
    status: 'verified',
  },
  {
    id: 'opencode-v2-mcp-streamable-http',
    category: 'mcp',
    summary:
      'OpenCode v2.x+ uses mcp.servers.<name> with disabled:false and Streamable HTTP POST on /mcp; expose both /mcp and /sse.',
    status: 'verified',
  },
  {
    id: 'codebase-memory-portable-glibc',
    category: 'mcp',
    summary:
      'Install codebase-memory-mcp-linux-amd64-portable.tar.gz because this Debian host uses glibc 2.36.',
    status: 'verified',
  },
  {
    id: 'ladybug-fts-before-write',
    category: 'ladybugdb',
    summary:
      'Run INSTALL fts; LOAD fts; on every connection before writing to any table carrying an FTS index.',
    status: 'verified',
  },
  {
    id: 'archon-default-assistant-key',
    category: 'archon',
    summary:
      'Use defaultAssistant: opencode and verified opencode/* or opencode-go/* tier models in Archon config.yaml.',
    status: 'verified',
  },
  {
    id: 'no-pkill-f-in-container',
    category: 'runtime',
    summary:
      'Never invoke pkill -f inside the workspace container; manage daemons exclusively via explicit PIDs or ports.',
    status: 'verified',
  },
];

function syncFactorySeedFiles(): void {
  try {
    // Ensure legacy workspace-local runtime folder is gone so AI Studio snapshots never conflict
    const legacyRuntime = path.resolve(import.meta.dirname, '.factory-runtime');
    if (fs.existsSync(legacyRuntime)) {
      fs.rmSync(legacyRuntime, { recursive: true, force: true });
    }
    if (!fs.existsSync(SEED_DIR)) return;

    fs.mkdirSync(RUNTIME_DIR, { recursive: true });
    fs.mkdirSync(path.join(RUNTIME_DIR, 'bin'), { recursive: true });
    fs.mkdirSync(path.join(RUNTIME_DIR, 'opencode-config'), { recursive: true });
    fs.mkdirSync(path.join(RUNTIME_DIR, 'archon-home'), { recursive: true });

    const copies: Array<[string, string, number?, boolean?]> = [
      ['rehydrate.sh', REHYDRATE_SCRIPT, 0o755, true],
      ['ladybug_memory_mcp.py', LADYBUG_MCP_SCRIPT, 0o755, true],
      ['sync_ladybug_memory.py', path.join(RUNTIME_DIR, 'bin/sync_ladybug_memory.py'), 0o755, true],
      ['decision_mcp.py', DECISION_MCP_SCRIPT, 0o755, true],
      ['record_tool_inventory.py', path.join(RUNTIME_DIR, 'bin/record_tool_inventory.py'), 0o755, true],
      ['opencode.jsonc', OPENCODE_CONFIG, undefined, !fs.existsSync(OPENCODE_CONFIG)],
      ['archon-config.yaml', ARCHON_CONFIG, undefined, !fs.existsSync(ARCHON_CONFIG)],
    ];
    for (const [srcName, destPath, mode, shouldCopy] of copies) {
      if (!shouldCopy) continue;
      const srcPath = path.join(SEED_DIR, srcName);
      if (fs.existsSync(srcPath)) {
        fs.copyFileSync(srcPath, destPath);
        if (mode) fs.chmodSync(destPath, mode);
      }
    }
    const canonicalSession = path.resolve(import.meta.dirname, 'docs/session.md');
    if (fs.existsSync(path.join(REPO_DIR, '.git')) && fs.existsSync(canonicalSession)) {
      fs.mkdirSync(path.join(REPO_DIR, 'docs'), { recursive: true });
      fs.copyFileSync(canonicalSession, path.join(REPO_DIR, 'docs/session.md'));
    }
  } catch (err) {
    console.error('Failed to sync factory seed files:', err);
  }
}

function loadFactoryEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  try {
    if (fs.existsSync(FACTORY_ENV)) {
      const content = fs.readFileSync(FACTORY_ENV, 'utf-8');
      for (const line of content.split('\n')) {
        const match = line.match(/^\s*export\s+([A-Za-z0-9_]+)=(.+)\s*$/);
        if (!match) continue;
        const key = match[1];
        let val = match[2].trim();
        if (
          (val.startsWith("'") && val.endsWith("'")) ||
          (val.startsWith('"') && val.endsWith('"'))
        ) {
          val = val.slice(1, -1);
        }
        if (val === '$GITHUB_PAT' && env.GITHUB_PAT) {
          val = env.GITHUB_PAT;
        }
        env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable env file
  }
  if (!env.GH_TOKEN && env.GITHUB_PAT) env.GH_TOKEN = env.GITHUB_PAT;
  if (!env.GITHUB_TOKEN && env.GITHUB_PAT) env.GITHUB_TOKEN = env.GITHUB_PAT;
  return env;
}

let ladybugProc: ChildProcess | null = null;
let ladybugStarting: Promise<void> | null = null;
let decisionProc: ChildProcess | null = null;
let decisionStarting: Promise<void> | null = null;
let archonWebProc: ChildProcess | null = null;
let archonWebStarting: Promise<void> | null = null;
let cbmKeepaliveProc: ChildProcess | null = null;
let shuttingDown = false;

let lastUpstreamCheckAt: string | null = null;
let lastMemorySyncAt: string | null = null;
let monitorHealingAction: string | null = null;
let lastAutoRehydrateAt = 0;

function cleanOrphanedCbmStageFiles(): void {
  try {
    const cbmDir = path.dirname(CBM_ACTIVITY_DB);
    if (!fs.existsSync(cbmDir)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(cbmDir)) {
      if (!entry.includes('.stage.')) continue;
      const full = path.join(cbmDir, entry);
      try {
        const st = fs.statSync(full);
        if (st.size === 0 && now - st.mtimeMs > 15_000) {
          fs.unlinkSync(full);
        }
      } catch {
        // ignore race
      }
    }
  } catch {
    // ignore non-fatal cleanup error
  }
}

function ensureCodebaseMemoryKeepalive(): void {
  if (shuttingDown) return;
  if (cbmKeepaliveProc && !cbmKeepaliveProc.killed && cbmKeepaliveProc.exitCode === null) return;
  if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp')) return;

  try {
    const child = spawn('/usr/local/bin/codebase-memory-mcp', [], {
      cwd: RUNTIME_DIR,
      env: loadFactoryEnv(),
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    cbmKeepaliveProc = child;
    child.on('exit', () => {
      if (cbmKeepaliveProc === child) cbmKeepaliveProc = null;
      if (!shuttingDown) {
        setTimeout(() => {
          ensureCodebaseMemoryKeepalive();
        }, 4000);
      }
    });
  } catch {
    // non-fatal; retry on monitor tick
  }
}

async function triggerLadybugSync(): Promise<{ ok: boolean; statusCode: number; stats?: Record<string, unknown> }> {
  try {
    const res = await fetch(LADYBUG_SYNC_URL, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return { ok: false, statusCode: res.status };
    const stats = (await res.json()) as Record<string, unknown>;
    lastMemorySyncAt = new Date().toISOString();
    return { ok: true, statusCode: res.status, stats };
  } catch {
    return { ok: false, statusCode: 0 };
  }
}

async function isLadybugHealthy(): Promise<boolean> {
  try {
    const res = await fetch(LADYBUG_HEALTH_URL, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureLadybugMemoryServer(): Promise<void> {
  if (shuttingDown) return;
  if (ladybugProc && !ladybugProc.killed && ladybugProc.exitCode === null) return;
  if (ladybugStarting) return ladybugStarting;

  ladybugStarting = (async () => {
    syncFactorySeedFiles();
    if (await isLadybugHealthy()) {
      const syncCheck = await triggerLadybugSync();
      // If a legacy LadybugDB daemon without /sync is running, upgrade only its recorded PID cleanly.
      if (!syncCheck.ok && syncCheck.statusCode === 404 && fs.existsSync(LADYBUG_PID_FILE)) {
        try {
          const oldPid = Number(fs.readFileSync(LADYBUG_PID_FILE, 'utf-8').trim());
          if (Number.isInteger(oldPid) && oldPid > 1 && oldPid !== process.pid) {
            process.kill(oldPid, 'SIGTERM');
            await new Promise((r) => setTimeout(r, 800));
          }
        } catch {
          return;
        }
      } else {
        return;
      }
    }
    if (!fs.existsSync(LADYBUG_VENV_PY) || !fs.existsSync(LADYBUG_MCP_SCRIPT)) return;

    fs.mkdirSync(path.dirname(LADYBUG_LOG_FILE), { recursive: true });
    const logFd = fs.openSync(LADYBUG_LOG_FILE, 'a');
    const child = spawn(
      LADYBUG_VENV_PY,
      [
        LADYBUG_MCP_SCRIPT,
        '--transport',
        'sse',
        '--host',
        LADYBUG_HOST,
        '--port',
        String(LADYBUG_PORT),
      ],
      {
        cwd: RUNTIME_DIR,
        env: loadFactoryEnv(),
        stdio: ['ignore', logFd, logFd],
      },
    );
    fs.closeSync(logFd);
    ladybugProc = child;

    child.on('exit', (code) => {
      if (ladybugProc === child) ladybugProc = null;
      if (!shuttingDown && code !== 0) {
        setTimeout(() => {
          void ensureLadybugMemoryServer();
        }, 3000);
      }
    });

    for (let i = 0; i < 60; i += 1) {
      if (child.exitCode !== null) break;
      if (await isLadybugHealthy()) {
        if (!rehydratePromise && fs.existsSync('/usr/local/bin/opencode')) {
          void execFileAsync('/usr/local/bin/opencode', ['service', 'restart'], {
            env: loadFactoryEnv(),
            timeout: 8000,
          }).catch(() => undefined);
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  })().finally(() => {
    ladybugStarting = null;
  });

  return ladybugStarting;
}

async function isDecisionHealthy(): Promise<boolean> {
  try {
    const res = await fetch(DECISION_HEALTH_URL, { signal: AbortSignal.timeout(1200) });
    return res.ok;
  } catch {
    return false;
  }
}

async function fetchDecisionHealth(): Promise<DecisionModelState> {
  const filesPresent =
    fs.existsSync(path.join(DECISION_MODEL_DIR, 'model.onnx')) &&
    fs.existsSync(path.join(DECISION_MODEL_DIR, 'model.onnx.data')) &&
    fs.existsSync(path.join(DECISION_MODEL_DIR, 'tokenizer.json'));
  const fallback: DecisionModelState = {
    ok: false,
    ready: false,
    filesPresent,
    model: 'local/julia-1-onnx',
    upstream: 'SupersonicLabs/Julia-1-ONNX',
    params: '144.3M',
    license: 'Apache-2.0',
    backend: 'onnxruntime-cpu',
    error: filesPresent ? 'Starting decision server' : 'Downloading Julia-1-ONNX weights',
  };
  try {
    const res = await fetch(DECISION_HEALTH_URL, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return { ...fallback, error: `HTTP ${res.status}` };
    return (await res.json()) as DecisionModelState;
  } catch {
    return fallback;
  }
}

async function ensureDecisionServer(): Promise<void> {
  if (shuttingDown) return;
  if (decisionProc && !decisionProc.killed && decisionProc.exitCode === null) return;
  if (decisionStarting) return decisionStarting;

  decisionStarting = (async () => {
    syncFactorySeedFiles();
    if (await isDecisionHealthy()) return;
    if (!fs.existsSync(DECISION_VENV_PY) || !fs.existsSync(DECISION_MCP_SCRIPT)) return;

    fs.mkdirSync(path.dirname(DECISION_LOG_FILE), { recursive: true });
    const logFd = fs.openSync(DECISION_LOG_FILE, 'a');
    const child = spawn(
      DECISION_VENV_PY,
      [
        DECISION_MCP_SCRIPT,
        '--transport',
        'sse',
        '--host',
        DECISION_HOST,
        '--port',
        String(DECISION_PORT),
      ],
      {
        cwd: RUNTIME_DIR,
        env: loadFactoryEnv(),
        stdio: ['ignore', logFd, logFd],
      },
    );
    fs.closeSync(logFd);
    decisionProc = child;

    child.on('exit', (code) => {
      if (decisionProc === child) decisionProc = null;
      if (!shuttingDown && code !== 0) {
        setTimeout(() => {
          void ensureDecisionServer();
        }, 3000);
      }
    });

    for (let i = 0; i < 80; i += 1) {
      if (child.exitCode !== null) break;
      if (await isDecisionHealthy()) {
        if (!rehydratePromise && fs.existsSync('/usr/local/bin/opencode')) {
          void execFileAsync('/usr/local/bin/opencode', ['service', 'restart'], {
            env: loadFactoryEnv(),
            timeout: 8000,
          }).catch(() => undefined);
        }
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  })().finally(() => {
    decisionStarting = null;
  });

  return decisionStarting;
}

async function isArchonWebHealthy(): Promise<boolean> {
  try {
    const res = await fetch(`http://127.0.0.1:${ARCHON_WEB_PORT}/api/health`, {
      signal: AbortSignal.timeout(1000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

let archonCodebaseRegistered = false;

async function ensureArchonCodebaseRegistered(): Promise<void> {
  if (archonCodebaseRegistered) return;
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) return;
  try {
    const listRes = await fetch(`http://127.0.0.1:${ARCHON_WEB_PORT}/api/codebases`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!listRes.ok) return;
    const items = (await listRes.json()) as Array<{ path?: string; name?: string }>;
    const already = items.some(
      (c) => c.path === REPO_DIR || (c.name && c.name.toLowerCase().includes('excalidraw-rs')),
    );
    if (already) {
      archonCodebaseRegistered = true;
      return;
    }
    const addRes = await fetch(`http://127.0.0.1:${ARCHON_WEB_PORT}/api/codebases`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: REPO_DIR }),
      signal: AbortSignal.timeout(4000),
    });
    if (addRes.ok) {
      archonCodebaseRegistered = true;
    }
  } catch {
    // Ignore transient startup error
  }
}

async function ensureArchonWebServer(): Promise<void> {
  if (shuttingDown) return;
  if (archonWebProc && !archonWebProc.killed && archonWebProc.exitCode === null) {
    void ensureArchonCodebaseRegistered();
    return;
  }
  if (archonWebStarting) return archonWebStarting;

  archonWebStarting = (async () => {
    if (await isArchonWebHealthy()) {
      await ensureArchonCodebaseRegistered();
      return;
    }
    const archonPaths = getArchonRuntimePaths();
    if (
      !fs.existsSync('/usr/local/bin/bun') ||
      !archonPaths.checkoutDir ||
      !fs.existsSync(path.join(archonPaths.checkoutDir, 'packages/cli/src/cli.ts')) ||
      !fs.existsSync(path.join(archonPaths.webDist, 'index.html'))
    ) {
      return;
    }

    fs.mkdirSync(path.dirname(ARCHON_WEB_LOG), { recursive: true });
    const logFd = fs.openSync(ARCHON_WEB_LOG, 'a');
    const env = loadFactoryEnv();
    env.PORT = String(ARCHON_WEB_PORT);
    env.ARCHON_HOME = path.join(RUNTIME_DIR, 'archon-home');
    const child = spawn(
      '/usr/local/bin/bun',
      [
        path.join(archonPaths.checkoutDir, 'packages/cli/src/cli.ts'),
        'serve',
        '--port',
        String(ARCHON_WEB_PORT),
      ],
      {
        cwd: fs.existsSync(path.join(REPO_DIR, '.git')) ? REPO_DIR : archonPaths.checkoutDir,
        env,
        stdio: ['ignore', logFd, logFd],
      },
    );
    fs.closeSync(logFd);
    archonWebProc = child;

    child.on('exit', (code) => {
      if (archonWebProc === child) archonWebProc = null;
      if (!shuttingDown && code !== 0) {
        setTimeout(() => {
          void ensureArchonWebServer();
        }, 4000);
      }
    });

    for (let i = 0; i < 20; i += 1) {
      if (await isArchonWebHealthy()) {
        await ensureArchonCodebaseRegistered();
        return;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
  })().finally(() => {
    archonWebStarting = null;
  });

  return archonWebStarting;
}

let rehydratePromise: Promise<void> | null = null;
let rehydrateStatus: BootstrapStatus['status'] = 'idle';
let rehydratePhase = 'Idle';
let rehydrateError = '';

function resolveBin(candidates: string[]): string | null {
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function getOpenCodeInfo(): Promise<{ version: string; updatedAt: string | null }> {
  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) return { version: '', updatedAt: null };
  let updatedAt: string | null = null;
  try {
    const resolved = fs.realpathSync(bin);
    updatedAt = fs.statSync(resolved).mtime.toISOString();
  } catch {
    updatedAt = null;
  }
  try {
    const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3000 });
    return { version: stdout.trim(), updatedAt };
  } catch {
    return { version: '', updatedAt };
  }
}

async function getOpenCodeVersion(): Promise<string> {
  return (await getOpenCodeInfo()).version;
}

async function isCodebaseMemoryReady(): Promise<boolean> {
  if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp')) return false;
  try {
    await execFileAsync('/usr/local/bin/codebase-memory-mcp', ['--version'], {
      timeout: 3000,
    });
    return true;
  } catch {
    return false;
  }
}

async function needsRuntimeHydration(): Promise<boolean> {
  const [ocVersion, hasCbm] = await Promise.all([
    getOpenCodeVersion(),
    isCodebaseMemoryReady(),
  ]);
  const hasOpenCodeV2 = /(?:^|\s)v?2\./.test(ocVersion);
  const hasGh = Boolean(resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']));
  const archonPaths = getArchonRuntimePaths();
  const hasSession =
    fs.existsSync(path.join(REPO_DIR, 'docs/session.md')) ||
    fs.existsSync(path.join(import.meta.dirname, 'docs/session.md'));

  const hasMission =
    fs.existsSync(path.join(import.meta.dirname, 'MISSION.md')) ||
    fs.existsSync(path.join(REPO_DIR, 'MISSION.md'));

  return (
    !hasOpenCodeV2 ||
    !hasCbm ||
    !fs.existsSync('/root/.archon') ||
    !fs.existsSync('/root/.config/opencode') ||
    !fs.existsSync(path.join(REPO_DIR, '.git')) ||
    !fs.existsSync(path.join(REPO_DIR, '.factory/consumer.json')) ||
    !hasMission ||
    !hasSession ||
    !fs.existsSync(FACTORY_ENV) ||
    !fs.existsSync(LADYBUG_VENV_PY) ||
    !fs.existsSync(DECISION_VENV_PY) ||
    !fs.existsSync(path.join(DECISION_MODEL_DIR, 'model.onnx.data')) ||
    !hasGh ||
    !archonPaths.checkoutDir ||
    !fs.existsSync(archonPaths.checkoutDir) ||
    !fs.existsSync(path.join(archonPaths.webDist, 'index.html')) ||
    !fs.existsSync(UPSTREAM_DIR)
  );
}

async function restartSupervisedDaemonsAfterUpgrade(): Promise<void> {
  if (!fs.existsSync(UPGRADED_FLAG_FILE)) return;
  let upgraded = '';
  try {
    upgraded = fs.readFileSync(UPGRADED_FLAG_FILE, 'utf-8').trim();
    fs.unlinkSync(UPGRADED_FLAG_FILE);
  } catch {
    return;
  }
  if (!upgraded) return;
  console.log(`Factory upgraded components (${upgraded}); recycling daemons cleanly...`);

  const killChild = (proc: ChildProcess | null): void => {
    if (proc && proc.exitCode === null) {
      try {
        proc.kill('SIGTERM');
      } catch {
        // ignore
      }
    }
  };

  if (/\b(ladybug|mcp-sdk)\b/.test(upgraded)) {
    killChild(ladybugProc);
    ladybugProc = null;
    if (fs.existsSync(LADYBUG_PID_FILE)) {
      try {
        const oldPid = Number(fs.readFileSync(LADYBUG_PID_FILE, 'utf-8').trim());
        if (Number.isInteger(oldPid) && oldPid > 1 && oldPid !== process.pid) {
          process.kill(oldPid, 'SIGTERM');
        }
      } catch {
        // ignore
      }
    }
  }

  if (/\b(decision-venv|julia-1-onnx|mcp-sdk)\b/.test(upgraded)) {
    killChild(decisionProc);
    decisionProc = null;
  }

  if (/\barchon\b/.test(upgraded)) {
    killChild(archonWebProc);
    archonWebProc = null;
    archonCodebaseRegistered = false;
  }

  cachedModels = null;
  cachedMcp = null;
  cachedCbm = null;
  cachedCbmRepoStats = null;
  await new Promise((r) => setTimeout(r, 900));

  await Promise.all([
    ensureLadybugMemoryServer(),
    ensureDecisionServer(),
    ensureArchonWebServer(),
  ]);

  if (fs.existsSync('/usr/local/bin/opencode')) {
    await execFileAsync('/usr/local/bin/opencode', ['service', 'restart'], {
      env: loadFactoryEnv(),
      timeout: 8000,
    }).catch(() => undefined);
  }
}

function triggerRehydrate(force = false, upgrade = false): Promise<void> {
  if (rehydratePromise) return rehydratePromise;
  syncFactorySeedFiles();

  rehydratePromise = (async () => {
    const shouldRun = force || upgrade || (await needsRuntimeHydration());
    if (!shouldRun || !fs.existsSync(REHYDRATE_SCRIPT)) {
      rehydrateStatus = 'ready';
      rehydratePhase = 'Runtime ready';
      return;
    }

    rehydrateStatus = 'running';
    rehydratePhase = upgrade
      ? 'Checking upstream releases & upgrading unpinned tools'
      : 'Restoring binaries, repos & MCP indexes';
    rehydrateError = '';
    fs.mkdirSync(path.dirname(REHYDRATE_LOG), { recursive: true });

    const args = upgrade ? [REHYDRATE_SCRIPT, '--upgrade'] : [REHYDRATE_SCRIPT];
    await new Promise<void>((resolve, reject) => {
      const logFd = fs.openSync(REHYDRATE_LOG, 'w');
      const child = spawn('bash', args, {
        cwd: '/app/applet',
        env: loadFactoryEnv(),
        stdio: ['ignore', logFd, logFd],
      });
      fs.closeSync(logFd);
      const timer = setTimeout(() => {
        child.kill('SIGTERM');
        reject(new Error('Rehydration timed out after 10 minutes'));
      }, 600000);

      child.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`rehydrate.sh exited with code ${code ?? 'unknown'}`));
      });
    });

    await restartSupervisedDaemonsAfterUpgrade();
    rehydrateStatus = 'ready';
    rehydratePhase = 'Runtime ready';
  })()
    .catch((err) => {
      rehydrateStatus = 'error';
      rehydratePhase = 'Bootstrap warning';
      rehydrateError = err instanceof Error ? err.message : 'Rehydration failed';
      console.error('Factory rehydration warning:', err);
    })
    .finally(() => {
      rehydratePromise = null;
      cachedModels = null;
      void ensureLadybugMemoryServer();
      void ensureDecisionServer();
      void ensureArchonWebServer();
      void broadcastLiveSnapshot();
    });

  return rehydratePromise;
}

function readLogTail(filePath: string, maxLines = 40): string[] {
  try {
    if (!fs.existsSync(filePath)) return [];
    const lines = fs.readFileSync(filePath, 'utf-8').split('\n').filter(Boolean);
    return lines.slice(-maxLines);
  } catch {
    return [];
  }
}

function parseArchonConfig(configText: string): { assistant: string; tiers: ArchonTiers } {
  const extractModel = (section: string, fallback: string) => {
    const blockRe = new RegExp(`^\\s*${section}:\\s*\\n((?:\\s{4,}.*\\n?)*)`, 'm');
    const block = configText.match(blockRe)?.[1] ?? '';
    const provider = block.match(/^\s*provider:\s*([^\s#]+)/m)?.[1] ?? 'opencode';
    const model = block.match(/^\s*model:\s*([^\s#]+)/m)?.[1] ?? fallback;
    return { provider, model };
  };
  const assistant = configText.match(/^defaultAssistant:\s*([^\s#]+)/m)?.[1] ?? 'opencode';
  return {
    assistant,
    tiers: {
      large: extractModel('large', 'opencode/big-pickle'),
      medium: extractModel('medium', 'opencode/deepseek-v4.1-flash-free'),
      small: extractModel('small', 'opencode/nemotron-3.5-lightning-free'),
    },
  };
}

function updateArchonTierInText(
  configText: string,
  tier: 'large' | 'medium' | 'small',
  model: string,
): string {
  const parsed = parseArchonConfig(configText);
  const provider = model.includes('/') ? model.split('/')[0] : 'opencode';
  const nextTiers: ArchonTiers = {
    ...parsed.tiers,
    [tier]: { provider, model },
  };
  const primaryModel = tier === 'large' ? model : nextTiers.large.model;
  return [
    `defaultAssistant: ${parsed.assistant || 'opencode'}`,
    '',
    'assistants:',
    '  opencode:',
    `    model: ${primaryModel}`,
    '',
    'tiers:',
    '  large:',
    `    provider: ${nextTiers.large.provider}`,
    `    model: ${nextTiers.large.model}`,
    '  medium:',
    `    provider: ${nextTiers.medium.provider}`,
    `    model: ${nextTiers.medium.model}`,
    '  small:',
    `    provider: ${nextTiers.small.provider}`,
    `    model: ${nextTiers.small.model}`,
    '',
  ].join('\n');
}

function syncOpenCodeWhitelist(freeModels: string[]): void {
  if (freeModels.length === 0) return;
  try {
    const configObj = {
      $schema: 'https://opencode.ai/config.json',
      enabled_providers: ['opencode'],
      provider: {
        opencode: {
          whitelist: freeModels,
        },
      },
      mcp: {
        servers: {
          'ladybug-memory': {
            type: 'remote',
            url: `http://${LADYBUG_HOST}:${LADYBUG_PORT}/mcp`,
            disabled: false,
          },
          'codebase-memory': {
            type: 'local',
            command: ['/usr/local/bin/codebase-memory-mcp'],
            disabled: false,
          },
          'decision-model': {
            type: 'remote',
            url: `http://${DECISION_HOST}:${DECISION_PORT}/mcp`,
            disabled: false,
          },
        },
      },
    };
    const serialized = `${JSON.stringify(configObj, null, 2)}\n`;
    fs.mkdirSync(path.dirname(OPENCODE_CONFIG), { recursive: true });
    const prev = fs.existsSync(OPENCODE_CONFIG) ? fs.readFileSync(OPENCODE_CONFIG, 'utf-8') : '';
    if (prev !== serialized) {
      fs.writeFileSync(OPENCODE_CONFIG, serialized, 'utf-8');
    }
  } catch (err) {
    console.error('Failed to sync opencode.jsonc whitelist:', err);
  }
}

let cachedModels: { fetchedAt: number; models: string[] } | null = null;
let cachedFreeRegistry: { fetchedAt: number; freeIds: Set<string> } | null = null;

async function fetchLiveFreeModelRegistry(force = false): Promise<Set<string>> {
  if (!force && cachedFreeRegistry && Date.now() - cachedFreeRegistry.fetchedAt < 300_000) {
    return cachedFreeRegistry.freeIds;
  }
  try {
    const res = await fetch('https://models.dev/api.json', {
      headers: { 'User-Agent': 'Excalidraw-rs-MissionControl/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      opencode?: {
        models?: Record<
          string,
          { cost?: { input?: number; output?: number } }
        >;
      };
    };
    const freeIds = new Set<string>();
    const opencodeModels = data.opencode?.models ?? {};
    for (const [id, meta] of Object.entries(opencodeModels)) {
      if (meta?.cost?.input === 0 && meta?.cost?.output === 0) {
        freeIds.add(`opencode/${id}`);
      }
    }
    if (freeIds.size > 0) {
      cachedFreeRegistry = { fetchedAt: Date.now(), freeIds };
    }
    return freeIds;
  } catch {
    return cachedFreeRegistry?.freeIds ?? new Set<string>();
  }
}

async function readOpenCodeFreeModels(force = false): Promise<string[]> {
  if (!force && cachedModels && Date.now() - cachedModels.fetchedAt < 60_000) {
    return cachedModels.models;
  }
  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) return [];

  // Probe live unfiltered OpenCode catalog using an isolated empty XDG_CONFIG_HOME
  // so newly added upstream free models are detected while runtime opencode.jsonc stays locked.
  const probeDir = '/tmp/oc-live-probe';
  fs.mkdirSync(path.join(probeDir, 'opencode'), { recursive: true });
  const env = { ...loadFactoryEnv(), XDG_CONFIG_HOME: probeDir };

  try {
    const [{ stdout }, freeRegistry] = await Promise.all([
      execFileAsync(bin, ['models', '--standalone'], { env, timeout: 10000 }),
      fetchLiveFreeModelRegistry(force),
    ]);

    const liveCatalog = stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('opencode/'));

    // Strictly restrict to live-verified Free models only:
    // Must appear in live `opencode models` AND have cost 0/0 in live models.dev registry
    // (or carry `-free` suffix only if models.dev is temporarily unreachable).
    const freeModels = liveCatalog.filter((id) =>
      freeRegistry.size > 0 ? freeRegistry.has(id) : id.endsWith('-free') || id === 'opencode/big-pickle',
    );

    cachedModels = { fetchedAt: Date.now(), models: freeModels };
    syncOpenCodeWhitelist(freeModels);
    return freeModels;
  } catch {
    return cachedModels?.models ?? [];
  }
}

function readFileSafe(filePath: string, maxChars = 60000): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    const text = fs.readFileSync(filePath, 'utf-8');
    return text.length > maxChars ? text.slice(0, maxChars) + '\n\n...(truncated)' : text;
  } catch {
    return '';
  }
}

function extractTitle(filePath: string, fallback: string): string {
  try {
    const text = fs.readFileSync(filePath, 'utf-8');
    for (const line of text.split('\n')) {
      const s = line.trim();
      if (s.startsWith('#')) return s.replace(/^#+\s*/, '').trim() || fallback;
    }
  } catch {
    // ignore
  }
  return fallback;
}

function resolveDocFile(relPath: string): string | null {
  const roots = [path.resolve(import.meta.dirname), path.resolve(REPO_DIR)];
  for (const base of roots) {
    const target = path.resolve(base, relPath);
    if (
      (target === base || target.startsWith(base + path.sep)) &&
      fs.existsSync(target) &&
      fs.statSync(target).isFile()
    ) {
      return target;
    }
  }
  return null;
}

function listRepoDocuments(): RepoDocItem[] {
  const items: RepoDocItem[] = [];
  const seen = new Set<string>();
  const pushIfExists = (relPath: string, kind: string, displayPath = relPath) => {
    if (seen.has(displayPath)) return;
    const full = resolveDocFile(relPath);
    if (full) {
      seen.add(displayPath);
      items.push({
        path: displayPath,
        title: extractTitle(full, path.basename(displayPath)),
        kind,
      });
    }
  };

  pushIfExists('docs/guide/user-guide.md', 'guide');
  pushIfExists('docs/tool-inventory.md', 'inventory');
  pushIfExists('docs/session.md', 'session');
  pushIfExists('MISSION.md', 'spec');
  pushIfExists('PRD.md', 'spec');
  pushIfExists('engineering.md', 'spec');
  pushIfExists('UPSTREAM.md', 'spec');
  pushIfExists('FACTORY.md', 'governance');
  pushIfExists('FACTORY_RULES.md', 'governance');
  pushIfExists('AGENTS.md', 'governance');
  pushIfExists('README.md', 'readme');
  pushIfExists('harness/END-TO-END.md', 'harness');
  pushIfExists('factory/MIGRATION.md', 'governance');
  pushIfExists('factory/RUNTIME_HOST.md', 'governance');
  pushIfExists('factory/WORKFLOW_POLICY.md', 'governance');

  for (const [subDir, kind] of [
    ['docs/guide', 'guide'],
    ['docs/adr', 'adr'],
  ] as const) {
    for (const baseRoot of [import.meta.dirname, REPO_DIR]) {
      const rootDir = path.join(baseRoot, subDir);
      if (!fs.existsSync(rootDir)) continue;
      const walk = (dir: string) => {
        for (const entry of fs
          .readdirSync(dir, { withFileTypes: true })
          .sort((a, b) => a.name.localeCompare(b.name))) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name.endsWith('.md')) {
            const rel = path.relative(baseRoot, full);
            if (seen.has(rel)) continue;
            seen.add(rel);
            items.push({
              path: rel,
              title: extractTitle(full, entry.name),
              kind,
            });
          }
        }
      };
      walk(rootDir);
    }
  }

  return items;
}

const REPO_SYNC_FILES = [
  '.env.example',
  '.gitignore',
  '.ignore',
  'AGENTS.md',
  'FACTORY.md',
  'FACTORY_RULES.md',
  'MISSION.md',
  'PRD.md',
  'README.md',
  'UPSTREAM.md',
  'engineering.md',
  'index.html',
  'metadata.json',
  'package.json',
  'server.ts',
  'tsconfig.json',
  'vite.config.ts',
];

const REPO_SYNC_DIRS = [
  'src',
  'docs',
  'scripts/factory',
  'factory',
  'harness',
  '.github',
  '.claude',
  '.factory',
];

const REPO_SYNC_SKIP_NAMES = new Set([
  '.git',
  'node_modules',
  'dist',
  '__pycache__',
  '.results',
  'consumer.json',
  'aistudio',
]);

function copyRepoTreeSync(srcDir: string, dstDir: string): void {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (REPO_SYNC_SKIP_NAMES.has(entry.name)) continue;
    if (entry.name.endsWith('.pyc') || entry.name.endsWith('.pyo') || entry.name.endsWith('.lock')) {
      continue;
    }
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyRepoTreeSync(srcPath, dstPath);
    } else if (entry.isFile()) {
      const prevBuf = fs.existsSync(dstPath) ? fs.readFileSync(dstPath) : null;
      const nextBuf = fs.readFileSync(srcPath);
      if (!prevBuf || Buffer.compare(prevBuf, nextBuf) !== 0) {
        fs.copyFileSync(srcPath, dstPath);
        const mode = fs.statSync(srcPath).mode;
        fs.chmodSync(dstPath, mode & 0o777);
      }
    }
  }
}

function syncRepoFromApplet(): void {
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) return;
  const srcRoot = path.resolve(import.meta.dirname);
  const dstRoot = path.resolve(REPO_DIR);
  for (const relFile of REPO_SYNC_FILES) {
    const srcPath = path.join(srcRoot, relFile);
    const dstPath = path.join(dstRoot, relFile);
    if (!fs.existsSync(srcPath)) continue;
    const prevBuf = fs.existsSync(dstPath) ? fs.readFileSync(dstPath) : null;
    const nextBuf = fs.readFileSync(srcPath);
    if (!prevBuf || Buffer.compare(prevBuf, nextBuf) !== 0) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
  for (const relDir of REPO_SYNC_DIRS) {
    copyRepoTreeSync(path.join(srcRoot, relDir), path.join(dstRoot, relDir));
  }
  const staleJpgs = [
    'docs/guide/images/willow-exosystems-sync.jpg',
    'docs/guide/images/collab-memory-loop.jpg',
    'docs/guide/images/factory-auto-upgrade.jpg',
  ];
  for (const relJpg of staleJpgs) {
    const srcJpg = path.join(srcRoot, relJpg);
    const dstJpg = path.join(dstRoot, relJpg);
    if (!fs.existsSync(srcJpg) && fs.existsSync(dstJpg)) {
      fs.rmSync(dstJpg, { force: true });
    }
  }
}

function readPendingCommitMessage(): string {
  try {
    if (!fs.existsSync(PENDING_COMMIT_FILE)) return '';
    return fs.readFileSync(PENDING_COMMIT_FILE, 'utf-8').trim();
  } catch {
    return '';
  }
}

function writePendingCommitMessage(message: string): string {
  const clean = message.trim().slice(0, 4000);
  try {
    fs.mkdirSync(path.dirname(PENDING_COMMIT_FILE), { recursive: true });
    if (!clean) {
      if (fs.existsSync(PENDING_COMMIT_FILE)) fs.unlinkSync(PENDING_COMMIT_FILE);
      return '';
    }
    fs.writeFileSync(PENDING_COMMIT_FILE, `${clean}\n`, 'utf-8');
  } catch {
    // ignore non-fatal cache write failure
  }
  return clean;
}

function readLocalPushes(): GitHubPushEvent[] {
  try {
    if (!fs.existsSync(LOCAL_PUSHES_FILE)) return [];
    const parsed = JSON.parse(fs.readFileSync(LOCAL_PUSHES_FILE, 'utf-8')) as GitHubPushEvent[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function appendLocalPush(push: GitHubPushEvent): void {
  try {
    const existing = readLocalPushes().filter((p) => p.headSha !== push.headSha && p.id !== push.id);
    const next = [push, ...existing].slice(0, 20);
    fs.mkdirSync(path.dirname(LOCAL_PUSHES_FILE), { recursive: true });
    fs.writeFileSync(LOCAL_PUSHES_FILE, JSON.stringify(next, null, 2), 'utf-8');
  } catch {
    // ignore non-fatal cache write failure
  }
}

async function readRepoGitStatus(): Promise<{
  aheadCount: number;
  localCommits: GitHubCommit[];
  uncommittedCount: number;
  changedFiles: string[];
}> {
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
    return { aheadCount: 0, localCommits: [], uncommittedCount: 0, changedFiles: [] };
  }
  const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  try {
    const [statusRes, aheadRes, logRes] = await Promise.all([
      execFileAsync('git', ['-C', REPO_DIR, 'status', '--porcelain'], { timeout: 3000 }),
      execFileAsync('git', ['-C', REPO_DIR, 'rev-list', '--count', 'origin/main..HEAD'], {
        timeout: 3000,
      }).catch(() => ({ stdout: '0' })),
      execFileAsync(
        'git',
        ['-C', REPO_DIR, 'log', 'origin/main..HEAD', '--pretty=format:%H%x09%an%x09%aI%x09%s'],
        { timeout: 3000 },
      ).catch(() => ({ stdout: '' })),
    ]);

    const changedFiles = statusRes.stdout
      .split('\n')
      .map((line) => line.slice(3).trim())
      .filter(Boolean);
    const aheadCount = Number.parseInt(aheadRes.stdout.trim() || '0', 10) || 0;
    const localCommits: GitHubCommit[] = logRes.stdout
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const [fullSha = '', author = 'owner', date = '', ...msgParts] = line.split('\t');
        return {
          sha: fullSha.slice(0, 7),
          message: msgParts.join('\t'),
          author,
          date,
          url: `https://github.com/${repoSlug}/commit/${fullSha}`,
        };
      });

    return {
      aheadCount,
      localCommits,
      uncommittedCount: changedFiles.length,
      changedFiles: changedFiles.slice(0, 40),
    };
  } catch {
    return { aheadCount: 0, localCommits: [], uncommittedCount: 0, changedFiles: [] };
  }
}

const MAX_DIFF_PREVIEW_ROWS = 750;
const MAX_UNTRACKED_READ_BYTES = 256 * 1024;

function parseHunkDiffToSideBySide(
  rawLines: string[],
  maxRows = MAX_DIFF_PREVIEW_ROWS,
): {
  additions: number;
  deletions: number;
  binary: boolean;
  truncated: boolean;
  rows: PendingSideBySideRow[];
} {
  let additions = 0;
  let deletions = 0;
  let binary = false;
  let truncated = false;
  const rows: PendingSideBySideRow[] = [];
  let inHunk = false;
  let oldLn = 1;
  let newLn = 1;
  let pendingRemoves: Array<{ lineNo: number; text: string }> = [];
  let pendingAdds: Array<{ lineNo: number; text: string }> = [];

  const pushRow = (row: PendingSideBySideRow) => {
    if (rows.length < maxRows) {
      rows.push(row);
    } else {
      truncated = true;
    }
  };

  const flushBuffers = () => {
    if (pendingRemoves.length === 0 && pendingAdds.length === 0) return;
    const count = Math.max(pendingRemoves.length, pendingAdds.length);
    for (let i = 0; i < count; i += 1) {
      const rem = pendingRemoves[i];
      const add = pendingAdds[i];
      pushRow({
        type: 'change',
        leftLine: rem ? rem.lineNo : null,
        leftText: rem ? rem.text : '',
        leftKind: rem ? 'remove' : 'empty',
        rightLine: add ? add.lineNo : null,
        rightText: add ? add.text : '',
        rightKind: add ? 'add' : 'empty',
      });
    }
    pendingRemoves = [];
    pendingAdds = [];
  };

  for (const line of rawLines) {
    if (line.startsWith('Binary files ') || line === 'GIT binary patch') {
      binary = true;
      continue;
    }
    if (line.startsWith('@@ ')) {
      flushBuffers();
      inHunk = true;
      const m = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
      if (m) {
        oldLn = Number.parseInt(m[1], 10) || 1;
        newLn = Number.parseInt(m[2], 10) || 1;
      }
      pushRow({ type: 'hunk', hunkHeader: line });
      continue;
    }
    if (!inHunk) continue;
    if (line.startsWith('\\ No newline at end of file')) continue;

    if (line.startsWith('-')) {
      deletions += 1;
      pendingRemoves.push({ lineNo: oldLn, text: line.slice(1) });
      oldLn += 1;
    } else if (line.startsWith('+')) {
      additions += 1;
      pendingAdds.push({ lineNo: newLn, text: line.slice(1) });
      newLn += 1;
    } else if (line.startsWith(' ') || line === '') {
      flushBuffers();
      const text = line.startsWith(' ') ? line.slice(1) : '';
      pushRow({
        type: 'context',
        leftLine: oldLn,
        leftText: text,
        leftKind: 'context',
        rightLine: newLn,
        rightText: text,
        rightKind: 'context',
      });
      oldLn += 1;
      newLn += 1;
    }
  }
  flushBuffers();

  if (truncated) {
    rows.push({
      type: 'truncated',
      hunkHeader: `Diff preview truncated at ${maxRows} rows (+${additions} / -${deletions} total lines).`,
    });
  }

  return { additions, deletions, binary, truncated, rows };
}

function parseUnifiedDiffSections(diffStdout: string): Map<
  string,
  {
    previousPath?: string;
    additions: number;
    deletions: number;
    binary: boolean;
    truncated: boolean;
    rows: PendingSideBySideRow[];
  }
> {
  const map = new Map<
    string,
    {
      previousPath?: string;
      additions: number;
      deletions: number;
      binary: boolean;
      truncated: boolean;
      rows: PendingSideBySideRow[];
    }
  >();
  if (!diffStdout.trim()) return map;

  const lines = diffStdout.split('\n');
  const sections: string[][] = [];
  let current: string[] = [];
  for (const line of lines) {
    if (line.startsWith('diff --git ')) {
      if (current.length > 0) sections.push(current);
      current = [line];
    } else if (current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) sections.push(current);

  for (const sec of sections) {
    let targetPath = '';
    let previousPath: string | undefined;
    const header = sec[0] || '';
    const hdrMatch = header.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (hdrMatch) {
      targetPath = hdrMatch[2];
    }
    for (const l of sec) {
      if (l.startsWith('@@ ')) break;
      if (l.startsWith('rename from ')) {
        previousPath = l.slice('rename from '.length);
      } else if (l.startsWith('rename to ')) {
        targetPath = l.slice('rename to '.length);
      } else if (l.startsWith('+++ b/')) {
        targetPath = l.slice('+++ b/'.length);
      } else if (l.startsWith('--- a/') && !targetPath) {
        targetPath = l.slice('--- a/'.length);
      }
    }
    if (!targetPath) continue;
    const parsed = parseHunkDiffToSideBySide(sec);
    map.set(targetPath, { previousPath, ...parsed });
  }
  return map;
}

function buildUntrackedFileDiff(relPath: string): {
  additions: number;
  binary: boolean;
  truncated: boolean;
  rows: PendingSideBySideRow[];
} {
  const repoRoot = path.resolve(REPO_DIR);
  const absPath = path.resolve(repoRoot, relPath);
  if (!absPath.startsWith(repoRoot + path.sep)) {
    return { additions: 0, binary: true, truncated: false, rows: [] };
  }
  try {
    const stat = fs.statSync(absPath);
    if (!stat.isFile()) {
      return { additions: 0, binary: false, truncated: false, rows: [] };
    }
    const readSize = Math.min(stat.size, MAX_UNTRACKED_READ_BYTES);
    const fd = fs.openSync(absPath, 'r');
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, 0);
    fs.closeSync(fd);
    if (buf.subarray(0, Math.min(buf.length, 8192)).includes(0)) {
      return { additions: 0, binary: true, truncated: false, rows: [] };
    }
    const text = buf.toString('utf-8');
    const fileLines = text.length > 0 ? text.split('\n') : [];
    if (fileLines.length > 0 && fileLines[fileLines.length - 1] === '') {
      fileLines.pop();
    }
    const additions = fileLines.length;
    const truncated = stat.size > MAX_UNTRACKED_READ_BYTES || fileLines.length > MAX_DIFF_PREVIEW_ROWS;
    const previewLines = fileLines.slice(0, MAX_DIFF_PREVIEW_ROWS);
    const rows: PendingSideBySideRow[] = [];
    if (previewLines.length > 0) {
      rows.push({
        type: 'hunk',
        hunkHeader: `@@ -0,0 +1,${additions} @@ new untracked file`,
      });
    }
    previewLines.forEach((line, idx) => {
      rows.push({
        type: 'change',
        leftLine: null,
        leftText: '',
        leftKind: 'empty',
        rightLine: idx + 1,
        rightText: line,
        rightKind: 'add',
      });
    });
    if (truncated) {
      rows.push({
        type: 'truncated',
        hunkHeader: `Preview capped at ${previewLines.length} lines (${stat.size.toLocaleString()} bytes total).`,
      });
    }
    return { additions, binary: false, truncated, rows };
  } catch {
    return { additions: 0, binary: false, truncated: false, rows: [] };
  }
}

async function readPendingGitChanges(): Promise<PendingChangesPayload> {
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
    return { ok: false, branch: 'main', files: [], totalAdditions: 0, totalDeletions: 0, error: 'Repository clone is still initializing' };
  }
  const env = loadFactoryEnv();
  syncRepoFromApplet();

  const [branchRes, statusRes, diffRes] = await Promise.all([
    execFileAsync('git', ['-C', REPO_DIR, 'rev-parse', '--abbrev-ref', 'HEAD'], {
      env,
      timeout: 3000,
    }).catch(() => ({ stdout: 'main' })),
    execFileAsync('git', ['-c', 'core.quotePath=false', '-C', REPO_DIR, 'status', '--porcelain=v1', '-z', '-uall'], {
      env,
      timeout: 6000,
      maxBuffer: 8 * 1024 * 1024,
    }),
    execFileAsync(
      'git',
      ['-c', 'core.quotePath=false', '-C', REPO_DIR, 'diff', '--no-color', '--unified=3', '--find-renames', 'HEAD'],
      { env, timeout: 10000, maxBuffer: 16 * 1024 * 1024 },
    ).catch(() => ({ stdout: '' })),
  ]);

  const branch = branchRes.stdout.trim() || 'main';
  const parsedDiffs = parseUnifiedDiffSections(diffRes.stdout);
  const tokens = statusRes.stdout.split('\0').filter((t) => t.length > 0);
  const files: PendingChangeFile[] = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const entry = tokens[i];
    if (entry.length < 4) continue;
    const x = entry[0];
    const y = entry[1];
    const filePath = entry.slice(3);
    let previousPath: string | undefined;
    if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
      previousPath = tokens[i + 1];
      i += 1;
    }

    let status: PendingChangeStatus = 'modified';
    if (x === '?' && y === '?') {
      status = 'untracked';
    } else if (x === 'R' || y === 'R') {
      status = 'renamed';
    } else if (x === 'D' || y === 'D') {
      status = 'deleted';
    } else if (x === 'A') {
      status = 'added';
    }

    if (status === 'untracked') {
      const built = buildUntrackedFileDiff(filePath);
      files.push({
        path: filePath,
        status,
        additions: built.additions,
        deletions: 0,
        binary: built.binary,
        truncated: built.truncated,
        rows: built.rows,
      });
    } else {
      const diffEntry = parsedDiffs.get(filePath);
      files.push({
        path: filePath,
        previousPath: previousPath || diffEntry?.previousPath,
        status,
        additions: diffEntry?.additions ?? 0,
        deletions: diffEntry?.deletions ?? 0,
        binary: diffEntry?.binary ?? false,
        truncated: diffEntry?.truncated ?? false,
        rows: diffEntry?.rows ?? [],
      });
    }
  }

  const totalAdditions = files.reduce((acc, f) => acc + f.additions, 0);
  const totalDeletions = files.reduce((acc, f) => acc + f.deletions, 0);

  return {
    ok: true,
    branch,
    files,
    totalAdditions,
    totalDeletions,
  };
}

interface CachedGitHubState {
  fetchedAt: number;
  commits: GitHubCommit[];
  pushes: GitHubPushEvent[];
  pulls: GitHubPull[];
  workflowRuns: GitHubWorkflowRun[];
  pagesStatus: GitHubPagesStatus;
  error?: string;
}

let ghCache: CachedGitHubState = {
  fetchedAt: 0,
  commits: [],
  pushes: [],
  pulls: [],
  workflowRuns: [],
  pagesStatus: {
    enabled: false,
    url: `https://${GITHUB_OWNER}.github.io/${GITHUB_REPO}/`,
  },
};

async function readGitHubSnapshot(force = false): Promise<CachedGitHubState> {
  if (!force && Date.now() - ghCache.fetchedAt < 30_000) {
    return ghCache;
  }
  const ghBin = resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']);
  if (!ghBin) {
    ghCache = {
      ...ghCache,
      fetchedAt: Date.now(),
      error: 'GitHub CLI not installed yet.',
    };
    return ghCache;
  }

  const env = loadFactoryEnv();
  const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  try {
    const [commitsRes, eventsRes, prsRes, runsRes, repoMetaRes] = await Promise.all([
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/commits?per_page=100`],
        { env, timeout: 8000 },
      ),
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/events?per_page=30`],
        { env, timeout: 8000 },
      ).catch(() => ({ stdout: '[]' })),
      execFileAsync(
        ghBin,
        [
          'pr',
          'list',
          '--repo',
          repoSlug,
          '--state',
          'open',
          '--limit',
          '15',
          '--json',
          'number,title,state,author,updatedAt,url',
        ],
        { env, timeout: 8000 },
      ),
      execFileAsync(
        ghBin,
        [
          'run',
          'list',
          '--repo',
          repoSlug,
          '--limit',
          '15',
          '--json',
          'databaseId,name,displayTitle,status,conclusion,headBranch,updatedAt,url',
        ],
        { env, timeout: 8000 },
      ),
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}`],
        { env, timeout: 6000 },
      ).catch(() => ({ stdout: '{}' })),
    ]);

    const rawCommits = JSON.parse(commitsRes.stdout || '[]') as Array<{
      sha?: string;
      html_url?: string;
      commit?: {
        message?: string;
        author?: { name?: string; date?: string };
      };
      author?: { login?: string };
    }>;
    const commits: GitHubCommit[] = rawCommits.map((c) => ({
      sha: (c.sha ?? '').slice(0, 7),
      message: (c.commit?.message ?? '').split('\n')[0] || '',
      author: c.author?.login || c.commit?.author?.name || 'unknown',
      date: c.commit?.author?.date || '',
      url: c.html_url || `https://github.com/${repoSlug}/commit/${c.sha ?? ''}`,
    }));

    const commitByShortSha = new Map<string, GitHubCommit>();
    for (const c of commits) commitByShortSha.set(c.sha, c);

    const rawEvents = JSON.parse(eventsRes.stdout || '[]') as Array<{
      id?: string;
      type?: string;
      actor?: { login?: string };
      created_at?: string;
      payload?: {
        ref?: string;
        head?: string;
        before?: string;
        size?: number;
        commits?: Array<{ sha?: string; message?: string }>;
      };
    }>;

    const remotePushes: GitHubPushEvent[] = rawEvents
      .filter((ev) => ev.type === 'PushEvent')
      .map((ev) => {
        const ref = ev.payload?.ref || 'refs/heads/main';
        const branch = ref.replace(/^refs\/heads\//, '');
        const headFull = ev.payload?.head || '';
        const headSha = headFull.slice(0, 7);
        const beforeSha = (ev.payload?.before || '').slice(0, 7);
        const payloadCommits = ev.payload?.commits || [];
        const latestMsg =
          payloadCommits[payloadCommits.length - 1]?.message?.split('\n')[0] ||
          commitByShortSha.get(headSha)?.message ||
          `Push to ${branch}`;
        return {
          id: String(ev.id || headSha || ev.created_at || ''),
          pusher: ev.actor?.login || GITHUB_OWNER,
          ref,
          branch,
          headSha,
          beforeSha,
          commitCount: ev.payload?.size ?? (payloadCommits.length || 1),
          message: latestMsg,
          timestamp: ev.created_at || new Date().toISOString(),
          url: `https://github.com/${repoSlug}/commit/${headFull}`,
        };
      });

    const localPushes = readLocalPushes();
    const seenPushHeads = new Set<string>();
    const mergedPushes: GitHubPushEvent[] = [];
    for (const p of [...localPushes, ...remotePushes]) {
      const dedupeKey = p.headSha || p.id;
      if (!dedupeKey || seenPushHeads.has(dedupeKey)) continue;
      seenPushHeads.add(dedupeKey);
      mergedPushes.push(p);
    }
    mergedPushes.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

    const rawPrs = JSON.parse(prsRes.stdout || '[]') as Array<{
      number: number;
      title: string;
      state: string;
      author?: { login?: string };
      updatedAt: string;
      url: string;
    }>;
    const pulls: GitHubPull[] = rawPrs.map((p) => ({
      number: p.number,
      title: p.title,
      state: p.state,
      author: p.author?.login || 'unknown',
      updatedAt: p.updatedAt,
      url: p.url,
    }));

    const rawRuns = JSON.parse(runsRes.stdout || '[]') as Array<{
      databaseId: number;
      name?: string;
      displayTitle?: string;
      status: string;
      conclusion: string | null;
      headBranch?: string;
      updatedAt?: string;
      url: string;
    }>;
    const workflowRuns: GitHubWorkflowRun[] = rawRuns.map((r) => ({
      id: r.databaseId,
      name: r.name || r.displayTitle || 'Workflow',
      status: r.status,
      conclusion: r.conclusion ?? null,
      branch: r.headBranch || 'main',
      updatedAt: r.updatedAt || '',
      url: r.url,
    }));

    const repoMeta = JSON.parse(repoMetaRes.stdout || '{}') as {
      private?: boolean;
      visibility?: string;
      has_pages?: boolean;
    };
    const pagesEnabled = Boolean(repoMeta.has_pages);
    const visibility = repoMeta.visibility || (repoMeta.private ? 'private' : 'public');
    const pagesUrl = `https://${GITHUB_OWNER}.github.io/${GITHUB_REPO}/`;
    const pagesStatus: GitHubPagesStatus = {
      enabled: pagesEnabled,
      visibility,
      url: pagesUrl,
      message: pagesEnabled
        ? 'Live GitHub Pages deployment active'
        : repoMeta.private
          ? 'GitHub Pages is not enabled for this private repository on a free GitHub plan. Switch repository visibility to public or upgrade the GitHub plan, then re-run Pages deployment.'
          : 'GitHub Pages is not enabled in repository Settings -> Pages yet.',
    };

    ghCache = {
      fetchedAt: Date.now(),
      commits,
      pushes: mergedPushes.slice(0, 15),
      pulls,
      workflowRuns,
      pagesStatus,
    };
  } catch (err) {
    ghCache = {
      ...ghCache,
      fetchedAt: Date.now(),
      error: err instanceof Error ? err.message : 'GitHub query failed',
    };
  }
  return ghCache;
}

function parseCbmProjects(rawText: string): string[] {
  const projects: string[] = [];
  for (const line of rawText.split('\n')) {
    const trimmed = line.trim();
    if (
      !trimmed ||
      trimmed.startsWith('projects:') ||
      trimmed.startsWith('total:') ||
      trimmed.startsWith('returned:') ||
      trimmed.startsWith('has_more:') ||
      trimmed.startsWith('hint:')
    ) {
      continue;
    }
    const cols = trimmed.split(/\s+/);
    if (cols[0] && !cols[0].includes(':')) {
      projects.push(cols[0]);
    }
  }
  return projects;
}

let cachedMcp: { fetchedAt: number; servers: McpServerStatus[] } | null = null;
let cachedCbm: { fetchedAt: number; data: MemoryHealth['codebaseMemory'] } | null = null;

async function probeMcpServers(force = false): Promise<McpServerStatus[]> {
  if (!force && cachedMcp && Date.now() - cachedMcp.fetchedAt < 30_000) {
    return cachedMcp.servers;
  }
  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) return [];
  try {
    const env = loadFactoryEnv();
    const { stdout } = await execFileAsync(bin, ['mcp', 'list'], {
      env: { ...env, XDG_CONFIG_HOME: env.XDG_CONFIG_HOME || '/root/.config' },
      timeout: 8000,
    });
    const clean = stdout.replace(/\x1b\[[0-9;]*m/g, '');
    const servers: McpServerStatus[] = [];
    for (const rawLine of clean.split('\n')) {
      const line = rawLine.trim().replace(/^[^a-zA-Z0-9]+/, '');
      const match = line.match(/^([a-zA-Z0-9._-]+)\s+(connected|disconnected|error|failed|disabled)\b(.*)$/i);
      if (match) {
        servers.push({
          name: match[1],
          status: match[2].toLowerCase(),
          detail: match[3].trim(),
        });
      }
    }
    if (servers.length >= 2) {
      cachedMcp = { fetchedAt: Date.now(), servers };
    }
    return servers.length > 0 ? servers : (cachedMcp?.servers ?? []);
  } catch {
    return cachedMcp?.servers ?? [];
  }
}

async function probeCodebaseMemory(force = false): Promise<MemoryHealth['codebaseMemory']> {
  if (!force && cachedCbm && Date.now() - cachedCbm.fetchedAt < 20_000) {
    return cachedCbm.data;
  }
  if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
    return { ok: false, projects: [], error: 'Binary missing' };
  }
  cleanOrphanedCbmStageFiles();
  const cbmDir = path.dirname(CBM_ACTIVITY_DB);
  const dbFiles = fs.existsSync(cbmDir)
    ? fs
        .readdirSync(cbmDir)
        .filter(
          (name) =>
            name.endsWith('.db') &&
            !name.startsWith('_') &&
            name !== 'activity.db' &&
            !name.includes('.stage.'),
        )
        .map((name) => path.join(cbmDir, name))
    : [];

  if (dbFiles.length > 0) {
    const pyScript = `
import json, sqlite3, sys
projects = []
for db_path in sys.argv[1:]:
    try:
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.0)
        for name, root_path in con.execute("SELECT name, root_path FROM projects").fetchall():
            if not name or name.endswith("::missed"):
                continue
            label = root_path or name
            if label and label not in projects:
                projects.append(label)
    except Exception:
        pass
print(json.dumps(projects))
`;
    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, ...dbFiles], {
        timeout: 2500,
      });
      const projects = JSON.parse(stdout || '[]') as string[];
      if (projects.length > 0) {
        const data: MemoryHealth['codebaseMemory'] = { ok: true, projects };
        cachedCbm = { fetchedAt: Date.now(), data };
        return data;
      }
    } catch {
      // fall through to daemon check
    }
  }

  return {
    ok: Boolean(cbmKeepaliveProc && cbmKeepaliveProc.exitCode === null),
    projects: cachedCbm?.data.projects ?? [],
    error: 'Indexing repositories into codebase-memory',
  };
}

function buildLocalFallbackGraphPayload(mainCiGreen: boolean): MemoryGraphPayload {
  const crates: MemoryCrateNode[] = BASE_WORKSPACE_CRATES.map((c) => {
    const status = resolveCrateStatus(c.name, mainCiGreen);
    return {
      name: c.name,
      path: c.path,
      layer: c.layer,
      browserFree: c.browserFree,
      responsibility: c.purpose,
      implemented: status !== 'planned',
      status,
    };
  });

  const repoDocs = listRepoDocuments();
  const docs: MemoryDocSummary[] = [];
  const governs: MemoryGovernsEdge[] = [];
  for (const doc of repoDocs) {
    const fullPath = resolveDocFile(doc.path);
    const content = fullPath ? readFileSafe(fullPath, 32000) : '';
    docs.push({
      path: doc.path,
      kind: doc.kind,
      title: doc.title,
      status: 'active',
      excerpt: content.replace(/\s+/g, ' ').trim().slice(0, 220),
    });
    const lowered = content.toLowerCase();
    for (const crate of BASE_WORKSPACE_CRATES) {
      if (lowered.includes(crate.name)) {
        governs.push({
          doc: doc.path,
          title: doc.title,
          kind: doc.kind,
          crate: crate.name,
        });
      }
    }
  }

  const today = new Date().toISOString().slice(0, 10);
  const lessons: MemoryLesson[] = BASE_SEED_LESSONS.map((l) => ({
    ...l,
    createdAt: today,
  }));

  return {
    ok: true,
    crates,
    dependsOn: BASE_CRATE_DEPS,
    mapsFrom: BASE_UPSTREAM_MAPPINGS,
    governs,
    docs,
    lessons,
  };
}

function dirHasRustSource(dirPath: string): boolean {
  if (!fs.existsSync(dirPath)) return false;
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const full = path.join(dirPath, entry.name);
      if (entry.isDirectory() && dirHasRustSource(full)) return true;
      if (entry.isFile() && entry.name.endsWith('.rs')) return true;
    }
  } catch {
    return false;
  }
  return false;
}

function hasCrateWrittenCode(crateName: string): boolean {
  for (const root of [import.meta.dirname, REPO_DIR]) {
    const crateDir = path.join(root, 'crates', crateName);
    if (fs.existsSync(path.join(crateDir, 'Cargo.toml')) && dirHasRustSource(path.join(crateDir, 'src'))) {
      return true;
    }
  }
  return false;
}

function isMainCiPassing(workflowRuns: GitHubWorkflowRun[]): boolean {
  const ciRun = workflowRuns.find(
    (r) =>
      r.branch === 'main' &&
      !r.name.toLowerCase().includes('upstream') &&
      !r.name.toLowerCase().includes('pages'),
  );
  if (!ciRun) return false;
  return ciRun.status === 'completed' && ciRun.conclusion === 'success';
}

function resolveCrateStatus(crateName: string, mainCiGreen: boolean): CrateBuildStatus {
  if (!hasCrateWrittenCode(crateName)) return 'planned';
  return mainCiGreen ? 'verified' : 'written';
}

function countCrateStatuses(statuses: CrateBuildStatus[]): CrateStatusCounts {
  const counts: CrateStatusCounts = { planned: 0, written: 0, verified: 0 };
  for (const s of statuses) counts[s] += 1;
  return counts;
}

async function fetchLadybugActivity(): Promise<{
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
}> {
  try {
    const res = await fetch(LADYBUG_ACTIVITY_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { ok: false, activeOp: null, events: [] };
    return (await res.json()) as {
      ok: boolean;
      activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
      events: McpActivityEvent[];
    };
  } catch {
    return { ok: false, activeOp: null, events: [] };
  }
}

async function readCodebaseMemoryActivity(): Promise<McpActivityEvent[]> {
  if (!fs.existsSync(CBM_ACTIVITY_DB)) return [];
  const pyScript = `
import json, re, sqlite3, sys
try:
    con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=1.0)
    rows = con.execute(
        "SELECT id, ts, source, message, project FROM daemon_logs ORDER BY id DESC LIMIT 30"
    ).fetchall()
    out = []
    for row_id, ts, source, msg, proj in rows:
        if source not in ("mcp.request", "daemon.start", "watcher.start", "index.repo"):
            continue
        method_m = re.search(r"method=([^\\s]+)", msg or "")
        status_m = re.search(r"status=([^\\s]+)", msg or "")
        dur_m = re.search(r"duration_ms=([0-9]+)", msg or "")
        op = method_m.group(1) if method_m else source
        if op == "server/discover":
            continue
        status = status_m.group(1) if status_m else "ok"
        dur = int(dur_m.group(1)) if dur_m else 0
        target = proj or ("2 indexed repos" if source in ("daemon.start", "watcher.start") else "codebase graph")
        out.append({
            "id": f"cbm-{row_id}",
            "server": "codebase-memory",
            "ts": ts,
            "op": op,
            "target": target,
            "status": status,
            "durationMs": dur,
            "detail": source,
        })
        if len(out) >= 15:
            break
    print(json.dumps(out))
except Exception:
    print("[]")
`;
  try {
    const { stdout } = await execFileAsync('python3', ['-c', pyScript, CBM_ACTIVITY_DB], {
      timeout: 2500,
    });
    return JSON.parse(stdout || '[]') as McpActivityEvent[];
  } catch {
    return [];
  }
}

interface StoredDayActivity {
  codeCount: number;
  docCount: number;
  mcpEvents: number;
}

function recordLocalActivity(kind: 'code' | 'doc' | 'mcp', delta = 1): void {
  try {
    const day = new Date().toISOString().slice(0, 10);
    let data: Record<string, StoredDayActivity> = {};
    if (fs.existsSync(ACTIVITY_HISTORY_FILE)) {
      data = JSON.parse(fs.readFileSync(ACTIVITY_HISTORY_FILE, 'utf-8')) as Record<
        string,
        StoredDayActivity
      >;
    }
    const prev = data[day] || { codeCount: 0, docCount: 0, mcpEvents: 0 };
    if (kind === 'code') prev.codeCount += delta;
    else if (kind === 'doc') prev.docCount += delta;
    else prev.mcpEvents += delta;
    data[day] = prev;
    fs.mkdirSync(path.dirname(ACTIVITY_HISTORY_FILE), { recursive: true });
    fs.writeFileSync(ACTIVITY_HISTORY_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch {
    // Ignore non-fatal metric write error
  }
}

async function triggerCodebaseMemoryReindex(): Promise<boolean> {
  if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp') || !fs.existsSync(path.join(REPO_DIR, '.git'))) {
    return false;
  }
  ensureCodebaseMemoryKeepalive();
  try {
    await execFileAsync(
      '/usr/local/bin/codebase-memory-mcp',
      ['cli', 'index_repository', '--repo_path', REPO_DIR],
      { env: loadFactoryEnv(), timeout: 90000 },
    );
    cachedCbm = null;
    cachedCbmRepoStats = null;
    return true;
  } catch {
    return false;
  }
}

let cachedHeatmap: { fetchedAt: number; cells: DailyActivityCell[] } | null = null;
let cachedCbmRepoStats: { fetchedAt: number; stats: CodebaseRepoStats[] } | null = null;

async function readCodebaseMemoryRepoStats(force = false): Promise<CodebaseRepoStats[]> {
  if (!force && cachedCbmRepoStats && Date.now() - cachedCbmRepoStats.fetchedAt < 20_000) {
    return cachedCbmRepoStats.stats;
  }
  const targets = [
    { name: 'Excalidraw-rs', db: CBM_REPO_DB },
    { name: 'excalidraw-upstream', db: CBM_UPSTREAM_DB },
  ].filter((t) => fs.existsSync(t.db));
  if (targets.length === 0) return [];

  const pyScript = `
import json, sqlite3, sys
items = json.loads(sys.argv[1])
out = []
for item in items:
    db_path = item["db"]
    try:
        con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=1.5)
        files = con.execute("SELECT COUNT(*) FROM file_hashes").fetchone()[0]
        nodes = con.execute("SELECT COUNT(*) FROM nodes").fetchone()[0]
        edges = con.execute("SELECT COUNT(*) FROM edges").fetchone()[0]
        vectors = con.execute("SELECT COUNT(*) FROM node_vectors").fetchone()[0]
        node_labels = [
            {"label": r[0] or "Other", "count": int(r[1])}
            for r in con.execute("SELECT label, COUNT(*) c FROM nodes GROUP BY label ORDER BY c DESC LIMIT 6").fetchall()
        ]
        edge_types = [
            {"type": r[0] or "OTHER", "count": int(r[1])}
            for r in con.execute("SELECT type, COUNT(*) c FROM edges GROUP BY type ORDER BY c DESC LIMIT 6").fetchall()
        ]
        out.append({
            "name": item["name"],
            "files": int(files),
            "nodes": int(nodes),
            "edges": int(edges),
            "vectors": int(vectors),
            "nodeLabels": node_labels,
            "edgeTypes": edge_types,
        })
    except Exception:
        pass
print(json.dumps(out))
`;
  try {
    const { stdout } = await execFileAsync('python3', ['-c', pyScript, JSON.stringify(targets)], {
      timeout: 3000,
    });
    const stats = JSON.parse(stdout || '[]') as CodebaseRepoStats[];
    cachedCbmRepoStats = { fetchedAt: Date.now(), stats };
    return stats;
  } catch {
    return cachedCbmRepoStats?.stats ?? [];
  }
}

async function readPerCrateCodebaseStats(): Promise<
  Record<string, { files: number; nodes: number; edges: number }>
> {
  if (!fs.existsSync(CBM_REPO_DB)) return {};
  const pyScript = `
import json, sqlite3, sys
out = {}
try:
    con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=1.5)
    for rel_path, in con.execute("SELECT rel_path FROM file_hashes"):
        if rel_path.startswith("crates/"):
            parts = rel_path.split("/")
            if len(parts) >= 2:
                c = parts[1]
                out.setdefault(c, {"files": 0, "nodes": 0, "edges": 0})
                out[c]["files"] += 1
    for fp, cnt in con.execute("SELECT file_path, COUNT(*) FROM nodes WHERE file_path LIKE 'crates/%' GROUP BY file_path"):
        parts = (fp or "").split("/")
        if len(parts) >= 2:
            c = parts[1]
            out.setdefault(c, {"files": 0, "nodes": 0, "edges": 0})
            out[c]["nodes"] += int(cnt)
    for fp, cnt in con.execute("SELECT n.file_path, COUNT(*) FROM edges e JOIN nodes n ON e.source_id = n.id WHERE n.file_path LIKE 'crates/%' GROUP BY n.file_path"):
        parts = (fp or "").split("/")
        if len(parts) >= 2:
            c = parts[1]
            out.setdefault(c, {"files": 0, "nodes": 0, "edges": 0})
            out[c]["edges"] += int(cnt)
except Exception:
    pass
print(json.dumps(out))
`;
  try {
    const { stdout } = await execFileAsync('python3', ['-c', pyScript, CBM_REPO_DB], {
      timeout: 2500,
    });
    return JSON.parse(stdout || '{}') as Record<
      string,
      { files: number; nodes: number; edges: number }
    >;
  } catch {
    return {};
  }
}

function readToolInventory(): ToolInventorySummary | undefined {
  const candidates = [
    path.resolve(import.meta.dirname, 'docs/tool-inventory.json'),
    path.join(REPO_DIR, 'docs/tool-inventory.json'),
  ];
  let best: ToolInventorySummary | undefined;
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as ToolInventorySummary;
      if (parsed && parsed.tools) {
        if (
          !best ||
          (parsed.history?.length ?? 0) > (best.history?.length ?? 0) ||
          ((parsed.history?.length ?? 0) === (best.history?.length ?? 0) &&
            (parsed.lastCheckedAt || '') > (best.lastCheckedAt || ''))
        ) {
          best = parsed;
        }
      }
    } catch {
      // ignore invalid inventory json
    }
  }
  return best;
}

async function buildDailyActivityHeatmap(
  commits: GitHubCommit[],
  force = false,
): Promise<DailyActivityCell[]> {
  if (!force && cachedHeatmap && Date.now() - cachedHeatmap.fetchedAt < 15_000) {
    return cachedHeatmap.cells;
  }

  const byDay = new Map<string, DailyActivityCell>();
  const ensureDay = (date: string): DailyActivityCell => {
    let cell = byDay.get(date);
    if (!cell) {
      cell = { date, count: 0, codeCount: 0, docCount: 0, commits: 0, mcpEvents: 0 };
      byDay.set(date, cell);
    }
    return cell;
  };

  // 1. Git commits from GitHub snapshot (persists across container resets & accounts)
  for (const c of commits) {
    const date = (c.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const cell = ensureDay(date);
    cell.commits += 1;
    const isDocCommit = /\b(adr|docs?|session|readme|spec|guide)\b/i.test(c.message);
    if (isDocCommit) cell.docCount += 1;
    else cell.codeCount += 1;
  }

  // 2. Local git log --name-only inside REPO_DIR for finer file-level code vs doc counts
  if (fs.existsSync(path.join(REPO_DIR, '.git'))) {
    try {
      const { stdout } = await execFileAsync(
        'git',
        ['-C', REPO_DIR, 'log', '-n', '400', '--date=short', '--pretty=format:@@@%ad', '--name-only'],
        { timeout: 3500 },
      );
      let curDate = '';
      for (const line of stdout.split('\n')) {
        const s = line.trim();
        if (!s) continue;
        if (s.startsWith('@@@')) {
          curDate = s.slice(3).trim();
          continue;
        }
        if (!/^\d{4}-\d{2}-\d{2}$/.test(curDate)) continue;
        const cell = ensureDay(curDate);
        if (s.endsWith('.md') || s.startsWith('docs/')) cell.docCount += 1;
        else cell.codeCount += 1;
      }
    } catch {
      // Ignore git history read failures
    }
  }

  // 3. Codebase Memory MCP indexed file_hashes mtimes + daemon indexing logs
  const cbmStatsPy = `
import json, sqlite3, sys, datetime
out = {"files": {}, "events": {}}
try:
    if sys.argv[1]:
        con = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro", uri=True, timeout=1.0)
        for rel, mtime_ns in con.execute("SELECT rel_path, mtime_ns FROM file_hashes WHERE mtime_ns > 0"):
            d = datetime.datetime.fromtimestamp(mtime_ns / 1e9, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
            bucket = out["files"].setdefault(d, {"code": 0, "doc": 0})
            if rel.endswith(".md") or rel.startswith("docs/"):
                bucket["doc"] += 1
            else:
                bucket["code"] += 1
except Exception:
    pass
try:
    if sys.argv[2]:
        act = sqlite3.connect(f"file:{sys.argv[2]}?mode=ro", uri=True, timeout=1.0)
        for ts, cnt in act.execute("SELECT substr(ts, 1, 10), COUNT(*) FROM daemon_logs WHERE source IN ('index.worker', 'daemon.index.result', 'index.repo') GROUP BY 1"):
            out["events"][ts] = int(cnt)
except Exception:
    pass
print(json.dumps(out))
`;
  try {
    const { stdout } = await execFileAsync(
      'python3',
      [
        '-c',
        cbmStatsPy,
        fs.existsSync(CBM_REPO_DB) ? CBM_REPO_DB : '',
        fs.existsSync(CBM_ACTIVITY_DB) ? CBM_ACTIVITY_DB : '',
      ],
      { timeout: 2500 },
    );
    const parsed = JSON.parse(stdout || '{}') as {
      files?: Record<string, { code: number; doc: number }>;
      events?: Record<string, number>;
    };
    for (const [date, counts] of Object.entries(parsed.files || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const cell = ensureDay(date);
      // Cap initial-clone burst per file count while distinguishing real changes
      cell.codeCount = Math.max(cell.codeCount, Math.min(counts.code, 12));
      cell.docCount = Math.max(cell.docCount, Math.min(counts.doc, 12));
    }
    for (const [date, evCount] of Object.entries(parsed.events || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      const cell = ensureDay(date);
      cell.mcpEvents += evCount;
    }
  } catch {
    // Ignore optional CBM db errors
  }

  // 4. Local persistent document/ADR edit history recorded in ACTIVITY_HISTORY_FILE
  try {
    if (fs.existsSync(ACTIVITY_HISTORY_FILE)) {
      const hist = JSON.parse(fs.readFileSync(ACTIVITY_HISTORY_FILE, 'utf-8')) as Record<
        string,
        StoredDayActivity
      >;
      for (const [date, vals] of Object.entries(hist)) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const cell = ensureDay(date);
        cell.codeCount += vals.codeCount || 0;
        cell.docCount += vals.docCount || 0;
        cell.mcpEvents += vals.mcpEvents || 0;
      }
    }
  } catch {
    // Ignore history read failure
  }

  // Build 53-week (371-day) calendar matrix ending at the Saturday of current week so frontend fills full responsive container width
  const totalDays = 371;
  const today = new Date();
  const todayUtc = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  const endDayOfWeek = todayUtc.getUTCDay(); // 0=Sun .. 6=Sat
  const daysToEndOfWeek = 6 - endDayOfWeek;
  const endUtc = new Date(todayUtc.getTime() + daysToEndOfWeek * 86400_000);
  const startUtc = new Date(endUtc.getTime() - (totalDays - 1) * 86400_000);

  const cells: DailyActivityCell[] = [];
  for (let i = 0; i < totalDays; i += 1) {
    const dt = new Date(startUtc.getTime() + i * 86400_000);
    const isoDate = dt.toISOString().slice(0, 10);
    const future = dt.getTime() > todayUtc.getTime();
    const existing = byDay.get(isoDate);
    if (future || !existing) {
      cells.push({
        date: isoDate,
        count: 0,
        codeCount: 0,
        docCount: 0,
        commits: 0,
        mcpEvents: 0,
      });
    } else {
      const total =
        existing.codeCount + existing.docCount + existing.commits + (existing.mcpEvents > 0 ? 1 : 0);
      cells.push({
        ...existing,
        count: total,
      });
    }
  }

  cachedHeatmap = { fetchedAt: Date.now(), cells };
  return cells;
}

async function fetchDecisionActivity(): Promise<{
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
}> {
  try {
    const res = await fetch(DECISION_ACTIVITY_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { ok: false, activeOp: null, events: [] };
    return (await res.json()) as {
      ok: boolean;
      activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
      events: McpActivityEvent[];
    };
  } catch {
    return { ok: false, activeOp: null, events: [] };
  }
}

async function buildMemoryActivityPayload(
  mcpServers: McpServerStatus[],
  indexedRepos: string[],
  ladybugOk: boolean,
  decisionState?: DecisionModelState,
  mainCiGreen = false,
): Promise<MemoryActivityPayload> {
  const [lbAct, cbmEvents, decAct, codebaseStats, perCrateAst, liveGraphData] = await Promise.all([
    fetchLadybugActivity(),
    readCodebaseMemoryActivity(),
    fetchDecisionActivity(),
    readCodebaseMemoryRepoStats(false),
    readPerCrateCodebaseStats(),
    fetch(LADYBUG_GRAPH_URL, { signal: AbortSignal.timeout(1800) })
      .then(async (r) => (r.ok ? ((await r.json()) as MemoryGraphPayload) : null))
      .catch(() => null),
  ]);
  const graphData = liveGraphData || buildLocalFallbackGraphPayload(mainCiGreen);

  const lbStatus = mcpServers.find((s) => s.name === 'ladybug-memory')?.status || (ladybugOk ? 'connected' : 'offline');
  const cbmStatus = mcpServers.find((s) => s.name === 'codebase-memory')?.status || (indexedRepos.length > 0 ? 'connected' : 'pending');
  const decStatus =
    mcpServers.find((s) => s.name === 'decision-model')?.status ||
    (decisionState?.ready ? 'connected' : decAct.ok ? 'warming' : 'starting');

  const servers: McpServerActivity[] = [
    {
      name: 'ladybug-memory',
      status: lbStatus,
      stateLabel: lbAct.activeOp
        ? `Running ${lbAct.activeOp.op} (${lbAct.activeOp.target})`
        : ladybugOk
          ? 'Listening on :3177 (/mcp & /sse)'
          : 'Starting daemon',
      activeOp: lbAct.activeOp,
      lastEvent: lbAct.events[0] ?? null,
      recentEvents: lbAct.events.slice(0, 10),
    },
    {
      name: 'codebase-memory',
      status: cbmStatus,
      stateLabel:
        indexedRepos.length > 0
          ? `Watching ${indexedRepos.length} indexed ${indexedRepos.length === 1 ? 'repo' : 'repos'}`
          : 'Awaiting repository index',
      activeOp: null,
      lastEvent: cbmEvents[0] ?? null,
      indexedRepos,
      recentEvents: cbmEvents.slice(0, 10),
    },
    {
      name: 'decision-model',
      status: decStatus,
      stateLabel: decAct.activeOp
        ? `Running ${decAct.activeOp.op} (${decAct.activeOp.target})`
        : decisionState?.ready
          ? 'Julia-1-ONNX ready on :3178 (/mcp & /decide)'
          : decisionState?.filesPresent
            ? 'Warming ONNX session on :3178'
            : 'Downloading Julia-1-ONNX weights',
      activeOp: decAct.activeOp,
      lastEvent: decAct.events[0] ?? null,
      recentEvents: decAct.events.slice(0, 10),
    },
  ];

  const mergedEvents = [...lbAct.events, ...cbmEvents, ...decAct.events]
    .sort((a, b) => (b.ts || '').localeCompare(a.ts || ''))
    .slice(0, 30);

  const governsCountByCrate = new Map<string, number>();
  for (const g of graphData.governs || []) {
    governsCountByCrate.set(g.crate, (governsCountByCrate.get(g.crate) || 0) + 1);
  }
  const upstreamCountByCrate = new Map<string, number>();
  for (const m of graphData.mapsFrom || []) {
    upstreamCountByCrate.set(m.crate, (upstreamCountByCrate.get(m.crate) || 0) + 1);
  }

  const moduleCoverage: ModuleCoverageItem[] = BASE_WORKSPACE_CRATES.map((crate) => {
    const ast = perCrateAst[crate.name] || { files: 0, nodes: 0, edges: 0 };
    return {
      name: crate.name,
      status: resolveCrateStatus(crate.name, mainCiGreen),
      governsDocs: governsCountByCrate.get(crate.name) || 0,
      upstreamRefs: upstreamCountByCrate.get(crate.name) || 0,
      astFiles: ast.files,
      astNodes: ast.nodes,
      astEdges: ast.edges,
    };
  });

  const memoryCalls = mergedEvents.filter(
    (e) => e.server === 'ladybug-memory' || e.server === 'codebase-memory',
  );
  const successfulCalls = memoryCalls.filter((e) => e.status === 'ok').length;
  const failedCalls = memoryCalls.length - successfulCalls;
  const decisionCallsList = mergedEvents.filter(
    (e) => e.server === 'decision-model' || (e.op || '').toLowerCase().includes('decide'),
  );
  const retrievalMetrics: RetrievalMetrics = {
    totalMemoryCalls: memoryCalls.length,
    successfulCalls,
    failedCalls,
    hitRatePct: memoryCalls.length > 0 ? Math.round((successfulCalls / memoryCalls.length) * 100) : null,
    decisionCalls: decisionCallsList.length,
    decisionAvgMs:
      decisionCallsList.length > 0
        ? Math.round(
            decisionCallsList.reduce((s, e) => s + (e.durationMs || 0), 0) / decisionCallsList.length,
          )
        : null,
    avgLookupMs:
      memoryCalls.length > 0
        ? Math.round(memoryCalls.reduce((s, e) => s + (e.durationMs || 0), 0) / memoryCalls.length)
        : null,
  };

  return {
    ok: true,
    checkedAt: new Date().toISOString(),
    servers,
    events: mergedEvents,
    codebaseStats,
    moduleCoverage,
    retrievalMetrics,
  };
}

async function buildWorkspaceState(refreshGitHub = false): Promise<WorkspaceState> {
  const repoDirExists = fs.existsSync(path.join(REPO_DIR, '.git'));
  const upstreamDirExists = fs.existsSync(path.join(UPSTREAM_DIR, '.git'));
  const env = loadFactoryEnv();

  const [ocInfo, opencodeModels, repoBranch, repoHeadSha, ghData, repoGitStatus, needsMore, webReady, decisionState] = await Promise.all([
    getOpenCodeInfo(),
    readOpenCodeFreeModels(refreshGitHub),
    repoDirExists
      ? execFileAsync('git', ['-C', REPO_DIR, 'rev-parse', '--abbrev-ref', 'HEAD'], { timeout: 3000 })
          .then((r) => r.stdout.trim())
          .catch(() => 'main')
      : Promise.resolve(null),
    repoDirExists
      ? execFileAsync('git', ['-C', REPO_DIR, 'rev-parse', '--short', 'HEAD'], { timeout: 3000 })
          .then((r) => r.stdout.trim())
          .catch(() => '')
      : Promise.resolve(null),
    readGitHubSnapshot(refreshGitHub),
    readRepoGitStatus(),
    needsRuntimeHydration(),
    isArchonWebHealthy(),
    fetchDecisionHealth(),
  ]);
  const ocVersion = ocInfo.version;
  const seenCommitShas = new Set<string>();
  const combinedCommits: GitHubCommit[] = [];
  for (const c of [...repoGitStatus.localCommits, ...ghData.commits]) {
    if (!c.sha || seenCommitShas.has(c.sha)) continue;
    seenCommitShas.add(c.sha);
    combinedCommits.push(c);
  }
  const activityHeatmap = await buildDailyActivityHeatmap(combinedCommits, refreshGitHub);

  const configText =
    readFileSafe(ARCHON_CONFIG, 8000) || readFileSafe(SEED_ARCHON_CONFIG, 8000);
  const { assistant, tiers } = parseArchonConfig(configText);
  const mainCiGreen = isMainCiPassing(ghData.workflowRuns);
  const crates: CrateSummary[] = BASE_WORKSPACE_CRATES.map((c) => ({
    ...c,
    status: resolveCrateStatus(c.name, mainCiGreen),
  }));
  const crateStatusCounts = countCrateStatuses(crates.map((c) => c.status));
  const healingAction =
    monitorHealingAction ||
    (rehydrateStatus === 'running'
      ? rehydratePhase
      : !webReady
        ? 'Starting Archon console in background'
        : null);

  const computedBootstrapStatus: BootstrapStatus['status'] =
    rehydrateStatus === 'running'
      ? 'running'
      : rehydrateStatus === 'error'
        ? 'error'
        : needsMore
          ? 'idle'
          : 'ready';

  const monitor: MonitorStatus = {
    autoSyncEnabled: true,
    selfHealingActive: Boolean(healingAction),
    healingAction,
    lastUpstreamCheckAt,
    lastMemorySyncAt,
  };

  const archonPaths = getArchonRuntimePaths();
  const toolInventory = readToolInventory();

  return {
    updatedAt: new Date().toISOString(),
    repoDirExists,
    upstreamDirExists,
    repoBranch,
    repoHeadSha,
    bootstrap: {
      status: computedBootstrapStatus,
      phase:
        computedBootstrapStatus === 'running'
          ? rehydratePhase
          : needsMore
            ? 'Pending self-heal'
            : 'Runtime ready',
      logTail:
        rehydrateError
          ? [...readLogTail(REHYDRATE_LOG, 25), `Error: ${rehydrateError}`]
          : readLogTail(REHYDRATE_LOG, 25),
      binaries: {
        opencode: resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]),
        codebaseMemory: resolveBin(['/usr/local/bin/codebase-memory-mcp']),
        gh: resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']),
        uv: resolveBin(['/usr/local/bin/uv', path.join(CACHE_DIR, 'bin/uv')]),
        jq: resolveBin(['/usr/local/bin/jq', path.join(CACHE_DIR, 'bin/jq')]),
      },
    },
    monitor,
    archon: {
      installed: Boolean(archonPaths.checkoutDir && fs.existsSync(archonPaths.checkoutDir)),
      tag: archonPaths.tag || toolInventory?.tools?.archon?.rawTag || '',
      revision: archonPaths.revision,
      assistant,
      opencodeVersion: ocVersion || 'Not installed',
      opencodeUpdatedAt: ocInfo.updatedAt,
      opencodeModels,
      tiers,
      configText,
      webReady,
      webPort: ARCHON_WEB_PORT,
      decision: decisionState,
    },
    crates,
    crateStatusCounts,
    documents: listRepoDocuments(),
    github: {
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      authenticated: Boolean(env.GITHUB_PAT || env.GH_TOKEN),
      opencodeKeyPresent: Boolean(env.OPENCODE_API_KEY),
      geminiKeyPresent: Boolean(env.GEMINI_API_KEY),
      error: ghData.error,
      commits: combinedCommits.slice(0, 12),
      pushes: ghData.pushes,
      aheadCount: repoGitStatus.aheadCount,
      uncommittedCount: repoGitStatus.uncommittedCount,
      changedFiles: repoGitStatus.changedFiles,
      pendingCommitMessage: readPendingCommitMessage(),
      pulls: ghData.pulls,
      workflowRuns: ghData.workflowRuns,
    },
    pagesUrl: `https://${GITHUB_OWNER}.github.io/${GITHUB_REPO}/`,
    pagesStatus: ghData.pagesStatus,
    activityHeatmap,
    toolInventory,
  };
}

const MISSION_CONTROL_API_PATHS = new Set([
  '/api/health',
  '/api/state',
  '/api/events',
  '/api/memory/health',
  '/api/memory/graph',
  '/api/memory/activity',
  '/api/documents/file',
  '/api/documents/asset',
  '/api/archon/models/refresh',
  '/api/archon/config',
  '/api/decision/health',
  '/api/decision/eval',
  '/api/github/changes',
  '/api/github/commit-draft',
  '/api/github/commit',
  '/api/github/push',
  '/api/github/workflow-run',
  '/api/rehydrate',
  '/api/tools/upgrade',
]);

function isArchonAssetPath(reqPath: string): boolean {
  if (!reqPath.startsWith('/assets/') && reqPath !== '/favicon.png') return false;
  const { webDist } = getArchonRuntimePaths();
  if (!webDist) return false;
  const rel = reqPath.replace(/^\/+/, '');
  const candidate = path.resolve(webDist, rel);
  return (
    candidate.startsWith(path.resolve(webDist) + path.sep) &&
    fs.existsSync(candidate) &&
    fs.statSync(candidate).isFile()
  );
}

const HOP_BY_HOP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailers',
  'http2-settings',
  'accept-encoding',
]);

const NESTED_IFRAME_FETCH_GUARD =
  '<script>(function(){if(window.self===window.top)return;var d=Object.defineProperty;Object.defineProperty=function(t,p,a){if(t===window&&p==="fetch")return t;return d.call(Object,t,p,a);};})();</script>';

const ARCHON_ROUTE_PERSIST_SCRIPT =
  '<script>(function(){try{var k="mc.archon.lastRoute";function save(){var p=location.pathname+location.search+location.hash;if(/^\\/(console|workflows|legacy|settings)(\\/|$)/.test(p)){try{localStorage.setItem(k,p);}catch(_){}}}var ps=history.pushState,rs=history.replaceState;history.pushState=function(){var r=ps.apply(this,arguments);save();return r;};history.replaceState=function(){var r=rs.apply(this,arguments);save();return r;};window.addEventListener("popstate",save);window.addEventListener("hashchange",save);setTimeout(save,0);}catch(_){}})();</script>';

const ARCHON_FULLWIDTH_STYLE =
  '<style id="mc-archon-fullwidth">.max-w-\\[680px\\],.max-w-\\[820px\\],.max-w-\\[940px\\],.max-w-\\[1000px\\],.max-w-\\[1100px\\],.container{max-width:none!important;width:100%!important;}</style>';

function rewriteArchonHtmlForNestedFrame(html: string): string {
  // Strip crossorigin on same-origin /assets/* tags regardless of attribute order so AI Studio preview auth cookies are sent.
  let rewritten = html.replace(
    /<(script|link)\b([^>]*)>/gi,
    (full, tag: string, attrs: string) =>
      /\b(?:src|href)="\/[^"]*"/i.test(attrs)
        ? `<${tag}${attrs.replace(/\s+crossorigin(?:="[^"]*")?/gi, '')}>`
        : full,
  );
  if (/<head\b[^>]*>/i.test(rewritten)) {
    rewritten = rewritten.replace(
      /(<head\b[^>]*>)/i,
      `$1${NESTED_IFRAME_FETCH_GUARD}${ARCHON_ROUTE_PERSIST_SCRIPT}`,
    );
  } else {
    rewritten = `${NESTED_IFRAME_FETCH_GUARD}${ARCHON_ROUTE_PERSIST_SCRIPT}${rewritten}`;
  }
  if (/<\/head>/i.test(rewritten)) {
    return rewritten.replace(/(<\/head>)/i, `${ARCHON_FULLWIDTH_STYLE}$1`);
  }
  return `${rewritten}${ARCHON_FULLWIDTH_STYLE}`;
}

function proxyToArchon(req: express.Request, res: express.Response, targetPath: string): void {
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, val] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower)) continue;
    if ((req.method === 'GET' || req.method === 'HEAD') && lower === 'content-length') continue;
    if (val !== undefined) headers[key] = val;
  }
  headers.host = `127.0.0.1:${ARCHON_WEB_PORT}`;

  const isAuthGetSession = req.path === '/api/auth/get-session' && req.method === 'GET';

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: ARCHON_WEB_PORT,
      path: targetPath,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      const contentType = String(proxyRes.headers['content-type'] || '');
      // Better Auth returns empty 200 text/html when web auth is disabled; return clean null JSON so UI never hangs or errors parsing HTML.
      if (isAuthGetSession && contentType.includes('text/html')) {
        proxyRes.resume();
        res.status(200).json(null);
        return;
      }

      if (contentType.includes('text/html')) {
        const chunks: Buffer[] = [];
        proxyRes.on('data', (chunk: Buffer | string) => {
          chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
        });
        proxyRes.on('end', () => {
          if (res.headersSent) return;
          const rawHtml = Buffer.concat(chunks).toString('utf-8');
          const rewritten = rewriteArchonHtmlForNestedFrame(rawHtml);
          res.status(proxyRes.statusCode || 200);
          for (const [key, val] of Object.entries(proxyRes.headers)) {
            const lower = key.toLowerCase();
            if (
              val !== undefined &&
              lower !== 'transfer-encoding' &&
              lower !== 'content-length' &&
              lower !== 'x-frame-options'
            ) {
              res.setHeader(key, val);
            }
          }
          res.setHeader('Cache-Control', 'no-store');
          res.send(rewritten);
        });
        return;
      }

      res.status(proxyRes.statusCode || 502);
      for (const [key, val] of Object.entries(proxyRes.headers)) {
        const lower = key.toLowerCase();
        if (val !== undefined && lower !== 'transfer-encoding' && lower !== 'x-frame-options') {
          res.setHeader(key, val);
        }
      }
      if (contentType.includes('text/event-stream')) {
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('X-Accel-Buffering', 'no');
      }
      res.flushHeaders?.();
      proxyRes.pipe(res);
    },
  );

  res.on('close', () => {
    if (!res.writableFinished && !proxyReq.destroyed) {
      proxyReq.destroy();
    }
  });

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.status(503).send('Archon Web UI is still starting on port 3090...');
    }
  });

  if (req.readable && req.method !== 'GET' && req.method !== 'HEAD') {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

type SseClient = { res: express.Response; id: number };
let sseSeq = 0;
const sseClients = new Set<SseClient>();

async function readMemoryHealthPayload(): Promise<MemoryHealth> {
  if (!rehydratePromise) {
    void ensureLadybugMemoryServer();
    void ensureDecisionServer();
    void ensureArchonWebServer();
  }

  const ladybugPromise: Promise<MemoryHealth['ladybug']> = fetch(LADYBUG_HEALTH_URL, {
    signal: AbortSignal.timeout(1500),
  })
    .then(async (r) =>
      r.ok
        ? ((await r.json()) as MemoryHealth['ladybug'])
        : ({ ok: false, error: `HTTP ${r.status}` } as MemoryHealth['ladybug']),
    )
    .catch((err) => ({
      ok: false,
      error: err instanceof Error ? err.message : 'Connection refused on :3177',
    }));

  const [ladybug, codebaseMemory, mcpServers, ghData, decisionState] = await Promise.all([
    ladybugPromise,
    probeCodebaseMemory(false),
    probeMcpServers(false),
    readGitHubSnapshot(false),
    fetchDecisionHealth(),
  ]);

  const mainCiGreen = isMainCiPassing(ghData.workflowRuns);
  const statuses = BASE_WORKSPACE_CRATES.map((c) => resolveCrateStatus(c.name, mainCiGreen));
  const statusCounts = countCrateStatuses(statuses);
  const implementedCrates = statusCounts.written + statusCounts.verified;
  const activity = await buildMemoryActivityPayload(
    mcpServers,
    codebaseMemory.projects,
    Boolean(ladybug.ok),
    decisionState,
    mainCiGreen,
  );

  return {
    ok: Boolean(ladybug.ok && codebaseMemory.ok),
    checkedAt: new Date().toISOString(),
    ladybug: {
      ...ladybug,
      implementedCrates,
      statusCounts,
    },
    codebaseMemory,
    mcpServers,
    activity,
  };
}

async function broadcastLiveSnapshot(): Promise<void> {
  if (sseClients.size === 0) return;
  try {
    const [state, memoryHealth] = await Promise.all([
      buildWorkspaceState(false),
      readMemoryHealthPayload(),
    ]);
    const payload = `event: snapshot\ndata: ${JSON.stringify({ state, memoryHealth })}\n\n`;
    for (const client of sseClients) {
      if (!client.res.writableEnded) {
        client.res.write(payload);
      }
    }
  } catch {
    // Ignore transient broadcast errors
  }
}

async function syncGitReposInBackground(): Promise<void> {
  if (shuttingDown) return;
  lastUpstreamCheckAt = new Date().toISOString();
  let changed = false;
  const env = loadFactoryEnv();

  const tryFastForwardRepo = async (dirPath: string): Promise<boolean> => {
    if (!fs.existsSync(path.join(dirPath, '.git'))) return false;
    try {
      const before = (
        await execFileAsync('git', ['-C', dirPath, 'rev-parse', 'HEAD'], { env, timeout: 5000 })
      ).stdout.trim();
      await execFileAsync('git', ['-C', dirPath, 'fetch', '--depth', '1', 'origin'], {
        env,
        timeout: 15000,
      }).catch(() => undefined);
      const statusOut = (
        await execFileAsync('git', ['-C', dirPath, 'status', '--porcelain'], { env, timeout: 4000 })
      ).stdout.trim();
      if (!statusOut) {
        await execFileAsync('git', ['-C', dirPath, 'pull', '--ff-only'], {
          env,
          timeout: 15000,
        }).catch(() => undefined);
      }
      const after = (
        await execFileAsync('git', ['-C', dirPath, 'rev-parse', 'HEAD'], { env, timeout: 5000 })
      ).stdout.trim();
      return before !== after;
    } catch {
      return false;
    }
  };

  const [repoMoved, upstreamMoved] = await Promise.all([
    tryFastForwardRepo(REPO_DIR),
    tryFastForwardRepo(UPSTREAM_DIR),
  ]);

  if (repoMoved && fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
    changed = true;
    await execFileAsync(
      '/usr/local/bin/codebase-memory-mcp',
      ['cli', 'index_repository', '--repo_path', REPO_DIR],
      { env, timeout: 30000 },
    ).catch(() => undefined);
  }
  if (upstreamMoved && fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
    changed = true;
    await execFileAsync(
      '/usr/local/bin/codebase-memory-mcp',
      ['cli', 'index_repository', '--repo_path', UPSTREAM_DIR],
      { env, timeout: 45000 },
    ).catch(() => undefined);
  }
  if (changed) {
    await triggerLadybugSync();
    await broadcastLiveSnapshot();
  }
}

function startBackgroundMonitor(): void {
  // Periodic self-healing + live snapshot push every 5s / deep refresh every 60s / git & upstream sync every 10m
  let tick = 0;
  setInterval(() => {
    if (shuttingDown) return;
    tick += 1;
    void (async () => {
      try {
        if (!rehydratePromise && Date.now() - lastAutoRehydrateAt > 120_000) {
          if (await needsRuntimeHydration()) {
            lastAutoRehydrateAt = Date.now();
            monitorHealingAction = 'Self-healing runtime dependencies';
            void triggerRehydrate(false).finally(() => {
              monitorHealingAction = null;
              void broadcastLiveSnapshot();
            });
          }
        }
        ensureCodebaseMemoryKeepalive();
        if (!(await isLadybugHealthy())) {
          monitorHealingAction = 'Restarting LadybugDB memory service';
          await ensureLadybugMemoryServer();
          monitorHealingAction = null;
        }
        if (!(await isDecisionHealthy())) {
          monitorHealingAction = 'Starting local Julia-1 decision service';
          await ensureDecisionServer();
          monitorHealingAction = null;
        }
        if (!(await isArchonWebHealthy())) {
          monitorHealingAction = 'Starting Archon console service';
          await ensureArchonWebServer();
          monitorHealingAction = null;
        } else if (!archonCodebaseRegistered) {
          await ensureArchonCodebaseRegistered();
        }
        if (tick % 12 === 0) {
          await Promise.all([
            readOpenCodeFreeModels(true),
            probeMcpServers(true),
            probeCodebaseMemory(true),
          ]);
        }
        if (sseClients.size > 0) {
          await broadcastLiveSnapshot();
        }
      } catch {
        monitorHealingAction = null;
      }
    })();
  }, 5_000);

  setInterval(() => {
    void syncGitReposInBackground();
  }, 600_000);

  // Automatic unpinned upstream check & upgrade every 6 hours
  setInterval(() => {
    if (!shuttingDown && !rehydratePromise) {
      void triggerRehydrate(true, true);
    }
  }, 6 * 3600_000);
}

function resolveEditableDocTarget(rawPath: string): { rel: string; appletTarget: string } | null {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\/+/, '').trim();
  if (!clean || !clean.endsWith('.md') || clean.includes('..')) return null;
  const allowedExact = new Set([
    'MISSION.md',
    'PRD.md',
    'engineering.md',
    'UPSTREAM.md',
    'README.md',
    'FACTORY.md',
    'FACTORY_RULES.md',
    'AGENTS.md',
    'harness/END-TO-END.md',
  ]);
  const allowedPrefix =
    clean.startsWith('docs/') || clean.startsWith('factory/');
  if (!allowedExact.has(clean) && !allowedPrefix) return null;
  const appletBase = path.resolve(import.meta.dirname);
  const appletTarget = path.resolve(appletBase, clean);
  if (!appletTarget.startsWith(appletBase + path.sep)) return null;
  return { rel: clean, appletTarget };
}

async function startServer() {
  syncFactorySeedFiles();
  cleanOrphanedCbmStageFiles();
  ensureCodebaseMemoryKeepalive();
  void ensureLadybugMemoryServer();
  void ensureDecisionServer();
  void ensureArchonWebServer();
  void triggerRehydrate(false);
  startBackgroundMonitor();

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      shuttingDown = true;
      if (cbmKeepaliveProc && cbmKeepaliveProc.exitCode === null) {
        cbmKeepaliveProc.kill('SIGTERM');
      }
      if (ladybugProc && ladybugProc.exitCode === null) {
        ladybugProc.kill('SIGTERM');
      }
      if (decisionProc && decisionProc.exitCode === null) {
        decisionProc.kill('SIGTERM');
      }
      if (archonWebProc && archonWebProc.exitCode === null) {
        archonWebProc.kill('SIGTERM');
      }
      process.exit(0);
    });
  }

  const app = express();

  // Reverse-proxy Archon Web UI (/archon-ui, Archon SPA routes, and Archon APIs/SSE)
  app.use((req, res, next) => {
    const reqPath = req.path || '/';
    const referer = String(req.headers.referer || '');
    const fromArchonFrame = /\/(archon-ui|console|login|legacy|workflows|settings)(\/|$|\?)/.test(
      referer,
    );

    if (req.url === '/archon-ui' || req.url.startsWith('/archon-ui/')) {
      const stripped = req.url.replace(/^\/archon-ui/, '') || '/';
      proxyToArchon(req, res, stripped);
      return;
    }

    if (/^\/(console|login|legacy|workflows|settings)(\/|$)/.test(reqPath)) {
      proxyToArchon(req, res, req.url);
      return;
    }

    if (reqPath.startsWith('/api/')) {
      if (!MISSION_CONTROL_API_PATHS.has(reqPath) || (fromArchonFrame && reqPath === '/api/health')) {
        proxyToArchon(req, res, req.url);
        return;
      }
    }

    if (
      isArchonAssetPath(reqPath) ||
      (fromArchonFrame && (reqPath.startsWith('/assets/') || reqPath.startsWith('/favicon')))
    ) {
      proxyToArchon(req, res, req.url);
      return;
    }

    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.get('/api/events', (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const client: SseClient = { id: ++sseSeq, res };
    sseClients.add(client);

    void Promise.all([buildWorkspaceState(false), readMemoryHealthPayload()])
      .then(([state, memoryHealth]) => {
        if (!res.writableEnded) {
          res.write(`event: snapshot\ndata: ${JSON.stringify({ state, memoryHealth })}\n\n`);
        }
      })
      .catch(() => undefined);

    const keepAlive = setInterval(() => {
      if (!res.writableEnded) {
        res.write(': ping\n\n');
      }
    }, 15_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(client);
    });
  });

  app.get('/api/state', async (req, res) => {
    try {
      const refresh = req.query.refresh === '1';
      const state = await buildWorkspaceState(refresh);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build workspace state',
      });
    }
  });

  app.get('/api/memory/health', async (_req, res) => {
    res.json(await readMemoryHealthPayload());
  });

  app.get('/api/memory/activity', async (_req, res) => {
    const [cbm, mcpServers, ladybugUp, decisionState, ghData] = await Promise.all([
      probeCodebaseMemory(false),
      probeMcpServers(false),
      isLadybugHealthy(),
      fetchDecisionHealth(),
      readGitHubSnapshot(false),
    ]);
    const activity = await buildMemoryActivityPayload(
      mcpServers,
      cbm.projects,
      ladybugUp,
      decisionState,
      isMainCiPassing(ghData.workflowRuns),
    );
    res.json(activity);
  });

  app.get('/api/decision/health', async (_req, res) => {
    res.json(await fetchDecisionHealth());
  });

  app.post('/api/decision/eval', async (req, res) => {
    try {
      const upstreamRes = await fetch(DECISION_DECIDE_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body ?? {}),
        signal: AbortSignal.timeout(10000),
      });
      const payload = (await upstreamRes.json()) as Record<string, unknown>;
      res.status(upstreamRes.status).json(payload);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Decision server unavailable',
      });
    }
  });

  app.get('/api/memory/graph', async (_req, res) => {
    const ghData = await readGitHubSnapshot(false).catch(() => ghCache);
    const mainCiGreen = isMainCiPassing(ghData.workflowRuns);
    try {
      const r = await fetch(LADYBUG_GRAPH_URL, { signal: AbortSignal.timeout(2500) });
      if (r.ok) {
        const data = (await r.json()) as MemoryGraphPayload;
        const crates = (data.crates || []).map((c) => {
          const status = resolveCrateStatus(c.name, mainCiGreen);
          return {
            ...c,
            implemented: status !== 'planned',
            status,
          };
        });
        res.json({ ...data, crates });
        return;
      }
    } catch {
      // Fall through to instant deterministic local graph while LadybugDB boots
    }
    const fallback = buildLocalFallbackGraphPayload(mainCiGreen);
    res.json({
      ...fallback,
      error: 'LadybugDB warming — showing local architecture & document index',
    });
  });

  app.get('/api/documents/file', (req, res) => {
    const rel = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!rel) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    const target =
      rel === 'session.md' || rel === 'docs/session.md'
        ? resolveDocFile('docs/session.md') || resolveDocFile('session.md')
        : resolveDocFile(rel);
    if (!target) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ content: readFileSafe(target, 120000) });
  });

  app.put('/api/documents/file', async (req, res) => {
    const { path: rawPath, content } = req.body as { path?: string; content?: string };
    if (typeof rawPath !== 'string' || typeof content !== 'string') {
      res.status(400).json({ error: 'Path and content strings are required' });
      return;
    }
    const resolved = resolveEditableDocTarget(rawPath);
    if (!resolved) {
      res.status(400).json({ error: 'Document path is not editable or invalid' });
      return;
    }

    try {
      fs.mkdirSync(path.dirname(resolved.appletTarget), { recursive: true });
      fs.writeFileSync(resolved.appletTarget, content, 'utf-8');

      if (fs.existsSync(path.join(REPO_DIR, '.git'))) {
        const repoBase = path.resolve(REPO_DIR);
        const repoTarget = path.resolve(repoBase, resolved.rel);
        if (repoTarget.startsWith(repoBase + path.sep)) {
          fs.mkdirSync(path.dirname(repoTarget), { recursive: true });
          fs.writeFileSync(repoTarget, content, 'utf-8');
        }
      }

      recordLocalActivity('doc', 1);
      cachedHeatmap = null;
      const [syncRes] = await Promise.all([
        triggerLadybugSync(),
        triggerCodebaseMemoryReindex().then((ok) => {
          if (ok) recordLocalActivity('mcp', 1);
          return ok;
        }),
      ]);
      void broadcastLiveSnapshot();
      res.json({
        ok: true,
        path: resolved.rel,
        synced: syncRes.ok,
        docsIndexed: syncRes.stats?.docs ?? null,
        updatedAt: new Date().toISOString(),
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to save document',
      });
    }
  });

  app.get('/api/documents/asset', (req, res) => {
    const rel = typeof req.query.path === 'string' ? req.query.path.trim().replace(/^\/+/, '') : '';
    if (!rel || !rel.startsWith('docs/') || !/\.(png|jpe?g|webp|svg)$/i.test(rel)) {
      res.status(400).json({ error: 'Invalid asset path' });
      return;
    }
    const target = resolveDocFile(rel);
    if (!target) {
      res.status(404).json({ error: 'Asset not found' });
      return;
    }
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(target);
  });

  app.post('/api/archon/models/refresh', async (_req, res) => {
    cachedModels = null;
    cachedFreeRegistry = null;
    cachedMcp = null;
    cachedCbm = null;
    ghCache.fetchedAt = 0;
    void ensureLadybugMemoryServer();
    void ensureDecisionServer();
    void ensureArchonWebServer();
    const models = await readOpenCodeFreeModels(true);
    void broadcastLiveSnapshot();
    res.json({ ok: true, count: models.length });
  });

  app.post('/api/archon/config', async (req, res) => {
    const { tier, model } = req.body as { tier?: string; model?: string };
    if (tier !== 'large' && tier !== 'medium' && tier !== 'small') {
      res.status(400).json({ error: 'Tier must be large, medium, or small' });
      return;
    }
    const cleanModel = typeof model === 'string' ? model.trim() : '';
    if (!cleanModel || !cleanModel.includes('/')) {
      res.status(400).json({ error: 'Model must be in provider/model format' });
      return;
    }

    const allowedFreeModels = await readOpenCodeFreeModels(false);
    if (!allowedFreeModels.includes(cleanModel)) {
      res.status(400).json({
        error: `Rejected '${cleanModel}': only live-verified Free OpenCode models are permitted.`,
      });
      return;
    }

    try {
      const currentText =
        readFileSafe(ARCHON_CONFIG, 8000) || readFileSafe(SEED_ARCHON_CONFIG, 8000);
      const nextText = updateArchonTierInText(currentText, tier, cleanModel);
      fs.mkdirSync(path.dirname(ARCHON_CONFIG), { recursive: true });
      fs.writeFileSync(ARCHON_CONFIG, nextText, 'utf-8');
      void broadcastLiveSnapshot();
      res.json({ ok: true, configText: nextText });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update Archon configuration',
      });
    }
  });

  app.get('/api/github/changes', async (_req, res) => {
    try {
      const payload = await readPendingGitChanges();
      res.status(payload.ok ? 200 : 503).json(payload);
    } catch (err) {
      res.status(500).json({
        ok: false,
        branch: 'main',
        files: [],
        totalAdditions: 0,
        totalDeletions: 0,
        error: err instanceof Error ? err.message : 'Failed to read pending git changes',
      });
    }
  });

  app.post('/api/github/commit-draft', (req, res) => {
    const { message } = (req.body || {}) as { message?: string };
    if (typeof message !== 'string') {
      res.status(400).json({ error: 'Commit message string is required' });
      return;
    }
    syncRepoFromApplet();
    const saved = writePendingCommitMessage(message);
    void broadcastLiveSnapshot();
    res.json({ ok: true, message: saved });
  });

  app.post('/api/github/commit', async (req, res) => {
    if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
      res.status(503).json({ ok: false, error: 'Repository clone is still initializing' });
      return;
    }
    const bodyMsg = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const commitMsg = bodyMsg || readPendingCommitMessage();
    if (!commitMsg) {
      res.status(400).json({ ok: false, error: 'Commit message cannot be empty' });
      return;
    }

    const env = loadFactoryEnv();
    try {
      syncRepoFromApplet();
      await execFileAsync(
        'git',
        ['-C', REPO_DIR, 'config', 'user.name', 'adamosophy'],
        { env, timeout: 3000 },
      );
      await execFileAsync(
        'git',
        ['-C', REPO_DIR, 'config', 'user.email', 'eurasiansonline@gmail.com'],
        { env, timeout: 3000 },
      );
      await execFileAsync('git', ['-C', REPO_DIR, 'add', '-A'], { env, timeout: 5000 });
      const { stdout: statusOut } = await execFileAsync(
        'git',
        ['-C', REPO_DIR, 'status', '--porcelain'],
        { env, timeout: 4000 },
      );
      if (!statusOut.trim()) {
        writePendingCommitMessage('');
        void broadcastLiveSnapshot();
        res.json({
          ok: true,
          noop: true,
          message: 'Working tree is already clean — nothing new to commit.',
        });
        return;
      }

      const lines = statusOut
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const docOnly = lines.every((l) => l.includes('.md') || l.includes('docs/'));
      await execFileAsync('git', ['-C', REPO_DIR, 'commit', '-m', commitMsg], {
        env,
        timeout: 10000,
      });
      const sha = (
        await execFileAsync('git', ['-C', REPO_DIR, 'rev-parse', '--short', 'HEAD'], {
          env,
          timeout: 3000,
        })
      ).stdout.trim();

      writePendingCommitMessage('');
      recordLocalActivity(docOnly ? 'doc' : 'code', 1);
      cachedHeatmap = null;
      ghCache.fetchedAt = 0;
      await Promise.all([
        readGitHubSnapshot(true),
        triggerLadybugSync(),
        triggerCodebaseMemoryReindex().then((ok) => {
          if (ok) recordLocalActivity('mcp', 1);
          return ok;
        }),
      ]);
      void broadcastLiveSnapshot();
      res.json({ ok: true, sha, message: commitMsg });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Git commit failed',
      });
    }
  });

  app.post('/api/github/push', async (_req, res) => {
    if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
      res.status(503).json({ ok: false, error: 'Repository clone is still initializing' });
      return;
    }
    const env = loadFactoryEnv();
    const ghBin = resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']);
    const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
    try {
      syncRepoFromApplet();
      const repoStatus = await readRepoGitStatus();
      if (repoStatus.aheadCount === 0 && repoStatus.uncommittedCount > 0) {
        res.status(400).json({
          ok: false,
          error: `${repoStatus.uncommittedCount} uncommitted changes detected. Click Commit first to stage & commit before pushing.`,
        });
        return;
      }
      if (repoStatus.aheadCount === 0) {
        res.json({
          ok: true,
          noop: true,
          message: 'Branch main is already up to date with origin/main.',
        });
        return;
      }

      if (ghBin) {
        await execFileAsync(ghBin, ['auth', 'setup-git'], { env, timeout: 6000 }).catch(
          () => undefined,
        );
      }
      await execFileAsync('git', ['-C', REPO_DIR, 'pull', '--rebase', 'origin', 'main'], {
        env,
        timeout: 20000,
      });
      await execFileAsync('git', ['-C', REPO_DIR, 'push', 'origin', 'main'], {
        env,
        timeout: 25000,
      });

      const headFull = (
        await execFileAsync('git', ['-C', REPO_DIR, 'rev-parse', 'HEAD'], {
          env,
          timeout: 3000,
        })
      ).stdout.trim();
      const headMsg = (
        await execFileAsync('git', ['-C', REPO_DIR, 'log', '-1', '--pretty=%s'], {
          env,
          timeout: 3000,
        })
      ).stdout.trim();

      const pushEntry: GitHubPushEvent = {
        id: `push-${headFull.slice(0, 7)}-${Date.now()}`,
        pusher: GITHUB_OWNER,
        ref: 'refs/heads/main',
        branch: 'main',
        headSha: headFull.slice(0, 7),
        commitCount: repoStatus.aheadCount,
        message: headMsg || 'Push to main',
        timestamp: new Date().toISOString(),
        url: `https://github.com/${repoSlug}/commit/${headFull}`,
      };
      appendLocalPush(pushEntry);
      cachedHeatmap = null;
      ghCache.fetchedAt = 0;
      await readGitHubSnapshot(true);
      void broadcastLiveSnapshot();
      res.json({ ok: true, push: pushEntry });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Git push failed',
      });
    }
  });

  app.post('/api/github/workflow-run', async (_req, res) => {
    const ghBin = resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']);
    if (!ghBin) {
      res.status(503).json({ ok: false, error: 'GitHub CLI is still initializing' });
      return;
    }
    const env = loadFactoryEnv();
    const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
    try {
      await execFileAsync(
        ghBin,
        ['workflow', 'run', 'ci.yml', '--repo', repoSlug, '--ref', 'main'],
        { env, timeout: 12000 },
      );
      ghCache.fetchedAt = 0;
      await new Promise((r) => setTimeout(r, 1200));
      await readGitHubSnapshot(true);
      void broadcastLiveSnapshot();
      res.json({ ok: true, message: 'Dispatched CI workflow on main.' });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to trigger CI workflow',
      });
    }
  });

  app.post('/api/rehydrate', (_req, res) => {
    void triggerRehydrate(true, false);
    res.json({ ok: true, status: rehydrateStatus });
  });

  app.post('/api/tools/upgrade', (_req, res) => {
    void triggerRehydrate(true, true);
    res.json({ ok: true, status: rehydrateStatus });
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Excalidraw-rs Software Factory UI listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
