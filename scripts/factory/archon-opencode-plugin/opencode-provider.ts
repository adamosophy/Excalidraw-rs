import { spawn } from 'node:child_process';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { truncateToolOutput } from '@archon/provider-contract';
import {
  PROVIDER_PLUGIN_PROTOCOL,
  providerPluginDescriptorSchema,
  serveProvider,
  type ProviderLogSink,
} from '@archon/provider-contract/plugin';

type ProviderInstance = ReturnType<Parameters<typeof serveProvider>[0]['create']>;
type MessageChunk = ProviderInstance extends {
  sendQuery: (...args: never[]) => AsyncGenerator<infer T>;
}
  ? T
  : never;
type SendQueryOptions = Parameters<ProviderInstance['sendQuery']>[3];

const PROVIDER_ENV_MAP: Record<string, { primary: string; plural: string }> = {
  opencode: { primary: 'OPENCODE_API_KEY', plural: 'OPENCODE_API_KEYS' },
  nvidia: { primary: 'NVIDIA_API_KEY', plural: 'NVIDIA_API_KEYS' },
  openrouter: { primary: 'OPENROUTER_API_KEY', plural: 'OPENROUTER_API_KEYS' },
};

interface PoolCandidate {
  entryId: string;
  provider: string;
  label: string;
  secret: string;
  source: 'coordinator' | 'local_pool' | 'env';
}

interface LocalPoolRow {
  entryId: string;
  serviceKind: string;
  provider: string;
  label: string;
  priority?: number;
  enabled?: boolean;
  status?: string;
  secretRef?: string | null;
  cooldownUntil?: string | null;
  quotaResetAt?: string | null;
  failureCount?: number;
  lastError?: string | null;
  lastUsedAt?: string | null;
  lastSuccessAt?: string | null;
  updatedAt?: string | null;
}

const modelFields = {
  model: z.string().min(1).optional(),
};

const configSchemas = {
  install: z.strictObject({
    ...modelFields,
    env: z.record(z.string(), z.string()).optional(),
  }),
  run: z.strictObject(modelFields),
  snapshot: z.object(modelFields),
};

const installSchema = z.toJSONSchema(configSchemas.install, { io: 'input' });

export const descriptor = providerPluginDescriptorSchema.parse({
  protocol: PROVIDER_PLUGIN_PROTOCOL,
  id: 'opencode',
  displayName: 'OpenCode',
  version: '1.1.0',
  credentials: {
    kind: 'static',
    specs: [
      {
        vendor: 'opencode',
        displayName: 'OpenCode',
        kinds: ['api_key'],
        envVars: ['OPENCODE_API_KEY'],
      },
      {
        vendor: 'nvidia',
        displayName: 'NVIDIA',
        kinds: ['api_key'],
        envVars: ['NVIDIA_API_KEY'],
      },
      {
        vendor: 'openrouter',
        displayName: 'OpenRouter',
        kinds: ['api_key'],
        envVars: ['OPENROUTER_API_KEY'],
      },
    ],
  },
  configSchema: installSchema,
  config: {
    install: installSchema,
    run: z.toJSONSchema(configSchemas.run, { io: 'input' }),
    snapshot: z.toJSONSchema(configSchemas.snapshot, { io: 'input' }),
    stripUnknownKeys: true,
  },
  capabilities: {
    backgroundWork: 'unobserved',
    sessionResume: true,
    mcp: false,
    hooks: false,
    skills: false,
    plugins: false,
    agents: false,
    toolRestrictions: false,
    structuredOutput: 'best-effort',
    requiresAllPropertiesRequired: false,
    envInjection: true,
    costControl: false,
    costReporting: true,
    tokenReporting: true,
    stopReasonReporting: true,
    turnCountReporting: false,
    resolvedModelReporting: true,
    effortControl: false,
    fallbackModel: false,
    sandbox: false,
    settingSources: false,
    nativeTools: false,
    containerExec: false,
  },
});

function getRuntimeDir(extraEnv?: Record<string, string>): string {
  return (
    extraEnv?.FACTORY_RUNTIME_DIR ||
    process.env.FACTORY_RUNTIME_DIR ||
    '/opt/exofactory/runtime'
  );
}

function getPoolWrappingKey(env: NodeJS.ProcessEnv): Buffer {
  const secret =
    env.EXOSYSTEMS_POOL_KEY?.trim() ||
    env.EXONOVEL_POOL_KEY?.trim() ||
    env.POOL_COORDINATOR_TOKEN?.trim() ||
    env.FACTORY_REMOTE_TOKEN?.trim() ||
    'exosystems-local-pool-fallback-key';
  return createHash('sha256').update(`exonovel-pool-v1:${secret}`).digest();
}

function decryptPoolSecret(secretRef: string | null | undefined, env: NodeJS.ProcessEnv): string | null {
  const raw = String(secretRef || '').trim();
  if (!raw) return null;
  if (raw.startsWith('env:')) {
    const varName = raw.slice(4).trim();
    const val = varName ? String(env[varName] || '').trim() : '';
    return val || null;
  }
  if (raw.startsWith('enc:v1:')) {
    const parts = raw.slice(7).split(':');
    if (parts.length === 3) {
      try {
        const iv = Buffer.from(parts[0], 'base64');
        const tag = Buffer.from(parts[1], 'base64');
        const data = Buffer.from(parts[2], 'base64');
        const decipher = createDecipheriv('aes-256-gcm', getPoolWrappingKey(env), iv);
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    }
  }
  return null;
}

function encryptPoolSecret(plaintext: string, env: NodeJS.ProcessEnv): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getPoolWrappingKey(env), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

function getLocalPoolPath(env: NodeJS.ProcessEnv): string {
  const runtimeDir = getRuntimeDir(env as Record<string, string>);
  return join(runtimeDir, 'private', 'provider-pool.json');
}

function readLocalPoolEntries(env: NodeJS.ProcessEnv): LocalPoolRow[] {
  const filePath = getLocalPoolPath(env);
  if (!existsSync(filePath)) return [];
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as { entries?: LocalPoolRow[] };
    return Array.isArray(parsed.entries) ? parsed.entries : [];
  } catch {
    return [];
  }
}

function writeLocalPoolEntries(entries: LocalPoolRow[], env: NodeJS.ProcessEnv): void {
  const filePath = getLocalPoolPath(env);
  mkdirSync(join(getRuntimeDir(env as Record<string, string>), 'private'), { recursive: true, mode: 0o700 });
  writeFileSync(filePath, JSON.stringify({ entries, updatedAt: new Date().toISOString() }, null, 2), {
    encoding: 'utf-8',
    mode: 0o600,
  });
}

function splitEnvKeys(raw: string | undefined): string[] {
  if (!raw?.trim()) return [];
  return raw
    .split(/[\s,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

async function resolvePoolCandidates(provider: string, env: NodeJS.ProcessEnv): Promise<PoolCandidate[]> {
  const normProvider = provider.trim().toLowerCase() || 'opencode';
  const candidates: PoolCandidate[] = [];
  const seenSecrets = new Set<string>();
  const addCandidate = (cand: PoolCandidate) => {
    if (!cand.secret || seenSecrets.has(cand.secret)) return;
    seenSecrets.add(cand.secret);
    candidates.push(cand);
  };

  // 1. Query Coordinator if configured
  const coordUrl = (env.EXOSYSTEMS_POOL_COORDINATOR_URL || '').trim().replace(/\/+$/, '');
  const coordToken = (env.EXOSYSTEMS_POOL_COORDINATOR_TOKEN || env.POOL_COORDINATOR_TOKEN || '').trim();
  if (coordUrl && coordToken) {
    try {
      const qs = new URLSearchParams({ kind: 'inference', provider: normProvider });
      const resp = await fetch(`${coordUrl}/api/pool/resolve?${qs.toString()}`, {
        headers: {
          Authorization: `Bearer ${coordToken}`,
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(4000),
      });
      if (resp.ok) {
        const data = (await resp.json()) as {
          ok?: boolean;
          entryId?: string;
          label?: string;
          secret?: string;
        };
        if (data.ok && data.secret) {
          addCandidate({
            entryId: data.entryId || `${normProvider}-coord`,
            provider: normProvider,
            label: data.label || normProvider,
            secret: data.secret,
            source: 'coordinator',
          });
        }
      }
    } catch {
      // Fall through cleanly to local pool and env keys
    }
  }

  // 2. Local encrypted pool cache
  const now = Date.now();
  const localRows = readLocalPoolEntries(env)
    .filter(
      (r) =>
        r.serviceKind === 'inference' &&
        r.provider.toLowerCase() === normProvider &&
        r.enabled !== false &&
        r.status !== 'disabled' &&
        r.status !== 'exhausted' &&
        (!r.cooldownUntil || new Date(r.cooldownUntil).getTime() <= now),
    )
    .sort((a, b) => (a.priority ?? 100) - (b.priority ?? 100) || (a.failureCount ?? 0) - (b.failureCount ?? 0));

  for (const row of localRows) {
    const secret = decryptPoolSecret(row.secretRef, env);
    if (secret) {
      addCandidate({
        entryId: row.entryId,
        provider: normProvider,
        label: row.label || row.entryId,
        secret,
        source: 'local_pool',
      });
    }
  }

  // 3. Env var single or multi-key fallback
  const mapping = PROVIDER_ENV_MAP[normProvider];
  if (mapping) {
    const allEnvKeys = [
      ...splitEnvKeys(env[mapping.primary]),
      ...splitEnvKeys(env[mapping.plural]),
    ];
    allEnvKeys.forEach((secret, idx) => {
      addCandidate({
        entryId: `env-${normProvider}-${idx + 1}`,
        provider: normProvider,
        label: `${mapping.primary} #${idx + 1}`,
        secret,
        source: 'env',
      });
    });
  }

  return candidates;
}

async function reportPoolOutcome(
  candidate: PoolCandidate,
  outcome: 'healthy' | 'rate_limited' | 'exhausted' | 'auth_failed',
  detail: string | undefined,
  env: NodeJS.ProcessEnv,
): Promise<void> {
  const coordUrl = (env.EXOSYSTEMS_POOL_COORDINATOR_URL || '').trim().replace(/\/+$/, '');
  const coordToken = (env.EXOSYSTEMS_POOL_COORDINATOR_TOKEN || env.POOL_COORDINATOR_TOKEN || '').trim();
  const mappedOutcome = outcome === 'auth_failed' ? 'offline' : outcome;
  if (candidate.source === 'coordinator' && coordUrl && coordToken) {
    await fetch(`${coordUrl}/api/pool/report`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${coordToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        entryId: candidate.entryId,
        outcome: mappedOutcome,
        error: detail,
      }),
      signal: AbortSignal.timeout(4000),
    }).catch(() => undefined);
  }

  if (candidate.source === 'local_pool') {
    try {
      const entries = readLocalPoolEntries(env);
      const target = entries.find((e) => e.entryId === candidate.entryId);
      if (target) {
        const nextFail = outcome === 'healthy' ? 0 : (target.failureCount ?? 0) + 1;
        target.failureCount = nextFail;
        target.status = mappedOutcome;
        target.lastError = detail ? detail.slice(0, 400) : null;
        if (outcome === 'rate_limited') {
          const cooldownSec = Math.min(900, 30 * 2 ** Math.min(nextFail - 1, 5));
          target.cooldownUntil = new Date(Date.now() + cooldownSec * 1000).toISOString();
        } else if (outcome === 'healthy') {
          target.cooldownUntil = null;
          target.lastSuccessAt = new Date().toISOString();
        }
        target.updatedAt = new Date().toISOString();
        writeLocalPoolEntries(entries, env);
      }
    } catch {
      // Ignore local state write failure
    }
  }
}

function resolveOpenCodeBinary(extraEnv?: Record<string, string>): string | null {
  const home = extraEnv?.HOME || process.env.HOME || homedir();
  const candidates = [
    extraEnv?.OPENCODE_BIN,
    process.env.OPENCODE_BIN,
    '/usr/local/bin/opencode',
    join(home, '.opencode/bin/opencode'),
    join(home, '.local/bin/opencode'),
  ].filter((v): v is string => Boolean(v));
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

function buildOpenCodeEnv(options?: SendQueryOptions): NodeJS.ProcessEnv {
  const runtimeDir = getRuntimeDir(options?.env);
  const defaultConfig = join(runtimeDir, 'opencode-config/opencode.jsonc');
  const merged: NodeJS.ProcessEnv = {
    ...process.env,
    ...(options?.env ?? {}),
  };
  if (!merged.OPENCODE_CONFIG && existsSync(defaultConfig)) {
    merged.OPENCODE_CONFIG = defaultConfig;
  }
  if (!merged.OPENCODE_CONFIG_DIR && existsSync(join(runtimeDir, 'opencode-config'))) {
    merged.OPENCODE_CONFIG_DIR = join(runtimeDir, 'opencode-config');
  }
  return merged;
}

function composePrompt(prompt: string, options?: SendQueryOptions): string {
  const parts: string[] = [];
  if (typeof options?.systemPrompt === 'string' && options.systemPrompt.trim()) {
    parts.push(options.systemPrompt.trim());
  } else if (
    options?.systemPrompt &&
    typeof options.systemPrompt === 'object' &&
    'text' in options.systemPrompt &&
    typeof options.systemPrompt.text === 'string' &&
    options.systemPrompt.text.trim()
  ) {
    parts.push(options.systemPrompt.text.trim());
  }
  if (options?.appendSystemPrompt && options.appendSystemPrompt.trim()) {
    parts.push(options.appendSystemPrompt.trim());
  }
  if (options?.outputFormat?.type === 'json_schema') {
    parts.push(
      `Return ONLY valid JSON matching this JSON Schema:\n${JSON.stringify(options.outputFormat.schema)}`,
    );
  }
  parts.push(prompt);
  return parts.join('\n\n');
}

function tryExtractStructuredJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      try {
        return JSON.parse(fenced[1].trim());
      } catch {
        return undefined;
      }
    }
    return undefined;
  }
}

export function createProvider(_log?: ProviderLogSink): ProviderInstance {
  return {
    getType: () => descriptor.id,
    getCapabilities: () => descriptor.capabilities,

    async diagnose({ assistantConfig, signal }) {
      signal.throwIfAborted();
      const bin = resolveOpenCodeBinary();
      const env = buildOpenCodeEnv();
      const model =
        assistantConfig && typeof assistantConfig.model === 'string'
          ? assistantConfig.model
          : undefined;
      const [ocPool, nvPool, orPool] = await Promise.all([
        resolvePoolCandidates('opencode', env),
        resolvePoolCandidates('nvidia', env),
        resolvePoolCandidates('openrouter', env),
      ]);

      return {
        checks: [
          {
            id: 'opencode-cli',
            label: 'OpenCode CLI',
            status: bin ? 'ok' : 'fail',
            message: bin ? `Found ${bin}` : 'OpenCode binary not found',
            ...(bin ? {} : { remedy: 'Install OpenCode CLI into /usr/local/bin/opencode' }),
          },
          {
            id: 'opencode-auth',
            label: 'OpenCode Key Pool',
            status: ocPool.length > 0 ? 'ok' : 'warn',
            message:
              ocPool.length > 0
                ? `${ocPool.length} healthy OpenCode key slot(s) configured`
                : 'No OpenCode pool keys found; using free-tier native OpenCode routing',
          },
          {
            id: 'nvidia-auth',
            label: 'NVIDIA Key Pool',
            status: nvPool.length > 0 ? 'ok' : 'skip',
            message:
              nvPool.length > 0
                ? `${nvPool.length} healthy NVIDIA key slot(s) configured`
                : 'No NVIDIA API keys configured in pool',
          },
          {
            id: 'openrouter-auth',
            label: 'OpenRouter Key Pool',
            status: orPool.length > 0 ? 'ok' : 'skip',
            message:
              orPool.length > 0
                ? `${orPool.length} healthy OpenRouter key slot(s) configured`
                : 'No OpenRouter API keys configured in pool',
          },
          {
            id: 'opencode-model',
            label: 'Configured Model',
            status: model ? 'ok' : 'skip',
            message: model ? `Configured model ${model}` : 'Using OpenCode default model',
          },
        ],
      };
    },

    async checkCredential({ env, signal }) {
      signal.throwIfAborted();
      const mergedEnv: NodeJS.ProcessEnv = { ...buildOpenCodeEnv(), ...env };
      const pools = await Promise.all([
        resolvePoolCandidates('opencode', mergedEnv),
        resolvePoolCandidates('nvidia', mergedEnv),
        resolvePoolCandidates('openrouter', mergedEnv),
      ]);
      if (pools.some((list) => list.length > 0)) {
        return { state: 'usable', source: 'native' };
      }
      const bin = resolveOpenCodeBinary(env);
      if (!bin) {
        return {
          state: 'check_failed',
          source: 'native',
          evidence: 'OpenCode CLI binary is missing',
        };
      }
      return { state: 'not_checked', source: 'native' };
    },

    async listModels({ signal }) {
      signal.throwIfAborted();
      const bin = resolveOpenCodeBinary();
      if (!bin) return { models: [] };
      const env = buildOpenCodeEnv();
      const stdout = await new Promise<string>((resolve) => {
        const child = spawn(bin, ['models'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
        let buf = '';
        const timer = setTimeout(() => {
          child.kill('SIGTERM');
          resolve(buf);
        }, 8000);
        const onAbort = () => {
          clearTimeout(timer);
          child.kill('SIGTERM');
          resolve('');
        };
        signal.addEventListener('abort', onAbort, { once: true });
        child.stdout.on('data', (chunk: Buffer) => {
          buf += chunk.toString('utf-8');
        });
        child.on('close', () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve(buf);
        });
        child.on('error', () => {
          clearTimeout(timer);
          signal.removeEventListener('abort', onAbort);
          resolve('');
        });
      });
      const models = stdout
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.includes('/'))
        .map((id) => ({ id, label: id }));
      return { models };
    },

    async *sendQuery(prompt, cwd, resumeSessionId, options): AsyncGenerator<MessageChunk> {
      const bin = resolveOpenCodeBinary(options?.env);
      if (!bin) {
        yield {
          type: 'result',
          isError: true,
          failure: {
            class: 'unknown',
            evidence: 'OpenCode binary not found on host',
          },
        };
        yield { type: 'settled' };
        return;
      }

      const assistantModel =
        options?.assistantConfig && typeof options.assistantConfig.model === 'string'
          ? options.assistantConfig.model.trim()
          : '';
      const requestedModel = (options?.model || assistantModel || 'opencode/big-pickle').trim();
      const providerPrefix = requestedModel.includes('/')
        ? requestedModel.split('/')[0].toLowerCase()
        : 'opencode';
      const fullPrompt = composePrompt(prompt, options);
      const baseEnv = buildOpenCodeEnv(options);

      const poolCandidates = await resolvePoolCandidates(providerPrefix, baseEnv);
      const attempts: Array<PoolCandidate | null> = poolCandidates.length > 0 ? poolCandidates : [null];

      let activeSessionId = resumeSessionId?.trim() || undefined;
      let sessionEmitted = false;
      const textChunks: string[] = [];
      let totalInput = 0;
      let totalOutput = 0;
      let totalCacheRead = 0;
      let hasCacheRead = false;
      let totalCost = 0;
      let hasCost = false;
      let stopReason: 'end_turn' | 'max_tokens' | undefined;
      let lastFailure: { class: 'auth' | 'rate_limited' | 'unknown'; evidence: string } | null = null;

      for (let idx = 0; idx < attempts.length; idx += 1) {
        const candidate = attempts[idx];
        const env: NodeJS.ProcessEnv = { ...baseEnv };
        const envMapping = PROVIDER_ENV_MAP[providerPrefix];
        if (candidate && envMapping) {
          env[envMapping.primary] = candidate.secret;
        }

        const args = ['run', '--format', 'json', '--model', requestedModel];
        if (activeSessionId) {
          args.push('--session', activeSessionId);
        }
        const promptForAttempt =
          idx > 0 && activeSessionId
            ? 'Continue the previous response seamlessly from where execution stopped.'
            : fullPrompt;
        args.push(promptForAttempt);

        const child = spawn(bin, args, {
          cwd,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
        });

        let stderrTail = '';
        child.stderr.on('data', (chunk: Buffer) => {
          stderrTail = (stderrTail + chunk.toString('utf-8')).slice(-4000);
        });

        const onAbort = () => {
          child.kill('SIGTERM');
        };
        options?.abortSignal?.addEventListener('abort', onAbort, { once: true });

        const queue: Array<Record<string, unknown>> = [];
        let notifyQueue: (() => void) | null = null;
        let stdoutClosed = false;
        let lineBuf = '';
        let exitCode: number | null = null;
        let spawnErr: Error | null = null;

        const wake = () => {
          const fn = notifyQueue;
          notifyQueue = null;
          fn?.();
        };

        child.stdout.on('data', (chunk: Buffer) => {
          lineBuf += chunk.toString('utf-8');
          let nlIdx = lineBuf.indexOf('\n');
          while (nlIdx !== -1) {
            const raw = lineBuf.slice(0, nlIdx).trim();
            lineBuf = lineBuf.slice(nlIdx + 1);
            if (raw) {
              try {
                const parsed = JSON.parse(raw) as Record<string, unknown>;
                queue.push(parsed);
                wake();
              } catch {
                // Ignore non-JSON preamble
              }
            }
            nlIdx = lineBuf.indexOf('\n');
          }
        });

        child.stdout.on('close', () => {
          const rem = lineBuf.trim();
          if (rem) {
            try {
              queue.push(JSON.parse(rem) as Record<string, unknown>);
            } catch {
              // Ignore trailing non-JSON text
            }
          }
          stdoutClosed = true;
          wake();
        });

        const exitPromise = new Promise<number | null>((resolve) => {
          child.on('close', (code) => {
            exitCode = code;
            resolve(code);
          });
          child.on('error', (err) => {
            spawnErr = err;
            resolve(1);
          });
        });

        let streamError: string | undefined;

        try {
          while (!stdoutClosed || queue.length > 0) {
            if (options?.abortSignal?.aborted) {
              throw new Error('OpenCode query aborted');
            }
            if (queue.length === 0) {
              await new Promise<void>((resolve) => {
                notifyQueue = resolve;
              });
              continue;
            }
            const ev = queue.shift()!;
            const evSession =
              typeof ev.sessionID === 'string'
                ? ev.sessionID
                : typeof (ev.part as Record<string, unknown> | undefined)?.sessionID === 'string'
                  ? String((ev.part as Record<string, unknown>).sessionID)
                  : undefined;
            if (evSession && !activeSessionId) {
              activeSessionId = evSession;
              if (!sessionEmitted) {
                sessionEmitted = true;
                yield { type: 'session', sessionId: activeSessionId };
              }
            }

            const evType = typeof ev.type === 'string' ? ev.type : '';
            const part = (ev.part && typeof ev.part === 'object' ? ev.part : {}) as Record<
              string,
              unknown
            >;

            if (evType === 'text' && typeof part.text === 'string' && part.text.length > 0) {
              textChunks.push(part.text);
              yield { type: 'agent_message_chunk', text: part.text };
            } else if (evType === 'reasoning' && typeof part.text === 'string' && part.text.length > 0) {
              yield { type: 'agent_thought_chunk', text: part.text };
            } else if (evType === 'tool_use') {
              const toolCallId =
                (typeof part.callID === 'string' && part.callID) ||
                (typeof part.id === 'string' && part.id) ||
                `tool-${Date.now()}`;
              const toolName = typeof part.tool === 'string' ? part.tool : 'tool';
              const state = (part.state && typeof part.state === 'object'
                ? part.state
                : {}) as Record<string, unknown>;
              yield {
                type: 'tool_call',
                toolCallId,
                name: toolName,
                ...(typeof state.title === 'string' ? { title: state.title } : {}),
                ...(state.input !== undefined ? { rawInput: state.input } : {}),
              };
              const status =
                state.status === 'error'
                  ? 'failed'
                  : state.status === 'cancelled'
                    ? 'cancelled'
                    : 'completed';
              const rawOutput =
                typeof state.output === 'string'
                  ? state.output
                  : typeof state.error === 'string'
                    ? state.error
                    : undefined;
              yield {
                type: 'tool_call_update',
                toolCallId,
                status,
                ...(rawOutput !== undefined ? truncateToolOutput(rawOutput) : {}),
              };
            } else if (evType === 'step_finish') {
              const tokens = (part.tokens && typeof part.tokens === 'object'
                ? part.tokens
                : null) as Record<string, unknown> | null;
              if (tokens) {
                if (typeof tokens.input === 'number') totalInput += tokens.input;
                if (typeof tokens.output === 'number') totalOutput += tokens.output;
                const cache = (tokens.cache && typeof tokens.cache === 'object'
                  ? tokens.cache
                  : null) as Record<string, unknown> | null;
                if (cache && typeof cache.read === 'number') {
                  totalCacheRead += cache.read;
                  hasCacheRead = true;
                }
              }
              if (typeof part.cost === 'number' && Number.isFinite(part.cost)) {
                totalCost += part.cost;
                hasCost = true;
              }
              if (part.reason === 'stop') stopReason = 'end_turn';
              else if (part.reason === 'length') stopReason = 'max_tokens';
            } else if (evType === 'error') {
              const errObj = ev.error as Record<string, unknown> | string | undefined;
              streamError =
                typeof errObj === 'string'
                  ? errObj
                  : typeof errObj?.message === 'string'
                    ? errObj.message
                    : JSON.stringify(ev);
            }
          }

          await exitPromise;
        } finally {
          options?.abortSignal?.removeEventListener('abort', onAbort);
        }

        const failed = Boolean(spawnErr || streamError || (exitCode !== null && exitCode !== 0));
        if (!failed) {
          if (candidate) {
            await reportPoolOutcome(candidate, 'healthy', undefined, baseEnv);
          }
          const fullText = textChunks.join('');
          const structuredOutput =
            options?.outputFormat?.type === 'json_schema'
              ? tryExtractStructuredJson(fullText)
              : undefined;
          yield {
            type: 'result',
            text: fullText,
            ...(activeSessionId ? { sessionId: activeSessionId } : {}),
            ...(resumeSessionId ? { resumed: activeSessionId === resumeSessionId } : {}),
            ...(totalInput > 0 || totalOutput > 0
              ? {
                  tokens: {
                    input: totalInput,
                    output: totalOutput,
                    ...(hasCacheRead ? { cacheRead: totalCacheRead } : {}),
                  },
                }
              : {}),
            ...(hasCost ? { cost: totalCost } : {}),
            ...(stopReason ? { stopReason } : {}),
            resolvedModel: { id: requestedModel },
            ...(structuredOutput !== undefined ? { structuredOutput } : {}),
          };
          yield { type: 'settled' };
          return;
        }

        const evidence =
          streamError ||
          spawnErr?.message ||
          stderrTail.trim() ||
          `OpenCode exited with status ${String(exitCode ?? 1)}`;
        const failureClass: 'auth' | 'rate_limited' | 'unknown' =
          /401|403|unauthorized|invalid api key|auth/i.test(evidence)
            ? 'auth'
            : /429|rate limit|quota|exhausted|too many requests/i.test(evidence)
              ? 'rate_limited'
              : 'unknown';
        lastFailure = { class: failureClass, evidence };

        if (candidate) {
          await reportPoolOutcome(
            candidate,
            failureClass === 'auth' ? 'auth_failed' : 'rate_limited',
            evidence,
            baseEnv,
          );
        }

        const canRotate =
          (failureClass === 'rate_limited' || failureClass === 'auth') && idx + 1 < attempts.length;
        if (!canRotate) {
          break;
        }
      }

      yield {
        type: 'result',
        isError: true,
        ...(activeSessionId ? { sessionId: activeSessionId } : {}),
        failure: lastFailure ?? { class: 'unknown', evidence: 'OpenCode execution failed' },
      };
      yield { type: 'settled' };
    },
  };
}

export const create = (): ProviderInstance => createProvider();

if (import.meta.main) {
  await serveProvider({
    descriptor,
    create: (log) => createProvider(log),
  });
}

export { encryptPoolSecret };
