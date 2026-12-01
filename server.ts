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
  CrateSummary,
  GitHubCommit,
  GitHubPull,
  GitHubWorkflowRun,
  McpServerStatus,
  MemoryHealth,
  RepoDocItem,
  WorkspaceState,
} from './src/types';

const execFileAsync = promisify(execFile);

const PORT = 3000;
const ARCHON_WEB_PORT = 3090;
const GITHUB_OWNER = 'adamosophy';
const GITHUB_REPO = 'Excalidraw-rs';
const ARCHON_REV = '1cfb8fc541580fe5edf15e9a504b572bc9bb45bb';

// Keep ALL runtime checkouts, DBs, and mutable configs outside /app/applet
const RUNTIME_DIR = '/root/.factory-runtime';
const REPO_DIR = path.join(RUNTIME_DIR, 'Excalidraw-rs');
const CACHE_DIR = '/root/.factory-cache';
const SEED_DIR = path.resolve(import.meta.dirname, 'scripts/factory');
const UPSTREAM_DIR = path.join(CACHE_DIR, 'excalidraw-upstream');
const ARCHON_CHECKOUT = path.join(CACHE_DIR, 'archon', ARCHON_REV);
const ARCHON_WEB_DIST = path.join(ARCHON_CHECKOUT, 'packages/web/dist');
const ARCHON_CONFIG = path.join(RUNTIME_DIR, 'archon-home/config.yaml');
const OPENCODE_CONFIG = path.join(RUNTIME_DIR, 'opencode-config/opencode.jsonc');
const SEED_ARCHON_CONFIG = path.join(SEED_DIR, 'archon-config.yaml');
const REHYDRATE_SCRIPT = path.join(RUNTIME_DIR, 'rehydrate.sh');
const REHYDRATE_LOG = path.join(CACHE_DIR, 'rehydrate.log');
const ARCHON_WEB_LOG = path.join(CACHE_DIR, 'archon-web.log');
const FACTORY_ENV = path.join(os.homedir(), '.factory-env');
const LADYBUG_HOST = '127.0.0.1';
const LADYBUG_PORT = 3177;
const LADYBUG_HEALTH_URL = `http://${LADYBUG_HOST}:${LADYBUG_PORT}/health`;
const LADYBUG_VENV_PY = path.join(CACHE_DIR, 'ladybug-venv/bin/python');
const LADYBUG_MCP_SCRIPT = path.join(RUNTIME_DIR, 'bin/ladybug_memory_mcp.py');
const LADYBUG_LOG_FILE = path.join(CACHE_DIR, 'ladybug-memory/mcp-sse.log');

const WORKSPACE_CRATES: CrateSummary[] = [
  {
    name: 'excalidraw-math',
    path: 'crates/excalidraw-math',
    purpose: 'Phantom-typed 2D geometry, bounding boxes, coordinate spaces (pure Rust)',
  },
  {
    name: 'excalidraw-model',
    path: 'crates/excalidraw-model',
    purpose: 'Scene elements, typed IDs, undo/redo snapshots, .excalidraw schema (pure Rust)',
  },
  {
    name: 'excalidraw-rough',
    path: 'crates/excalidraw-rough',
    purpose: 'Deterministic RoughJS-parity procedural geometry seeded by Element.seed',
  },
  {
    name: 'excalidraw-engine',
    path: 'crates/excalidraw-engine',
    purpose: 'Tool state machine, pointer interaction, spatial hit-testing, bindings',
  },
  {
    name: 'excalidraw-sync',
    path: 'crates/excalidraw-sync',
    purpose: 'Loro CRDT + Willow25 delta sync, peer presence, wasm32/relay adapters',
  },
  {
    name: 'excalidraw-memory',
    path: 'crates/excalidraw-memory',
    purpose: 'LadybugDB collaborative operational memory, contextual proposals, latecomer orientation',
  },
  {
    name: 'excalidraw-pinner',
    path: 'crates/excalidraw-pinner',
    purpose: 'Native iroh-willow pinner daemon with embedded LadybugDB (lbug)',
  },
  {
    name: 'excalidraw-render',
    path: 'crates/excalidraw-render',
    purpose: 'Browser Canvas2D stroke/fill renderer over web-sys',
  },
  {
    name: 'excalidraw-io',
    path: 'crates/excalidraw-io',
    purpose: 'JSON, SVG, PNG export and IndexedDB/OPFS browser persistence',
  },
  {
    name: 'excalidraw-app',
    path: 'crates/excalidraw-app',
    purpose: 'Static Leptos CSR WASM application shell, inspector, and keyboard shortcuts',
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
    if (
      fs.existsSync(path.join(REPO_DIR, '.git')) &&
      !fs.existsSync(path.join(REPO_DIR, 'session.md')) &&
      fs.existsSync(path.join(SEED_DIR, 'session.md'))
    ) {
      fs.copyFileSync(path.join(SEED_DIR, 'session.md'), path.join(REPO_DIR, 'session.md'));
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
let archonWebProc: ChildProcess | null = null;
let archonWebStarting: Promise<void> | null = null;
let shuttingDown = false;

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
    if (await isLadybugHealthy()) return;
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

    for (let i = 0; i < 20; i += 1) {
      if (await isLadybugHealthy()) {
        if (fs.existsSync('/usr/local/bin/opencode')) {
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

async function ensureArchonWebServer(): Promise<void> {
  if (shuttingDown) return;
  if (archonWebProc && !archonWebProc.killed && archonWebProc.exitCode === null) return;
  if (archonWebStarting) return archonWebStarting;

  archonWebStarting = (async () => {
    if (await isArchonWebHealthy()) return;
    if (
      !fs.existsSync('/usr/local/bin/bun') ||
      !fs.existsSync(path.join(ARCHON_CHECKOUT, 'packages/cli/src/cli.ts')) ||
      !fs.existsSync(path.join(ARCHON_WEB_DIST, 'index.html'))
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
        path.join(ARCHON_CHECKOUT, 'packages/cli/src/cli.ts'),
        'serve',
        '--port',
        String(ARCHON_WEB_PORT),
      ],
      {
        cwd: fs.existsSync(path.join(REPO_DIR, '.git')) ? REPO_DIR : ARCHON_CHECKOUT,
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
      if (await isArchonWebHealthy()) return;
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

async function getOpenCodeVersion(): Promise<string> {
  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) return '';
  try {
    const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3000 });
    return stdout.trim();
  } catch {
    return '';
  }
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
  const hasSession =
    fs.existsSync(path.join(REPO_DIR, 'session.md')) || !fs.existsSync(path.join(SEED_DIR, 'session.md'));

  return (
    !hasOpenCodeV2 ||
    !hasCbm ||
    !fs.existsSync('/root/.archon') ||
    !fs.existsSync('/root/.config/opencode') ||
    !fs.existsSync(path.join(REPO_DIR, '.git')) ||
    !fs.existsSync(path.join(REPO_DIR, '.factory/consumer.json')) ||
    !fs.existsSync(path.join(REPO_DIR, 'MISSION.md')) ||
    !hasSession ||
    !fs.existsSync(FACTORY_ENV) ||
    !fs.existsSync(LADYBUG_VENV_PY) ||
    !hasGh ||
    !fs.existsSync(ARCHON_CHECKOUT) ||
    !fs.existsSync(path.join(ARCHON_WEB_DIST, 'index.html')) ||
    !fs.existsSync(UPSTREAM_DIR)
  );
}

function triggerRehydrate(force = false): Promise<void> {
  if (rehydratePromise) return rehydratePromise;
  syncFactorySeedFiles();

  rehydratePromise = (async () => {
    const shouldRun = force || (await needsRuntimeHydration());
    if (!shouldRun || !fs.existsSync(REHYDRATE_SCRIPT)) {
      rehydrateStatus = 'ready';
      rehydratePhase = 'Runtime ready';
      return;
    }

    rehydrateStatus = 'running';
    rehydratePhase = 'Restoring binaries, repos & MCP indexes';
    rehydrateError = '';
    fs.mkdirSync(path.dirname(REHYDRATE_LOG), { recursive: true });

    await new Promise<void>((resolve, reject) => {
      const logFd = fs.openSync(REHYDRATE_LOG, 'w');
      const child = spawn('bash', [REHYDRATE_SCRIPT], {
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
      void ensureArchonWebServer();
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

function listRepoDocuments(): RepoDocItem[] {
  const items: RepoDocItem[] = [];
  const pushIfExists = (relPath: string, kind: string) => {
    const full = path.join(REPO_DIR, relPath);
    if (fs.existsSync(full) && fs.statSync(full).isFile()) {
      items.push({
        path: relPath,
        title: extractTitle(full, path.basename(relPath)),
        kind,
      });
    }
  };

  pushIfExists('session.md', 'session');
  pushIfExists('MISSION.md', 'spec');
  pushIfExists('PRD.md', 'spec');
  pushIfExists('engineering.md', 'spec');
  pushIfExists('UPSTREAM.md', 'spec');
  pushIfExists('FACTORY.md', 'governance');
  pushIfExists('FACTORY_RULES.md', 'governance');
  pushIfExists('README.md', 'readme');
  pushIfExists('harness/END-TO-END.md', 'harness');
  pushIfExists('factory/MIGRATION.md', 'governance');
  pushIfExists('factory/RUNTIME_HOST.md', 'governance');
  pushIfExists('factory/WORKFLOW_POLICY.md', 'governance');

  const adrRoot = path.join(REPO_DIR, 'docs/adr');
  if (fs.existsSync(adrRoot)) {
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.md')) {
          const rel = path.relative(REPO_DIR, full);
          items.push({
            path: rel,
            title: extractTitle(full, entry.name),
            kind: 'adr',
          });
        }
      }
    };
    walk(adrRoot);
  }

  return items;
}

interface CachedGitHubState {
  fetchedAt: number;
  commits: GitHubCommit[];
  pulls: GitHubPull[];
  workflowRuns: GitHubWorkflowRun[];
  error?: string;
}

let ghCache: CachedGitHubState = {
  fetchedAt: 0,
  commits: [],
  pulls: [],
  workflowRuns: [],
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
    const [commitsRes, prsRes, runsRes] = await Promise.all([
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/commits?per_page=10`],
        { env, timeout: 8000 },
      ),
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

    ghCache = {
      fetchedAt: Date.now(),
      commits,
      pulls,
      workflowRuns,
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
    const { stdout } = await execFileAsync(bin, ['mcp', 'list'], {
      env: loadFactoryEnv(),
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
    if (servers.length > 0) {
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
  try {
    const { stdout } = await execFileAsync(
      '/usr/local/bin/codebase-memory-mcp',
      ['cli', 'list_projects'],
      { cwd: RUNTIME_DIR, env: loadFactoryEnv(), timeout: 8000 },
    );
    const data: MemoryHealth['codebaseMemory'] = {
      ok: true,
      projects: parseCbmProjects(stdout),
    };
    cachedCbm = { fetchedAt: Date.now(), data };
    return data;
  } catch (err) {
    return {
      ok: false,
      projects: [],
      error: err instanceof Error ? err.message : 'codebase-memory-mcp unavailable',
    };
  }
}

async function buildWorkspaceState(refreshGitHub = false): Promise<WorkspaceState> {
  const repoDirExists = fs.existsSync(path.join(REPO_DIR, '.git'));
  const upstreamDirExists = fs.existsSync(path.join(UPSTREAM_DIR, '.git'));
  const env = loadFactoryEnv();

  const [ocVersion, opencodeModels, repoBranch, repoHeadSha, ghData, needsMore, webReady] = await Promise.all([
    getOpenCodeVersion(),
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
    needsRuntimeHydration(),
    isArchonWebHealthy(),
  ]);

  const configText =
    readFileSafe(ARCHON_CONFIG, 8000) || readFileSafe(SEED_ARCHON_CONFIG, 8000);
  const { assistant, tiers } = parseArchonConfig(configText);
  const opencodeV2Valid = /(?:^|\s)v?2\./.test(ocVersion);

  const computedBootstrapStatus: BootstrapStatus['status'] =
    rehydrateStatus === 'running'
      ? 'running'
      : rehydrateStatus === 'error'
        ? 'error'
        : needsMore
          ? 'idle'
          : 'ready';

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
            ? 'Pending rehydration'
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
    archon: {
      installed: fs.existsSync(ARCHON_CHECKOUT),
      revision: ARCHON_REV,
      assistant,
      opencodeVersion: ocVersion || 'Not installed',
      opencodeV2Valid,
      opencodeModels,
      tiers,
      configText,
      webReady,
      webPort: ARCHON_WEB_PORT,
    },
    crates: WORKSPACE_CRATES,
    documents: repoDirExists ? listRepoDocuments() : [],
    github: {
      owner: GITHUB_OWNER,
      repo: GITHUB_REPO,
      authenticated: Boolean(env.GITHUB_PAT || env.GH_TOKEN),
      opencodeKeyPresent: Boolean(env.OPENCODE_API_KEY),
      geminiKeyPresent: Boolean(env.GEMINI_API_KEY),
      error: ghData.error,
      commits: ghData.commits,
      pulls: ghData.pulls,
      workflowRuns: ghData.workflowRuns,
    },
    pagesUrl: `https://${GITHUB_OWNER}.github.io/${GITHUB_REPO}/`,
  };
}

function proxyToArchon(req: express.Request, res: express.Response, targetPath: string): void {
  const headers: http.OutgoingHttpHeaders = { ...req.headers };
  headers.host = `127.0.0.1:${ARCHON_WEB_PORT}`;
  delete headers['accept-encoding'];

  const proxyReq = http.request(
    {
      hostname: '127.0.0.1',
      port: ARCHON_WEB_PORT,
      path: targetPath,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      res.status(proxyRes.statusCode || 502);
      for (const [key, val] of Object.entries(proxyRes.headers)) {
        if (val !== undefined && key.toLowerCase() !== 'transfer-encoding') {
          res.setHeader(key, val);
        }
      }
      proxyRes.pipe(res);
    },
  );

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

async function startServer() {
  syncFactorySeedFiles();
  void ensureLadybugMemoryServer();
  void ensureArchonWebServer();
  void triggerRehydrate(false);

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      shuttingDown = true;
      if (ladybugProc && ladybugProc.exitCode === null) {
        ladybugProc.kill('SIGTERM');
      }
      if (archonWebProc && archonWebProc.exitCode === null) {
        archonWebProc.kill('SIGTERM');
      }
      process.exit(0);
    });
  }

  const app = express();

  // Reverse-proxy Archon Web UI (/archon-ui and Archon iframe requests) before Mission Control body/Vite handlers
  app.use((req, res, next) => {
    const referer = String(req.headers.referer || '');
    const fromArchonFrame = referer.includes('/archon-ui');

    if (req.url === '/archon-ui' || req.url.startsWith('/archon-ui/')) {
      const stripped = req.url.replace(/^\/archon-ui/, '') || '/';
      proxyToArchon(req, res, stripped);
      return;
    }

    if (
      fromArchonFrame &&
      (req.url.startsWith('/api/') ||
        req.url.startsWith('/assets/') ||
        req.url.startsWith('/favicon'))
    ) {
      proxyToArchon(req, res, req.url);
      return;
    }

    next();
  });

  app.use(express.json());

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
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
    if (!rehydratePromise) {
      void ensureLadybugMemoryServer();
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

    const [ladybug, codebaseMemory, mcpServers] = await Promise.all([
      ladybugPromise,
      probeCodebaseMemory(false),
      probeMcpServers(false),
    ]);

    const payload: MemoryHealth = {
      ok: Boolean(ladybug.ok && codebaseMemory.ok),
      checkedAt: new Date().toISOString(),
      ladybug,
      codebaseMemory,
      mcpServers,
    };
    res.json(payload);
  });

  app.get('/api/documents/file', (req, res) => {
    const rel = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!rel) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    const base = path.resolve(REPO_DIR);
    const target = path.resolve(base, rel);
    if (!target.startsWith(base + path.sep) || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.status(404).json({ error: 'Document not found' });
      return;
    }
    res.json({ content: readFileSafe(target, 120000) });
  });

  app.post('/api/archon/models/refresh', async (_req, res) => {
    cachedModels = null;
    cachedFreeRegistry = null;
    cachedMcp = null;
    cachedCbm = null;
    ghCache.fetchedAt = 0;
    void ensureLadybugMemoryServer();
    void ensureArchonWebServer();
    const models = await readOpenCodeFreeModels(true);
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
      res.json({ ok: true, configText: nextText });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update Archon configuration',
      });
    }
  });

  app.post('/api/rehydrate', (_req, res) => {
    void triggerRehydrate(true);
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
