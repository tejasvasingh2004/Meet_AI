/**
 * What is searched, and what is asked.
 *
 * - `demo`: the claims of the sample meetings the app opens with
 *   (`apps/api/demo/claims`), exactly as a visitor searches them.
 * - `generated`: the same claims, and a question for each that a model wrote
 *   from it. Rough, but there are 202 and nobody chose them: settings are tuned
 *   on these, which leaves the questions labelled by hand to test them.
 * - `kickoff`: 44 claims from this project's own kickoff meeting. Small, but
 *   it is about this system, so anybody working on it can judge the results.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Proposition } from "@meetai/core";
import type { EvalEnv } from "./env.ts";
import type { GoldenQuery } from "./metrics.ts";

const FIXTURES = join(import.meta.dir, "..", "fixtures");
const DEMO_CLAIMS = join(import.meta.dir, "..", "..", "..", "apps", "api", "demo", "claims");

const json = <T>(...path: string[]) => JSON.parse(readFileSync(join(...path), "utf8")) as T;

export interface EvalSet {
  claims: Proposition[];
  golden: GoldenQuery[];
}

/** What the propositions eval writes to `out/latest/claims.json`, so its output is this eval's input. */
interface ClaimsFile {
  fixture: string;
  propositions: Array<{ text: string; type: string; speaker: string | null; confidence: number }>;
}

/** Ids come from the position, so they are the same on every run and a cached index still matches. */
function asPropositions(file: ClaimsFile[]): Proposition[] {
  return file.flatMap((entry, windowIndex) =>
    entry.propositions.map((p, i) => ({
      ...p,
      type: p.type as Proposition["type"],
      id: `eval-${windowIndex}-${i}`,
      meetingId: "eval-meeting",
      windowIndex,
      evidence: { meetingId: "eval-meeting", lineIndexes: [0] },
      extractorVersion: "eval-fixture",
      extractedAt: "2026-09-07T00:00:00.000Z",
    })),
  );
}

/**
 * How many questions of a set hybrid search got right when its settings were
 * chosen: top 5, with the default floor. By embedding model, because another
 * model has other results.
 */
const RECORDED: Record<EvalEnv["EVAL_SET"], Record<string, number>> = {
  demo: { "qwen3-embedding:0.6b/768": 34 },
  generated: { "qwen3-embedding:0.6b/768": 133 },
  kickoff: { "qwen3-embedding:0.6b/768": 15 },
};

/** The recorded result this run can be held against; none if it asks something else, or asks it differently. */
export function recordedPasses(env: EvalEnv, model: string): number | undefined {
  const { EVAL_SET, EVAL_KIND, EVAL_CLAIMS, EVAL_MODE, EVAL_TOP_K, EVAL_MIN_SCORE } = env;
  const other = EVAL_KIND ?? EVAL_CLAIMS ?? EVAL_MIN_SCORE;
  if (other !== undefined || EVAL_TOP_K !== 5 || !["all", "hybrid"].includes(EVAL_MODE)) return undefined;
  return RECORDED[EVAL_SET][model];
}

export function loadSet({ EVAL_SET, EVAL_CLAIMS }: Pick<EvalEnv, "EVAL_SET" | "EVAL_CLAIMS">): EvalSet {
  if (EVAL_SET === "kickoff") {
    return {
      claims: asPropositions(json<ClaimsFile[]>(EVAL_CLAIMS ?? join(FIXTURES, "claims.json"))),
      golden: json<GoldenQuery[]>(FIXTURES, "golden-queries.json"),
    };
  }
  const files = readdirSync(DEMO_CLAIMS).filter((name) => name.endsWith(".json")).sort();
  return {
    claims: files.flatMap((name) => Proposition.array().parse(json<{ claims: unknown }>(DEMO_CLAIMS, name).claims)),
    golden: json<GoldenQuery[]>(FIXTURES, EVAL_SET === "generated" ? "generated-questions.json" : "demo-questions.json"),
  };
}
