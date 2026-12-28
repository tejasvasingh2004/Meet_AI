/**
 * The retrieval eval's configuration, validated once at startup — same shape
 * as the propositions eval, so the two feel like one tool.
 */

import { createEnv } from "@t3-oss/env-core";
import { z } from "zod";

export function loadEvalEnv(runtimeEnv: Record<string, string | undefined> = process.env) {
  return createEnv({
    server: {
      /** `demo`: the sample meetings the app ships with. `kickoff`: this project's own kickoff. See sets.ts. */
      EVAL_SET: z.enum(["demo", "generated", "kickoff"]).default("demo"),
      /** Ask only the questions of this kind, as named in the set's file. */
      EVAL_KIND: z.string().min(1).optional(),
      /** For `kickoff`: other claims to index instead of the checked-in ones. */
      EVAL_CLAIMS: z.string().min(1).optional(),

      /** The same choice, with the same defaults, as the API's: a local service, or Gemini. */
      EMBEDDER: z.enum(["http", "gemini"]).default("http"),
      EMBEDDER_BASE_URL: z.url().default("http://127.0.0.1:11434"),
      EMBED_MODEL: z.string().min(1).optional(),
      EMBED_DIMENSIONS: z.coerce.number().int().positive().default(768),
      /** Required when EMBEDDER=gemini. */
      GEMINI_API_KEY: z.string().min(1).optional(),

      /**
       * A Postgres with pgvector, the kind the API uses. The eval empties its
       * index when the claims change, so it works in a database of its own next
       * to the one named here, never in it.
       */
      DATABASE_URL: z
        .string()
        .regex(/^postgres(ql)?:\/\//, "expected a postgres:// URL")
        .default("postgres://postgres:postgres@127.0.0.1:55432/meetai"),
      /** Embed again even if the index already holds these claims. Also the way past a model or width change. */
      EVAL_REINDEX: z.enum(["true", "false", "1", "0"]).transform((v) => v === "true" || v === "1").default(false),
      /** Which search legs to run: one of them, or `all` for a comparison table. */
      EVAL_MODE: z.enum(["vector", "keyword", "hybrid", "all"]).default("all"),

      EVAL_TOP_K: z.coerce.number().int().positive().default(5),
      /**
       * Cosine floor, applied in every mode. Unset uses what the API would use
       * for this model. Out-of-domain queries are graded on whether *nothing*
       * clears it, so it is the knob that decides "the corpus cannot answer
       * that" versus a confident wrong answer.
       */
      EVAL_MIN_SCORE: z.coerce.number().optional(),
    },
    runtimeEnv,
    emptyStringAsUndefined: true,
  });
}

export type EvalEnv = ReturnType<typeof loadEvalEnv>;
