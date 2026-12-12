import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import os from 'node:os';
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promisify } from 'node:util';
import type {
  ArchonTiers,
  BootstrapStatus,
  CodebaseRepoStats,
  CrateBuildStatus,
  CrateStatusCounts,
  CrateSummary,
  DailyActivityCell,
  DecisionModelState,
  GatewaySessionStatus,
  GitHubAuthStatus,
  GitHubAuthUser,
  GitHubCommit,
  GitHubPagesStatus,
  GitHubPull,
  GitHubPushEvent,
  GitHubWorkflowRun,
  LadybugVolumesSummary,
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
  MemoryLayerMode,
  MemoryLesson,
  MemoryUpstreamMap,
  ModuleCoverageItem,
  MonitorStatus,
  PendingChangeFile,
  PendingChangesPayload,
  PendingChangeStatus,
  PendingSideBySideRow,
  ProjectMemoryProfile,
  RepoDocItem,
  RetrievalMetrics,
  ToolInventorySummary,
  WorkspaceState,
} from './src/types';

const execFileAsync = promisify(execFile);

const PORT = 3000;
const ARCHON_WEB_PORT = Number(process.env.ARCHON_WEB_PORT || 3090);
const GITHUB_OWNER = 'adamosophy';
const GITHUB_REPO = 'Excalidraw-rs';

const IS_GATEWAY_MODE = process.env.FACTORY_GATEWAY_MODE === '1';
const IS_SYSTEMD_MANAGED = process.env.FACTORY_SYSTEMD_MANAGED === '1';
const IS_LOW_RAM = process.env.FACTORY_LOW_RAM === '1';
const LISTEN_HOST = IS_GATEWAY_MODE ? (process.env.FACTORY_GATEWAY_HOST || '127.0.0.1') : '0.0.0.0';
const LISTEN_PORT = IS_GATEWAY_MODE ? Number(process.env.FACTORY_GATEWAY_PORT || 3080) : PORT;
const BASE_PREFIX = (() => {
  const raw = (process.env.FACTORY_BASE_PREFIX || '').trim();
  if (!raw || raw === '/') return '';
  return '/' + raw.replace(/^\/+|\/+$/g, '');
})();

// Parameterized runtime checkouts, DBs, and mutable configs (supports both AI Studio container and /opt/exofactory VPS)
const FACTORY_HOME = process.env.FACTORY_HOME || os.homedir() || '/root';
const RUNTIME_DIR = process.env.FACTORY_RUNTIME_DIR || '/root/.factory-runtime';
const REPO_DIR = process.env.EXCALIDRAW_RS_ROOT || path.join(RUNTIME_DIR, 'Excalidraw-rs');
const CACHE_DIR = process.env.FACTORY_CACHE_DIR || '/root/.factory-cache';
const SEED_DIR = process.env.FACTORY_SEED_DIR || path.resolve(import.meta.dirname, 'scripts/factory');
const UPSTREAM_DIR = path.join(CACHE_DIR, 'excalidraw-upstream');
const ARCHON_CACHE_DIR = path.join(CACHE_DIR, 'archon');
const ARCHON_CURRENT_JSON = path.join(ARCHON_CACHE_DIR, 'current.json');
const ARCHON_CONFIG = path.join(RUNTIME_DIR, 'archon-home/config.yaml');
const OPENCODE_CONFIG = path.join(RUNTIME_DIR, 'opencode-config/opencode.jsonc');
const SEED_ARCHON_CONFIG = path.join(SEED_DIR, 'archon-config.yaml');
const REHYDRATE_SCRIPT = path.join(RUNTIME_DIR, 'rehydrate.sh');
const REHYDRATE_LOG = path.join(CACHE_DIR, 'rehydrate.log');
const ARCHON_WEB_LOG = path.join(CACHE_DIR, 'archon-web.log');
const FACTORY_ENV =
  process.env.FACTORY_REMOTE_ENV_FILE ||
  (fs.existsSync('/etc/exofactory/env')
    ? '/etc/exofactory/env'
    : path.join(FACTORY_HOME, '.factory-env'));
const LADYBUG_HOST = '127.0.0.1';
const LADYBUG_PORT = 3177;
const LADYBUG_BASE_URL = `http://${LADYBUG_HOST}:${LADYBUG_PORT}`;
const LADYBUG_HEALTH_URL = `${LADYBUG_BASE_URL}/health`;
const LADYBUG_VOLUMES_URL = `${LADYBUG_BASE_URL}/volumes`;
const LADYBUG_ACTIVITY_URL = `${LADYBUG_BASE_URL}/activity`;
const LADYBUG_GRAPH_URL = `${LADYBUG_BASE_URL}/graph`;
const LADYBUG_SYNC_URL = `${LADYBUG_BASE_URL}/sync`;
const LADYBUG_PID_FILE = process.env.LADYBUG_PID_FILE || '/tmp/ladybug-mcp.pid';
const LADYBUG_VENV_PY = path.join(CACHE_DIR, 'ladybug-venv/bin/python');
const LADYBUG_MCP_SCRIPT = path.join(RUNTIME_DIR, 'bin/ladybug_memory_mcp.py');
const SESSION_DBOS_SCRIPT = path.join(RUNTIME_DIR, 'bin/session_dbos.py');
const LADYBUG_DB_PATH =
  process.env.LADYBUG_DB_PATH ||
  path.join(CACHE_DIR, 'ladybug-memory', `${GITHUB_REPO.toLowerCase()}.lbug`);
const LADYBUG_LOG_FILE = path.join(CACHE_DIR, 'ladybug-memory/mcp-sse.log');

interface ServerAuthSession {
  token: string;
  user: GitHubAuthUser;
  githubAccessToken: string;
  installationId?: string;
  installationToken?: string;
  installationTokenExpiresAt?: string | null;
  projects: ProjectMemoryProfile[];
  selectedProjectId: string;
  selectedLayer: MemoryLayerMode;
  selectedBranch: string;
  createdAt: number;
}

const BOOTSTRAP_PROJECT: ProjectMemoryProfile = {
  id: GITHUB_REPO.toLowerCase(),
  name: GITHUB_REPO,
  repoSlug: `${GITHUB_OWNER}/${GITHUB_REPO}`,
  githubRepoId: GITHUB_REPO.toLowerCase(),
  defaultBranch: 'main',
  ladybugDb: path.basename(LADYBUG_DB_PATH),
  cbmDbPath: `${GITHUB_REPO.toLowerCase()}.db`,
  canWriteCanonical: true,
  source: 'bootstrap',
};

interface DeviceFlowState {
  deviceCode: string;
  intervalSec: number;
  expiresAt: number;
  openerOrigin: string;
  clientId: string;
  clientSecret: string;
  mode: GitHubOAuthMode;
  createdAt: number;
  lastPollAt: number;
}

interface RememberedAuthGrant {
  grantToken: string;
  user: GitHubAuthUser;
  githubAccessToken: string;
  installationId?: string;
  installationToken?: string;
  installationTokenExpiresAt?: string | null;
  projects: ProjectMemoryProfile[];
  selectedProjectId: string;
  selectedLayer: MemoryLayerMode;
  selectedBranch: string;
  updatedAt: number;
  expiresAt?: number;
}

const COOKIE_PERSIST_MAX_AGE_SEC = 400 * 24 * 60 * 60;
const oauthPendingStates = new Map<string, { createdAt: number; openerOrigin: string; mode: GitHubOAuthMode; remember: boolean }>();
const deviceFlowStates = new Map<string, DeviceFlowState>();
const authSessions = new Map<string, ServerAuthSession>();
const rememberedGrants = new Map<string, RememberedAuthGrant>();
let authStoreLoaded = false;
let defaultSelection: { projectId: string; layer: MemoryLayerMode; branch: string } = {
  projectId: BOOTSTRAP_PROJECT.id,
  layer: 'canonical',
  branch: 'main',
};

function sanitizeVolumeSegment(raw: string | undefined, fallback: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^[.-]+|[.-]+$/g, '')
    .slice(0, 80)
    .toLowerCase();
  return cleaned || fallback;
}

const GATEWAY_SESSION_COOKIE = 'exofactory_gw_session';
const GITHUB_SESSION_COOKIE = 'exofactory_gh_session';
const GITHUB_REMEMBER_COOKIE = 'exofactory_gh_remember';
const EPHEMERAL_COOKIE_SECRET = crypto.randomBytes(32).toString('hex');
const gatewayLoginAttempts = new Map<string, { count: number; resetAt: number }>();

function resolveAppPublicOrigin(req?: express.Request): string {
  const env = loadFactoryEnv();
  const configuredRaw = (env.APP_URL || '').trim().replace(/\/+$/, '');
  let configuredOrigin = '';
  if (configuredRaw) {
    try {
      const parsed = new URL(configuredRaw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        configuredOrigin = parsed.origin;
      }
    } catch {
      // ignore invalid APP_URL
    }
  }
  if (req) {
    const rawHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    const rawProto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim().toLowerCase();
    if (rawHost) {
      const hostnameOnly = rawHost.split(':')[0].toLowerCase();
      const isLoopback = hostnameOnly === '127.0.0.1' || hostnameOnly === 'localhost' || hostnameOnly === '::1';
      if (!isLoopback) {
        const useHttps =
          rawProto === 'https' ||
          hostnameOnly.endsWith('.run.app') ||
          hostnameOnly.endsWith('.exosystems.net') ||
          configuredOrigin.startsWith('https://');
        return `${useHttps ? 'https' : 'http'}://${rawHost}`;
      }
      if (!configuredOrigin) {
        return `${rawProto === 'https' ? 'https' : 'http'}://${rawHost}`;
      }
    }
  }
  if (configuredOrigin) return configuredOrigin;
  return `http://127.0.0.1:${PORT}`;
}

function isAllowedOpenerOrigin(origin: string, req?: express.Request): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.run.app')) return true;
    if (parsed.protocol === 'https:' && parsed.hostname.endsWith('.exosystems.net')) return true;
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true;
    }
    const appOrigin = resolveAppPublicOrigin(req);
    if (parsed.origin === appOrigin) return true;
  } catch {
    // invalid origin
  }
  return false;
}

function parseCookies(req?: express.Request): Record<string, string> {
  const out: Record<string, string> = {};
  if (!req) return out;
  const raw = String(req.headers.cookie || '');
  if (!raw) return out;
  for (const part of raw.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const val = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function getCookieSigningSecret(): Buffer {
  const env = loadFactoryEnv();
  const base = (env.FACTORY_REMOTE_TOKEN || env.GITHUB_CLIENT_SECRET || EPHEMERAL_COOKIE_SECRET).trim();
  return crypto.createHash('sha256').update(`exofactory-cookie:${base}`).digest();
}

function signCookiePayload(payload: Record<string, unknown>): string {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const sig = crypto.createHmac('sha256', getCookieSigningSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedCookiePayload<T extends { exp?: number }>(rawValue?: string): T | null {
  if (!rawValue || !rawValue.includes('.')) return null;
  const [encoded, sig] = rawValue.split('.', 2);
  if (!encoded || !sig) return null;
  const expected = crypto.createHmac('sha256', getCookieSigningSecret()).update(encoded).digest('base64url');
  const a = Buffer.from(sig, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf-8')) as T;
    if (!parsed) return null;
    if (typeof parsed.exp === 'number' && parsed.exp <= Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isSecureCookieRequest(req: express.Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || '').split(',')[0].trim().toLowerCase();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
  const hostnameOnly = host.split(':')[0];
  if (hostnameOnly === '127.0.0.1' || hostnameOnly === 'localhost' || hostnameOnly === '::1') {
    return req.secure || proto === 'https';
  }
  return req.secure || proto === 'https' || resolveAppPublicOrigin(req).startsWith('https://');
}

function buildCookieHeader(name: string, value: string, maxAgeSec: number, secure: boolean): string {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    'HttpOnly',
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
  ];
  if (secure) attrs.push('Secure');
  return attrs.join('; ');
}

function appendSetCookie(res: express.Response, cookieLine: string): void {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) {
    res.setHeader('Set-Cookie', [cookieLine]);
  } else if (Array.isArray(prev)) {
    res.setHeader('Set-Cookie', [...prev.map(String), cookieLine]);
  } else {
    res.setHeader('Set-Cookie', [String(prev), cookieLine]);
  }
}

function getAuthStorePath(): string {
  return path.join(CACHE_DIR, 'auth-sessions.enc');
}

function getAuthStoreCipherKey(): Buffer {
  return crypto.createHash('sha256').update(getCookieSigningSecret()).digest();
}

function loadPersistedAuthStore(): void {
  if (authStoreLoaded) return;
  authStoreLoaded = true;
  const storePath = getAuthStorePath();
  if (!fs.existsSync(storePath)) return;
  try {
    const raw = fs.readFileSync(storePath, 'utf-8').trim();
    const parts = raw.split('.');
    if (parts.length !== 4 || parts[0] !== 'v1') return;
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const ciphertext = Buffer.from(parts[3], 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', getAuthStoreCipherKey(), iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf-8');
    const parsed = JSON.parse(plaintext) as {
      sessions?: ServerAuthSession[];
      grants?: RememberedAuthGrant[];
    };
    for (const sess of parsed.sessions || []) {
      if (sess?.token && typeof sess.createdAt === 'number') {
        authSessions.set(sess.token, sess);
      }
    }
    for (const grant of parsed.grants || []) {
      if (grant?.grantToken && grant.user?.login) {
        rememberedGrants.set(grant.grantToken, grant);
      }
    }
  } catch {
    // Ignore unreadable/stale encrypted store after key rotation
  }
}

function getOwnerLoginsSet(): Set<string> {
  const raw = (loadFactoryEnv().FACTORY_OWNER_LOGINS || GITHUB_OWNER || 'adamosophy').trim();
  const entries = raw
    .split(',')
    .map((v) => v.trim().toLowerCase())
    .filter(Boolean);
  return new Set(entries.length > 0 ? entries : ['adamosophy']);
}

function persistAuthStore(): void {
  loadPersistedAuthStore();
  try {
    const storePath = getAuthStorePath();
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    const payload = JSON.stringify({
      sessions: Array.from(authSessions.values()),
      grants: Array.from(rememberedGrants.values()),
    });
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', getAuthStoreCipherKey(), iv);
    const encrypted = Buffer.concat([cipher.update(payload, 'utf-8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    const serialized = `v1.${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}\n`;
    const tmpPath = `${storePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmpPath, serialized, { mode: 0o600, encoding: 'utf-8' });
    fs.renameSync(tmpPath, storePath);
  } catch (err) {
    console.error('Failed to persist encrypted auth store:', err instanceof Error ? err.message : err);
  }
}

function isOperatorCookieValid(req?: express.Request): boolean {
  if (!req) return false;
  const cookies = parseCookies(req);
  const parsed = verifySignedCookiePayload<{ t?: string; exp?: number }>(cookies[GATEWAY_SESSION_COOKIE]);
  return Boolean(parsed && parsed.t === 'gw');
}

function getSessionFromReq(req?: express.Request): ServerAuthSession | null {
  loadPersistedAuthStore();
  if (!req) return null;
  let rawToken = String(req.headers['x-github-session'] || '').trim();
  if (!rawToken) {
    const cookies = parseCookies(req);
    const parsed = verifySignedCookiePayload<{ t?: string; s?: string; exp?: number }>(cookies[GITHUB_SESSION_COOKIE]);
    if (parsed && parsed.t === 'gh' && typeof parsed.s === 'string') {
      rawToken = parsed.s.trim();
    }
  }
  if (!rawToken) return null;
  return authSessions.get(rawToken) || null;
}

function getRememberGrantTokenFromReq(req?: express.Request): string {
  if (!req) return '';
  const cookies = parseCookies(req);
  const parsed = verifySignedCookiePayload<{ t?: string; g?: string; exp?: number }>(cookies[GITHUB_REMEMBER_COOKIE]);
  if (parsed && parsed.t === 'gh_rem' && typeof parsed.g === 'string') {
    return parsed.g.trim();
  }
  return '';
}

type GitHubOAuthMode = 'oauth' | 'app';

function resolveGitHubOAuthCredentials(
  env: NodeJS.ProcessEnv,
  mode: GitHubOAuthMode = 'oauth',
): { clientId: string; clientSecret: string } {
  if (mode === 'app') {
    return {
      clientId: (env.GITHUB_APP_CLIENT_ID || env.GITHUB_CLIENT_ID || '').trim(),
      clientSecret: (env.GITHUB_APP_CLIENT_SECRET || env.GITHUB_CLIENT_SECRET || '').trim(),
    };
  }
  return {
    clientId: (env.GITHUB_CLIENT_ID || env.GITHUB_APP_CLIENT_ID || '').trim(),
    clientSecret: (env.GITHUB_CLIENT_SECRET || env.GITHUB_APP_CLIENT_SECRET || '').trim(),
  };
}

function normalizeInstallationId(raw: unknown): string {
  const value = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : '';
  return /^\d{1,20}$/.test(value) ? value : '';
}

function hasGitHubAppPrivateKeyConfig(env: NodeJS.ProcessEnv): boolean {
  return Boolean((env.GITHUB_APP_PRIVATE_KEY_PATH || '').trim() || (env.GITHUB_APP_PRIVATE_KEY || '').trim());
}

function resolveGitHubAppPrivateKeyPem(env: NodeJS.ProcessEnv = loadFactoryEnv()): string {
  const pathValue = (env.GITHUB_APP_PRIVATE_KEY_PATH || '').trim();
  const inlineValue = (env.GITHUB_APP_PRIVATE_KEY || '').trim();
  const isPem = inlineValue.includes('-----BEGIN');
  const raw = pathValue || inlineValue;
  if (!raw) return '';
  if (!pathValue && isPem) return raw.replace(/\\n/g, '\n');

  const resolved = path.isAbsolute(raw) ? raw : path.resolve(FACTORY_HOME, raw);
  let stat: fs.Stats;
  try {
    stat = fs.statSync(resolved);
  } catch {
    throw new Error('GitHub App private key file is not readable.');
  }
  if (!stat.isFile()) throw new Error('GitHub App private key path is not a file.');
  if (stat.mode & 0o077) {
    throw new Error('GitHub App private key file must be readable only by its owner (mode 0600).');
  }
  let pem: string;
  try {
    pem = fs.readFileSync(resolved, 'utf8');
  } catch {
    throw new Error('GitHub App private key file is not readable.');
  }
  if (!pem.includes('-----BEGIN')) throw new Error('GitHub App private key file does not contain a PEM key.');
  return pem;
}

function createGitHubAppJwt(env: NodeJS.ProcessEnv = loadFactoryEnv()): string {
  const issuer = (env.GITHUB_APP_ID || env.GITHUB_APP_CLIENT_ID || '').trim();
  const pem = resolveGitHubAppPrivateKeyPem(env);
  if (!issuer || !pem) throw new Error('GitHub App JWT issuer or private key is not configured.');
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: issuer }),
  ).toString('base64url');
  const signingInput = `${header}.${payload}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(signingInput), pem);
  return `${signingInput}.${signature.toString('base64url')}`;
}

async function mintGitHubInstallationToken(
  installationId: string,
  env: NodeJS.ProcessEnv = loadFactoryEnv(),
): Promise<{ token: string; expiresAt: string | null }> {
  const jwt = createGitHubAppJwt(env);
  const tokenRes = await fetch(
    `https://api.github.com/app/installations/${encodeURIComponent(installationId)}/access_tokens`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${jwt}`,
        'Content-Type': 'application/json',
        'User-Agent': 'ExoFactory',
        'X-GitHub-Api-Version': '2026-03-10',
      },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    },
  );
  if (!tokenRes.ok) throw new Error(`GitHub installation token request returned HTTP ${tokenRes.status}`);
  const payload = (await tokenRes.json()) as { token?: string; expires_at?: string };
  const token = (payload.token || '').trim();
  if (!token) throw new Error('GitHub installation token response did not include a token.');
  return { token, expiresAt: payload.expires_at || null };
}

function getGitHubAuthStatus(req?: express.Request): GitHubAuthStatus {
  const env = loadFactoryEnv();
  const clientId = (env.GITHUB_CLIENT_ID || '').trim();
  const clientSecret = (env.GITHUB_CLIENT_SECRET || '').trim();
  const appOAuth = resolveGitHubOAuthCredentials(env, 'app');
  const appSlug = (env.GITHUB_APP_SLUG || '').trim();
  const oauthConfigured = Boolean(clientId && clientSecret);
  const appOAuthConfigured = Boolean(appOAuth.clientId && appOAuth.clientSecret);
  const deviceCreds = resolveGitHubOAuthCredentials(env);
  const deviceFlowConfigured = Boolean(
    oauthConfigured || appOAuthConfigured || (deviceCreds.clientId && deviceCreds.clientSecret),
  );
  const installationTokenConfigured = Boolean(
    ((env.GITHUB_APP_ID || '').trim() || (env.GITHUB_APP_CLIENT_ID || '').trim()) &&
      hasGitHubAppPrivateKeyConfig(env),
  );
  const appWebhookConfigured = Boolean((env.GITHUB_APP_WEBHOOK_SECRET || '').trim());
  const appConfigured = Boolean(appSlug);
  const callbackUrl = `${resolveAppPublicOrigin(req)}/api/auth/github/callback`;
  const installUrl = appSlug ? `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new` : null;
  const session = getSessionFromReq(req);
  return {
    configured: oauthConfigured || appOAuthConfigured || appConfigured || installationTokenConfigured,
    oauthConfigured,
    appOAuthConfigured,
    deviceFlowConfigured,
    installationTokenConfigured,
    appWebhookConfigured,
    appConfigured,
    appSlug: appSlug || null,
    callbackUrl,
    installUrl,
    authenticated: Boolean(session),
    user: session?.user ?? null,
    installationId: session?.installationId ?? null,
    installationTokenPresent: Boolean(session?.installationToken),
  };
}

interface ActiveVolumeContext {
  repoId: string;
  layer: MemoryLayerMode;
  userId: string;
  branch: string;
  activeProject: ProjectMemoryProfile;
  projects: ProjectMemoryProfile[];
  canWriteCanonical: boolean;
}

function resolveActiveVolumeContext(req?: express.Request): ActiveVolumeContext {
  const session = getSessionFromReq(req);
  const projects = session && session.projects.length > 0 ? session.projects : [BOOTSTRAP_PROJECT];
  const headerRepo = req ? String(req.headers['x-exo-repo-id'] || req.query?.repoId || '').trim() : '';
  const headerLayer = req ? String(req.headers['x-exo-memory-layer'] || req.query?.layer || '').trim() : '';
  const headerUser = req ? String(req.headers['x-exo-user-id'] || req.query?.userId || '').trim() : '';
  const headerBranch = req ? String(req.headers['x-exo-branch'] || req.query?.branch || '').trim() : '';

  const selectedProjectId = headerRepo || session?.selectedProjectId || defaultSelection.projectId;
  const matchedProject =
    projects.find(
      (p) =>
        p.id === selectedProjectId ||
        p.githubRepoId === selectedProjectId ||
        p.repoSlug.toLowerCase() === selectedProjectId.toLowerCase(),
    ) || projects[0];

  const layer: MemoryLayerMode =
    (headerLayer || session?.selectedLayer || defaultSelection.layer) === 'overlay' ? 'overlay' : 'canonical';
  const branch = sanitizeVolumeSegment(
    headerBranch || session?.selectedBranch || defaultSelection.branch || matchedProject.defaultBranch,
    'main',
  );
  const repoId = sanitizeVolumeSegment(matchedProject.githubRepoId || matchedProject.id, BOOTSTRAP_PROJECT.id);
  const userId = sanitizeVolumeSegment(
    session ? String(session.user.id) : IS_GATEWAY_MODE && headerUser ? headerUser : 'anonymous',
    'anonymous',
  );

  return {
    repoId,
    layer,
    userId,
    branch,
    activeProject: matchedProject,
    projects,
    canWriteCanonical: matchedProject.canWriteCanonical !== false,
  };
}

function buildLadybugVolumeUrl(baseUrl: string, ctx: ActiveVolumeContext): string {
  const url = new URL(baseUrl);
  url.searchParams.set('repoId', ctx.repoId);
  url.searchParams.set('layer', ctx.layer);
  url.searchParams.set('userId', ctx.userId);
  url.searchParams.set('branch', ctx.branch);
  return url.toString();
}

function buildRemoteVolumeHeaders(ctx: ActiveVolumeContext): Record<string, string> {
  return {
    'X-Exo-Repo-Id': ctx.repoId,
    'X-Exo-Memory-Layer': ctx.layer,
    'X-Exo-User-Id': ctx.userId,
    'X-Exo-Branch': ctx.branch,
  };
}

async function readLocalLadybugVolumes(): Promise<LadybugVolumesSummary> {
  try {
    const r = await fetch(LADYBUG_VOLUMES_URL, { signal: AbortSignal.timeout(1200) });
    if (r.ok) {
      return (await r.json()) as LadybugVolumesSummary;
    }
  } catch {
    // fallback summary when LadybugDB daemon is stopped/standby
  }
  return {
    ok: false,
    idleUnloadSec: Number(process.env.LADYBUG_IDLE_UNLOAD_SEC || (IS_LOW_RAM ? 900 : 0)),
    maxOpenDbs: Number(process.env.LADYBUG_MAX_OPEN_DBS || (IS_LOW_RAM ? 3 : 8)),
    openCount: 0,
    openVolumes: [],
    knownVolumes: [],
  };
}

function resolveSessionDbosScript(): string {
  return fs.existsSync(SESSION_DBOS_SCRIPT)
    ? SESSION_DBOS_SCRIPT
    : path.join(SEED_DIR, 'session_dbos.py');
}

function runSessionDbosCli<T>(
  args: string[],
  stdinPayload?: unknown,
): Promise<{ status: number; data: T }> {
  return new Promise((resolve) => {
    const scriptPath = resolveSessionDbosScript();
    if (!fs.existsSync(scriptPath)) {
      resolve({
        status: 503,
        data: { ok: false, error: 'DBOS session engine script not found' } as unknown as T,
      });
      return;
    }
    const pythonBin = fs.existsSync(LADYBUG_VENV_PY) ? LADYBUG_VENV_PY : 'python3';
    const child = spawn(pythonBin, [scriptPath, ...args], {
      env: { ...withOpenCodeConfigEnv(loadFactoryEnv()), FACTORY_CACHE_DIR: CACHE_DIR },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    }, 15000);
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({
        status: 500,
        data: { ok: false, error: err.message } as unknown as T,
      });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(stdout.trim() || '{}') as T & { ok?: boolean };
        const httpStatus = code === 0 && parsed.ok !== false ? 200 : 400;
        resolve({ status: httpStatus, data: parsed });
      } catch {
        resolve({
          status: 500,
          data: {
            ok: false,
            error: stderr.trim() || stdout.trim() || `DBOS session CLI exited with ${code}`,
          } as unknown as T,
        });
      }
    });
    if (stdinPayload !== undefined) {
      child.stdin.write(JSON.stringify(stdinPayload));
    }
    child.stdin.end();
  });
}

async function callLocalSessionEngine<T>(
  method: 'GET' | 'POST',
  pathWithQuery: string,
  cliArgs: string[],
  body?: unknown,
  stdinPayload?: unknown,
): Promise<{ status: number; data: T }> {
  try {
    const res = await fetch(`${LADYBUG_BASE_URL}${pathWithQuery}`, {
      method,
      headers: method === 'POST' ? { 'Content-Type': 'application/json' } : undefined,
      body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
      signal: AbortSignal.timeout(4500),
    });
    const parsed = (await res.json()) as T;
    if (res.status !== 404) {
      return { status: res.status, data: parsed };
    }
  } catch {
    // LadybugDB + DBOS daemon is not running (e.g. Thin Standby); execute DBOS SQLite script directly
  }
  return runSessionDbosCli<T>(cliArgs, stdinPayload);
}

function resolveSessionActorContext(req?: express.Request): {
  githubLogin: string;
  authorEmail: string;
  isGitHubUser: boolean;
} {
  const session = getSessionFromReq(req);
  if (session?.user?.login) {
    const login = session.user.login.trim();
    return {
      githubLogin: login,
      authorEmail: `${login}@users.noreply.github.com`,
      isGitHubUser: true,
    };
  }
  const env = loadFactoryEnv();
  const gitEmail = (env.FACTORY_GIT_EMAIL || 'owner@exosystems.net').trim();
  const gitName = (env.FACTORY_GIT_NAME || GITHUB_OWNER).trim();
  return {
    githubLogin: gitName,
    authorEmail: gitEmail,
    isGitHubUser: false,
  };
}

function isRequestOperatorOrBearer(req?: express.Request): boolean {
  if (!IS_GATEWAY_MODE) return true;
  if (!req) return true;
  const expectedToken = (loadFactoryEnv().FACTORY_REMOTE_TOKEN || '').trim();
  const authHeader = String(req.headers.authorization || '');
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const presentedToken = bearerMatch?.[1]?.trim() || '';
  if (expectedToken && presentedToken && timingSafeTokenMatch(expectedToken, presentedToken)) {
    return true;
  }
  return isOperatorCookieValid(req);
}

async function recordAutoSessionEvent(
  req: express.Request | undefined,
  event: {
    actionType: string;
    title: string;
    summary: string;
    filesChanged?: string[];
    metadata?: Record<string, unknown>;
    visibility?: 'shared' | 'personal';
  },
): Promise<void> {
  try {
    const volCtx = resolveActiveVolumeContext(req);
    const actor = resolveSessionActorContext(req);
    const visibility =
      event.visibility || (volCtx.layer === 'overlay' ? 'personal' : 'shared');
    const body = {
      repoId: volCtx.repoId,
      branch: volCtx.branch,
      visibility,
      githubLogin: actor.githubLogin,
      authorEmail: actor.authorEmail,
      actionType: event.actionType,
      title: event.title,
      summary: event.summary,
      filesChanged: event.filesChanged || [],
      metadata: event.metadata || {},
    };
    if (REMOTE_CONFIG) {
      await fetchRemoteJson('/api/session/events', {
        method: 'POST',
        headers: buildRemoteVolumeHeaders(volCtx),
        body: JSON.stringify(body),
      }).catch(() => undefined);
      return;
    }
    await callLocalSessionEngine(
      'POST',
      '/session/events',
      ['record', '--json-stdin'],
      body,
      body,
    );
  } catch {
    // Non-blocking lifecycle telemetry
  }
}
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
const CBM_CACHE_DIR = path.join(
  process.env.XDG_CACHE_HOME || path.join(FACTORY_HOME, '.cache'),
  'codebase-memory-mcp',
);
const mangleCbmDb = (dirPath: string) => `${dirPath.replace(/^\/+/, '').replace(/\//g, '-')}.db`;
const CBM_ACTIVITY_DB = path.join(CBM_CACHE_DIR, 'activity.db');
const CBM_REPO_DB = path.join(CBM_CACHE_DIR, mangleCbmDb(REPO_DIR));
const CBM_UPSTREAM_DB = path.join(CBM_CACHE_DIR, mangleCbmDb(UPSTREAM_DIR));
const ACTIVITY_HISTORY_FILE = path.join(CACHE_DIR, 'activity-history.json');
const PENDING_COMMIT_FILE = path.join(CACHE_DIR, 'pending-commit-message.txt');
const LOCAL_PUSHES_FILE = path.join(CACHE_DIR, 'recent-pushes.json');
const UPGRADED_FLAG_FILE = process.env.FACTORY_UPGRADED_FLAG || '/tmp/factory-upgraded.flag';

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
      ['session_dbos.py', SESSION_DBOS_SCRIPT, 0o755, true],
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
        const match = line.match(/^\s*(?:export\s+)?([A-Za-z0-9_]+)=(.+)\s*$/);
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
        if (!env[key]) env[key] = val;
      }
    }
  } catch {
    // Ignore unreadable env file
  }
  if (!env.GH_TOKEN && env.GITHUB_PAT) env.GH_TOKEN = env.GITHUB_PAT;
  if (!env.GITHUB_TOKEN && env.GITHUB_PAT) env.GITHUB_TOKEN = env.GITHUB_PAT;
  return env;
}

function withOpenCodeConfigEnv(baseEnv: NodeJS.ProcessEnv = loadFactoryEnv()): NodeJS.ProcessEnv {
  return {
    ...baseEnv,
    XDG_CONFIG_HOME: baseEnv.XDG_CONFIG_HOME || path.join(FACTORY_HOME, '.config'),
    OPENCODE_CONFIG_DIR: baseEnv.OPENCODE_CONFIG_DIR || path.dirname(OPENCODE_CONFIG),
    OPENCODE_CONFIG: baseEnv.OPENCODE_CONFIG || OPENCODE_CONFIG,
  };
}

interface RemoteGatewayConfig {
  origin: string;
  basePath: string;
  token: string;
  host: string;
}

function parseRemoteGatewayConfig(): RemoteGatewayConfig | null {
  if (IS_GATEWAY_MODE) return null;
  const env = loadFactoryEnv();
  const rawUrl = (env.FACTORY_REMOTE_URL || '').trim();
  const token = (env.FACTORY_REMOTE_TOKEN || '').trim();
  if (!rawUrl || !token) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    const hostLower = parsed.hostname.toLowerCase();
    if (
      hostLower === 'metadata.google.internal' ||
      hostLower.startsWith('169.254.') ||
      hostLower.startsWith('fe80:') ||
      hostLower === '0.0.0.0'
    ) {
      return null;
    }
    const basePath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return {
      origin: parsed.origin,
      basePath,
      token,
      host: parsed.host,
    };
  } catch {
    return null;
  }
}

const REMOTE_CONFIG = parseRemoteGatewayConfig();

function resolveRemoteUrl(reqUrl: string): string {
  if (!REMOTE_CONFIG) return '';
  const cleanUrl = reqUrl.startsWith('/') ? reqUrl : `/${reqUrl}`;
  return `${REMOTE_CONFIG.origin}${REMOTE_CONFIG.basePath}${cleanUrl}`;
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  if (!expected || !actual) return false;
  const a = crypto.createHash('sha256').update(expected).digest();
  const b = crypto.createHash('sha256').update(actual).digest();
  return crypto.timingSafeEqual(a, b);
}

function hasLocalRuntimeCached(): boolean {
  const hasOc = Boolean(resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]));
  const hasLb = fs.existsSync(LADYBUG_VENV_PY);
  const archonPaths = getArchonRuntimePaths();
  const hasArchon = Boolean(archonPaths.webDist && fs.existsSync(path.join(archonPaths.webDist, 'index.html')));
  return hasOc && hasLb && hasArchon;
}

function isStandbyClientMode(): boolean {
  return !REMOTE_CONFIG && !IS_GATEWAY_MODE && !IS_SYSTEMD_MANAGED && !hasLocalRuntimeCached() && !rehydratePromise;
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
  if (shuttingDown || IS_SYSTEMD_MANAGED || REMOTE_CONFIG || isStandbyClientMode()) return;
  if (cbmKeepaliveProc && !cbmKeepaliveProc.killed && cbmKeepaliveProc.exitCode === null) return;
  const cbmBin = resolveBin(['/usr/local/bin/codebase-memory-mcp', path.join(CACHE_DIR, 'bin/codebase-memory-mcp')]);
  if (!cbmBin) return;

  try {
    const child = spawn(cbmBin, [], {
      cwd: RUNTIME_DIR,
      env: loadFactoryEnv(),
      stdio: ['pipe', 'ignore', 'ignore'],
    });
    cbmKeepaliveProc = child;
    child.on('exit', () => {
      if (cbmKeepaliveProc === child) cbmKeepaliveProc = null;
      if (!shuttingDown && !IS_SYSTEMD_MANAGED && !REMOTE_CONFIG && !isStandbyClientMode()) {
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
  if (shuttingDown || IS_SYSTEMD_MANAGED || REMOTE_CONFIG || isStandbyClientMode()) return;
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
  const standby = isStandbyClientMode();
  const fallback: DecisionModelState = {
    ok: false,
    ready: false,
    filesPresent,
    model: 'local/julia-1-onnx',
    upstream: 'SupersonicLabs/Julia-1-ONNX',
    params: '144.3M',
    license: 'Apache-2.0',
    backend: 'onnxruntime-cpu',
    error: standby
      ? 'Paused in Thin Standby Mode'
      : filesPresent
        ? 'Starting decision server'
        : 'Downloading Julia-1-ONNX weights',
  };
  if (standby) return fallback;
  try {
    const res = await fetch(DECISION_HEALTH_URL, { signal: AbortSignal.timeout(1200) });
    if (!res.ok) return { ...fallback, error: `HTTP ${res.status}` };
    return (await res.json()) as DecisionModelState;
  } catch {
    return fallback;
  }
}

async function ensureDecisionServer(): Promise<void> {
  if (shuttingDown || IS_SYSTEMD_MANAGED || REMOTE_CONFIG || isStandbyClientMode()) return;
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
  if (shuttingDown || IS_SYSTEMD_MANAGED || REMOTE_CONFIG || isStandbyClientMode()) return;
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
    const bunBin = resolveBin(['/usr/local/bin/bun', path.join(FACTORY_HOME, '.bun/bin/bun')]);
    if (
      !bunBin ||
      !archonPaths.checkoutDir ||
      !fs.existsSync(path.join(archonPaths.checkoutDir, 'packages/cli/src/cli.ts')) ||
      !fs.existsSync(path.join(archonPaths.webDist, 'index.html'))
    ) {
      return;
    }

    fs.mkdirSync(path.dirname(ARCHON_WEB_LOG), { recursive: true });
    const logFd = fs.openSync(ARCHON_WEB_LOG, 'a');
    const env = withOpenCodeConfigEnv(loadFactoryEnv());
    env.PORT = String(ARCHON_WEB_PORT);
    env.HOME = FACTORY_HOME;
    env.ARCHON_HOME = path.join(RUNTIME_DIR, 'archon-home');
    const child = spawn(
      bunBin,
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
      if (!shuttingDown && !IS_SYSTEMD_MANAGED && !REMOTE_CONFIG && !isStandbyClientMode() && code !== 0) {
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

let cachedOpenCodeInfo: {
  binPath: string;
  mtimeMs: number;
  info: { version: string; updatedAt: string | null };
} | null = null;
let openCodeInfoInFlight: Promise<{ version: string; updatedAt: string | null }> | null = null;

async function getOpenCodeInfo(): Promise<{ version: string; updatedAt: string | null }> {
  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) {
    cachedOpenCodeInfo = null;
    return { version: '', updatedAt: null };
  }
  let resolved = bin;
  let mtimeMs = 0;
  let updatedAt: string | null = null;
  try {
    resolved = fs.realpathSync(bin);
    const stat = fs.statSync(resolved);
    mtimeMs = stat.mtimeMs;
    updatedAt = stat.mtime.toISOString();
  } catch {
    updatedAt = null;
  }
  if (
    cachedOpenCodeInfo &&
    cachedOpenCodeInfo.binPath === resolved &&
    cachedOpenCodeInfo.mtimeMs === mtimeMs &&
    cachedOpenCodeInfo.info.version
  ) {
    return cachedOpenCodeInfo.info;
  }
  if (openCodeInfoInFlight) return openCodeInfoInFlight;
  openCodeInfoInFlight = (async () => {
    try {
      const { stdout } = await execFileAsync(bin, ['--version'], { timeout: 3000 });
      const info = { version: stdout.trim(), updatedAt };
      if (info.version) {
        cachedOpenCodeInfo = { binPath: resolved, mtimeMs, info };
      }
      return info;
    } catch {
      return cachedOpenCodeInfo?.info ?? { version: '', updatedAt };
    } finally {
      openCodeInfoInFlight = null;
    }
  })();
  return openCodeInfoInFlight;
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
    !fs.existsSync(path.join(FACTORY_HOME, '.archon')) ||
    !fs.existsSync(path.join(FACTORY_HOME, '.config/opencode')) ||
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
  if (!upgraded || IS_SYSTEMD_MANAGED) return;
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
      env: withOpenCodeConfigEnv(loadFactoryEnv()),
      timeout: 8000,
    }).catch(() => undefined);
  }
}

function triggerRehydrate(force = false, upgrade = false): Promise<void> {
  if (REMOTE_CONFIG) return Promise.resolve();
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

    const args = [REHYDRATE_SCRIPT];
    if (upgrade) args.push('--upgrade');
    if (IS_LOW_RAM) args.push('--low-ram');
    await new Promise<void>((resolve, reject) => {
      const logFd = fs.openSync(REHYDRATE_LOG, 'w');
      const child = spawn('bash', args, {
        cwd: import.meta.dirname,
        env: {
          ...loadFactoryEnv(),
          APPLET_ROOT: import.meta.dirname,
          FACTORY_HOME,
          FACTORY_RUNTIME_DIR: RUNTIME_DIR,
          FACTORY_CACHE_DIR: CACHE_DIR,
          EXCALIDRAW_RS_ROOT: REPO_DIR,
          FACTORY_SEED_DIR: SEED_DIR,
          ...(IS_LOW_RAM ? { FACTORY_LOW_RAM: '1' } : {}),
        },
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
    const normalizedWhitelist = freeModels
      .map((id) => (id.startsWith('opencode/') ? id.slice('opencode/'.length) : id))
      .filter(Boolean);
    const cbmBin =
      resolveBin(['/usr/local/bin/codebase-memory-mcp', path.join(CACHE_DIR, 'bin/codebase-memory-mcp')]) ||
      '/usr/local/bin/codebase-memory-mcp';
    const configObj = {
      $schema: 'https://opencode.ai/config.json',
      enabled_providers: ['opencode'],
      provider: {
        opencode: {
          whitelist: normalizedWhitelist,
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
            command: [cbmBin],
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
      const ocBin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
      if (ocBin) {
        void execFileAsync(ocBin, ['service', 'restart'], {
          env: withOpenCodeConfigEnv(loadFactoryEnv()),
          timeout: 8000,
        }).catch(() => undefined);
      }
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
      headers: { 'User-Agent': 'ExoFactory-MissionControl/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      opencode?: {
        models?: Record<
          string,
          { status?: string; cost?: { input?: number; output?: number } }
        >;
      };
    };
    const freeIds = new Set<string>();
    const opencodeModels = data.opencode?.models ?? {};
    for (const [id, meta] of Object.entries(opencodeModels)) {
      if (meta?.status !== 'deprecated' && meta?.cost?.input === 0 && meta?.cost?.output === 0) {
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

let modelsProbeInFlight: Promise<string[]> | null = null;
let lastModelsAttemptAt = 0;

async function readOpenCodeFreeModels(force = false): Promise<string[]> {
  const now = Date.now();
  if (!force && cachedModels && now - cachedModels.fetchedAt < 300_000 && cachedModels.models.length > 0) {
    return cachedModels.models;
  }
  if (!force && now - lastModelsAttemptAt < 30_000 && cachedModels?.models.length) {
    return cachedModels.models;
  }
  if (!force && now - lastModelsAttemptAt < 30_000 && (!cachedModels || cachedModels.models.length === 0)) {
    return cachedModels?.models ?? [];
  }
  if (modelsProbeInFlight) return modelsProbeInFlight;

  modelsProbeInFlight = (async () => {
    lastModelsAttemptAt = Date.now();
    const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);

    // Probe live unfiltered OpenCode catalog using an isolated empty XDG_CONFIG_HOME
    // so newly added upstream free models are detected while runtime opencode.jsonc stays locked.
    const probeDir = '/tmp/oc-live-probe';
    try {
      fs.mkdirSync(path.join(probeDir, 'opencode'), { recursive: true });
    } catch {
      // ignore mkdir errors
    }
    const env = { ...loadFactoryEnv(), XDG_CONFIG_HOME: probeDir };

    const [cliResult, registryResult] = await Promise.allSettled([
      bin
        ? execFileAsync(bin, ['models'], { env, timeout: 10000 }).catch(() =>
            execFileAsync(bin, ['models', 'opencode'], { env, timeout: 10000 }),
          )
        : Promise.reject(new Error('opencode not installed')),
      fetchLiveFreeModelRegistry(force),
    ]);

    const freeRegistry =
      registryResult.status === 'fulfilled'
        ? registryResult.value
        : cachedFreeRegistry?.freeIds ?? new Set<string>();

    const liveCatalog =
      cliResult.status === 'fulfilled'
        ? cliResult.value.stdout
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.startsWith('opencode/'))
        : [];

    let freeModels: string[] = [];
    if (liveCatalog.length > 0) {
      freeModels = liveCatalog.filter((id) =>
        freeRegistry.size > 0 ? freeRegistry.has(id) : id.endsWith('-free') || id === 'opencode/big-pickle',
      );
    }
    if (freeModels.length === 0 && freeRegistry.size > 0) {
      freeModels = Array.from(freeRegistry).sort();
    }

    if (freeModels.length > 0) {
      cachedModels = { fetchedAt: Date.now(), models: freeModels };
      syncOpenCodeWhitelist(freeModels);
      return freeModels;
    }
    return cachedModels?.models ?? [];
  })().finally(() => {
    modelsProbeInFlight = null;
  });

  return modelsProbeInFlight;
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

const ALLOWED_DOC_STATUSES = new Set([
  'proposed',
  'accepted',
  'active',
  'draft',
  'review',
  'deprecated',
  'superseded',
  'rejected',
  'archived',
]);

type DocStatusOverrideEntry = { status: string; statusChangedAt: string };

function readDocStatusOverrides(): Record<string, DocStatusOverrideEntry> {
  const merged: Record<string, DocStatusOverrideEntry> = {};
  for (const base of [path.resolve(import.meta.dirname), path.resolve(REPO_DIR)]) {
    const target = path.join(base, 'docs', 'doc-status.json');
    if (!fs.existsSync(target)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf-8')) as Record<
        string,
        Partial<DocStatusOverrideEntry>
      >;
      if (!parsed || typeof parsed !== 'object') continue;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof k === 'string' && v && typeof v === 'object') {
          const st = typeof v.status === 'string' ? v.status.trim().toLowerCase() : '';
          const dt = typeof v.statusChangedAt === 'string' ? v.statusChangedAt.trim() : '';
          if (st || dt) {
            merged[k] = {
              status: st || 'active',
              statusChangedAt: dt,
            };
          }
        }
      }
    } catch {
      // ignore malformed override file
    }
  }
  return merged;
}

function parseDocFrontmatterMeta(text: string): Record<string, string> {
  const lines = text.split(/\r?\n/);
  if (!lines.length || lines[0].trim() !== '---') return {};
  const meta: Record<string, string> = {};
  for (let i = 1; i < Math.min(lines.length, 40); i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed === '---') return meta;
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
    let val = trimmed.slice(colonIdx + 1).trim();
    if (
      val.length >= 2 &&
      ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'")))
    ) {
      val = val.slice(1, -1).trim();
    }
    if (key && val) meta[key] = val;
  }
  return {};
}

function extractDocStatusAndDate(
  relPath: string,
  content?: string,
  overrides?: Record<string, DocStatusOverrideEntry>,
): { status: string; statusChangedAt: string } {
  const fullPath = resolveDocFile(relPath);
  const text =
    typeof content === 'string'
      ? content
      : fullPath
        ? readFileSafe(fullPath, 8000)
        : '';
  const fm = parseDocFrontmatterMeta(text);
  const ovMap = overrides ?? readDocStatusOverrides();
  const ov = ovMap[relPath];

  const status = (fm.status || ov?.status || 'active').trim().toLowerCase() || 'active';

  let statusChangedAt = '';
  for (const cand of [fm.updated, fm.status_changed, fm.statuschangedat, ov?.statusChangedAt, fm.date]) {
    const s = (cand || '').trim();
    if (s && s.toUpperCase() !== 'YYYY-MM-DD') {
      statusChangedAt = s;
      break;
    }
  }

  if (!statusChangedAt && fullPath) {
    try {
      const mtime = fs.statSync(fullPath).mtime;
      statusChangedAt = mtime.toISOString().slice(0, 10);
    } catch {
      // ignore stat failure
    }
  }
  if (!statusChangedAt) {
    statusChangedAt = new Date().toISOString().slice(0, 10);
  }

  return { status, statusChangedAt };
}

function writeDocStatusOverride(relPath: string, status: string, statusChangedAt: string): void {
  const relMeta = 'docs/doc-status.json';
  const current = readDocStatusOverrides();
  current[relPath] = { status, statusChangedAt };
  const sorted: Record<string, DocStatusOverrideEntry> = {};
  for (const k of Object.keys(current).sort()) {
    sorted[k] = current[k];
  }
  const serialized = JSON.stringify(sorted, null, 2) + '\n';
  const appletMeta = path.resolve(import.meta.dirname, relMeta);
  fs.mkdirSync(path.dirname(appletMeta), { recursive: true });
  fs.writeFileSync(appletMeta, serialized, 'utf-8');
  if (fs.existsSync(path.join(REPO_DIR, '.git'))) {
    const repoBase = path.resolve(REPO_DIR);
    const repoMeta = path.resolve(repoBase, relMeta);
    if (repoMeta.startsWith(repoBase + path.sep)) {
      fs.mkdirSync(path.dirname(repoMeta), { recursive: true });
      fs.writeFileSync(repoMeta, serialized, 'utf-8');
    }
  }
}

function updateFrontmatterStatusAndDate(rawText: string, nextStatus: string, dateIso: string): string | null {
  const match = rawText.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
  if (!match) return null;
  const eol = rawText.includes('\r\n') ? '\r\n' : '\n';
  const body = rawText.slice(match[0].length);
  const fmLines = match[1].split(/\r?\n/);
  let foundStatus = false;
  let foundUpdated = false;
  const updatedLines = fmLines.map((line) => {
    if (/^\s*status\s*:/.test(line)) {
      foundStatus = true;
      return `status: "${nextStatus}"`;
    }
    if (/^\s*updated\s*:/.test(line)) {
      foundUpdated = true;
      return `updated: ${dateIso}`;
    }
    return line;
  });
  if (!foundStatus) {
    updatedLines.unshift(`status: "${nextStatus}"`);
  }
  if (!foundUpdated) {
    const statusIdx = updatedLines.findIndex((l) => /^\s*status\s*:/.test(l));
    const dateIdx = updatedLines.findIndex((l) => /^\s*date\s*:/.test(l));
    const insertAt = dateIdx >= 0 ? dateIdx + 1 : statusIdx >= 0 ? statusIdx + 1 : updatedLines.length;
    updatedLines.splice(insertAt, 0, `updated: ${dateIso}`);
  }
  return `---${eol}${updatedLines.join(eol)}${eol}---${match[2] || eol}${body}`;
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
  '.env.exosystems.example',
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
  'public/assets/aistudio/exofactory-banner.webp',
  'public/assets/aistudio/exofactory-icon.png',
  'public/assets/aistudio/exofactory-icon.svg',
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
  '.agents',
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
  if (IS_GATEWAY_MODE) return;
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
      fs.mkdirSync(path.dirname(dstPath), { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
    }
  }
  for (const relDir of REPO_SYNC_DIRS) {
    copyRepoTreeSync(path.join(srcRoot, relDir), path.join(dstRoot, relDir));
  }
  const staleFiles = [
    'docs/guide/images/willow-exosystems-sync.jpg',
    'docs/guide/images/collab-memory-loop.jpg',
    'docs/guide/images/factory-auto-upgrade.jpg',
    '.github/workflows/deploy-factory.yml',
    'src/components/ExoFactoryLogo.tsx',
    'public/assets/aistudio/Screenshot_from_2026-11-30_19-20-12_824104ef.png',
    'public/assets/aistudio/image_1d05c5fd.png',
    'public/assets/aistudio/image_20e3bb0f.png',
    'public/assets/aistudio/image_26b7e194.png',
    'public/assets/aistudio/image_34769d48.png',
    'public/assets/aistudio/image_37f15b4d.png',
    'public/assets/aistudio/image_6501fb45.png',
    'public/assets/aistudio/image_7ac8f7aa.png',
    'public/assets/aistudio/image_886fd110.png',
    'public/assets/aistudio/image_db7a2763.png',
    'public/assets/aistudio/image_7a15c242.png',
    'public/assets/aistudio/image_d93a8cf0.png',
    'public/assets/aistudio/image_5c634543.png',
    'bun.lock',
  ];
  for (const relFile of staleFiles) {
    const srcFile = path.join(srcRoot, relFile);
    const dstFile = path.join(dstRoot, relFile);
    if (!fs.existsSync(srcFile) && fs.existsSync(dstFile)) {
      fs.rmSync(dstFile, { force: true });
    }
  }
}

function withGitAuthEnv(baseEnv: NodeJS.ProcessEnv, req?: express.Request): NodeJS.ProcessEnv {
  const session = req ? getSessionFromReq(req) : null;
  const storedInstallationToken = session?.installationToken || '';
  const installationExpiresAt = session?.installationTokenExpiresAt || null;
  const installationToken =
    storedInstallationToken &&
    (!installationExpiresAt || Date.parse(installationExpiresAt) > Date.now() + 60_000)
      ? storedInstallationToken
      : '';
  const sessionToken = session?.githubAccessToken || '';
  const token = (
    baseEnv.GITHUB_PAT ||
    baseEnv.GH_TOKEN ||
    baseEnv.GITHUB_TOKEN ||
    installationToken ||
    sessionToken ||
    ''
  ).trim();
  const nextEnv: NodeJS.ProcessEnv = {
    ...baseEnv,
    GIT_TERMINAL_PROMPT: '0',
  };
  if (!token) return nextEnv;
  const askpassPath = path.join(RUNTIME_DIR, 'private', 'git-askpass.sh');
  try {
    fs.mkdirSync(path.dirname(askpassPath), { recursive: true, mode: 0o700 });
    const script =
      '#!/bin/sh\ncase "$1" in\n  *Username*|*username*) printf "%s\\n" "x-access-token" ;;\n  *) printf "%s\\n" "${GIT_ASKPASS_TOKEN:-}" ;;\nesac\n';
    if (!fs.existsSync(askpassPath) || fs.readFileSync(askpassPath, 'utf-8') !== script) {
      fs.writeFileSync(askpassPath, script, { mode: 0o700 });
    }
    fs.chmodSync(askpassPath, 0o700);
    nextEnv.GIT_ASKPASS = askpassPath;
    nextEnv.GIT_ASKPASS_TOKEN = token;
  } catch {
    // Non-fatal fallback
  }
  return nextEnv;
}

let lightweightClonePromise: Promise<{ ok: boolean; error?: string }> | null = null;

async function ensureLightweightRepoCheckout(): Promise<{ ok: boolean; error?: string }> {
  if (fs.existsSync(path.join(REPO_DIR, '.git'))) {
    return { ok: true };
  }
  if (lightweightClonePromise) return lightweightClonePromise;
  lightweightClonePromise = (async () => {
    try {
      const env = withGitAuthEnv(loadFactoryEnv());
      const repoUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}.git`;
      fs.mkdirSync(path.dirname(REPO_DIR), { recursive: true });
      await execFileAsync(
        'git',
        ['clone', '--depth', '25', '--branch', 'main', repoUrl, REPO_DIR],
        { env, timeout: 45000 },
      );
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Lightweight git clone failed',
      };
    } finally {
      lightweightClonePromise = null;
    }
  })();
  return lightweightClonePromise;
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

interface CachedRepoGitStatus {
  fetchedAt: number;
  data: {
    aheadCount: number;
    localCommits: GitHubCommit[];
    uncommittedCount: number;
    changedFiles: string[];
  };
}
let cachedRepoGitStatus: CachedRepoGitStatus | null = null;
let repoGitStatusInFlight: Promise<CachedRepoGitStatus['data']> | null = null;

async function readRepoGitStatus(force = false): Promise<{
  aheadCount: number;
  localCommits: GitHubCommit[];
  uncommittedCount: number;
  changedFiles: string[];
}> {
  if (!fs.existsSync(path.join(REPO_DIR, '.git'))) {
    return { aheadCount: 0, localCommits: [], uncommittedCount: 0, changedFiles: [] };
  }
  if (!force && cachedRepoGitStatus && Date.now() - cachedRepoGitStatus.fetchedAt < 5_000) {
    return cachedRepoGitStatus.data;
  }
  if (repoGitStatusInFlight) return repoGitStatusInFlight;

  const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
  repoGitStatusInFlight = (async () => {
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

      const data = {
        aheadCount,
        localCommits,
        uncommittedCount: changedFiles.length,
        changedFiles: changedFiles.slice(0, 40),
      };
      cachedRepoGitStatus = { fetchedAt: Date.now(), data };
      return data;
    } catch {
      return cachedRepoGitStatus?.data ?? { aheadCount: 0, localCommits: [], uncommittedCount: 0, changedFiles: [] };
    } finally {
      repoGitStatusInFlight = null;
    }
  })();

  return repoGitStatusInFlight;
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
  const ready = await ensureLightweightRepoCheckout();
  if (!ready.ok) {
    return { ok: false, branch: 'main', files: [], totalAdditions: 0, totalDeletions: 0, error: ready.error || 'Repository clone unavailable' };
  }
  const env = withGitAuthEnv(loadFactoryEnv());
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

async function fetchGitHubRestJson<T>(apiPath: string, token?: string): Promise<T> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'ExoFactory-MissionControl/2.0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`https://api.github.com/${apiPath.replace(/^\/+/, '')}`, {
    headers,
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(`GitHub REST HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

let ghSnapshotInFlight: Promise<CachedGitHubState> | null = null;

async function readGitHubSnapshot(force = false): Promise<CachedGitHubState> {
  if (!force && Date.now() - ghCache.fetchedAt < 45_000) {
    return ghCache;
  }
  if (ghSnapshotInFlight) return ghSnapshotInFlight;
  ghSnapshotInFlight = runReadGitHubSnapshot().finally(() => {
    ghSnapshotInFlight = null;
  });
  return ghSnapshotInFlight;
}

function parseEpochMs(iso?: string): number {
  if (!iso) return 0;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? ms : 0;
}

interface RawGitHubRepoActivity {
  id?: number | string;
  before?: string;
  after?: string;
  ref?: string;
  timestamp?: string;
  activity_type?: string;
  actor?: { login?: string };
}

interface RawGitHubRepoEvent {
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
}

function buildSortedGitHubPushes(
  rawActivities: RawGitHubRepoActivity[],
  rawEvents: RawGitHubRepoEvent[],
  commitByShortSha: Map<string, GitHubCommit>,
  repoSlug: string,
): GitHubPushEvent[] {
  const fromActivities: GitHubPushEvent[] = rawActivities
    .filter((act) => act.activity_type === 'push' || act.activity_type === 'force_push')
    .map((act) => {
      const ref = act.ref || 'refs/heads/main';
      const branch = ref.replace(/^refs\/heads\//, '');
      const headFull = act.after || '';
      const headSha = headFull.slice(0, 7);
      const beforeSha = (act.before || '').slice(0, 7);
      const matchedCommit = commitByShortSha.get(headSha);
      return {
        id: String(act.id || headSha || act.timestamp || ''),
        pusher: act.actor?.login || matchedCommit?.author || GITHUB_OWNER,
        ref,
        branch,
        headSha,
        beforeSha,
        commitCount: 1,
        message: matchedCommit?.message || `Push to ${branch}`,
        timestamp: act.timestamp || matchedCommit?.date || new Date().toISOString(),
        url: `https://github.com/${repoSlug}/commit/${headFull}`,
      };
    });

  const fromEvents: GitHubPushEvent[] = rawEvents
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
  for (const p of [...localPushes, ...fromActivities, ...fromEvents]) {
    const dedupeKey = p.headSha || p.id;
    if (!dedupeKey || seenPushHeads.has(dedupeKey)) continue;
    seenPushHeads.add(dedupeKey);
    mergedPushes.push(p);
  }
  mergedPushes.sort((a, b) => parseEpochMs(b.timestamp) - parseEpochMs(a.timestamp));
  return mergedPushes.slice(0, 25);
}

async function runReadGitHubSnapshot(): Promise<CachedGitHubState> {
  const ghBin = resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']);
  const env = loadFactoryEnv();
  const token = env.GITHUB_PAT || env.GH_TOKEN || '';
  const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;

  if (!ghBin || !token) {
    try {
      const [rawCommits, rawActivities, rawEvents, rawPrs, rawRunsObj, repoMeta] = await Promise.all([
        fetchGitHubRestJson<
          Array<{
            sha?: string;
            html_url?: string;
            commit?: { message?: string; author?: { name?: string; date?: string } };
            author?: { login?: string };
          }>
        >(`repos/${repoSlug}/commits?per_page=100`, token),
        fetchGitHubRestJson<RawGitHubRepoActivity[]>(
          `repos/${repoSlug}/activity?per_page=30`,
          token,
        ).catch(() => []),
        fetchGitHubRestJson<RawGitHubRepoEvent[]>(
          `repos/${repoSlug}/events?per_page=100`,
          token,
        ).catch(() => []),
        fetchGitHubRestJson<
          Array<{
            number: number;
            title: string;
            state: string;
            user?: { login?: string };
            updated_at: string;
            html_url: string;
          }>
        >(`repos/${repoSlug}/pulls?state=open&per_page=15`, token),
        fetchGitHubRestJson<{
          workflow_runs?: Array<{
            id: number;
            name?: string;
            display_title?: string;
            status: string;
            conclusion: string | null;
            head_branch?: string;
            updated_at?: string;
            html_url: string;
          }>;
        }>(`repos/${repoSlug}/actions/runs?per_page=15`, token).catch(() => ({ workflow_runs: [] })),
        fetchGitHubRestJson<{ private?: boolean; visibility?: string; has_pages?: boolean }>(
          `repos/${repoSlug}`,
          token,
        ).catch(() => ({}) as { private?: boolean; visibility?: string; has_pages?: boolean }),
      ]);

      const commits: GitHubCommit[] = rawCommits
        .map((c) => ({
          sha: (c.sha ?? '').slice(0, 7),
          message: (c.commit?.message ?? '').split('\n')[0] || '',
          author: c.author?.login || c.commit?.author?.name || 'unknown',
          date: c.commit?.author?.date || '',
          url: c.html_url || `https://github.com/${repoSlug}/commit/${c.sha ?? ''}`,
        }))
        .sort((a, b) => parseEpochMs(b.date) - parseEpochMs(a.date));

      const commitByShortSha = new Map<string, GitHubCommit>();
      for (const c of commits) commitByShortSha.set(c.sha, c);

      const pushes = buildSortedGitHubPushes(rawActivities, rawEvents, commitByShortSha, repoSlug);

      const pulls: GitHubPull[] = rawPrs
        .map((p) => ({
          number: p.number,
          title: p.title,
          state: p.state,
          author: p.user?.login || 'unknown',
          updatedAt: p.updated_at,
          url: p.html_url,
        }))
        .sort((a, b) => parseEpochMs(b.updatedAt) - parseEpochMs(a.updatedAt));

      const workflowRuns: GitHubWorkflowRun[] = (rawRunsObj.workflow_runs || [])
        .map((r) => ({
          id: r.id,
          name: r.name || r.display_title || 'Workflow',
          status: r.status,
          conclusion: r.conclusion ?? null,
          branch: r.head_branch || 'main',
          updatedAt: r.updated_at || '',
          url: r.html_url,
        }))
        .sort((a, b) => parseEpochMs(b.updatedAt) - parseEpochMs(a.updatedAt));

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
        pushes,
        pulls,
        workflowRuns,
        pagesStatus,
      };
    } catch (err) {
      ghCache = {
        ...ghCache,
        fetchedAt: Date.now(),
        error: err instanceof Error ? err.message : 'GitHub REST query failed',
      };
    }
    return ghCache;
  }
  try {
    const [commitsRes, activityRes, eventsRes, prsRes, runsRes, repoMetaRes] = await Promise.all([
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/commits?per_page=100`],
        { env, timeout: 8000 },
      ),
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/activity?per_page=30`],
        { env, timeout: 8000 },
      ).catch(() => ({ stdout: '[]' })),
      execFileAsync(
        ghBin,
        ['api', `repos/${repoSlug}/events?per_page=100`],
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
    const commits: GitHubCommit[] = rawCommits
      .map((c) => ({
        sha: (c.sha ?? '').slice(0, 7),
        message: (c.commit?.message ?? '').split('\n')[0] || '',
        author: c.author?.login || c.commit?.author?.name || 'unknown',
        date: c.commit?.author?.date || '',
        url: c.html_url || `https://github.com/${repoSlug}/commit/${c.sha ?? ''}`,
      }))
      .sort((a, b) => parseEpochMs(b.date) - parseEpochMs(a.date));

    const commitByShortSha = new Map<string, GitHubCommit>();
    for (const c of commits) commitByShortSha.set(c.sha, c);

    const rawActivities = JSON.parse(activityRes.stdout || '[]') as RawGitHubRepoActivity[];
    const rawEvents = JSON.parse(eventsRes.stdout || '[]') as RawGitHubRepoEvent[];
    const pushes = buildSortedGitHubPushes(rawActivities, rawEvents, commitByShortSha, repoSlug);

    const rawPrs = JSON.parse(prsRes.stdout || '[]') as Array<{
      number: number;
      title: string;
      state: string;
      author?: { login?: string };
      updatedAt: string;
      url: string;
    }>;
    const pulls: GitHubPull[] = rawPrs
      .map((p) => ({
        number: p.number,
        title: p.title,
        state: p.state,
        author: p.author?.login || 'unknown',
        updatedAt: p.updatedAt,
        url: p.url,
      }))
      .sort((a, b) => parseEpochMs(b.updatedAt) - parseEpochMs(a.updatedAt));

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
    const workflowRuns: GitHubWorkflowRun[] = rawRuns
      .map((r) => ({
        id: r.databaseId,
        name: r.name || r.displayTitle || 'Workflow',
        status: r.status,
        conclusion: r.conclusion ?? null,
        branch: r.headBranch || 'main',
        updatedAt: r.updatedAt || '',
        url: r.url,
      }))
      .sort((a, b) => parseEpochMs(b.updatedAt) - parseEpochMs(a.updatedAt));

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
      pushes,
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
let lastMcpAttemptAt = 0;
let mcpProbeInFlight: Promise<McpServerStatus[]> | null = null;

let cachedCbm: { fetchedAt: number; data: MemoryHealth['codebaseMemory'] } | null = null;
let lastCbmAttemptAt = 0;
let cbmProbeInFlight: Promise<MemoryHealth['codebaseMemory']> | null = null;

async function probeMcpServers(force = false): Promise<McpServerStatus[]> {
  const now = Date.now();
  if (!force && cachedMcp && now - cachedMcp.fetchedAt < 120_000) {
    return cachedMcp.servers;
  }
  if (!force && now - lastMcpAttemptAt < 20_000) {
    return cachedMcp?.servers ?? [];
  }
  if (mcpProbeInFlight) return mcpProbeInFlight;

  const bin = resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]);
  if (!bin) return cachedMcp?.servers ?? [];

  mcpProbeInFlight = (async () => {
    lastMcpAttemptAt = Date.now();
    try {
      const env = withOpenCodeConfigEnv(loadFactoryEnv());
      const { stdout } = await execFileAsync(bin, ['mcp', 'list'], {
        env,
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
    } finally {
      mcpProbeInFlight = null;
    }
  })();

  return mcpProbeInFlight;
}

async function probeCodebaseMemory(force = false): Promise<MemoryHealth['codebaseMemory']> {
  const now = Date.now();
  if (!force && cachedCbm && now - cachedCbm.fetchedAt < 30_000) {
    return cachedCbm.data;
  }
  if (!force && now - lastCbmAttemptAt < 10_000 && cachedCbm) {
    return cachedCbm.data;
  }
  if (!fs.existsSync('/usr/local/bin/codebase-memory-mcp')) {
    return { ok: false, projects: [], error: 'Binary missing' };
  }
  if (cbmProbeInFlight) return cbmProbeInFlight;

  cbmProbeInFlight = (async () => {
    lastCbmAttemptAt = Date.now();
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
        // fall through to cached / daemon check
      }
    }

    if (cachedCbm?.data.projects.length) {
      return cachedCbm.data;
    }

    return {
      ok: Boolean(cbmKeepaliveProc && cbmKeepaliveProc.exitCode === null),
      projects: cachedCbm?.data.projects ?? [],
      error: 'Indexing repositories into codebase-memory',
    };
  })().finally(() => {
    cbmProbeInFlight = null;
  });

  return cbmProbeInFlight;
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
  const overrides = readDocStatusOverrides();
  const docs: MemoryDocSummary[] = [];
  const governs: MemoryGovernsEdge[] = [];
  for (const doc of repoDocs) {
    const fullPath = resolveDocFile(doc.path);
    const content = fullPath ? readFileSafe(fullPath, 32000) : '';
    const meta = extractDocStatusAndDate(doc.path, content, overrides);
    docs.push({
      path: doc.path,
      kind: doc.kind,
      title: doc.title,
      status: meta.status,
      statusChangedAt: meta.statusChangedAt,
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

let lastGoodLadybugActivity: {
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
} | null = null;

async function fetchLadybugActivity(): Promise<{
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
}> {
  try {
    const res = await fetch(LADYBUG_ACTIVITY_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) {
      return lastGoodLadybugActivity
        ? { ...lastGoodLadybugActivity, ok: false }
        : { ok: false, activeOp: null, events: [] };
    }
    const data = (await res.json()) as {
      ok: boolean;
      activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
      events: McpActivityEvent[];
    };
    if (data.events.length > 0 || !lastGoodLadybugActivity) {
      lastGoodLadybugActivity = data;
    }
    return {
      ...data,
      events: data.events.length > 0 ? data.events : (lastGoodLadybugActivity?.events ?? []),
    };
  } catch {
    return lastGoodLadybugActivity
      ? { ...lastGoodLadybugActivity, ok: false }
      : { ok: false, activeOp: null, events: [] };
  }
}

let cachedCbmActivity: { fetchedAt: number; events: McpActivityEvent[] } | null = null;
let cbmActivityInFlight: Promise<McpActivityEvent[]> | null = null;

async function readCodebaseMemoryActivity(): Promise<McpActivityEvent[]> {
  if (!fs.existsSync(CBM_ACTIVITY_DB)) return cachedCbmActivity?.events ?? [];
  if (cachedCbmActivity && Date.now() - cachedCbmActivity.fetchedAt < 4_000) {
    return cachedCbmActivity.events;
  }
  if (cbmActivityInFlight) return cbmActivityInFlight;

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
  cbmActivityInFlight = (async () => {
    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, CBM_ACTIVITY_DB], {
        timeout: 2500,
      });
      const events = JSON.parse(stdout || '[]') as McpActivityEvent[];
      if (events.length > 0 || !cachedCbmActivity) {
        cachedCbmActivity = { fetchedAt: Date.now(), events };
      } else {
        cachedCbmActivity = { fetchedAt: Date.now(), events: cachedCbmActivity.events };
      }
      return cachedCbmActivity.events;
    } catch {
      return cachedCbmActivity?.events ?? [];
    } finally {
      cbmActivityInFlight = null;
    }
  })();

  return cbmActivityInFlight;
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
let heatmapInFlight: Promise<DailyActivityCell[]> | null = null;
let cachedCbmRepoStats: { fetchedAt: number; stats: CodebaseRepoStats[] } | null = null;
let cbmRepoStatsInFlight: Promise<CodebaseRepoStats[]> | null = null;
let cachedPerCrateAst: {
  fetchedAt: number;
  stats: Record<string, { files: number; nodes: number; edges: number }>;
} | null = null;
let perCrateAstInFlight: Promise<Record<string, { files: number; nodes: number; edges: number }>> | null =
  null;

async function readCodebaseMemoryRepoStats(force = false): Promise<CodebaseRepoStats[]> {
  if (!force && cachedCbmRepoStats && Date.now() - cachedCbmRepoStats.fetchedAt < 45_000) {
    return cachedCbmRepoStats.stats;
  }
  if (cbmRepoStatsInFlight) return cbmRepoStatsInFlight;
  const targets = [
    { name: 'Excalidraw-rs', db: CBM_REPO_DB },
    { name: 'excalidraw-upstream', db: CBM_UPSTREAM_DB },
  ].filter((t) => fs.existsSync(t.db));
  if (targets.length === 0) return cachedCbmRepoStats?.stats ?? [];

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
  cbmRepoStatsInFlight = (async () => {
    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, JSON.stringify(targets)], {
        timeout: 3000,
      });
      const stats = JSON.parse(stdout || '[]') as CodebaseRepoStats[];
      if (stats.length > 0 || !cachedCbmRepoStats) {
        cachedCbmRepoStats = { fetchedAt: Date.now(), stats };
      } else {
        cachedCbmRepoStats = { fetchedAt: Date.now(), stats: cachedCbmRepoStats.stats };
      }
      return cachedCbmRepoStats.stats;
    } catch {
      return cachedCbmRepoStats?.stats ?? [];
    } finally {
      cbmRepoStatsInFlight = null;
    }
  })();
  return cbmRepoStatsInFlight;
}

async function readPerCrateCodebaseStats(): Promise<
  Record<string, { files: number; nodes: number; edges: number }>
> {
  if (!fs.existsSync(CBM_REPO_DB)) return cachedPerCrateAst?.stats ?? {};
  if (cachedPerCrateAst && Date.now() - cachedPerCrateAst.fetchedAt < 45_000) {
    return cachedPerCrateAst.stats;
  }
  if (perCrateAstInFlight) return perCrateAstInFlight;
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
  perCrateAstInFlight = (async () => {
    try {
      const { stdout } = await execFileAsync('python3', ['-c', pyScript, CBM_REPO_DB], {
        timeout: 2500,
      });
      const stats = JSON.parse(stdout || '{}') as Record<
        string,
        { files: number; nodes: number; edges: number }
      >;
      cachedPerCrateAst = { fetchedAt: Date.now(), stats };
      return stats;
    } catch {
      return cachedPerCrateAst?.stats ?? {};
    } finally {
      perCrateAstInFlight = null;
    }
  })();
  return perCrateAstInFlight;
}

function readToolInventory(): ToolInventorySummary | undefined {
  const candidates = [
    path.join(CACHE_DIR, 'tool-inventory.json'),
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
  if (!force && cachedHeatmap && Date.now() - cachedHeatmap.fetchedAt < 60_000) {
    return cachedHeatmap.cells;
  }
  if (heatmapInFlight) return heatmapInFlight;
  heatmapInFlight = runBuildDailyActivityHeatmap(commits).finally(() => {
    heatmapInFlight = null;
  });
  return heatmapInFlight;
}

async function runBuildDailyActivityHeatmap(
  commits: GitHubCommit[],
): Promise<DailyActivityCell[]> {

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

let lastGoodDecisionActivity: {
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
} | null = null;

async function fetchDecisionActivity(): Promise<{
  ok: boolean;
  activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
  events: McpActivityEvent[];
}> {
  try {
    const res = await fetch(DECISION_ACTIVITY_URL, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) {
      return lastGoodDecisionActivity
        ? { ...lastGoodDecisionActivity, ok: false }
        : { ok: false, activeOp: null, events: [] };
    }
    const data = (await res.json()) as {
      ok: boolean;
      activeOp: { id: number | string; op: string; target: string; startedAt: string } | null;
      events: McpActivityEvent[];
    };
    if (data.events.length > 0 || !lastGoodDecisionActivity) {
      lastGoodDecisionActivity = data;
    }
    return {
      ...data,
      events: data.events.length > 0 ? data.events : (lastGoodDecisionActivity?.events ?? []),
    };
  } catch {
    return lastGoodDecisionActivity
      ? { ...lastGoodDecisionActivity, ok: false }
      : { ok: false, activeOp: null, events: [] };
  }
}

let cachedMemoryActivityPayload: { fetchedAt: number; payload: MemoryActivityPayload } | null = null;
let memoryActivityInFlight: Promise<MemoryActivityPayload> | null = null;

async function buildMemoryActivityPayload(
  mcpServers: McpServerStatus[],
  indexedRepos: string[],
  ladybugOk: boolean,
  decisionState?: DecisionModelState,
  mainCiGreen = false,
): Promise<MemoryActivityPayload> {
  if (cachedMemoryActivityPayload && Date.now() - cachedMemoryActivityPayload.fetchedAt < 3_000) {
    return cachedMemoryActivityPayload.payload;
  }
  if (memoryActivityInFlight) return memoryActivityInFlight;
  memoryActivityInFlight = runBuildMemoryActivityPayload(
    mcpServers,
    indexedRepos,
    ladybugOk,
    decisionState,
    mainCiGreen,
  ).finally(() => {
    memoryActivityInFlight = null;
  });
  return memoryActivityInFlight;
}

async function runBuildMemoryActivityPayload(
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

  const payload: MemoryActivityPayload = {
    ok: true,
    checkedAt: new Date().toISOString(),
    servers,
    events: mergedEvents,
    codebaseStats,
    moduleCoverage,
    retrievalMetrics,
  };
  if (
    mergedEvents.length > 0 ||
    !cachedMemoryActivityPayload ||
    cachedMemoryActivityPayload.payload.events.length === 0
  ) {
    cachedMemoryActivityPayload = { fetchedAt: Date.now(), payload };
  } else {
    cachedMemoryActivityPayload = {
      fetchedAt: Date.now(),
      payload: {
        ...payload,
        events: cachedMemoryActivityPayload.payload.events,
        retrievalMetrics: cachedMemoryActivityPayload.payload.retrievalMetrics,
      },
    };
  }
  return cachedMemoryActivityPayload.payload;
}

async function buildWorkspaceState(refreshGitHub = false, req?: express.Request): Promise<WorkspaceState> {
  const repoDirExists = fs.existsSync(path.join(REPO_DIR, '.git'));
  const upstreamDirExists = fs.existsSync(path.join(UPSTREAM_DIR, '.git'));
  const env = loadFactoryEnv();
  const volCtx = resolveActiveVolumeContext(req);
  const githubAuth = getGitHubAuthStatus(req);

  const [ocInfo, opencodeModels, repoBranch, repoHeadSha, ghData, repoGitStatus, needsMore, webReady, decisionState, memoryVolumes] = await Promise.all([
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
    readLocalLadybugVolumes(),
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
  const hostMode: WorkspaceState['hostMode'] = IS_GATEWAY_MODE
    ? 'gateway'
    : REMOTE_CONFIG
      ? 'remote'
      : hasLocalRuntimeCached()
        ? 'local'
        : 'standby';

  const healingAction =
    monitorHealingAction ||
    (hostMode === 'standby'
      ? null
      : rehydrateStatus === 'running'
        ? rehydratePhase
        : !webReady
          ? 'Starting Archon console in background'
          : null);

  const computedBootstrapStatus: BootstrapStatus['status'] =
    rehydrateStatus === 'running'
      ? 'running'
      : rehydrateStatus === 'error'
        ? 'error'
        : hostMode === 'standby'
          ? 'idle'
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
  const activeProject = volCtx.activeProject;

  return {
    updatedAt: new Date().toISOString(),
    repoDirExists,
    upstreamDirExists,
    repoBranch,
    repoHeadSha,
    activeProject,
    projects: volCtx.projects,
    memoryLayer: volCtx.layer,
    activeBranch: volCtx.branch,
    githubAuth,
    memoryVolumes,
    hostMode,
    remoteHost: REMOTE_CONFIG?.host ?? null,
    remoteConnected: REMOTE_CONFIG ? true : undefined,
    bootstrap: {
      status: computedBootstrapStatus,
      phase:
        computedBootstrapStatus === 'running'
          ? rehydratePhase
          : hostMode === 'standby'
            ? 'Thin standby (remote unset)'
            : needsMore
              ? 'Pending self-heal'
              : 'Runtime ready',
      logTail:
        rehydrateError
          ? [...readLogTail(REHYDRATE_LOG, 25), `Error: ${rehydrateError}`]
          : readLogTail(REHYDRATE_LOG, 25),
      binaries: {
        opencode: resolveBin(['/usr/local/bin/opencode', path.join(CACHE_DIR, 'bin/opencode')]),
        codebaseMemory: resolveBin(['/usr/local/bin/codebase-memory-mcp', path.join(CACHE_DIR, 'bin/codebase-memory-mcp')]),
        gh: resolveBin(['/usr/local/bin/gh', '/usr/bin/gh', path.join(CACHE_DIR, 'bin/gh')]),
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
  '/api/gateway/health',
  '/api/state',
  '/api/events',
  '/api/auth/gateway-session',
  '/api/auth/gateway-logout',
  '/api/auth/github/config',
  '/api/auth/github/url',
  '/api/auth/github/callback',
  '/api/auth/github/callback/',
  '/api/auth/github/device/start',
  '/api/auth/github/device/poll',
  '/api/auth/github/installation-token',
  '/api/auth/github/resume',
  '/api/auth/github/forget',
  '/api/auth/github/logout',
  '/api/projects/select',
  '/api/memory/health',
  '/api/memory/volumes',
  '/api/memory/promote',
  '/api/memory/graph',
  '/api/memory/activity',
  '/api/session/status',
  '/api/session/context',
  '/api/session/events',
  '/api/session/sql',
  '/api/documents/file',
  '/api/documents/status',
  '/api/documents/asset',
  '/api/archon/models/refresh',
  '/api/archon/config',
  '/api/decision/health',
  '/api/decision/eval',
  '/api/github/changes',
  '/api/github/commit-draft',
  '/api/github/commit',
  '/api/github/push',
  '/api/github/webhook',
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
  // Idempotent guard so gateway + remote client never double-inject shims or styles.
  if (html.includes('id="mc-archon-fullwidth"')) {
    return html;
  }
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

type SseClient = { res: express.Response; id: number; req: express.Request };
let sseSeq = 0;
const sseClients = new Set<SseClient>();
let lastRemoteSnapshot: { state: WorkspaceState; memoryHealth?: MemoryHealth } | null = null;
let remoteSseConnected = false;

function decorateRemoteState(state: WorkspaceState, req?: express.Request): WorkspaceState {
  if (!REMOTE_CONFIG) return state;
  const volCtx = resolveActiveVolumeContext(req);
  const githubAuth = getGitHubAuthStatus(req);
  return {
    ...state,
    activeProject: volCtx.activeProject,
    projects: volCtx.projects,
    memoryLayer: volCtx.layer,
    activeBranch: volCtx.branch,
    githubAuth,
    hostMode: 'remote',
    remoteHost: REMOTE_CONFIG.host,
    remoteConnected: remoteSseConnected,
  };
}

function projectWorkspaceStateForReq(state: WorkspaceState, req?: express.Request): WorkspaceState {
  if (REMOTE_CONFIG) return decorateRemoteState(state, req);
  if (!req) return state;
  const volCtx = resolveActiveVolumeContext(req);
  const githubAuth = getGitHubAuthStatus(req);
  return {
    ...state,
    activeProject: volCtx.activeProject,
    projects: volCtx.projects,
    memoryLayer: volCtx.layer,
    activeBranch: volCtx.branch,
    githubAuth,
  };
}

function forwardRawToRemote(req: express.Request, res: express.Response, targetPath: string, rewriteHtml = false): void {
  if (!REMOTE_CONFIG) {
    res.status(503).send('Remote factory not configured');
    return;
  }
  const dest = new URL(resolveRemoteUrl(targetPath));
  const transport = dest.protocol === 'https:' ? https : http;
  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, val] of Object.entries(req.headers)) {
    const lower = key.toLowerCase();
    if (HOP_BY_HOP_HEADERS.has(lower) || lower === 'host' || lower === 'authorization') continue;
    if ((req.method === 'GET' || req.method === 'HEAD') && lower === 'content-length') continue;
    if (val !== undefined) headers[key] = val;
  }
  headers.host = dest.host;
  headers.authorization = `Bearer ${REMOTE_CONFIG.token}`;

  const isAuthGetSession = req.path === '/api/auth/get-session' && req.method === 'GET';
  const proxyReq = transport.request(
    {
      hostname: dest.hostname,
      port: dest.port || (dest.protocol === 'https:' ? 443 : 80),
      path: `${dest.pathname}${dest.search}`,
      method: req.method,
      headers,
    },
    (proxyRes) => {
      const contentType = String(proxyRes.headers['content-type'] || '');
      if (isAuthGetSession && contentType.includes('text/html')) {
        proxyRes.resume();
        res.status(200).json(null);
        return;
      }
      if (rewriteHtml && contentType.includes('text/html')) {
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
  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.status(502).json({
        ok: false,
        error: `Remote gateway unreachable (${REMOTE_CONFIG.host}): ${err.message}`,
      });
    }
  });

  if (req.readable && req.method !== 'GET' && req.method !== 'HEAD') {
    req.pipe(proxyReq);
  } else {
    proxyReq.end();
  }
}

async function fetchRemoteJson<T>(apiPath: string, init?: RequestInit): Promise<{ status: number; data: T }> {
  if (!REMOTE_CONFIG) throw new Error('Remote gateway not configured');
  const headers = new Headers(init?.headers || {});
  headers.set('Authorization', `Bearer ${REMOTE_CONFIG.token}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(resolveRemoteUrl(apiPath), {
    ...init,
    headers,
    signal: init?.signal || AbortSignal.timeout(30_000),
  });
  const text = await res.text();
  let data: T;
  try {
    data = (text ? JSON.parse(text) : {}) as T;
  } catch {
    throw new Error(
      `Remote gateway returned HTTP ${res.status}${res.statusText ? ` ${res.statusText}` : ''} (non-JSON response)`,
    );
  }
  return { status: res.status, data };
}

function startRemoteSseRelay(): void {
  if (!REMOTE_CONFIG) return;
  let retryDelayMs = 1500;

  const connect = () => {
    if (shuttingDown || !REMOTE_CONFIG) return;
    const url = new URL(resolveRemoteUrl('/api/events'));
    const transport = url.protocol === 'https:' ? https : http;
    const req = transport.request(
      {
        hostname: url.hostname,
        port: url.port || (url.protocol === 'https:' ? 443 : 80),
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: {
          Authorization: `Bearer ${REMOTE_CONFIG.token}`,
          Accept: 'text/event-stream',
        },
      },
      (upstreamRes) => {
        if (upstreamRes.statusCode !== 200) {
          remoteSseConnected = false;
          upstreamRes.resume();
          setTimeout(connect, retryDelayMs);
          retryDelayMs = Math.min(15_000, Math.round(retryDelayMs * 1.5));
          return;
        }
        remoteSseConnected = true;
        retryDelayMs = 1500;
        let buffer = '';
        upstreamRes.setEncoding('utf-8');
        upstreamRes.on('data', (chunk: string) => {
          buffer += chunk;
          let idx = buffer.indexOf('\n\n');
          while (idx !== -1) {
            const rawBlock = buffer.slice(0, idx);
            buffer = buffer.slice(idx + 2);
            idx = buffer.indexOf('\n\n');
            if (!rawBlock.trim() || rawBlock.startsWith(':')) continue;
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of rawBlock.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataLines.push(line.slice(5).trimStart());
            }
            if (eventName === 'snapshot' && dataLines.length > 0) {
              try {
                const parsed = JSON.parse(dataLines.join('\n')) as {
                  state?: WorkspaceState;
                  memoryHealth?: MemoryHealth;
                };
                if (parsed.state) {
                  lastRemoteSnapshot = {
                    state: parsed.state,
                    memoryHealth: parsed.memoryHealth,
                  };
                  for (const client of sseClients) {
                    if (!client.res.writableEnded) {
                      const clientSnapshot = {
                        state: projectWorkspaceStateForReq(parsed.state, client.req),
                        memoryHealth: parsed.memoryHealth,
                      };
                      client.res.write(`event: snapshot\ndata: ${JSON.stringify(clientSnapshot)}\n\n`);
                    }
                  }
                }
              } catch {
                // ignore malformed SSE frame
              }
            }
          }
        });
        upstreamRes.on('end', () => {
          remoteSseConnected = false;
          if (!shuttingDown) setTimeout(connect, retryDelayMs);
        });
        upstreamRes.on('error', () => {
          remoteSseConnected = false;
          if (!shuttingDown) setTimeout(connect, retryDelayMs);
        });
      },
    );
    req.on('error', () => {
      remoteSseConnected = false;
      if (!shuttingDown) {
        setTimeout(connect, retryDelayMs);
        retryDelayMs = Math.min(15_000, Math.round(retryDelayMs * 1.5));
      }
    });
    req.end();
  };

  connect();
}

async function readMemoryHealthPayload(req?: express.Request): Promise<MemoryHealth> {
  if (!rehydratePromise) {
    void ensureLadybugMemoryServer();
    void ensureDecisionServer();
    void ensureArchonWebServer();
  }

  const volCtx = resolveActiveVolumeContext(req);
  const ladybugPromise: Promise<MemoryHealth['ladybug']> = fetch(buildLadybugVolumeUrl(LADYBUG_HEALTH_URL, volCtx), {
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

  const normalizedMcpServers: McpServerStatus[] = [...mcpServers];
  for (const actSrv of activity.servers) {
    if (!normalizedMcpServers.some((s) => s.name === actSrv.name)) {
      const healthy =
        actSrv.status === 'connected' ||
        Boolean(actSrv.activeOp) ||
        actSrv.recentEvents.length > 0;
      normalizedMcpServers.push({
        name: actSrv.name,
        status: healthy ? 'connected' : actSrv.status || 'disconnected',
        detail: actSrv.stateLabel || '',
      });
    }
  }

  return {
    ok: Boolean(ladybug.ok && codebaseMemory.ok),
    checkedAt: new Date().toISOString(),
    ladybug: {
      ...ladybug,
      implementedCrates,
      statusCounts,
    },
    codebaseMemory,
    mcpServers: normalizedMcpServers,
    activity,
  };
}

let broadcastInFlight: Promise<void> | null = null;

async function broadcastLiveSnapshot(): Promise<void> {
  if (sseClients.size === 0) return;
  if (broadcastInFlight) return broadcastInFlight;
  broadcastInFlight = (async () => {
    try {
      const [state, memoryHealth] = await Promise.all([
        buildWorkspaceState(false),
        readMemoryHealthPayload(),
      ]);
      for (const client of sseClients) {
        if (!client.res.writableEnded) {
          const clientState = projectWorkspaceStateForReq(state, client.req);
          client.res.write(`event: snapshot\ndata: ${JSON.stringify({ state: clientState, memoryHealth })}\n\n`);
        }
      }
    } catch {
      // Ignore transient broadcast errors
    } finally {
      broadcastInFlight = null;
    }
  })();
  return broadcastInFlight;
}

async function syncGitReposInBackground(): Promise<void> {
  if (shuttingDown || REMOTE_CONFIG) return;
  if (!fs.existsSync(path.join(REPO_DIR, '.git')) && !fs.existsSync(path.join(UPSTREAM_DIR, '.git'))) {
    return;
  }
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

  const cbmBin = resolveBin(['/usr/local/bin/codebase-memory-mcp', path.join(CACHE_DIR, 'bin/codebase-memory-mcp')]);
  if (repoMoved && cbmBin) {
    changed = true;
    await execFileAsync(
      cbmBin,
      ['cli', 'index_repository', '--repo_path', REPO_DIR],
      { env, timeout: 30000 },
    ).catch(() => undefined);
  }
  if (upstreamMoved && cbmBin) {
    changed = true;
    await execFileAsync(
      cbmBin,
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
  if (REMOTE_CONFIG) {
    startRemoteSseRelay();
    return;
  }

  // Periodic self-healing + live snapshot push every 5s (disabled heavy auto-downloads in Thin Standby or systemd mode)
  let tick = 0;
  setInterval(() => {
    if (shuttingDown) return;
    tick += 1;
    void (async () => {
      try {
        if (!IS_SYSTEMD_MANAGED) {
          const canSelfHeal = IS_GATEWAY_MODE || hasLocalRuntimeCached();
          if (canSelfHeal && !rehydratePromise && Date.now() - lastAutoRehydrateAt > 120_000) {
            if (await needsRuntimeHydration()) {
              lastAutoRehydrateAt = Date.now();
              monitorHealingAction = 'Self-healing runtime dependencies';
              void triggerRehydrate(false).finally(() => {
                monitorHealingAction = null;
                void broadcastLiveSnapshot();
              });
            }
          }
          if (canSelfHeal) {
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
          }
        } else if (await isArchonWebHealthy() && !archonCodebaseRegistered) {
          await ensureArchonCodebaseRegistered();
        }
        if (
          tick % 60 === 0 &&
          (sseClients.size > 0 || !cachedModels || !cachedMcp || !cachedCbm) &&
          (IS_GATEWAY_MODE || IS_SYSTEMD_MANAGED || hasLocalRuntimeCached())
        ) {
          await Promise.all([
            readOpenCodeFreeModels(false),
            probeMcpServers(false),
            probeCodebaseMemory(false),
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

  // Automatic unpinned upstream check & upgrade every 6 hours (only when runtime is hosted/active)
  setInterval(() => {
    if (!shuttingDown && !rehydratePromise && (IS_GATEWAY_MODE || IS_SYSTEMD_MANAGED || hasLocalRuntimeCached())) {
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
  if (!REMOTE_CONFIG) {
    syncFactorySeedFiles();
    cleanOrphanedCbmStageFiles();
    if (!IS_SYSTEMD_MANAGED && (IS_GATEWAY_MODE || hasLocalRuntimeCached())) {
      ensureCodebaseMemoryKeepalive();
      void ensureLadybugMemoryServer();
      void ensureDecisionServer();
      void ensureArchonWebServer();
      void triggerRehydrate(false);
    }
  }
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

  const isSameOriginCsrfSafe = (req: express.Request): boolean => {
    const method = req.method.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;
    const expectedOrigin = resolveAppPublicOrigin(req);
    const originHeader = String(req.headers.origin || '').trim();
    if (originHeader) return originHeader === expectedOrigin;
    const refererHeader = String(req.headers.referer || '').trim();
    if (refererHeader) {
      try {
        return new URL(refererHeader).origin === expectedOrigin;
      } catch {
        return false;
      }
    }
    return true;
  };

  loadPersistedAuthStore();

  if (IS_GATEWAY_MODE) {
    if (BASE_PREFIX) {
      app.use((req, _res, next) => {
        if (req.url === BASE_PREFIX) {
          req.url = '/';
        } else if (req.url.startsWith(`${BASE_PREFIX}/`)) {
          req.url = req.url.slice(BASE_PREFIX.length);
        }
        next();
      });
    }

    const isPublicGatewayRequest = (req: express.Request): boolean => {
      const p = req.path || '/';
      if (p === '/api/gateway/health' && req.method === 'GET') return true;
      if (p === '/api/github/webhook' && req.method === 'POST') return true;
      if (p === '/api/auth/gateway-session' && (req.method === 'GET' || req.method === 'POST')) return true;
      if (p === '/api/auth/gateway-logout' && req.method === 'POST') return true;
      if (
        req.method === 'POST' &&
        (p === '/api/auth/github/device/start' ||
          p === '/api/auth/github/device/poll' ||
          p === '/api/auth/github/resume' ||
          p === '/api/auth/github/forget')
      ) {
        return true;
      }
      if (
        req.method === 'GET' &&
        (p === '/api/auth/github/config' ||
          p === '/api/auth/github/url' ||
          p === '/api/auth/github/callback' ||
          p === '/api/auth/github/callback/')
      ) {
        return true;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return false;
      if (p.startsWith('/api/') || p.startsWith('/archon-ui') || /^\/(console|login|legacy|workflows|settings)(\/|$)/.test(p)) {
        return false;
      }
      const referer = String(req.headers.referer || '');
      const fromArchonFrame = /\/(archon-ui|console|login|legacy|workflows|settings)(\/|$|\?)/.test(referer);
      if (fromArchonFrame) return false;
      const rel = p.replace(/^\/+/, '');
      if (p === '/' || p === '/index.html' || p === '/operator' || p === '/operator/' || p.startsWith('/assets/aistudio/') || p.startsWith('/favicon')) {
        return true;
      }
      const distCandidate = path.resolve(import.meta.dirname, 'dist', rel);
      const distBase = path.resolve(import.meta.dirname, 'dist') + path.sep;
      if (distCandidate.startsWith(distBase) && fs.existsSync(distCandidate) && fs.statSync(distCandidate).isFile()) {
        return true;
      }
      const publicCandidate = path.resolve(import.meta.dirname, 'public', rel);
      const publicBase = path.resolve(import.meta.dirname, 'public') + path.sep;
      return publicCandidate.startsWith(publicBase) && fs.existsSync(publicCandidate) && fs.statSync(publicCandidate).isFile();
    };

    const HOST_MUTATION_PATHS = new Set([
      '/api/github/commit-draft',
      '/api/github/commit',
      '/api/github/push',
      '/api/github/workflow-run',
      '/api/archon/config',
      '/api/archon/models/refresh',
      '/api/rehydrate',
      '/api/tools/upgrade',
      '/api/gateway/update',
      '/api/documents/file',
      '/api/documents/status',
    ]);

    app.use((req, res, next) => {
      if (req.path === '/internal' || req.path.startsWith('/internal/')) {
        res.status(403).json({ error: 'Forbidden' });
        return;
      }
      if (isPublicGatewayRequest(req)) {
        next();
        return;
      }
      const expectedToken = (loadFactoryEnv().FACTORY_REMOTE_TOKEN || '').trim();
      if (!expectedToken) {
        res.status(503).json({ error: 'Gateway auth token not configured (fail-closed).' });
        return;
      }
      const authHeader = String(req.headers.authorization || '');
      const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
      const presentedToken = bearerMatch?.[1]?.trim() || '';
      const hasBearer = Boolean(presentedToken && timingSafeTokenMatch(expectedToken, presentedToken));
      const hasOperatorCookie = !hasBearer && isOperatorCookieValid(req);
      const ghSession = !hasBearer ? getSessionFromReq(req) : null;

      if (!hasBearer && !hasOperatorCookie && !ghSession) {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }

      if ((hasOperatorCookie || ghSession) && !hasBearer && !isSameOriginCsrfSafe(req)) {
        res.status(403).json({ error: 'Cross-origin state mutation rejected.' });
        return;
      }

      if (!hasBearer && !hasOperatorCookie && ghSession && HOST_MUTATION_PATHS.has(req.path) && req.method !== 'GET') {
        const activeProj = ghSession.projects.find((p) => p.id === ghSession.selectedProjectId) || ghSession.projects[0];
        if (!activeProj || activeProj.canWriteCanonical === false) {
          res.status(403).json({ error: 'Host write permission requires repository maintainer access or Operator Token.' });
          return;
        }
      }

      next();
    });

    app.get('/api/gateway/health', async (_req, res) => {
      const [ladybugOk, decisionOk, archonReady] = await Promise.all([
        isLadybugHealthy(),
        isDecisionHealthy(),
        isArchonWebHealthy(),
      ]);
      res.json({
        ok: true,
        mode: 'gateway',
        lowRam: IS_LOW_RAM,
        systemdManaged: IS_SYSTEMD_MANAGED,
        ladybugOk,
        decisionOk,
        archonReady,
      });
    });

    app.post('/api/gateway/update', (_req, res) => {
      if (IS_SYSTEMD_MANAGED && fs.existsSync('/etc/systemd/system/exofactory-update.service')) {
        const child = spawn('systemctl', ['start', '--no-block', 'exofactory-update.service'], {
          stdio: 'ignore',
          detached: true,
        });
        child.unref();
        res.status(202).json({ ok: true, queued: true, unit: 'exofactory-update.service' });
        return;
      }
      res.status(202).json({ ok: true, queued: false, reason: 'systemd updater unit not active' });
    });

    app.post(
      '/api/github/webhook',
      express.raw({ type: 'application/json', limit: '2mb' }),
      (req, res) => {
        const env = loadFactoryEnv();
        const secrets = [env.GITHUB_WEBHOOK_SECRET, env.GITHUB_APP_WEBHOOK_SECRET]
          .map((value) => (value || '').trim())
          .filter(Boolean);
        if (secrets.length === 0) {
          res.status(503).json({ error: 'GitHub webhook secret not configured (fail-closed).' });
          return;
        }
        const sigHeader = String(req.headers['x-hub-signature-256'] || '').trim();
        if (!sigHeader.startsWith('sha256=') || !Buffer.isBuffer(req.body)) {
          res.status(401).json({ error: 'Invalid or missing webhook signature.' });
          return;
        }
        const actualBuf = Buffer.from(sigHeader, 'utf-8');
        const signatureMatches = secrets.some((secret) => {
          const expectedBuf = Buffer.from(
            `sha256=${crypto.createHmac('sha256', secret).update(req.body as Buffer).digest('hex')}`,
            'utf-8',
          );
          return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
        });
        if (!signatureMatches) {
          res.status(401).json({ error: 'Webhook signature mismatch.' });
          return;
        }
        let payload: {
          ref?: string;
          action?: string;
          installation?: { id?: number };
          sender?: { id?: number };
        } = {};
        try {
          payload = JSON.parse(req.body.toString('utf-8')) as typeof payload;
        } catch {
          res.status(400).json({ error: 'Malformed JSON payload.' });
          return;
        }
        const event = String(req.headers['x-github-event'] || '');
        if (event === 'installation') {
          const installationId = normalizeInstallationId(payload.installation?.id);
          const senderId = normalizeInstallationId(payload.sender?.id);
          if (installationId && senderId) {
            let updatedSessions = 0;
            for (const session of authSessions.values()) {
              if (String(session.user.id) !== senderId) continue;
              updatedSessions += 1;
              if (payload.action === 'deleted') {
                delete session.installationId;
                delete session.installationToken;
                delete session.installationTokenExpiresAt;
              } else {
                session.installationId = installationId;
                session.installationToken = '';
                session.installationTokenExpiresAt = null;
              }
            }
            res.status(200).json({ ok: true, event, installationId, updatedSessions });
            return;
          }
        }
        if (event === 'ping') {
          res.status(200).json({ ok: true, pong: true });
          return;
        }
        if (event !== 'push' || payload.ref !== 'refs/heads/main') {
          res.status(202).json({ ok: true, ignored: true, event, ref: payload.ref ?? null });
          return;
        }
        if (IS_SYSTEMD_MANAGED && fs.existsSync('/etc/systemd/system/exofactory-update.service')) {
          void recordAutoSessionEvent(undefined, {
            actionType: 'git_push',
            title: 'GitHub push webhook triggered ExoFactory deploy',
            summary: `Webhook ref ${payload.ref} queued exofactory-update.service`,
            metadata: { ref: payload.ref },
          });
          const child = spawn('systemctl', ['start', '--no-block', 'exofactory-update.service'], {
            stdio: 'ignore',
            detached: true,
          });
          child.unref();
          res.status(202).json({ ok: true, queued: true, unit: 'exofactory-update.service' });
          return;
        }
        res.status(202).json({ ok: true, queued: false, reason: 'systemd updater unit not active' });
      },
    );
  }

  // Reverse-proxy Archon Web UI (/archon-ui, Archon SPA routes, and Archon APIs/SSE) or forward remotely
  app.use((req, res, next) => {
    const reqPath = req.path || '/';
    if (reqPath === '/internal' || reqPath.startsWith('/internal/')) {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }

    const referer = String(req.headers.referer || '');
    const fromArchonFrame = /\/(archon-ui|console|login|legacy|workflows|settings)(\/|$|\?)/.test(
      referer,
    );

    if (req.url === '/archon-ui' || req.url.startsWith('/archon-ui/')) {
      if (REMOTE_CONFIG) {
        forwardRawToRemote(req, res, req.url, true);
      } else {
        const stripped = req.url.replace(/^\/archon-ui/, '') || '/';
        proxyToArchon(req, res, stripped);
      }
      return;
    }

    if (/^\/(console|login|legacy|workflows|settings)(\/|$)/.test(reqPath)) {
      if (REMOTE_CONFIG) {
        forwardRawToRemote(req, res, req.url, true);
      } else {
        proxyToArchon(req, res, req.url);
      }
      return;
    }

    if (reqPath.startsWith('/api/')) {
      if (!MISSION_CONTROL_API_PATHS.has(reqPath) || (fromArchonFrame && reqPath === '/api/health')) {
        if (REMOTE_CONFIG) {
          forwardRawToRemote(req, res, req.url, false);
        } else {
          proxyToArchon(req, res, req.url);
        }
        return;
      }
    }

    const relAssetPath = reqPath.replace(/^\/+/, '');
    const isFactoryLogoAsset = reqPath.startsWith('/assets/aistudio/');
    const hasLocalDistAsset = fs.existsSync(path.resolve(import.meta.dirname, 'dist', relAssetPath));
    const hasLocalPublicAsset = fs.existsSync(path.resolve(import.meta.dirname, 'public', relAssetPath));

    if (REMOTE_CONFIG) {
      if (
        !isFactoryLogoAsset &&
        (reqPath.startsWith('/assets/') || reqPath.startsWith('/favicon')) &&
        (fromArchonFrame || (!hasLocalDistAsset && !hasLocalPublicAsset))
      ) {
        forwardRawToRemote(req, res, req.url, false);
        return;
      }
    } else if (
      !isFactoryLogoAsset &&
      !hasLocalDistAsset &&
      !hasLocalPublicAsset &&
      (isArchonAssetPath(reqPath) ||
        (fromArchonFrame && (reqPath.startsWith('/assets/') || reqPath.startsWith('/favicon'))))
    ) {
      proxyToArchon(req, res, req.url);
      return;
    }

    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/auth/gateway-session', (req, res) => {
    const ghStatus = getGitHubAuthStatus(req);
    const ownerLogins = getOwnerLoginsSet();
    if (!IS_GATEWAY_MODE) {
      const payload: GatewaySessionStatus = {
        ok: true,
        gatewayRequired: false,
        authenticated: true,
        authMethod: 'bearer',
        oauthConfigured: ghStatus.oauthConfigured,
        appOAuthConfigured: ghStatus.appOAuthConfigured,
        deviceFlowConfigured: ghStatus.deviceFlowConfigured,
        installationTokenConfigured: ghStatus.installationTokenConfigured,
        appWebhookConfigured: ghStatus.appWebhookConfigured,
        appConfigured: ghStatus.appConfigured,
        installUrl: ghStatus.installUrl,
        installationId: ghStatus.installationId,
        operatorAccess: true,
        isOwner: true,
        rememberedIsOwner: true,
      };
      res.json(payload);
      return;
    }
    const expectedToken = (loadFactoryEnv().FACTORY_REMOTE_TOKEN || '').trim();
    const authHeader = String(req.headers.authorization || '');
    const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const hasBearer = Boolean(expectedToken && bearerMatch?.[1] && timingSafeTokenMatch(expectedToken, bearerMatch[1].trim()));
    const hasOperatorCookie = isOperatorCookieValid(req);
    const activeGhSession = getSessionFromReq(req);
    const hasGhCookie = Boolean(activeGhSession);
    const authMethod: GatewaySessionStatus['authMethod'] = hasBearer
      ? 'bearer'
      : hasOperatorCookie
        ? 'cookie'
        : hasGhCookie
          ? 'github_oauth'
          : null;
    const isOwner = Boolean(
      hasBearer ||
        hasOperatorCookie ||
        (ghStatus.user && ownerLogins.has(ghStatus.user.login.toLowerCase())),
    );
    const rememberGrantToken = getRememberGrantTokenFromReq(req);
    const rememberGrant = rememberGrantToken ? rememberedGrants.get(rememberGrantToken) : undefined;
    const rememberedIsOwner = Boolean(rememberGrant && ownerLogins.has(rememberGrant.user.login.toLowerCase()));
    const secure = isSecureCookieRequest(req);
    if (hasOperatorCookie) {
      appendSetCookie(res, buildCookieHeader(GATEWAY_SESSION_COOKIE, signCookiePayload({ t: 'gw' }), COOKIE_PERSIST_MAX_AGE_SEC, secure));
    }
    if (activeGhSession) {
      appendSetCookie(res, buildCookieHeader(GITHUB_SESSION_COOKIE, signCookiePayload({ t: 'gh', s: activeGhSession.token }), COOKIE_PERSIST_MAX_AGE_SEC, secure));
    }
    if (rememberGrantToken && rememberGrant) {
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, signCookiePayload({ t: 'gh_rem', g: rememberGrantToken }), COOKIE_PERSIST_MAX_AGE_SEC, secure));
    }
    const payload: GatewaySessionStatus = {
      ok: true,
      gatewayRequired: true,
      authenticated: Boolean(authMethod),
      authMethod,
      oauthConfigured: ghStatus.oauthConfigured,
      appOAuthConfigured: ghStatus.appOAuthConfigured,
      deviceFlowConfigured: ghStatus.deviceFlowConfigured,
      installationTokenConfigured: ghStatus.installationTokenConfigured,
      appWebhookConfigured: ghStatus.appWebhookConfigured,
      appConfigured: ghStatus.appConfigured,
      installUrl: ghStatus.installUrl,
      installationId: ghStatus.installationId,
      operatorAccess: hasBearer || hasOperatorCookie,
      isOwner,
      rememberedIsOwner,
      user: ghStatus.user,
    };
    res.setHeader('Cache-Control', 'no-store');
    res.json(payload);
  });

  app.post('/api/auth/gateway-session', (req, res) => {
    if (!IS_GATEWAY_MODE) {
      res.json({ ok: true, gatewayRequired: false, authenticated: true });
      return;
    }
    const clientIp = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const now = Date.now();
    const attemptState = gatewayLoginAttempts.get(clientIp);
    if (attemptState && attemptState.resetAt > now && attemptState.count >= 10) {
      res.status(429).json({ ok: false, error: 'Too many authentication attempts. Try again in a few minutes.' });
      return;
    }

    const expectedToken = (loadFactoryEnv().FACTORY_REMOTE_TOKEN || '').trim();
    if (!expectedToken) {
      res.status(503).json({ ok: false, error: 'Gateway access token is not configured on host.' });
      return;
    }
    const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    if (!timingSafeTokenMatch(expectedToken, bodyToken)) {
      const nextCount = attemptState && attemptState.resetAt > now ? attemptState.count + 1 : 1;
      gatewayLoginAttempts.set(clientIp, {
        count: nextCount,
        resetAt: attemptState && attemptState.resetAt > now ? attemptState.resetAt : now + 10 * 60_000,
      });
      res.status(401).json({ ok: false, error: 'Invalid Operator Access Token.' });
      return;
    }

    gatewayLoginAttempts.delete(clientIp);
    const cookieVal = signCookiePayload({ t: 'gw' });
    appendSetCookie(res, buildCookieHeader(GATEWAY_SESSION_COOKIE, cookieVal, COOKIE_PERSIST_MAX_AGE_SEC, isSecureCookieRequest(req)));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, authenticated: true, authMethod: 'cookie' });
  });

  app.post('/api/auth/gateway-logout', (req, res) => {
    const rawHeader = String(req.headers['x-github-session'] || '').trim();
    if (rawHeader) authSessions.delete(rawHeader);
    const cookies = parseCookies(req);
    const parsedGh = verifySignedCookiePayload<{ t?: string; s?: string; exp?: number }>(cookies[GITHUB_SESSION_COOKIE]);
    if (parsedGh?.s) authSessions.delete(parsedGh.s);
    const secure = isSecureCookieRequest(req);
    appendSetCookie(res, buildCookieHeader(GATEWAY_SESSION_COOKIE, '', 0, secure));
    appendSetCookie(res, buildCookieHeader(GITHUB_SESSION_COOKIE, '', 0, secure));
    if (req.body?.forget === true) {
      const grantToken = getRememberGrantTokenFromReq(req);
      if (grantToken) rememberedGrants.delete(grantToken);
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, secure));
    }
    persistAuthStore();
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, mode: REMOTE_CONFIG ? 'remote' : IS_GATEWAY_MODE ? 'gateway' : 'client' });
  });

  app.get('/api/events', (req, res) => {
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const client: SseClient = { id: ++sseSeq, res, req };
    sseClients.add(client);

    if (REMOTE_CONFIG) {
      if (lastRemoteSnapshot) {
        const snapshot = {
          state: projectWorkspaceStateForReq(lastRemoteSnapshot.state, req),
          memoryHealth: lastRemoteSnapshot.memoryHealth,
        };
        res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
      } else {
        void Promise.all([
          fetchRemoteJson<WorkspaceState>('/api/state'),
          fetchRemoteJson<MemoryHealth>('/api/memory/health'),
        ])
          .then(([st, mh]) => {
            if (!res.writableEnded && st.status < 400) {
              lastRemoteSnapshot = {
                state: st.data,
                memoryHealth: mh.status < 400 ? mh.data : undefined,
              };
              const snapshot = {
                state: projectWorkspaceStateForReq(st.data, req),
                memoryHealth: lastRemoteSnapshot.memoryHealth,
              };
              res.write(`event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`);
            }
          })
          .catch(() => undefined);
      }
    } else {
      void Promise.all([buildWorkspaceState(false, req), readMemoryHealthPayload(req)])
        .then(([state, memoryHealth]) => {
          if (!res.writableEnded) {
            res.write(`event: snapshot\ndata: ${JSON.stringify({ state, memoryHealth })}\n\n`);
          }
        })
        .catch(() => undefined);
    }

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

  app.get('/api/auth/github/config', (req, res) => {
    res.json(getGitHubAuthStatus(req));
  });

  app.get('/api/auth/github/url', (req, res) => {
    const env = loadFactoryEnv();
    const rawMode = String(req.query.mode || '').trim().toLowerCase();
    const appFlag = String(req.query.app || '').trim().toLowerCase();
    const mode: GitHubOAuthMode =
      rawMode === 'app' || appFlag === '1' || appFlag === 'true' ? 'app' : 'oauth';
    const creds = resolveGitHubOAuthCredentials(env, mode);
    if (!creds.clientId) {
      res.status(503).json({ error: 'GitHub OAuth Client ID is not configured on the server.' });
      return;
    }
    const now = Date.now();
    for (const [k, v] of oauthPendingStates.entries()) {
      if (now - v.createdAt > 10 * 60 * 1000) oauthPendingStates.delete(k);
    }
    const state = crypto.randomBytes(24).toString('hex');
    const rawOrigin = String(req.headers.origin || req.query.openerOrigin || '').trim();
    const openerOrigin = isAllowedOpenerOrigin(rawOrigin, req) ? rawOrigin : resolveAppPublicOrigin(req);
    const rawRemember = String(req.query.remember ?? '1').trim().toLowerCase();
    const remember = rawRemember !== '0' && rawRemember !== 'false';
    oauthPendingStates.set(state, { createdAt: now, openerOrigin, mode, remember });

    const redirectUri = `${resolveAppPublicOrigin(req)}/api/auth/github/callback`;
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: redirectUri,
      state,
    });
    if (mode === 'oauth') params.set('scope', 'read:user user:email repo');
    const switchAccount = String(req.query.switchAccount || '').trim();
    const rawLoginHint = String(req.query.loginHint || '').trim();
    if (switchAccount === '1' || switchAccount === 'true') {
      params.set('prompt', 'select_account');
    } else if (/^[a-zA-Z0-9-]{1,39}$/.test(rawLoginHint)) {
      params.set('login', rawLoginHint);
    }
    res.json({ url: `https://github.com/login/oauth/authorize?${params.toString()}`, mode });
  });

  interface GitHubSessionInput {
    accessToken: string;
    mode: GitHubOAuthMode;
    requestedInstallationId: string;
    openerOrigin: string;
    remember?: boolean;
  }

  async function createGitHubSession(
    req: express.Request,
    res: express.Response,
    input: GitHubSessionInput,
  ): Promise<{ token: string; user: GitHubAuthUser; installationId: string | null }> {
    const env = loadFactoryEnv();
    const ghHeaders = {
      Authorization: `Bearer ${input.accessToken}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'ExoFactory',
    };
    const [userRes, reposRes, instRes] = await Promise.all([
      fetch('https://api.github.com/user', { headers: ghHeaders, signal: AbortSignal.timeout(8000) }),
      fetch('https://api.github.com/user/repos?per_page=40&sort=updated', {
        headers: ghHeaders,
        signal: AbortSignal.timeout(8000),
      }),
      fetch('https://api.github.com/user/installations?per_page=20', {
        headers: ghHeaders,
        signal: AbortSignal.timeout(8000),
      }),
    ]);
    if (!userRes.ok) throw new Error(`GitHub user fetch returned HTTP ${userRes.status}`);
    const ghUser = (await userRes.json()) as {
      id: number;
      login: string;
      name: string | null;
      avatar_url: string;
    };
    const rawRepos = reposRes.ok
      ? ((await reposRes.json()) as Array<{
          id: number;
          name: string;
          full_name: string;
          default_branch?: string;
          permissions?: { push?: boolean; maintain?: boolean; admin?: boolean };
        }>)
      : [];
    const instPayload = instRes.ok
      ? ((await instRes.json()) as {
          total_count?: number;
          installations?: Array<{
            id: number;
            app_slug?: string;
            repository_selection?: 'all' | 'selected';
            html_url?: string;
          }>;
        })
      : { total_count: 0, installations: [] };

    const appSlug = (env.GITHUB_APP_SLUG || '').trim();
    const jwtConfigured = Boolean(
      ((env.GITHUB_APP_ID || '').trim() || (env.GITHUB_APP_CLIENT_ID || '').trim()) &&
        hasGitHubAppPrivateKeyConfig(env),
    );
    type MatchedInst = {
      id: number;
      app_slug?: string;
      repository_selection?: 'all' | 'selected';
      html_url?: string;
    };
    let matchedInst: MatchedInst | null =
      (instPayload.installations || []).find((i) => !appSlug || i.app_slug === appSlug) || null;
    if (!matchedInst && jwtConfigured && ghUser.login) {
      try {
        const appJwt = createGitHubAppJwt(env);
        const userInstRes = await fetch(
          `https://api.github.com/users/${encodeURIComponent(ghUser.login)}/installation`,
          {
            headers: {
              Authorization: `Bearer ${appJwt}`,
              Accept: 'application/vnd.github+json',
              'X-GitHub-Api-Version': '2022-11-28',
              'User-Agent': 'ExoFactory',
            },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (userInstRes.ok) {
          matchedInst = (await userInstRes.json()) as MatchedInst;
        }
      } catch {
        // User has not installed the GitHub App or App lookup timed out
      }
    }
    const authMode: GitHubAuthUser['authMode'] =
      input.mode === 'app' || matchedInst ? 'github_app' : 'oauth';
    const installationId = input.requestedInstallationId || (matchedInst ? String(matchedInst.id) : '');
    const projectsMap = new Map<string, ProjectMemoryProfile>();
    projectsMap.set(BOOTSTRAP_PROJECT.id, { ...BOOTSTRAP_PROJECT });

    if (matchedInst && matchedInst.repository_selection === 'selected' && input.mode === 'app') {
      const instReposRes = await fetch(
        `https://api.github.com/user/installations/${matchedInst.id}/repositories?per_page=40`,
        { headers: ghHeaders, signal: AbortSignal.timeout(8000) },
      ).catch(() => null);
      const instReposData =
        instReposRes && instReposRes.ok
          ? ((await instReposRes.json()) as { repositories?: typeof rawRepos })
          : { repositories: [] };
      for (const r of instReposData.repositories || []) {
        const slug = r.full_name.toLowerCase();
        const id = `repo-${r.id}`;
        projectsMap.set(id, {
          id,
          name: r.name,
          repoSlug: r.full_name,
          githubRepoId: String(r.id),
          defaultBranch: r.default_branch || 'main',
          ladybugDb: `repo-${r.id}/canonical.lbug`,
          cbmDbPath: `${sanitizeVolumeSegment(slug, id)}.db`,
          canWriteCanonical: Boolean(r.permissions?.push || r.permissions?.maintain || r.permissions?.admin),
          source: 'github_app',
        });
      }
    } else {
      for (const r of rawRepos) {
        if (r.full_name.toLowerCase() === BOOTSTRAP_PROJECT.repoSlug.toLowerCase()) {
          projectsMap.set(BOOTSTRAP_PROJECT.id, {
            ...BOOTSTRAP_PROJECT,
            githubRepoId: String(r.id),
            canWriteCanonical: Boolean(r.permissions?.push || r.permissions?.maintain || r.permissions?.admin),
          });
          continue;
        }
        const id = `repo-${r.id}`;
        projectsMap.set(id, {
          id,
          name: r.name,
          repoSlug: r.full_name,
          githubRepoId: String(r.id),
          defaultBranch: r.default_branch || 'main',
          ladybugDb: `repo-${r.id}/canonical.lbug`,
          cbmDbPath: `${sanitizeVolumeSegment(r.full_name, id)}.db`,
          canWriteCanonical: Boolean(r.permissions?.push || r.permissions?.maintain || r.permissions?.admin),
          source: matchedInst ? 'github_app' : 'oauth',
        });
      }
    }

    let installationToken = '';
    let installationTokenExpiresAt: string | null = null;
    if (installationId && jwtConfigured) {
      try {
        const minted = await mintGitHubInstallationToken(installationId, env);
        installationToken = minted.token;
        installationTokenExpiresAt = minted.expiresAt;
      } catch (err) {
        console.error('GitHub installation token mint failed:', err instanceof Error ? err.message : err);
      }
    }

    const user: GitHubAuthUser = {
      id: ghUser.id,
      login: ghUser.login,
      name: ghUser.name,
      avatarUrl: ghUser.avatar_url,
      authMode,
      installationsCount: instPayload.total_count || (matchedInst ? 1 : 0),
      repoGrantScope: matchedInst?.repository_selection || 'oauth',
      manageReposUrl:
        matchedInst?.html_url ||
        (installationId ? `https://github.com/settings/installations/${encodeURIComponent(installationId)}` : null) ||
        (appSlug ? `https://github.com/apps/${encodeURIComponent(appSlug)}/installations/new` : null),
    };
    const sessionToken = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    const projectList = Array.from(projectsMap.values());
    authSessions.set(sessionToken, {
      token: sessionToken,
      user,
      githubAccessToken: input.accessToken,
      installationId: installationId || undefined,
      installationToken: installationToken || undefined,
      installationTokenExpiresAt,
      projects: projectList,
      selectedProjectId: BOOTSTRAP_PROJECT.id,
      selectedLayer: 'canonical',
      selectedBranch: 'main',
      createdAt: now,
    });

    const secure = isSecureCookieRequest(req);
    const ghCookieVal = signCookiePayload({ t: 'gh', s: sessionToken });
    appendSetCookie(res, buildCookieHeader(GITHUB_SESSION_COOKIE, ghCookieVal, COOKIE_PERSIST_MAX_AGE_SEC, secure));

    if (input.remember !== false) {
      for (const [k, existingGrant] of rememberedGrants.entries()) {
        if (existingGrant.user.id === user.id) rememberedGrants.delete(k);
      }
      const grantToken = crypto.randomBytes(32).toString('hex');
      rememberedGrants.set(grantToken, {
        grantToken,
        user,
        githubAccessToken: input.accessToken,
        installationId: installationId || undefined,
        installationToken: installationToken || undefined,
        installationTokenExpiresAt,
        projects: projectList,
        selectedProjectId: BOOTSTRAP_PROJECT.id,
        selectedLayer: 'canonical',
        selectedBranch: 'main',
        updatedAt: now,
      });
      persistAuthStore();

      const ghRememberVal = signCookiePayload({ t: 'gh_rem', g: grantToken });
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, ghRememberVal, COOKIE_PERSIST_MAX_AGE_SEC, secure));
    } else {
      const existingRememberToken = getRememberGrantTokenFromReq(req);
      if (existingRememberToken) rememberedGrants.delete(existingRememberToken);
      for (const [k, existingGrant] of rememberedGrants.entries()) {
        if (existingGrant.user.id === user.id) rememberedGrants.delete(k);
      }
      persistAuthStore();
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, secure));
    }
    return { token: sessionToken, user, installationId: installationId || null };
  }

  const handleGitHubCallback = async (req: express.Request, res: express.Response): Promise<void> => {
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    const installationIdFromQuery = normalizeInstallationId(req.query.installation_id);
    const pending = state ? oauthPendingStates.get(state) : undefined;
    const installCallback = !state && Boolean(code) && Boolean(installationIdFromQuery);
    if (!code || (!pending && !installCallback)) {
      res.status(400).send('<html><body><p>Invalid or expired GitHub authorization state.</p></body></html>');
      return;
    }
    if (pending) oauthPendingStates.delete(state);

    const rawOrigin = String(req.headers.origin || req.query.openerOrigin || '').trim();
    const openerOrigin =
      pending?.openerOrigin || (isAllowedOpenerOrigin(rawOrigin, req) ? rawOrigin : resolveAppPublicOrigin(req));
    const mode: GitHubOAuthMode = pending?.mode === 'app' || installCallback ? 'app' : 'oauth';
    const env = loadFactoryEnv();
    const creds = resolveGitHubOAuthCredentials(env, mode);
    if (!creds.clientId || !creds.clientSecret) {
      res.status(503).send('<html><body><p>GitHub OAuth credentials missing on server.</p></body></html>');
      return;
    }

    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          code,
          redirect_uri: `${resolveAppPublicOrigin(req)}/api/auth/github/callback`,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      const tokenPayload = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };
      const accessToken = (tokenPayload.access_token || '').trim();
      if (!accessToken) {
        throw new Error(tokenPayload.error_description || tokenPayload.error || 'Token exchange failed');
      }

      const session = await createGitHubSession(req, res, {
        accessToken,
        mode,
        requestedInstallationId: installationIdFromQuery,
        openerOrigin,
        remember: pending ? pending.remember : true,
      });
      const safeOrigin = JSON.stringify(
        isAllowedOpenerOrigin(openerOrigin, req) ? openerOrigin : resolveAppPublicOrigin(req),
      );
      const payload = JSON.stringify({ type: 'GITHUB_OAUTH_SUCCESS', sessionToken: session.token });
      res.setHeader('Cache-Control', 'no-store');
      res.send(`<!doctype html><html><body><script>
        if (window.opener) {
          window.opener.postMessage(${payload}, ${safeOrigin});
          window.close();
        } else {
          window.location.href = '/';
        }
      </script><p>GitHub connected. You may close this window.</p></body></html>`);
    } catch (err) {
      res.status(500).send(
        `<!doctype html><html><body><p>GitHub login failed: ${err instanceof Error ? err.message.replace(/[<>&]/g, '') : 'Unknown error'}</p></body></html>`,
      );
    }
  };

  app.get(['/api/auth/github/callback', '/api/auth/github/callback/'], (req, res) => {
    void handleGitHubCallback(req, res);
  });

  app.post('/api/auth/github/device/start', async (req, res) => {
    const env = loadFactoryEnv();
    const rawMode = String(req.body?.mode || req.query?.mode || '').trim().toLowerCase();
    const explicitMode: GitHubOAuthMode | null =
      rawMode === 'app' ? 'app' : rawMode === 'oauth' ? 'oauth' : null;
    const primaryMode: GitHubOAuthMode =
      explicitMode || ((env.GITHUB_CLIENT_ID || '').trim() ? 'oauth' : 'app');
    const primaryCreds = resolveGitHubOAuthCredentials(env, primaryMode);
    if (!primaryCreds.clientId) {
      res.status(503).json({ error: 'GitHub device flow client ID is not configured on the server.' });
      return;
    }

    const now = Date.now();
    for (const [key, flow] of deviceFlowStates.entries()) {
      if (flow.expiresAt <= now || now - flow.createdAt > 30 * 60 * 1000) deviceFlowStates.delete(key);
    }

    type DeviceCodePayload = {
      device_code?: string;
      user_code?: string;
      verification_uri?: string;
      expires_in?: number;
      interval?: number;
      error?: string;
      error_description?: string;
    };

    const requestDeviceCode = async (
      attemptMode: GitHubOAuthMode,
      creds: { clientId: string; clientSecret: string },
    ): Promise<{ status: number; payload: DeviceCodePayload }> => {
      const params = new URLSearchParams({ client_id: creds.clientId });
      if (attemptMode === 'oauth') params.set('scope', 'read:user user:email repo');
      const codeRes = await fetch('https://github.com/login/device/code', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'ExoFactory',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(10_000),
      });
      const rawText = await codeRes.text();
      let payload: DeviceCodePayload = {};
      try {
        payload = (rawText ? JSON.parse(rawText) : {}) as DeviceCodePayload;
      } catch {
        payload = { error: `HTTP ${codeRes.status}` };
      }
      return { status: codeRes.status, payload };
    };

    try {
      let chosenMode = primaryMode;
      let chosenCreds = primaryCreds;
      let result = await requestDeviceCode(chosenMode, chosenCreds);

      // Intentional fallback: when OAuth App has Device Flow disabled and caller did not pin mode='oauth',
      // retry once using configured GitHub App credentials (which commonly enable Device Flow independently).
      if (
        !explicitMode &&
        chosenMode === 'oauth' &&
        (result.payload.error === 'device_flow_disabled' ||
          result.payload.error === 'unauthorized_client' ||
          result.payload.error === 'unsupported_grant_type')
      ) {
        const appCreds = resolveGitHubOAuthCredentials(env, 'app');
        if (appCreds.clientId && appCreds.clientId !== chosenCreds.clientId) {
          chosenMode = 'app';
          chosenCreds = appCreds;
          result = await requestDeviceCode('app', appCreds);
        }
      }

      const { status, payload } = result;
      if (status === 404) {
        const keyName = chosenMode === 'app' ? 'GITHUB_APP_CLIENT_ID' : 'GITHUB_CLIENT_ID';
        res.status(502).json({
          error: `GitHub rejected ${keyName} (HTTP 404 Not Found). Verify the Client ID configured on the server.`,
        });
        return;
      }
      if (status >= 400 || payload.error || !payload.device_code || !payload.user_code) {
        throw new Error(payload.error_description || payload.error || `GitHub device code HTTP ${status}`);
      }

      const rawOrigin = String(req.headers.origin || req.query?.openerOrigin || '').trim();
      const openerOrigin = isAllowedOpenerOrigin(rawOrigin, req) ? rawOrigin : resolveAppPublicOrigin(req);
      const state = crypto.randomBytes(24).toString('hex');
      const expiresIn = Number(payload.expires_in) || 900;
      deviceFlowStates.set(state, {
        deviceCode: payload.device_code,
        intervalSec: Math.max(1, Number(payload.interval) || 5),
        expiresAt: now + expiresIn * 1000,
        openerOrigin,
        clientId: chosenCreds.clientId,
        clientSecret: chosenCreds.clientSecret,
        mode: chosenMode,
        createdAt: now,
        lastPollAt: 0,
      });
      res.json({
        state,
        userCode: payload.user_code,
        verificationUri: payload.verification_uri || 'https://github.com/login/device',
        expiresIn,
        interval: Math.max(1, Number(payload.interval) || 5),
        mode: chosenMode,
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'GitHub device flow failed.' });
    }
  });

  app.post('/api/auth/github/device/poll', async (req, res) => {
    const body = (req.body ?? {}) as { state?: unknown; installation_id?: unknown };
    const state = typeof body.state === 'string' ? body.state.trim() : '';
    const flow = state ? deviceFlowStates.get(state) : undefined;
    if (!flow) {
      res.status(400).json({ error: 'Unknown or expired device authorization.' });
      return;
    }
    if (flow.expiresAt <= Date.now()) {
      deviceFlowStates.delete(state);
      res.status(410).json({ status: 'expired_token', error: 'Device authorization expired. Start again.' });
      return;
    }
    const waitMs = flow.intervalSec * 1000 - (Date.now() - flow.lastPollAt);
    if (flow.lastPollAt && waitMs > 0) {
      res.json({ status: 'authorization_pending', interval: Math.ceil(waitMs / 1000) });
      return;
    }
    flow.lastPollAt = Date.now();
    const params = new URLSearchParams({
      client_id: flow.clientId,
      device_code: flow.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    });
    if (flow.clientSecret) params.set('client_secret', flow.clientSecret);
    try {
      const tokenRes = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'ExoFactory',
        },
        body: params.toString(),
        signal: AbortSignal.timeout(10_000),
      });
      const payload = (await tokenRes.json()) as {
        access_token?: string;
        error?: string;
        error_description?: string;
      };
      const error = (payload.error || '').trim();
      if (error === 'authorization_pending') {
        res.json({ status: 'authorization_pending', interval: flow.intervalSec });
        return;
      }
      if (error === 'slow_down') {
        flow.intervalSec += 5;
        res.json({ status: 'slow_down', interval: flow.intervalSec });
        return;
      }
      if (error === 'expired_token' || error === 'access_denied') {
        deviceFlowStates.delete(state);
        res.status(error === 'access_denied' ? 403 : 410).json({
          status: error,
          error: payload.error_description || error,
        });
        return;
      }
      const accessToken = (payload.access_token || '').trim();
      if (!accessToken) throw new Error(payload.error_description || error || 'GitHub device token exchange failed.');
      deviceFlowStates.delete(state);
      const session = await createGitHubSession(req, res, {
        accessToken,
        mode: flow.mode,
        requestedInstallationId: normalizeInstallationId(body.installation_id),
        openerOrigin: flow.openerOrigin,
      });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        status: 'success',
        sessionToken: session.token,
        installationId: session.installationId,
        user: { id: session.user.id, login: session.user.login, authMode: session.user.authMode },
      });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'GitHub device token exchange failed.' });
    }
  });

  app.get('/api/auth/github/installation-token', (req, res) => {
    const session = getSessionFromReq(req);
    if (!session) {
      res.status(401).json({ error: 'GitHub sign-in is required.' });
      return;
    }
    const env = loadFactoryEnv();
    const configured = Boolean(
      ((env.GITHUB_APP_ID || '').trim() || (env.GITHUB_APP_CLIENT_ID || '').trim()) &&
        hasGitHubAppPrivateKeyConfig(env),
    );
    const expiresAt = session.installationTokenExpiresAt || null;
    const valid = Boolean(
      session.installationToken && (!expiresAt || Date.parse(expiresAt) > Date.now() + 60_000),
    );
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      configured,
      installationId: session.installationId || null,
      hasToken: valid,
      token: valid ? session.installationToken : null,
      expiresAt: valid ? expiresAt : null,
      expired: Boolean(session.installationToken && !valid),
    });
  });

  app.post('/api/auth/github/installation-token', async (req, res) => {
    const session = getSessionFromReq(req);
    if (!session) {
      res.status(401).json({ error: 'GitHub sign-in is required.' });
      return;
    }
    const body = (req.body ?? {}) as { installationId?: unknown };
    const installationId =
      normalizeInstallationId(body.installationId) ||
      normalizeInstallationId(req.query?.installationId) ||
      session.installationId ||
      '';
    if (!installationId) {
      res.status(400).json({ error: 'No GitHub App installation ID is associated with this session.' });
      return;
    }
    try {
      const minted = await mintGitHubInstallationToken(installationId);
      session.installationId = installationId;
      session.installationToken = minted.token;
      session.installationTokenExpiresAt = minted.expiresAt;
      persistAuthStore();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ installationId, token: minted.token, expiresAt: minted.expiresAt });
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Installation token minting failed.' });
    }
  });

  app.post('/api/auth/github/resume', async (req, res) => {
    if (!isSameOriginCsrfSafe(req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
      return;
    }
    loadPersistedAuthStore();
    const secure = isSecureCookieRequest(req);
    const grantToken = getRememberGrantTokenFromReq(req);
    const grant = grantToken ? rememberedGrants.get(grantToken) : undefined;
    const now = Date.now();
    if (!grant) {
      if (grantToken) {
        rememberedGrants.delete(grantToken);
        persistAuthStore();
      }
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, secure));
      res.status(401).json({
        ok: false,
        requiresInteractiveGitHub: true,
        error: 'No active remembered browser session was found.',
      });
      return;
    }

    if (grant.githubAccessToken) {
      try {
        const ghCheck = await fetch('https://api.github.com/user', {
          headers: {
            Authorization: `Bearer ${grant.githubAccessToken}`,
            Accept: 'application/vnd.github+json',
            'User-Agent': 'ExoFactory',
          },
          signal: AbortSignal.timeout(4000),
        });
        if (ghCheck.status === 401 || ghCheck.status === 403) {
          rememberedGrants.delete(grantToken);
          persistAuthStore();
          appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, secure));
          res.status(401).json({
            ok: false,
            requiresInteractiveGitHub: true,
            error: 'GitHub authorization was revoked.',
          });
          return;
        }
        if (ghCheck.ok) {
          const freshUser = (await ghCheck.json()) as {
            id?: number;
            login?: string;
            name?: string | null;
            avatar_url?: string;
          };
          if (freshUser.login) grant.user.login = freshUser.login;
          if (freshUser.name !== undefined) grant.user.name = freshUser.name;
          if (freshUser.avatar_url) grant.user.avatarUrl = freshUser.avatar_url;
        }
      } catch {
        // Keep trusted grant on transient GitHub network failure
      }
    }

    let installationToken = grant.installationToken;
    let installationTokenExpiresAt = grant.installationTokenExpiresAt ?? null;
    const instTokenExpired =
      Boolean(grant.installationId) &&
      (!installationToken || (installationTokenExpiresAt && Date.parse(installationTokenExpiresAt) <= now + 60_000));
    if (grant.installationId && instTokenExpired && hasGitHubAppPrivateKeyConfig(loadFactoryEnv())) {
      try {
        const minted = await mintGitHubInstallationToken(grant.installationId);
        installationToken = minted.token;
        installationTokenExpiresAt = minted.expiresAt;
        grant.installationToken = minted.token;
        grant.installationTokenExpiresAt = minted.expiresAt;
      } catch {
        // Keep existing session capability even if installation minting fails transiently
      }
    }

    const sessionToken = crypto.randomBytes(32).toString('hex');
    authSessions.set(sessionToken, {
      token: sessionToken,
      user: grant.user,
      githubAccessToken: grant.githubAccessToken,
      installationId: grant.installationId,
      installationToken,
      installationTokenExpiresAt,
      projects: grant.projects,
      selectedProjectId: grant.selectedProjectId,
      selectedLayer: grant.selectedLayer,
      selectedBranch: grant.selectedBranch,
      createdAt: now,
    });
    grant.updatedAt = now;
    persistAuthStore();

    const ghCookieVal = signCookiePayload({ t: 'gh', s: sessionToken });
    const ghRememberVal = signCookiePayload({ t: 'gh_rem', g: grantToken });
    appendSetCookie(res, buildCookieHeader(GITHUB_SESSION_COOKIE, ghCookieVal, COOKIE_PERSIST_MAX_AGE_SEC, secure));
    appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, ghRememberVal, COOKIE_PERSIST_MAX_AGE_SEC, secure));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, sessionToken, user: grant.user });
  });

  app.post('/api/auth/github/forget', (req, res) => {
    if (!isSameOriginCsrfSafe(req)) {
      res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
      return;
    }
    loadPersistedAuthStore();
    const grantToken = getRememberGrantTokenFromReq(req);
    if (grantToken) {
      rememberedGrants.delete(grantToken);
      persistAuthStore();
    }
    appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, isSecureCookieRequest(req)));
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true });
  });

  app.post('/api/auth/github/logout', (req, res) => {
    const rawToken = String(req.headers['x-github-session'] || '').trim();
    if (rawToken) authSessions.delete(rawToken);
    const cookies = parseCookies(req);
    const parsedGh = verifySignedCookiePayload<{ t?: string; s?: string; exp?: number }>(cookies[GITHUB_SESSION_COOKIE]);
    if (parsedGh?.s) authSessions.delete(parsedGh.s);
    const secure = isSecureCookieRequest(req);
    appendSetCookie(res, buildCookieHeader(GITHUB_SESSION_COOKIE, '', 0, secure));
    if (req.body?.forget === true) {
      const grantToken = getRememberGrantTokenFromReq(req);
      if (grantToken) rememberedGrants.delete(grantToken);
      appendSetCookie(res, buildCookieHeader(GITHUB_REMEMBER_COOKIE, '', 0, secure));
    }
    persistAuthStore();
    res.json({ ok: true });
  });

  app.post('/api/projects/select', (req, res) => {
    const body = (req.body ?? {}) as { projectId?: unknown; layer?: unknown; branch?: unknown };
    const requestedProject = typeof body.projectId === 'string' ? body.projectId.trim() : '';
    const requestedLayer: MemoryLayerMode = body.layer === 'overlay' ? 'overlay' : 'canonical';
    const requestedBranch = sanitizeVolumeSegment(
      typeof body.branch === 'string' ? body.branch : 'main',
      'main',
    );
    const session = getSessionFromReq(req);
    const allowedProjects = session && session.projects.length > 0 ? session.projects : [BOOTSTRAP_PROJECT];
    const matched =
      allowedProjects.find((p) => p.id === requestedProject || p.githubRepoId === requestedProject) ||
      allowedProjects[0];

    if (session) {
      session.selectedProjectId = matched.id;
      session.selectedLayer = requestedLayer;
      session.selectedBranch = requestedBranch;
      persistAuthStore();
    } else {
      defaultSelection = {
        projectId: matched.id,
        layer: requestedLayer,
        branch: requestedBranch,
      };
    }
    res.json({
      ok: true,
      activeProject: matched,
      memoryLayer: requestedLayer,
      activeBranch: requestedBranch,
    });
  });

  app.get('/api/state', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    if (REMOTE_CONFIG) {
      try {
        const suffix = req.query.refresh === '1' ? '?refresh=1' : '';
        const [{ status, data }, localPending] = await Promise.all([
          fetchRemoteJson<WorkspaceState>(`/api/state${suffix}`, {
            headers: buildRemoteVolumeHeaders(volCtx),
          }),
          fs.existsSync(path.join(REPO_DIR, '.git'))
            ? readPendingGitChanges().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (status < 400) {
          const decorated = decorateRemoteState(data, req);
          if (localPending && localPending.ok && decorated.github) {
            const localStatus = await readRepoGitStatus().catch(() => null);
            decorated.github = {
              ...decorated.github,
              aheadCount: localStatus?.aheadCount ?? decorated.github.aheadCount,
              uncommittedCount: localPending.files.length,
              changedFiles: localPending.files.map((f) => f.path).slice(0, 40),
              pendingCommitMessage: readPendingCommitMessage(),
            };
          }
          res.status(status).json(decorated);
        } else {
          res.status(status).json(data);
        }
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Remote gateway /api/state failed',
        });
      }
      return;
    }
    try {
      const refresh = req.query.refresh === '1';
      const state = await buildWorkspaceState(refresh, req);
      res.json(state);
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to build workspace state',
      });
    }
  });

  app.get('/api/memory/health', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<MemoryHealth>('/api/memory/health', {
          headers: buildRemoteVolumeHeaders(volCtx),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/memory/health failed',
        });
      }
      return;
    }
    res.json(await readMemoryHealthPayload(req));
  });

  app.get('/api/memory/volumes', async (_req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<LadybugVolumesSummary>('/api/memory/volumes');
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/memory/volumes failed',
        });
      }
      return;
    }
    res.json(await readLocalLadybugVolumes());
  });

  app.post('/api/memory/promote', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    if (!volCtx.canWriteCanonical) {
      res.status(403).json({
        ok: false,
        error: 'Canonical repo writes require GitHub push/maintain/admin permissions on this repository.',
      });
      return;
    }
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/memory/promote', {
          method: 'POST',
          headers: buildRemoteVolumeHeaders(volCtx),
          body: JSON.stringify(req.body ?? {}),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/memory/promote failed',
        });
      }
      return;
    }
    try {
      const r = await fetch(buildLadybugVolumeUrl(LADYBUG_SYNC_URL, { ...volCtx, layer: 'canonical' }), {
        method: 'POST',
        signal: AbortSignal.timeout(8000),
      });
      const payload = (await r.json()) as Record<string, unknown>;
      res.status(r.status).json(payload);
    } catch (err) {
      res.status(503).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to promote to canonical memory volume',
      });
    }
  });

  let remoteActivityCache: { fetchedAt: number; status: number; data: MemoryActivityPayload } | null = null;
  let remoteActivityInFlight: Promise<{ status: number; data: MemoryActivityPayload }> | null = null;
  let gatewayActivityInFlight: Promise<MemoryActivityPayload> | null = null;

  app.get('/api/memory/activity', async (_req, res) => {
    if (REMOTE_CONFIG) {
      if (remoteActivityCache && Date.now() - remoteActivityCache.fetchedAt < 3_000) {
        res.status(remoteActivityCache.status).json(remoteActivityCache.data);
        return;
      }
      try {
        if (!remoteActivityInFlight) {
          remoteActivityInFlight = fetchRemoteJson<MemoryActivityPayload>('/api/memory/activity')
            .then((result) => {
              if (result.status < 400) {
                remoteActivityCache = { fetchedAt: Date.now(), ...result };
              }
              return result;
            })
            .finally(() => {
              remoteActivityInFlight = null;
            });
        }
        const { status, data } = await remoteActivityInFlight;
        res.status(status).json(data);
      } catch (err) {
        if (remoteActivityCache) {
          res.status(remoteActivityCache.status).json(remoteActivityCache.data);
          return;
        }
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/memory/activity failed',
        });
      }
      return;
    }
    if (cachedMemoryActivityPayload && Date.now() - cachedMemoryActivityPayload.fetchedAt < 3_000) {
      res.json(cachedMemoryActivityPayload.payload);
      return;
    }
    if (!gatewayActivityInFlight) {
      gatewayActivityInFlight = (async () => {
        const [cbm, mcpServers, ladybugUp, decisionState, ghData] = await Promise.all([
          probeCodebaseMemory(false),
          probeMcpServers(false),
          isLadybugHealthy(),
          fetchDecisionHealth(),
          readGitHubSnapshot(false),
        ]);
        return buildMemoryActivityPayload(
          mcpServers,
          cbm.projects,
          ladybugUp,
          decisionState,
          isMainCiPassing(ghData.workflowRuns),
        );
      })().finally(() => {
        gatewayActivityInFlight = null;
      });
    }
    res.json(await gatewayActivityInFlight);
  });

  app.get('/api/decision/health', async (_req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<DecisionModelState>('/api/decision/health');
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote decision health unavailable',
        });
      }
      return;
    }
    res.json(await fetchDecisionHealth());
  });

  app.post('/api/decision/eval', async (req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/decision/eval', {
          method: 'POST',
          body: JSON.stringify(req.body ?? {}),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote decision eval unavailable',
        });
      }
      return;
    }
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

  app.get('/api/memory/graph', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<MemoryGraphPayload>('/api/memory/graph', {
          headers: buildRemoteVolumeHeaders(volCtx),
        });
        if (status >= 200 && status < 300 && data && Array.isArray(data.docs)) {
          const overrides = readDocStatusOverrides();
          data.docs = data.docs.map((d) => {
            if (d.statusChangedAt) return d;
            const meta = extractDocStatusAndDate(d.path, undefined, overrides);
            return {
              ...d,
              status: meta.status || d.status || 'active',
              statusChangedAt: meta.statusChangedAt || null,
            };
          });
        }
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote memory graph unavailable',
        });
      }
      return;
    }
    const ghData = await readGitHubSnapshot(false).catch(() => ghCache);
    const mainCiGreen = isMainCiPassing(ghData.workflowRuns);
    try {
      const r = await fetch(buildLadybugVolumeUrl(LADYBUG_GRAPH_URL, volCtx), { signal: AbortSignal.timeout(2500) });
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
        const overrides = readDocStatusOverrides();
        const docs = (data.docs || []).map((d) => {
          const meta = extractDocStatusAndDate(d.path, undefined, overrides);
          return {
            ...d,
            status: meta.status || d.status || 'active',
            statusChangedAt: meta.statusChangedAt || d.statusChangedAt || null,
          };
        });
        res.json({ ...data, crates, docs });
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

  app.get('/api/session/status', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    const repoId = typeof req.query.repoId === 'string' && req.query.repoId.trim()
      ? req.query.repoId.trim()
      : volCtx.repoId;
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>(
          `/api/session/status?repoId=${encodeURIComponent(repoId)}`,
          { headers: buildRemoteVolumeHeaders(volCtx) },
        );
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/session/status failed',
        });
      }
      return;
    }
    const { status, data } = await callLocalSessionEngine<Record<string, unknown>>(
      'GET',
      `/session/status?repoId=${encodeURIComponent(repoId)}`,
      ['status', '--repo', repoId],
    );
    res.status(status).json(data);
  });

  app.get('/api/session/context', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    const actor = resolveSessionActorContext(req);
    const repoId = typeof req.query.repoId === 'string' && req.query.repoId.trim()
      ? req.query.repoId.trim()
      : volCtx.repoId;
    const visibility = typeof req.query.visibility === 'string' && req.query.visibility.trim()
      ? req.query.visibility.trim()
      : 'all';
    const branch = typeof req.query.branch === 'string' && req.query.branch.trim()
      ? req.query.branch.trim()
      : volCtx.branch;
    const limit = Math.max(1, Math.min(50, Number(req.query.limit || 12)));
    const qs = new URLSearchParams({
      repoId,
      visibility,
      branch,
      limit: String(limit),
    });
    if (actor.isGitHubUser) {
      qs.set('githubLogin', actor.githubLogin);
      qs.set('authorEmail', actor.authorEmail);
    }
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>(
          `/api/session/context?${qs.toString()}`,
          { headers: buildRemoteVolumeHeaders(volCtx) },
        );
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/session/context failed',
        });
      }
      return;
    }
    const cliArgs = ['context', '--repo', repoId, '--visibility', visibility, '--branch', branch, '--limit', String(limit)];
    if (actor.isGitHubUser) cliArgs.push('--login', actor.githubLogin);
    const { status, data } = await callLocalSessionEngine<Record<string, unknown>>(
      'GET',
      `/session/context?${qs.toString()}`,
      cliArgs,
    );
    res.status(status).json(data);
  });

  app.get('/api/session/events', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    const actor = resolveSessionActorContext(req);
    const repoId = typeof req.query.repoId === 'string' ? req.query.repoId.trim() : volCtx.repoId;
    const visibility = typeof req.query.visibility === 'string' && req.query.visibility.trim()
      ? req.query.visibility.trim()
      : 'all';
    const branch = typeof req.query.branch === 'string' && req.query.branch.trim()
      ? req.query.branch.trim()
      : '';
    const actionType = typeof req.query.actionType === 'string' ? req.query.actionType.trim() : '';
    const author = typeof req.query.author === 'string' ? req.query.author.trim() : '';
    const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim().toLowerCase() : 'newest';
    const sort = ['newest', 'oldest', 'author', 'action', 'status'].includes(rawSort) ? rawSort : 'newest';
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    const beforeIdRaw = typeof req.query.beforeId === 'string' ? req.query.beforeId.trim() : '';
    const beforeId = beforeIdRaw && /^\d+$/.test(beforeIdRaw) ? Number(beforeIdRaw) : undefined;
    const limit = Math.max(1, Math.min(200, Number(req.query.limit || 40)));

    const qs = new URLSearchParams({
      repoId,
      visibility,
      sort,
      limit: String(limit),
    });
    if (branch) qs.set('branch', branch);
    if (actionType && actionType !== 'all') qs.set('actionType', actionType);
    if (author && author !== 'all') qs.set('author', author);
    if (q) qs.set('q', q);
    if (beforeId) qs.set('beforeId', String(beforeId));
    if (actor.isGitHubUser) {
      qs.set('githubLogin', actor.githubLogin);
      qs.set('authorEmail', actor.authorEmail);
    }

    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>(
          `/api/session/events?${qs.toString()}`,
          { headers: buildRemoteVolumeHeaders(volCtx) },
        );
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/session/events failed',
        });
      }
      return;
    }

    const cliPayload = {
      repoId,
      visibility,
      branch: branch || undefined,
      actionType: actionType && actionType !== 'all' ? actionType : undefined,
      author: author && author !== 'all' ? author : undefined,
      sort,
      q: q || undefined,
      beforeId,
      limit,
      githubLogin: actor.isGitHubUser ? actor.githubLogin : undefined,
      authorEmail: actor.isGitHubUser ? actor.authorEmail : undefined,
    };
    const { status, data } = await callLocalSessionEngine<Record<string, unknown>>(
      'GET',
      `/session/events?${qs.toString()}`,
      ['log', '--json-stdin'],
      undefined,
      cliPayload,
    );
    res.status(status).json(data);
  });

  app.post('/api/session/events', async (req, res) => {
    const volCtx = resolveActiveVolumeContext(req);
    const actor = resolveSessionActorContext(req);
    const raw = (req.body || {}) as Record<string, unknown>;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    const summary = typeof raw.summary === 'string' ? raw.summary.trim() : title;
    if (!title) {
      res.status(400).json({ ok: false, error: 'Title is required.' });
      return;
    }
    const requestedVisibility =
      String(raw.visibility || (volCtx.layer === 'overlay' ? 'personal' : 'shared')).toLowerCase() === 'personal'
        ? 'personal'
        : 'shared';
    const operatorOrBearer = isRequestOperatorOrBearer(req);
    if (requestedVisibility === 'shared' && IS_GATEWAY_MODE && !operatorOrBearer && !volCtx.canWriteCanonical) {
      res.status(403).json({
        ok: false,
        error: 'Recording Shared session entries requires repository maintainer access or Operator elevation. Switch visibility to Personal to save private notes.',
      });
      return;
    }
    const body = {
      ...raw,
      repoId: typeof raw.repoId === 'string' && raw.repoId.trim() ? raw.repoId.trim() : volCtx.repoId,
      branch: typeof raw.branch === 'string' && raw.branch.trim() ? raw.branch.trim() : volCtx.branch,
      visibility: requestedVisibility,
      title,
      summary,
      githubLogin: actor.isGitHubUser
        ? actor.githubLogin
        : typeof raw.githubLogin === 'string' && raw.githubLogin.trim()
          ? raw.githubLogin.trim()
          : actor.githubLogin,
      authorEmail: actor.isGitHubUser
        ? actor.authorEmail
        : typeof raw.authorEmail === 'string' && raw.authorEmail.trim()
          ? raw.authorEmail.trim()
          : actor.authorEmail,
    };

    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/session/events', {
          method: 'POST',
          headers: buildRemoteVolumeHeaders(volCtx),
          body: JSON.stringify(body),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote POST /api/session/events failed',
        });
      }
      return;
    }
    const { status, data } = await callLocalSessionEngine<Record<string, unknown>>(
      'POST',
      '/session/events',
      ['record', '--json-stdin'],
      body,
      body,
    );
    res.status(status).json(data);
  });

  app.post('/api/session/sql', async (req, res) => {
    const raw = (req.body || {}) as {
      query?: string;
      sql?: string;
      preset?: string;
      page?: number;
      pageSize?: number;
      limit?: number;
    };
    const page = Math.max(1, Number.isFinite(Number(raw.page)) ? Math.floor(Number(raw.page)) : 1);
    const requestedSize = raw.pageSize ?? raw.limit ?? 200;
    const pageSize = Math.max(
      1,
      Math.min(200, Number.isFinite(Number(requestedSize)) ? Math.floor(Number(requestedSize)) : 200),
    );
    const body = {
      query: typeof raw.query === 'string' ? raw.query : typeof raw.sql === 'string' ? raw.sql : undefined,
      preset: typeof raw.preset === 'string' ? raw.preset : undefined,
      page,
      pageSize,
      limit: pageSize,
    };
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/session/sql', {
          method: 'POST',
          body: JSON.stringify(body),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({
          ok: false,
          error: err instanceof Error ? err.message : 'Remote /api/session/sql failed',
        });
      }
      return;
    }
    const { status, data } = await callLocalSessionEngine<Record<string, unknown>>(
      'POST',
      '/session/sql',
      ['sql', '--json-stdin'],
      body,
      body,
    );
    res.status(status).json(data);
  });

  app.get('/api/documents/file', async (req, res) => {
    const rel = typeof req.query.path === 'string' ? req.query.path.trim() : '';
    if (!rel) {
      res.status(400).json({ error: 'Missing path parameter' });
      return;
    }
    const target =
      rel === 'session.md' || rel === 'docs/session.md'
        ? resolveDocFile('docs/session.md') || resolveDocFile('session.md')
        : resolveDocFile(rel);
    if (target) {
      res.json({ content: readFileSafe(target, 120000) });
      return;
    }
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<{ content?: string; error?: string }>(
          `/api/documents/file?path=${encodeURIComponent(rel)}`,
        );
        res.status(status).json(data);
        return;
      } catch {
        // fall through to 404
      }
    }
    res.status(404).json({ error: 'Document not found' });
  });

  app.put('/api/documents/file', async (req, res) => {
    const { path: rawPath, content } = (req.body || {}) as { path?: string; content?: string };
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

      if (REMOTE_CONFIG) {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/documents/file', {
          method: 'PUT',
          body: JSON.stringify({ path: resolved.rel, content }),
        });
        res.status(status).json(data);
        return;
      }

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
      void recordAutoSessionEvent(req, {
        actionType: 'doc_save',
        title: `Saved ${resolved.rel}`,
        summary: `Updated ${resolved.rel} and synchronized workspace operational memory.`,
        filesChanged: [resolved.rel],
        metadata: { docPath: resolved.rel },
      });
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

  app.patch('/api/documents/status', async (req, res) => {
    const { path: rawPath, status: rawStatus } = (req.body || {}) as {
      path?: string;
      status?: string;
    };
    if (typeof rawPath !== 'string' || typeof rawStatus !== 'string') {
      res.status(400).json({ error: 'Path and status strings are required' });
      return;
    }
    const resolved = resolveEditableDocTarget(rawPath);
    if (!resolved) {
      res.status(400).json({ error: 'Document path is not editable or invalid' });
      return;
    }
    const nextStatus = rawStatus.trim().toLowerCase();
    if (!ALLOWED_DOC_STATUSES.has(nextStatus)) {
      res.status(400).json({ error: `Unsupported document status: ${rawStatus}` });
      return;
    }

    const today = new Date().toISOString().slice(0, 10);
    try {
      const sourcePath = resolveDocFile(resolved.rel);
      const currentText = sourcePath
        ? fs.readFileSync(sourcePath, 'utf-8')
        : fs.existsSync(resolved.appletTarget)
          ? fs.readFileSync(resolved.appletTarget, 'utf-8')
          : '';
      const updatedFrontmatterText = currentText
        ? updateFrontmatterStatusAndDate(currentText, nextStatus, today)
        : null;

      if (updatedFrontmatterText !== null) {
        fs.mkdirSync(path.dirname(resolved.appletTarget), { recursive: true });
        fs.writeFileSync(resolved.appletTarget, updatedFrontmatterText, 'utf-8');
        if (!REMOTE_CONFIG && fs.existsSync(path.join(REPO_DIR, '.git'))) {
          const repoBase = path.resolve(REPO_DIR);
          const repoTarget = path.resolve(repoBase, resolved.rel);
          if (repoTarget.startsWith(repoBase + path.sep)) {
            fs.mkdirSync(path.dirname(repoTarget), { recursive: true });
            fs.writeFileSync(repoTarget, updatedFrontmatterText, 'utf-8');
          }
        }
      } else {
        writeDocStatusOverride(resolved.rel, nextStatus, today);
      }

      if (REMOTE_CONFIG) {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>(
          '/api/documents/status',
          {
            method: 'PATCH',
            body: JSON.stringify({ path: resolved.rel, status: nextStatus }),
          },
        );
        res.status(status).json(data);
        return;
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
      void recordAutoSessionEvent(req, {
        actionType: 'doc_status',
        title: `Changed ${resolved.rel} status -> ${nextStatus}`,
        summary: `Updated workflow status of ${resolved.rel} to '${nextStatus}' (${today}).`,
        filesChanged: [resolved.rel],
        metadata: { docPath: resolved.rel, status: nextStatus, statusChangedAt: today },
      });
      res.json({
        ok: true,
        path: resolved.rel,
        status: nextStatus,
        statusChangedAt: today,
        synced: syncRes.ok,
      });
    } catch (err) {
      res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to update document status',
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
    if (target) {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(target);
      return;
    }
    if (REMOTE_CONFIG) {
      forwardRawToRemote(req, res, `/api/documents/asset?path=${encodeURIComponent(rel)}`, false);
      return;
    }
    res.status(404).json({ error: 'Asset not found' });
  });

  app.post('/api/archon/models/refresh', async (_req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/archon/models/refresh', {
          method: 'POST',
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Remote refresh failed' });
      }
      return;
    }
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
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/archon/config', {
          method: 'POST',
          body: JSON.stringify(req.body ?? {}),
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ error: err instanceof Error ? err.message : 'Remote config update failed' });
      }
      return;
    }
    const { tier, model } = (req.body || {}) as { tier?: string; model?: string };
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

  app.post('/api/github/commit-draft', async (req, res) => {
    const { message } = (req.body || {}) as { message?: string };
    if (typeof message !== 'string') {
      res.status(400).json({ error: 'Commit message string is required' });
      return;
    }
    await ensureLightweightRepoCheckout();
    syncRepoFromApplet();
    const saved = writePendingCommitMessage(message);
    void broadcastLiveSnapshot();
    res.json({ ok: true, message: saved });
  });

  app.post('/api/github/commit', async (req, res) => {
    const ready = await ensureLightweightRepoCheckout();
    if (!ready.ok) {
      res.status(503).json({ ok: false, error: ready.error || 'Repository clone is still initializing' });
      return;
    }
    const bodyMsg = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const commitMsg = bodyMsg || readPendingCommitMessage();
    if (!commitMsg) {
      res.status(400).json({ ok: false, error: 'Commit message cannot be empty' });
      return;
    }

    const env = withGitAuthEnv(loadFactoryEnv(), req);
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
      void recordAutoSessionEvent(req, {
        actionType: 'git_commit',
        title: `Commit ${sha}: ${commitMsg.split('\n')[0].slice(0, 120)}`,
        summary: commitMsg,
        metadata: { commitSha: sha },
      });
      res.json({ ok: true, sha, message: commitMsg });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Git commit failed',
      });
    }
  });

  app.post('/api/github/push', async (req, res) => {
    const ready = await ensureLightweightRepoCheckout();
    if (!ready.ok) {
      res.status(503).json({ ok: false, error: ready.error || 'Repository clone is still initializing' });
      return;
    }
    const env = withGitAuthEnv(loadFactoryEnv(), req);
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
      void recordAutoSessionEvent(req, {
        actionType: 'git_push',
        title: `Pushed ${pushEntry.headSha} to main`,
        summary: pushEntry.message,
        metadata: { headSha: pushEntry.headSha, commitCount: pushEntry.commitCount },
      });
      res.json({ ok: true, push: pushEntry });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Git push failed',
      });
    }
  });

  app.post('/api/github/workflow-run', async (req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/github/workflow-run', {
          method: 'POST',
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Remote workflow dispatch failed' });
      }
      return;
    }
    const ghBin = resolveBin(['/usr/local/bin/gh', '/usr/bin/gh']);
    const env = loadFactoryEnv();
    const repoSlug = `${GITHUB_OWNER}/${GITHUB_REPO}`;
    try {
      if (ghBin && (env.GITHUB_PAT || env.GH_TOKEN)) {
        await execFileAsync(
          ghBin,
          ['workflow', 'run', 'ci.yml', '--repo', repoSlug, '--ref', 'main'],
          { env, timeout: 12000 },
        );
      } else {
        const token = env.GITHUB_PAT || env.GH_TOKEN || getSessionFromReq(req)?.githubAccessToken || '';
        if (!token) {
          res.status(401).json({ ok: false, error: 'GITHUB_PAT or GitHub sign-in is required to dispatch workflows.' });
          return;
        }
        const dispatchRes = await fetch(
          `https://api.github.com/repos/${repoSlug}/actions/workflows/ci.yml/dispatches`,
          {
            method: 'POST',
            headers: {
              Accept: 'application/vnd.github+json',
              'Content-Type': 'application/json',
              'User-Agent': 'ExoFactory-MissionControl/2.0',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ ref: 'main' }),
            signal: AbortSignal.timeout(12000),
          },
        );
        if (!dispatchRes.ok) {
          throw new Error(`GitHub dispatch failed (HTTP ${dispatchRes.status})`);
        }
      }
      ghCache.fetchedAt = 0;
      await new Promise((r) => setTimeout(r, 1200));
      await readGitHubSnapshot(true);
      void broadcastLiveSnapshot();
      void recordAutoSessionEvent(req, {
        actionType: 'ci_run',
        title: `Dispatched CI workflow on main`,
        summary: `Triggered ci.yml workflow run on ${repoSlug}.`,
        metadata: { repoSlug, workflowName: 'ci.yml' },
      });
      res.json({ ok: true, message: 'Dispatched CI workflow on main.' });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to trigger CI workflow',
      });
    }
  });

  app.post('/api/rehydrate', async (_req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/rehydrate', { method: 'POST' });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Remote rehydrate failed' });
      }
      return;
    }
    void triggerRehydrate(true, false);
    res.json({ ok: true, status: rehydrateStatus });
  });

  app.post('/api/tools/upgrade', async (req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/tools/upgrade', { method: 'POST' });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Remote upgrade failed' });
      }
      return;
    }
    void triggerRehydrate(true, true);
    void recordAutoSessionEvent(req, {
      actionType: 'tool_upgrade',
      title: 'Triggered unpinned runtime tool upgrade',
      summary: 'Queued runtime dependency upgrade sweep and tool inventory sync.',
    });
    res.json({ ok: true, status: rehydrateStatus });
  });

  app.post('/api/gateway/update', async (_req, res) => {
    if (REMOTE_CONFIG) {
      try {
        const { status, data } = await fetchRemoteJson<Record<string, unknown>>('/api/gateway/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        });
        res.status(status).json(data);
      } catch (err) {
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : 'Remote gateway update failed' });
      }
      return;
    }
    res.status(400).json({ ok: false, error: 'Host self-update is only active in Gateway or Remote mode.' });
  });

  if (IS_GATEWAY_MODE || process.env.NODE_ENV === 'production') {
    const publicAssetsDir = path.resolve(import.meta.dirname, 'public/assets/aistudio');
    if (fs.existsSync(publicAssetsDir)) {
      app.use('/assets/aistudio', express.static(publicAssetsDir, { maxAge: '1d' }));
    }
    const distDir = path.resolve(import.meta.dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API endpoint not found' });
        return;
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
        return;
      }
      res
        .status(503)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .send(
          '<!doctype html><html><body style="background:#020617;color:#e5e9f0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0"><div style="text-align:center;max-width:420px;padding:24px"><img src="/assets/aistudio/exofactory-banner.webp" alt="ExoFactory" style="max-width:260px;height:auto;margin-bottom:16px"/><p style="font-size:14px;color:#94a3b8">Web UI bundle is syncing from GitHub Releases. Refresh in a moment.</p></div></body></html>',
        );
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(LISTEN_PORT, LISTEN_HOST, () => {
    const modeLabel = IS_GATEWAY_MODE
      ? `Gateway (${LISTEN_HOST}:${LISTEN_PORT})`
      : REMOTE_CONFIG
        ? `Remote Thin Client -> ${REMOTE_CONFIG.host}`
        : hasLocalRuntimeCached()
          ? 'Local Runtime'
          : 'Thin Standby Mode';
    console.log(`ExoFactory [${modeLabel}] listening on http://${LISTEN_HOST}:${LISTEN_PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
