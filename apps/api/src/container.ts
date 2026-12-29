/**
 * The composition root: the ONE place the five units meet. Every package
 * depends only on @meetai/core; this file is where concrete implementations
 * are chosen and handed to each other. If you find yourself importing
 * @meetai/memory from inside @meetai/ingestion, the import belongs here
 * instead.
 *
 * Project memory is the one part still a stand-in. Opening the database is
 * async, which is why building the container is.
 */

import { createAnswerer, createExtractor } from "@meetai/ai";
import type {
  Answerer,
  Extractor,
  Indexer,
  JobStore,
  MeetingStore,
  MemoryQueries,
  ProjectMemory,
  ProjectStore,
  PropositionStore,
  Searcher,
} from "@meetai/core";
import { loadConfig, processMeeting, type Config } from "@meetai/ingestion";
import { InMemoryMemoryQueries, NoopProjectMemory, openPgStores } from "@meetai/memory";
import { GeminiEmbedder, HttpEmbedder, HybridSearcher, openIndex, PropositionIndexer, QuestionCache, scoreFloor } from "@meetai/retrieval";
import { QwenProxyClient } from "@meetai/proxy/client";
import { JobRunner } from "./jobs.ts";
import { Allowance, DAY, HOUR, MINUTE, RateLimiter } from "./limits.ts";

export type Container = {
  config: Config;
  projects: ProjectStore;
  meetings: MeetingStore;
  jobs: JobStore;
  propositions: PropositionStore;
  memory: ProjectMemory;
  queries: MemoryQueries;
  extractor: Extractor;
  answerer: Answerer;
  indexer: Indexer;
  searcher: Searcher;
  /** Works through the processing jobs in the background. */
  runner: JobRunner;
  /** What visitors may still spend of the model's time. */
  uploads: Allowance;
  asks: Allowance;
};

/** Everything that is chosen; the rest of a container follows from it. */
export type Parts = Omit<Container, "runner" | "uploads" | "asks">;

export function assemble(parts: Parts): Container {
  const { limits, windowSeconds } = parts.config;
  return {
    ...parts,
    runner: new JobRunner((jobId) => processMeeting({ ...parts, windowSeconds }, jobId)),
    uploads: new Allowance("uploads", new RateLimiter(limits.uploadsPerHour, HOUR), new RateLimiter(limits.uploadsPerDay, DAY)),
    asks: new Allowance("questions", new RateLimiter(limits.asksPerMinute, MINUTE), new RateLimiter(limits.asksPerDay, DAY)),
  };
}

export async function createContainer(): Promise<Container> {
  const config = loadConfig();
  const proxy = new QwenProxyClient({ baseUrl: config.proxyBaseUrl, apiKey: config.proxyApiKey });
  const onWait = (ms: number) => console.log(`Gemini's limit per minute is reached; indexing goes on in ${Math.round(ms / 1000)} s`);
  const embedder =
    config.embedder.kind === "gemini" ? new GeminiEmbedder({ ...config.embedder, onWait }) : new HttpEmbedder(config.embedder);
  // The index is Postgres + pgvector at `DATABASE_URL`, in development too.
  // Opened here and nowhere else — everyone upstream only ever sees `Indexer`
  // and `Searcher`.
  const index = await openIndex({
    url: config.databaseUrl,
    model: embedder.model,
    dimensions: embedder.dimensions,
  });
  // The same server holds the records the index points at.
  const { projects, meetings, jobs, propositions } = await openPgStores(config.databaseUrl);
  return assemble({
    config,
    projects,
    meetings,
    jobs,
    propositions,
    // Entities, states and changes are not derived yet; this records nothing rather than guessing.
    memory: new NoopProjectMemory(),
    queries: new InMemoryMemoryQueries(),
    extractor: createExtractor(proxy),
    answerer: createAnswerer(proxy),
    indexer: new PropositionIndexer(embedder, index),
    searcher: new HybridSearcher(new QuestionCache(embedder), index, { minScore: config.minScore ?? scoreFloor(embedder) }),
  });
}
