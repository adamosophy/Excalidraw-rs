#!/usr/bin/env node
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Pool } from 'pg';

const execFileAsync = promisify(execFile);

const PORT = Number(process.env.POOL_COORDINATOR_PORT || 3890);
const HOST = process.env.POOL_COORDINATOR_HOST || '127.0.0.1';
const NODE_ID = process.env.POOL_NODE_ID || 'pg-alibaba-01';
const COORDINATOR_PG_URL =
  process.env.COORDINATOR_PG_URL || 'postgresql://postgres@127.0.0.1:5432/exosystems_pool';
const POOL_COORDINATOR_TOKEN = (process.env.POOL_COORDINATOR_TOKEN || '').trim();
const NEON_QUOTA_CACHE_TTL_MS = 60_000;

const pgPool = new Pool({
  connectionString: COORDINATOR_PG_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
});

const neonQuotaCache = new Map();
let schemaReady = false;

function getWrappingKey() {
  const secret =
    process.env.EXOSYSTEMS_POOL_KEY?.trim() ||
    process.env.EXONOVEL_POOL_KEY?.trim() ||
    process.env.POOL_COORDINATOR_TOKEN?.trim() ||
    'exosystems-local-pool-fallback-key';
  return crypto.createHash('sha256').update(`exonovel-pool-v1:${secret}`).digest();
}

function encryptSecret(plaintext) {
  const clean = String(plaintext || '').trim();
  if (!clean) return null;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getWrappingKey(), iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function decryptSecret(secretRef) {
  const raw = String(secretRef || '').trim();
  if (!raw) return { secret: null, envVarName: null, source: 'none' };
  if (raw.startsWith('env:')) {
    const varName = raw.slice(4).trim();
    const val = varName ? String(process.env[varName] || '').trim() : '';
    return { secret: val || null, envVarName: varName || null, source: 'env' };
  }
  if (raw.startsWith('enc:v1:')) {
    const parts = raw.slice(7).split(':');
    if (parts.length === 3) {
      try {
        const iv = Buffer.from(parts[0], 'base64');
        const tag = Buffer.from(parts[1], 'base64');
        const data = Buffer.from(parts[2], 'base64');
        const decipher = crypto.createDecipheriv('aes-256-gcm', getWrappingKey(), iv);
        decipher.setAuthTag(tag);
        const plain = Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
        return { secret: plain, envVarName: null, source: 'encrypted' };
      } catch {
        return { secret: null, envVarName: null, source: 'encrypted' };
      }
    }
  }
  return { secret: null, envVarName: null, source: 'none' };
}

function maskPreview(secret, envVarName) {
  const clean = String(secret || '').trim();
  if (clean.length >= 4) return `****${clean.slice(-4)}`;
  if (envVarName) return `env:${envVarName}`;
  return null;
}

function toPublicEntry(row) {
  const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  return {
    entryId: row.entry_id,
    serviceKind: row.service_kind,
    provider: row.provider,
    label: row.label,
    roleOrTier: row.role_or_tier,
    priority: Number(row.priority ?? 100),
    enabled: Boolean(row.enabled),
    status: row.status,
    secretPreview: row.secret_preview,
    secretSource: String(row.secret_ref || '').startsWith('env:')
      ? 'env'
      : String(row.secret_ref || '').startsWith('enc:v1:')
        ? 'encrypted'
        : 'none',
    endpointUrl: row.endpoint_url,
    metadata: meta,
    usageRatio: row.usage_ratio !== null && row.usage_ratio !== undefined ? Number(row.usage_ratio) : null,
    quotaResetAt: row.quota_reset_at ? new Date(row.quota_reset_at).toISOString() : null,
    cooldownUntil: row.cooldown_until ? new Date(row.cooldown_until).toISOString() : null,
    nextProbeAt: row.next_probe_at ? new Date(row.next_probe_at).toISOString() : null,
    failureCount: Number(row.failure_count ?? 0),
    lastError: row.last_error,
    lastUsedAt: row.last_used_at ? new Date(row.last_used_at).toISOString() : null,
    lastSuccessAt: row.last_success_at ? new Date(row.last_success_at).toISOString() : null,
    lastCheckedAt: row.last_checked_at ? new Date(row.last_checked_at).toISOString() : null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

async function ensureSchema() {
  if (schemaReady) return;
  await pgPool.query(`
    CREATE SCHEMA IF NOT EXISTS sync_console;
    CREATE TABLE IF NOT EXISTS sync_console.provider_pool (
      entry_id TEXT PRIMARY KEY,
      service_kind TEXT NOT NULL,
      provider TEXT NOT NULL,
      label TEXT NOT NULL,
      role_or_tier TEXT,
      priority INTEGER NOT NULL DEFAULT 100,
      enabled BOOLEAN NOT NULL DEFAULT TRUE,
      status TEXT NOT NULL DEFAULT 'healthy',
      secret_ref TEXT,
      secret_preview TEXT,
      endpoint_url TEXT,
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
      usage_ratio DOUBLE PRECISION,
      quota_reset_at TIMESTAMPTZ,
      cooldown_until TIMESTAMPTZ,
      next_probe_at TIMESTAMPTZ,
      failure_count INTEGER NOT NULL DEFAULT 0,
      last_error TEXT,
      last_used_at TIMESTAMPTZ,
      last_success_at TIMESTAMPTZ,
      last_checked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS provider_pool_lookup_idx
      ON sync_console.provider_pool (service_kind, provider, enabled, status, priority ASC);
    CREATE TABLE IF NOT EXISTS sync_console.provider_pool_events (
      id BIGSERIAL PRIMARY KEY,
      entry_id TEXT NOT NULL,
      event_kind TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT,
      detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS provider_pool_events_idx
      ON sync_console.provider_pool_events (entry_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS sync_console.sibling_accounts (
      author_email TEXT PRIMARY KEY,
      account_label TEXT,
      client_host TEXT,
      last_onboarded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      metadata JSONB NOT NULL DEFAULT '{}'::jsonb
    );
  `);
  schemaReady = true;
}

function constantTimeEquals(a, b) {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

function authorize(req) {
  if (!POOL_COORDINATOR_TOKEN) return false;
  const authHeader = String(req.headers.authorization || '');
  if (!authHeader.startsWith('Bearer ')) return false;
  const supplied = authHeader.slice(7).trim();
  return Boolean(supplied) && constantTimeEquals(supplied, POOL_COORDINATOR_TOKEN);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 1024 * 1024) throw new Error('Request payload exceeds 1 MB');
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text ? JSON.parse(text) : {};
}

function sendJson(res, statusCode, body) {
  const json = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Cache-Control': 'no-store',
  });
  res.end(json);
}

async function neonApi(path, apiKey, method = 'GET', body = null) {
  const resp = await fetch(`https://console.neon.tech/api/v2${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Accept: 'application/json',
      'User-Agent': 'ExoSystems-PoolCoordinator/1.0',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(8000),
  });
  const text = await resp.text();
  let parsed = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { message: text };
  }
  return { ok: resp.ok, status: resp.status, data: parsed };
}

async function probeNeonNodeQuota(entry) {
  const dec = decryptSecret(entry.secret_ref);
  const apiKey = dec.secret;
  const meta = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const projectId = String(meta.projectId || '').trim();
  if (!apiKey || !projectId) {
    return { healthy: false, usageRatio: null, reason: 'missing_api_key_or_project_id' };
  }
  const cached = neonQuotaCache.get(entry.entry_id);
  if (cached && Date.now() - cached.checkedAt < NEON_QUOTA_CACHE_TTL_MS) {
    return cached.result;
  }

  const res = await neonApi(`/projects/${encodeURIComponent(projectId)}`, apiKey);
  if (!res.ok) {
    const isQuota = res.status === 402 || /quota|exceeded|limit/i.test(JSON.stringify(res.data || {}));
    const result = {
      healthy: false,
      exhausted: isQuota,
      usageRatio: isQuota ? 1.0 : null,
      reason: `neon_http_${res.status}`,
      pgVersion: null,
    };
    neonQuotaCache.set(entry.entry_id, { checkedAt: Date.now(), result });
    return result;
  }
  const proj = res.data?.project || {};
  const used = Number(proj.compute_time_seconds ?? 0);
  const rawQuota = proj.compute_time_quota ?? meta.defaultComputeQuotaSec ?? 0;
  const quota = Number(rawQuota || 0);
  const ratio = quota > 0 ? Math.min(1, Math.max(0, used / quota)) : 0;
  const exhausted = quota > 0 && used >= quota * 0.98;
  const storageBytes = Number(proj.synthetic_storage_size ?? 0);
  const writtenBytes = Number(proj.written_data_bytes ?? 0);
  const storageByteHours = Number(proj.data_storage_bytes_hour ?? 0);
  const defaultEp = proj.default_endpoint_settings || {};
  const maxCu = Number(defaultEp.autoscaling_limit_max_cu ?? meta.maxCu ?? 0);
  const storageLimitBytes = Number(meta.storageLimitBytes ?? 0);
  const result = {
    healthy: !exhausted,
    exhausted,
    usageRatio: ratio,
    pgVersion: String(proj.pg_version || '18'),
    quotaResetAt: proj.quota_reset_at || null,
    metricsPatch: {
      pgVersion: String(proj.pg_version || '18'),
      computeUsedSec: Number.isFinite(used) ? used : null,
      computeQuotaSec: quota > 0 ? quota : null,
      storageBytes: storageBytes > 0 ? storageBytes : null,
      storageLimitBytes: storageLimitBytes > 0 ? storageLimitBytes : null,
      writtenBytes: writtenBytes > 0 ? writtenBytes : null,
      storageByteHours: storageByteHours > 0 ? storageByteHours : null,
      maxCu: maxCu > 0 ? maxCu : null,
      ramLimitGb: maxCu > 0 ? Math.round(maxCu * 4 * 10) / 10 : null,
    },
  };
  neonQuotaCache.set(entry.entry_id, { checkedAt: Date.now(), result });
  return result;
}

async function resolveNeonDbUri(entry, databaseName) {
  const dec = decryptSecret(entry.secret_ref);
  const apiKey = dec.secret;
  const meta = entry.metadata && typeof entry.metadata === 'object' ? entry.metadata : {};
  const projectId = String(meta.projectId || '').trim();
  const preferredBranch = String(meta.branchName || 'main').trim();
  const preferredRole = String(meta.roleName || 'neondb_owner').trim();

  const brRes = await neonApi(`/projects/${encodeURIComponent(projectId)}/branches`, apiKey);
  if (!brRes.ok) return null;
  const branches = Array.isArray(brRes.data?.branches) ? brRes.data.branches : [];
  const branch =
    branches.find((b) => String(b.name || '').toLowerCase() === preferredBranch.toLowerCase()) ||
    branches.find((b) => b.primary) ||
    branches[0];
  if (!branch?.id) return null;

  const rolesRes = await neonApi(
    `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branch.id)}/roles`,
    apiKey,
  );
  const roles = Array.isArray(rolesRes.data?.roles) ? rolesRes.data.roles : [];
  const role =
    roles.find((r) => String(r.name || '') === preferredRole) ||
    roles.find((r) => String(r.name || '') === 'neondb_owner') ||
    roles.find((r) => !String(r.name || '').startsWith('cloud_')) ||
    roles[0];
  const roleName = role?.name || preferredRole;

  const qs = new URLSearchParams({
    branch_id: String(branch.id),
    database_name: databaseName,
    role_name: String(roleName),
    pooled: 'false',
  });
  let uriRes = await neonApi(
    `/projects/${encodeURIComponent(projectId)}/connection_uri?${qs.toString()}`,
    apiKey,
  );
  if (uriRes.status === 404) {
    await neonApi(
      `/projects/${encodeURIComponent(projectId)}/branches/${encodeURIComponent(branch.id)}/databases`,
      apiKey,
      'POST',
      { database: { name: databaseName, owner_name: String(roleName) } },
    );
    uriRes = await neonApi(
      `/projects/${encodeURIComponent(projectId)}/connection_uri?${qs.toString()}`,
      apiKey,
    );
  }
  const rawUri = String(uriRes.data?.uri || '').trim();
  if (!rawUri) return null;
  return rawUri.replace('-pooler.', '.');
}

function buildLocalPgUri(databaseName, endpointOverride) {
  try {
    const u = new URL(endpointOverride || 'postgresql://postgres@127.0.0.1:5432');
    u.pathname = `/${encodeURIComponent(databaseName)}`;
    return u.toString();
  } catch {
    return `postgresql://postgres@127.0.0.1:5432/${encodeURIComponent(databaseName)}`;
  }
}

async function handleResolve(urlObj) {
  const kind = (urlObj.searchParams.get('kind') || 'database').trim().toLowerCase();
  const requestedDb = (urlObj.searchParams.get('database') || 'exofactory').trim();
  const requestedProvider = (urlObj.searchParams.get('provider') || '').trim().toLowerCase();
  const providersParam = (urlObj.searchParams.get('providers') || '')
    .split(',')
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);

  const { rows } = await pgPool.query(
    `SELECT * FROM sync_console.provider_pool
     WHERE service_kind = $1
       AND enabled = TRUE
       AND status <> 'disabled'
     ORDER BY COALESCE(usage_ratio, 0.25) ASC, priority ASC, failure_count ASC, entry_id ASC`,
    [kind],
  );

  const now = Date.now();
  const eligible = rows.filter((r) => {
    if (r.status === 'exhausted') {
      if (r.quota_reset_at && new Date(r.quota_reset_at).getTime() <= now) return true;
      return false;
    }
    if (r.cooldown_until && new Date(r.cooldown_until).getTime() > now) return false;
    if (requestedProvider && String(r.provider).toLowerCase() !== requestedProvider) return false;
    if (providersParam.length > 0 && !providersParam.includes(String(r.provider).toLowerCase())) {
      return false;
    }
    return true;
  });

  if (kind === 'database') {
    for (const row of eligible) {
      const prov = String(row.provider).toLowerCase();
      if (prov === 'neon') {
        try {
          const probe = await probeNeonNodeQuota(row);
          await pgPool.query(
            `UPDATE sync_console.provider_pool
             SET usage_ratio = COALESCE($2, usage_ratio),
                 status = $3,
                 quota_reset_at = COALESCE($4::timestamptz, quota_reset_at),
                 metadata = COALESCE(metadata, '{}'::jsonb) || COALESCE($5::jsonb, '{}'::jsonb),
                 last_checked_at = NOW(),
                 updated_at = NOW()
             WHERE entry_id = $1`,
            [
              row.entry_id,
              probe.usageRatio,
              probe.exhausted ? 'exhausted' : probe.healthy ? 'healthy' : 'offline',
              probe.quotaResetAt || null,
              probe.metricsPatch ? JSON.stringify(probe.metricsPatch) : null,
            ],
          );
          if (!probe.healthy) continue;
          const uri = await resolveNeonDbUri(row, requestedDb);
          if (!uri) continue;
          await pgPool.query(
            `UPDATE sync_console.provider_pool SET last_used_at = NOW(), updated_at = NOW() WHERE entry_id = $1`,
            [row.entry_id],
          );
          return {
            ok: true,
            kind,
            entryId: row.entry_id,
            nodeId: row.label,
            provider: row.provider,
            database: requestedDb,
            pgVersion: probe.pgVersion || '18',
            usageRatio: probe.usageRatio,
            connectionUri: uri,
          };
        } catch (err) {
          await pgPool.query(
            `UPDATE sync_console.provider_pool SET last_error = $2, updated_at = NOW() WHERE entry_id = $1`,
            [row.entry_id, String(err)],
          );
        }
      } else {
        const uri = buildLocalPgUri(requestedDb, row.endpoint_url);
        await pgPool.query(
          `UPDATE sync_console.provider_pool SET last_used_at = NOW(), updated_at = NOW() WHERE entry_id = $1`,
          [row.entry_id],
        );
        return {
          ok: true,
          kind,
          entryId: row.entry_id,
          nodeId: row.label,
          provider: row.provider,
          database: requestedDb,
          pgVersion: '18.7',
          usageRatio: row.usage_ratio ?? 0,
          connectionUri: uri,
        };
      }
    }

    return {
      ok: true,
      kind,
      entryId: NODE_ID,
      nodeId: NODE_ID,
      provider: 'postgresql',
      database: requestedDb,
      pgVersion: '18.7',
      usageRatio: 0,
      connectionUri: buildLocalPgUri(requestedDb),
    };
  }

  for (const row of eligible) {
    const dec = decryptSecret(row.secret_ref);
    if (!dec.secret) continue;
    await pgPool.query(
      `UPDATE sync_console.provider_pool SET last_used_at = NOW(), updated_at = NOW() WHERE entry_id = $1`,
      [row.entry_id],
    );
    return {
      ok: true,
      kind,
      entryId: row.entry_id,
      provider: row.provider,
      label: row.label,
      roleOrTier: row.role_or_tier,
      endpointUrl: row.endpoint_url,
      metadata: row.metadata || {},
      secret: dec.secret,
    };
  }

  return { ok: false, error: 'No healthy pool entry available' };
}

async function handleSyncBackup(databases = ['exofactory', 'exonovel', 'exoflow']) {
  const { rows } = await pgPool.query(
    `SELECT * FROM sync_console.provider_pool
     WHERE service_kind = 'database' AND provider = 'neon' AND enabled = TRUE AND status = 'healthy'
     ORDER BY COALESCE(usage_ratio, 0.25) ASC, priority ASC LIMIT 1`,
  );
  if (!rows.length) {
    return { ok: false, error: 'No healthy Neon source registered in provider_pool' };
  }
  const srcRow = rows[0];
  const results = [];
  for (const dbName of databases) {
    const sourceUri = await resolveNeonDbUri(srcRow, dbName);
    if (!sourceUri) {
      results.push({ database: dbName, ok: false, error: 'Could not resolve Neon URI' });
      continue;
    }
    const targetUri = buildLocalPgUri(dbName);
    const dumpPath = `/tmp/sync_${dbName.replace(/[^a-zA-Z0-9_-]/g, '')}.sql`;
    try {
      await execFileAsync(
        '/usr/local/pgsql-18/bin/pg_dump',
        ['--no-owner', '--no-acl', '--clean', '--if-exists', '-f', dumpPath, sourceUri],
        { timeout: 120_000 },
      );
      await execFileAsync(
        '/usr/local/pgsql-18/bin/psql',
        ['-v', 'ON_ERROR_STOP=1', '-f', dumpPath, targetUri],
        { timeout: 120_000 },
      );
      results.push({ database: dbName, ok: true, sourceNode: srcRow.label, targetNode: NODE_ID });
    } catch (err) {
      results.push({ database: dbName, ok: false, error: String(err) });
    } finally {
      try {
        fs.unlinkSync(dumpPath);
      } catch {
        // ignore
      }
    }
  }
  return { ok: results.every((r) => r.ok), sourceNode: srcRow.label, targetNode: NODE_ID, results };
}

const server = http.createServer(async (req, res) => {
  try {
    await ensureSchema();
    const urlObj = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = urlObj.pathname;

    if (req.method === 'GET' && pathname === '/health') {
      const memInfo = {
        totalMb: Math.round(os.totalmem() / 1048576),
        freeMb: Math.round(os.freemem() / 1048576),
        uptimeSec: Math.round(os.uptime()),
      };
      const verRes = await pgPool.query('SELECT version() AS ver');
      return sendJson(res, 200, {
        ok: true,
        nodeId: NODE_ID,
        pgVersion: String(verRes.rows[0]?.ver || '').split(' ').slice(0, 2).join(' '),
        ...memInfo,
      });
    }

    if (!authorize(req)) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    }

    if (req.method === 'GET' && pathname === '/api/pool/entries') {
      const serviceKind = urlObj.searchParams.get('serviceKind');
      const provider = urlObj.searchParams.get('provider');
      const clauses = [];
      const params = [];
      if (serviceKind) {
        params.push(serviceKind);
        clauses.push(`service_kind = $${params.length}`);
      }
      if (provider) {
        params.push(provider);
        clauses.push(`provider = $${params.length}`);
      }
      const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
      const { rows } = await pgPool.query(
        `SELECT * FROM sync_console.provider_pool ${whereSql}
         ORDER BY service_kind ASC, priority ASC, failure_count ASC, entry_id ASC`,
        params,
      );
      const evRes = await pgPool.query(
        `SELECT id, entry_id, event_kind, from_status, to_status, detail, created_at
         FROM sync_console.provider_pool_events ORDER BY id DESC LIMIT 100`,
      );
      return sendJson(res, 200, {
        ok: true,
        nodeId: NODE_ID,
        entries: rows.map(toPublicEntry),
        events: evRes.rows,
      });
    }

    if (req.method === 'POST' && pathname === '/api/pool/entries') {
      const body = await readJsonBody(req);
      const entryId = String(body.entryId || '').trim();
      const serviceKind = String(body.serviceKind || 'inference').trim();
      const provider = String(body.provider || '').trim().toLowerCase();
      const label = String(body.label || entryId).trim();
      if (!entryId || !provider) {
        return sendJson(res, 400, { ok: false, error: 'entryId and provider are required' });
      }
      const rawSecret = body.secret ? String(body.secret).trim() : '';
      const envVarName = body.envVarName ? String(body.envVarName).trim() : '';
      const secretRef = rawSecret
        ? encryptSecret(rawSecret)
        : envVarName
          ? `env:${envVarName}`
          : null;
      const preview = rawSecret
        ? maskPreview(rawSecret, null)
        : envVarName
          ? maskPreview(process.env[envVarName], envVarName)
          : null;
      const { rows } = await pgPool.query(
        `INSERT INTO sync_console.provider_pool (
           entry_id, service_kind, provider, label, role_or_tier, priority, enabled, status,
           secret_ref, secret_preview, endpoint_url, metadata
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb)
         ON CONFLICT (entry_id) DO UPDATE SET
           service_kind = EXCLUDED.service_kind,
           provider = EXCLUDED.provider,
           label = EXCLUDED.label,
           role_or_tier = COALESCE(EXCLUDED.role_or_tier, sync_console.provider_pool.role_or_tier),
           priority = EXCLUDED.priority,
           enabled = EXCLUDED.enabled,
           status = EXCLUDED.status,
           secret_ref = COALESCE(EXCLUDED.secret_ref, sync_console.provider_pool.secret_ref),
           secret_preview = COALESCE(EXCLUDED.secret_preview, sync_console.provider_pool.secret_preview),
           endpoint_url = COALESCE(EXCLUDED.endpoint_url, sync_console.provider_pool.endpoint_url),
           metadata = sync_console.provider_pool.metadata || EXCLUDED.metadata,
           updated_at = NOW()
         RETURNING *`,
        [
          entryId,
          serviceKind,
          provider,
          label,
          body.roleOrTier ? String(body.roleOrTier) : null,
          Number(body.priority ?? 100),
          body.enabled !== false,
          String(body.status || 'healthy'),
          secretRef,
          preview,
          body.endpointUrl ? String(body.endpointUrl).trim() : null,
          JSON.stringify(body.metadata && typeof body.metadata === 'object' ? body.metadata : {}),
        ],
      );
      await pgPool.query(
        `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
         VALUES ($1, 'upsert', $2, $3)`,
        [entryId, rows[0].status, `Upserted ${serviceKind}/${provider} (${label})`],
      );
      return sendJson(res, 200, { ok: true, entry: toPublicEntry(rows[0]) });
    }

    if (req.method === 'DELETE' && pathname.startsWith('/api/pool/entries/')) {
      const entryId = decodeURIComponent(pathname.slice('/api/pool/entries/'.length));
      await pgPool.query(`DELETE FROM sync_console.provider_pool WHERE entry_id = $1`, [entryId]);
      await pgPool.query(
        `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, to_status, detail)
         VALUES ($1, 'delete', 'removed', 'Deleted via coordinator API')`,
        [entryId],
      );
      return sendJson(res, 200, { ok: true, entryId });
    }

    if (req.method === 'GET' && pathname === '/api/pool/resolve') {
      const result = await handleResolve(urlObj);
      return sendJson(res, result.ok ? 200 : 503, result);
    }

    if (req.method === 'POST' && pathname === '/api/pool/report') {
      const body = await readJsonBody(req);
      const entryId = String(body.entryId || '').trim();
      const outcome = String(body.outcome || 'healthy').trim().toLowerCase();
      const retryAfterSec = Number(body.retryAfterSec || 0);
      const detail = body.error ? String(body.error).slice(0, 500) : null;
      if (!entryId) return sendJson(res, 400, { ok: false, error: 'entryId required' });
      const prev = await pgPool.query(`SELECT * FROM sync_console.provider_pool WHERE entry_id = $1`, [entryId]);
      if (!prev.rows.length) return sendJson(res, 404, { ok: false, error: 'Entry not found' });
      const fromStatus = prev.rows[0].status;
      const failCount =
        outcome === 'healthy' || outcome === 'ok' ? 0 : Number(prev.rows[0].failure_count || 0) + 1;
      const nextStatus =
        outcome === 'ok' || outcome === 'healthy'
          ? 'healthy'
          : ['rate_limited', 'exhausted', 'offline', 'disabled'].includes(outcome)
            ? outcome
            : 'rate_limited';
      const cooldownSec =
        nextStatus === 'rate_limited'
          ? Math.max(retryAfterSec || Math.min(900, 30 * 2 ** Math.min(failCount - 1, 5)), 15)
          : 0;
      await pgPool.query(
        `UPDATE sync_console.provider_pool
         SET status = $2,
             failure_count = $3,
             last_error = $4,
             cooldown_until = CASE WHEN $5 > 0 THEN NOW() + ($5 || ' seconds')::interval ELSE NULL END,
             usage_ratio = COALESCE($6, usage_ratio),
             last_success_at = CASE WHEN $2 = 'healthy' THEN NOW() ELSE last_success_at END,
             last_checked_at = NOW(),
             updated_at = NOW()
         WHERE entry_id = $1`,
        [
          entryId,
          nextStatus,
          failCount,
          detail,
          cooldownSec,
          typeof body.usageRatio === 'number' ? body.usageRatio : null,
        ],
      );
      await pgPool.query(
        `INSERT INTO sync_console.provider_pool_events (entry_id, event_kind, from_status, to_status, detail)
         VALUES ($1, 'report', $2, $3, $4)`,
        [entryId, fromStatus, nextStatus, detail || `outcome=${nextStatus}`],
      );
      return sendJson(res, 200, { ok: true, entryId, status: nextStatus, cooldownSec });
    }

    if (req.method === 'POST' && pathname === '/api/pool/sync-nodes') {
      const body = await readJsonBody(req);
      const dbs = Array.isArray(body.databases) && body.databases.length
        ? body.databases.map(String)
        : ['exofactory', 'exonovel', 'exoflow'];
      const syncOut = await handleSyncBackup(dbs);
      return sendJson(res, syncOut.ok ? 200 : 500, syncOut);
    }

    return sendJson(res, 404, { ok: false, error: 'Not found' });
  } catch (err) {
    return sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`ExoSystems Pool Coordinator (${NODE_ID}) listening on http://${HOST}:${PORT}`);
});
