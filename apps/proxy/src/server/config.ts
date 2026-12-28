import { createEnv } from '@t3-oss/env-core';
import { z } from 'zod';

const int = (fallback: number) => z.coerce.number().int().positive().default(fallback);
const bool = (fallback: boolean) =>
  z
    .enum(['true', 'false', '1', '0'])
    .transform((v) => v === 'true' || v === '1')
    .default(fallback);
const str = (fallback: string) => z.string().min(1).default(fallback);
const optionalStr = z.string().min(1).optional();

/** One model of an OpenAI-compatible provider. See core/hosted.ts. */
export interface HostedModel {
  /** Up to and including the version, e.g. `https://api.example.com/v1`; no trailing slash. */
  baseUrl: string;
  model: string;
  apiKey: string;
  /** The `reasoning_effort` to send for each of the proxy's modes. Unset = send none. */
  effort?: { fast: string; thinking: string };
}

/** The local Ollama, or a hosted model. */
export type Upstream = 'ollama' | HostedModel;

const UPSTREAM_FORMAT = '"ollama" or "<base URL>|<model>|<variable holding the key>[|<fast effort>/<thinking effort>]"';

/** The key is named, not written: a list of providers can then be shown, logged or committed. */
function parseUpstream(entry: string, env: Record<string, string | undefined>): Upstream {
  if (entry === 'ollama') return 'ollama';
  const [baseUrl = '', model, keyName, effort, ...rest] = entry.split('|').map((part) => part.trim());
  const [fast, thinking] = effort?.split('/') ?? [];
  if (!URL.canParse(baseUrl) || !model || !keyName || rest.length || (effort && !(fast && thinking))) {
    throw new Error(`"${entry}" is not ${UPSTREAM_FORMAT}`);
  }
  const apiKey = env[keyName];
  if (!apiKey) throw new Error(`${model} takes its key from ${keyName}, which is not set`);
  return {
    baseUrl: baseUrl.replace(/\/+$/, ''),
    model,
    apiKey,
    ...(fast && thinking ? { effort: { fast, thinking } } : {}),
  };
}

const upstreams = (env: Record<string, string | undefined>) =>
  str('ollama').transform((list, ctx): Upstream[] => {
    try {
      return list.split(',').map((entry) => parseUpstream(entry.trim(), env));
    } catch (err) {
      ctx.addIssue({ code: 'custom', message: err instanceof Error ? err.message : String(err) });
      return z.NEVER;
    }
  });

function buildEnv(runtimeEnv: Record<string, string | undefined>) {
  return createEnv({
    server: {
      PORT: int(8000),
      API_KEY: optionalStr,
      LOG_LEVEL: z.enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal']).default('info'),
      /** pretty = coloured human-readable; json = one JSON line per event; auto = pretty on a TTY. */
      LOG_FORMAT: z.enum(['pretty', 'json', 'auto']).default('auto'),
      /** Include the prompt and an answer preview in request logs. Set false if logs must not hold user content. */
      LOG_CONTENT: bool(true),

      /** Who answers, in order of preference; comma-separated. See README "Hosted models". */
      UPSTREAMS: upstreams(runtimeEnv),

      OLLAMA_MANAGED: bool(true),
      OLLAMA_BIN: str('ollama'),
      OLLAMA_BASE_URL: z.url().default('http://127.0.0.1:11434'),
      OLLAMA_MODELS: optionalStr,
      OLLAMA_START_TIMEOUT_MS: int(30_000),
      OLLAMA_PRELOAD: bool(true),

      MODEL: str('qwen3.5:4b'),
      NUM_CTX: int(8192),
      /** -1 lets Ollama's auto-fit decide. */
      NUM_GPU: z.coerce.number().int().min(-1).default(34),
      KV_CACHE_TYPE: z.enum(['f16', 'q8_0', 'q4_0']).default('q8_0'),
      FLASH_ATTENTION: bool(true),
      KEEP_ALIVE: str('30m'),
      /** auto = only when the NVIDIA driver reports runtime D3 power management. See README "Laptop GPUs". */
      GPU_KEEP_AWAKE: z.enum(['auto', 'true', 'false']).default('auto'),
      GPU_KEEP_AWAKE_MS: int(5000),
      MAX_PARALLEL: int(2),

      DEFAULT_MODE: z.enum(['thinking', 'fast', 'adaptive']).default('adaptive'),
      DEFAULT_MAX_TOKENS: int(2048),
      ADAPTIVE_SHORT_TOKENS: int(60),
      ADAPTIVE_TOOLS_THINK: bool(true),
      CLASSIFIER_TIMEOUT_MS: int(3000),

      TOOL_SCHEMA_SLIM: bool(true),

      QUEUE_TIMEOUT_MS: int(120_000),
      UPSTREAM_TIMEOUT_MS: int(600_000),
      MAX_PROMPT_TOKENS: int(7000),
    },
    runtimeEnv,
    // "" counts as "unset" so .env templates can leave values blank.
    emptyStringAsUndefined: true,
  });
}

export type Config = ReturnType<typeof buildEnv>;

/** Every model that may answer, first choice first. */
export const servedModels = (config: Config): string[] =>
  config.UPSTREAMS.map((upstream) => (upstream === 'ollama' ? config.MODEL : upstream.model));

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  return buildEnv(env);
}
