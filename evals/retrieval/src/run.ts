/**
 * Retrieval eval: index a set of extracted claims, ask it a fixed set of
 * questions — once per search mode — and print metrics instead of eyeballing a
 * few searches.
 *
 *   bun run eval:retrieval                          # the sample meetings; vector, keyword, hybrid
 *   EVAL_SET=kickoff bun run eval:retrieval         # this project's kickoff
 *   EMBEDDER=gemini GEMINI_API_KEY=... bun run eval:retrieval
 *
 * This is the eval `docs/architecture.md` gates hybrid search and reranking on.
 * "Hybrid beats vector-only" is a row in the table this prints, not a belief;
 * "the reranker helped" is unfalsifiable without the baseline this produces —
 * and a reranker is exactly the kind of component that feels like it is working.
 *
 * It fails when hybrid search gets fewer questions right than it did when its
 * settings were chosen (`sets.ts`), so it can guard a change to retrieval.
 *
 * It uses the embedders, the index and the searcher the API uses, against a real
 * Postgres. The index is kept between runs, so a second run embeds only the
 * questions.
 */

import type { Embedder, SearchHit } from "@meetai/core";
import {
  GeminiEmbedder,
  HttpEmbedder,
  HybridSearcher,
  openIndex,
  PropositionIndexer,
  scoreFloor,
  type SearchMode,
} from "@meetai/retrieval";
import { describeDatabase, evalDatabase } from "./database.ts";
import { loadEvalEnv } from "./env.ts";
import { grade, isOutOfDomain, percentile, summarize, type GradedQuery } from "./metrics.ts";
import { loadSet, recordedPasses } from "./sets.ts";

const env = loadEvalEnv();
const { claims, golden: all } = loadSet(env);
const golden = all.filter((q) => env.EVAL_KIND === undefined || q.kind === env.EVAL_KIND);
if (golden.length === 0) throw new Error(`no questions of kind ${env.EVAL_KIND} in ${env.EVAL_SET}`);

const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;
const green = (s: string) => `\x1b[32m${s}\x1b[0m`;
const red = (s: string) => `\x1b[31m${s}\x1b[0m`;
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

/** One tag per hit on the per-query line: which leg found it. */
const VIA_TAG: Record<SearchHit["via"], string> = { vector: "v", keyword: "k", hybrid: "vk" };

function createEmbedder(): Embedder {
  const dimensions = env.EMBED_DIMENSIONS;
  if (env.EMBEDDER === "gemini") {
    if (!env.GEMINI_API_KEY) throw new Error("GEMINI_API_KEY is required when EMBEDDER=gemini");
    return new GeminiEmbedder({ apiKey: env.GEMINI_API_KEY, model: env.EMBED_MODEL, dimensions });
  }
  return new HttpEmbedder({ baseUrl: env.EMBEDDER_BASE_URL, model: env.EMBED_MODEL ?? "qwen3-embedding:0.6b", dimensions });
}

function printQuery({ query, hits, firstRelevantRank, answerable, passed }: GradedQuery, via: readonly string[]): void {
  const rank = isOutOfDomain(query)
    ? `${hits.length} above floor`
    : firstRelevantRank > 0
      ? `rank ${firstRelevantRank}`
      : answerable
        ? "not found"
        : "never extracted";
  const tags = via.length > 0 ? ` · via ${via.join(" ")}` : "";
  const top = hits[0] ? ` · top ${hits[0].score.toFixed(3)}: ${hits[0].claim.text.slice(0, 72)}` : "";
  console.log(`  ${passed ? green("pass") : red("FAIL")}  ${dim(`[${query.kind}]`)} ${query.query}`);
  console.log(dim(`        ${rank}${tags}${top}`));
}

const embedder = createEmbedder();
const minScore = env.EVAL_MIN_SCORE ?? scoreFloor(embedder);
const databaseUrl = await evalDatabase(env.DATABASE_URL);
const index = await openIndex({ url: databaseUrl, model: embedder.model, dimensions: embedder.dimensions, reset: env.EVAL_REINDEX });

const modes: SearchMode[] = env.EVAL_MODE === "all" ? ["vector", "keyword", "hybrid"] : [env.EVAL_MODE];
/** The mode the per-query lines and the verdict follow. */
const primary: SearchMode = modes.includes("hybrid") ? "hybrid" : modes[0]!;

console.log(`\n  ${env.EVAL_SET}: ${claims.length} claims · ${golden.length} queries · ${embedder.model}/${embedder.dimensions}d`);
console.log(dim(`  top ${env.EVAL_TOP_K}, cosine floor ${minScore ?? "none"}, modes: ${modes.join(", ")}\n`));

const byId = new Map(claims.map((claim) => [claim.id, claim]));
const indexed = await index.getMany([...byId.keys()]);
const current = (await index.count()) === claims.length && indexed.length === claims.length && indexed.every((r) => byId.get(r.id)!.text === r.text);
if (current) {
  console.log(dim(`  reusing the index (${describeDatabase(databaseUrl)})\n`));
} else {
  await index.clear();
  process.stdout.write(dim(`  indexing ${claims.length} claims… `));
  await new PropositionIndexer(embedder, index).index(claims);
  console.log(dim(`done (${describeDatabase(databaseUrl)})\n`));
}

async function runMode(mode: SearchMode, verbose: boolean): Promise<{ results: GradedQuery[]; ms: number[] }> {
  const searcher = new HybridSearcher(embedder, index, { minScore, mode });
  const search = (text: string) => searcher.search({ projectId: "eval", text, limit: env.EVAL_TOP_K });
  // Loading the model and opening connections are not part of a search.
  await search("warm up");
  const results: GradedQuery[] = [];
  const ms: number[] = [];
  for (const query of golden) {
    const started = performance.now();
    const hits = await search(query.query);
    ms.push(performance.now() - started);
    const result = grade(query, hits.map((h) => ({ claim: byId.get(h.propositionId)!, score: h.score })), claims);
    results.push(result);
    if (verbose) printQuery(result, hits.map((h) => VIA_TAG[h.via]));
  }
  return { results, ms };
}

const runs = new Map<SearchMode, { results: GradedQuery[]; ms: number[] }>();
for (const mode of modes) {
  const verbose = mode === primary;
  if (verbose) console.log(`  ${mode}`);
  else process.stdout.write(dim(`  ${mode}… `));
  runs.set(mode, await runMode(mode, verbose));
  if (!verbose) console.log(dim("done"));
}

const columns = ["mode", "hit@1", "hit@3", `recall@${env.EVAL_TOP_K}`, "MRR", "out-of-domain rejected", "median", "p95"];
const rows = modes.map((mode) => {
  const { results, ms } = runs.get(mode)!;
  const s = summarize(results);
  const time = (p: number) => `${percentile(ms, p).toFixed(0)} ms`;
  return [mode, pct(s.hitAt1), pct(s.hitAt3), pct(s.recallAtK), s.mrr.toFixed(3), pct(s.outOfDomainRejected), time(0.5), time(0.95)];
});
const widths = columns.map((c, i) => Math.max(c.length, ...rows.map((r) => r[i]!.length)));
const line = (cells: readonly string[]) => `  ${cells.map((c, i) => c.padEnd(widths[i]!)).join("   ")}`;

console.log(`\n  ${"─".repeat(Math.max(58, line(columns).length - 2))}`);
console.log(dim(line(columns)));
for (const row of rows) console.log(line(row));

const { results } = runs.get(primary)!;
const { inDomain, answerable, outOfDomain } = summarize(results);
console.log(dim(`\n  ${answerable} of ${inDomain} answers were extracted; the shares are over those. ${outOfDomain} questions have no answer in the meetings.`));
console.log(dim("  Times are per search: embedding the question, then one SQL statement.\n"));

const passed = results.filter((r) => r.passed).length;
const recorded = recordedPasses(env, `${embedder.model}/${embedder.dimensions}`);
// A local model's vectors come out slightly different each time it is loaded, and that alone can flip a question.
const worse = recorded !== undefined && passed < recorded - Math.max(1, Math.round(results.length / 50));
const against = recorded === undefined ? "nothing recorded to compare with" : `${recorded} on record`;
console.log(`  ${primary}: ${passed} of ${results.length} passed, ${against}${worse ? red("  worse") : ""}\n`);

await index.close();
process.exit(worse ? 1 : 0);
