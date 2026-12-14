import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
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

export const descriptor = providerPluginDescriptorSchema.parse({
  protocol: PROVIDER_PLUGIN_PROTOCOL,
  id: 'opencode',
  displayName: 'OpenCode',
  version: '1.0.0',
  credentials: { kind: 'static', specs: [] },
  configSchema: {
    type: 'object',
    properties: { model: { type: 'string', minLength: 1 } },
    additionalProperties: false,
  },
  config: {
    install: z.toJSONSchema(configSchemas.install, { io: 'input' }),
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
  const runtimeDir =
    options?.env?.FACTORY_RUNTIME_DIR ||
    process.env.FACTORY_RUNTIME_DIR ||
    '/opt/exofactory/runtime';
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
      const hasApiKey = Boolean(process.env.OPENCODE_API_KEY?.trim());
      const model =
        assistantConfig && typeof assistantConfig.model === 'string'
          ? assistantConfig.model
          : undefined;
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
            label: 'OpenCode API Key',
            status: hasApiKey ? 'ok' : 'warn',
            message: hasApiKey
              ? 'OPENCODE_API_KEY is present'
              : 'OPENCODE_API_KEY is not set; using native OpenCode auth',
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
      const key = (env.OPENCODE_API_KEY || process.env.OPENCODE_API_KEY || '').trim();
      if (key) return { state: 'usable', source: 'native' };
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
      const fullPrompt = composePrompt(prompt, options);
      const env = buildOpenCodeEnv(options);

      const args = ['run', '--format', 'json', '--model', requestedModel];
      if (resumeSessionId && resumeSessionId.trim()) {
        args.push('--session', resumeSessionId.trim());
      }
      args.push(fullPrompt);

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
        let idx = lineBuf.indexOf('\n');
        while (idx !== -1) {
          const raw = lineBuf.slice(0, idx).trim();
          lineBuf = lineBuf.slice(idx + 1);
          if (raw) {
            try {
              const parsed = JSON.parse(raw) as Record<string, unknown>;
              queue.push(parsed);
              wake();
            } catch {
              // Ignore non-JSON preamble
            }
          }
          idx = lineBuf.indexOf('\n');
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

      let sessionId: string | undefined;
      let sessionEmitted = false;
      const textChunks: string[] = [];
      let totalInput = 0;
      let totalOutput = 0;
      let totalCacheRead = 0;
      let hasCacheRead = false;
      let totalCost = 0;
      let hasCost = false;
      let streamError: string | undefined;
      let stopReason: 'end_turn' | 'max_tokens' | undefined;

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
          if (evSession && !sessionId) {
            sessionId = evSession;
            if (!sessionEmitted) {
              sessionEmitted = true;
              yield { type: 'session', sessionId };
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
        const fullText = textChunks.join('');
        const failed = Boolean(spawnErr || streamError || (exitCode !== null && exitCode !== 0));
        if (failed) {
          const evidence =
            streamError ||
            spawnErr?.message ||
            stderrTail.trim() ||
            `OpenCode exited with status ${String(exitCode ?? 1)}`;
          const failureClass =
            /401|403|unauthorized|invalid api key|auth/i.test(evidence)
              ? 'auth'
              : /429|rate limit|quota/i.test(evidence)
                ? 'rate_limited'
                : 'unknown';
          yield {
            type: 'result',
            isError: true,
            ...(sessionId ? { sessionId } : {}),
            failure: { class: failureClass, evidence },
          };
        } else {
          const structuredOutput =
            options?.outputFormat?.type === 'json_schema'
              ? tryExtractStructuredJson(fullText)
              : undefined;
          yield {
            type: 'result',
            text: fullText,
            ...(sessionId ? { sessionId } : {}),
            ...(resumeSessionId ? { resumed: sessionId === resumeSessionId } : {}),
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
        }
      } finally {
        options?.abortSignal?.removeEventListener('abort', onAbort);
      }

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
