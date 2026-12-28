/**
 * Runtime configuration for the API process, read from that app's own
 * `.env` — never a shared root one: the proxy runs on a different machine
 * from the API, and a shared env file would be a lie.
 *
 * Validated with `@t3-oss/env-core` + zod, the same way `apps/proxy` does it,
 * so a missing or malformed value fails at startup with the variable named
 * rather than surfacing as `undefined` three layers down.
 *
 * The `Config` the rest of the system sees is deliberately *not* the env
 * shape: env names are an implementation detail of this file, so renaming
 * `PROXY_BASE_URL` never ripples into `apps/api`. Deployment owns the left
 * side, the composition root reads the right side.
 *
 * Bun loads `.env` from the process's working directory on its own, so there
 * is no loader here.
 */

import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export type Config = {
  /** Where the API listens. */
  port: number;
  /** qwen-proxy, e.g. http://nitro.lan:8000. */
  proxyBaseUrl: string;
  proxyApiKey: string | undefined;
  /**
   * Who turns text into vectors. `http` is a self-hosted service and the
   * default; `gemini` is for a deployment with no machine of its own to run one
   * on. An explicit choice, never inferred from a key being present: the index
   * belongs to one model, and switching means re-indexing.
   */
  embedder:
    | { kind: "http"; baseUrl: string; model: string; dimensions: number }
    | { kind: "gemini"; apiKey: string; model: string; dimensions: number };
  /** Extraction window target in seconds; see windows.ts. */
  windowSeconds: number;
  /**
   * The index: a Postgres server with the `vector` extension. Required, and the
   * same one in development as anywhere else — the embedded database was easy
   * to start but gave every machine its own private corpus.
   */
  databaseUrl: string;
};

function readEnv(runtimeEnv: Record<string, string | undefined>) {
  return createEnv({
    server: {
      PORT: z.coerce.number().int().positive().default(3000),
      /** Required: there is no sensible default for someone else's machine. */
      PROXY_BASE_URL: z.url(),
      PROXY_API_KEY: z.string().min(1).optional(),
      EMBEDDER: z.enum(["http", "gemini"]).default("http"),
      /** Required when EMBEDDER=http. */
      EMBEDDER_BASE_URL: z.url().optional(),
      /** Defaults depend on EMBEDDER; see DEFAULT_EMBED_MODEL. */
      EMBED_MODEL: z.string().min(1).optional(),
      EMBED_DIMENSIONS: z.coerce.number().int().positive().default(768),
      /** Required when EMBEDDER=gemini. */
      GEMINI_API_KEY: z.string().min(1).optional(),
      WINDOW_SECONDS: z.coerce.number().int().positive().default(150),
      /** Required: the index is a real Postgres, in development too. */
      DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL"),
    },
    runtimeEnv,
    // "" counts as "unset" so .env templates can leave values blank.
    emptyStringAsUndefined: true,
  });
}

const DEFAULT_EMBED_MODEL = { http: "qwen3-embedding:0.6b", gemini: "gemini-embedding-001" } as const;

function embedderConfig(e: ReturnType<typeof readEnv>): Config["embedder"] {
  const shared = { model: e.EMBED_MODEL ?? DEFAULT_EMBED_MODEL[e.EMBEDDER], dimensions: e.EMBED_DIMENSIONS };
  if (e.EMBEDDER === "gemini") {
    if (!e.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required when EMBEDDER=gemini");
    return { kind: "gemini", apiKey: e.GEMINI_API_KEY, ...shared };
  }
  if (!e.EMBEDDER_BASE_URL) throw new Error("EMBEDDER_BASE_URL is required when EMBEDDER=http");
  return { kind: "http", baseUrl: e.EMBEDDER_BASE_URL, ...shared };
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const e = readEnv(env);
  return {
    port: e.PORT,
    proxyBaseUrl: e.PROXY_BASE_URL,
    proxyApiKey: e.PROXY_API_KEY,
    embedder: embedderConfig(e),
    windowSeconds: e.WINDOW_SECONDS,
    databaseUrl: e.DATABASE_URL,
  };
}
