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
  /**
   * Cosine floor for search: a claim less similar to the question than this is
   * not evidence. Belongs to the embedding model, so it is set with it.
   */
  minScore: number | undefined;
  /**
   * What one visitor, and all of them together, may cost. The model behind this
   * is a small GPU or a free API quota, and the server has no accounts.
   */
  limits: {
    transcriptChars: number;
    questionChars: number;
    uploadsPerHour: number;
    uploadsPerDay: number;
    asksPerMinute: number;
    asksPerDay: number;
  };
  /**
   * The header in which the reverse proxy in front of the server puts the
   * visitor's address. Unset when there is none: a header anyone can send must
   * not decide who is being counted.
   */
  clientIpHeader: string | undefined;
  /** Shown beside the paste box: where pasted text is sent. Unset when it stays on the installation. */
  pasteNotice: string | undefined;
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
      SEARCH_MIN_SCORE: z.coerce.number().min(-1).max(1).optional(),
      MAX_TRANSCRIPT_CHARS: z.coerce.number().int().positive().default(100_000),
      MAX_QUESTION_CHARS: z.coerce.number().int().positive().default(500),
      /** Per visitor. */
      UPLOADS_PER_HOUR: z.coerce.number().int().positive().default(10),
      ASKS_PER_MINUTE: z.coerce.number().int().positive().default(20),
      /** For everyone together. */
      UPLOADS_PER_DAY: z.coerce.number().int().positive().default(100),
      ASKS_PER_DAY: z.coerce.number().int().positive().default(2000),
      CLIENT_IP_HEADER: z.string().min(1).optional(),
      PASTE_NOTICE: z.string().min(1).optional(),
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
    minScore: e.SEARCH_MIN_SCORE,
    limits: {
      transcriptChars: e.MAX_TRANSCRIPT_CHARS,
      questionChars: e.MAX_QUESTION_CHARS,
      uploadsPerHour: e.UPLOADS_PER_HOUR,
      uploadsPerDay: e.UPLOADS_PER_DAY,
      asksPerMinute: e.ASKS_PER_MINUTE,
      asksPerDay: e.ASKS_PER_DAY,
    },
    clientIpHeader: e.CLIENT_IP_HEADER,
    pasteNotice: e.PASTE_NOTICE,
  };
}
