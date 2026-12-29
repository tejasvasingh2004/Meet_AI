/**
 * Gemini embeddings over the REST API — no SDK, no dependencies.
 * Docs: https://ai.google.dev/gemini-api/docs/embeddings
 *
 * This is *an* `Embedder`, not *the* embedder. The kickoff's plan is a
 * self-hosted embedding service (`HttpEmbedder`); this exists because it works
 * today, and the retrieval eval needs something that works today to be worth
 * running. Swapping in the local model later changes one line in the container,
 * because both sides of the boundary only speak `Embedder`.
 *
 * `kind` maps to Gemini's `taskType`, and the mapping is asymmetric on purpose:
 * a document indexed as `RETRIEVAL_DOCUMENT` and a question embedded as
 * `RETRIEVAL_QUERY` score far better against each other than either does under
 * one shared task type. Measured at ~0.83 self-similarity when mixed — that gap
 * is real recall lost.
 */

import type { Embedder } from "@meetai/core";
import { normalize, type Vector } from "../vectors.ts";

const BASE = "https://generativelanguage.googleapis.com/v1beta";

/** The model's native width. Anything narrower is a Matryoshka truncation and needs renormalizing. */
const FULL_DIM = 3072;

/**
 * How long indexing waits for the limit per minute, which is 100 texts on the
 * free tier: until the minute is over, and once more in case somebody else
 * used up the next one. A limit per day lasts longer, and is reported instead.
 */
const PATIENCE_MS = 125_000;

/** Assumed when a refusal does not say how long to wait. */
const MINUTE_MS = 60_000;

const TASK_TYPE = {
  document: "RETRIEVAL_DOCUMENT",
  query: "RETRIEVAL_QUERY",
} as const;

interface BatchEmbedResponse {
  embeddings: Array<{ values: Vector }>;
}

export interface GeminiEmbedderOptions {
  apiKey: string;
  /** 768 was the measured sweet spot: a quarter of 3072's storage, same related/unrelated gap. */
  dimensions?: number;
  model?: string;
  /** Tries on 5xx, and on a 429 that is not waited out. */
  maxAttempts?: number;
  /** Told before indexing waits for the limit per minute, because nothing else happens until then. */
  onWait?: (ms: number) => void;
  /** Another server and another clock, for the tests. */
  baseUrl?: string;
  sleep?: (ms: number) => Promise<unknown>;
}

/**
 * "Please retry in 37.9s" in the message, or `"retryDelay": "37s"` in the
 * details; and a second more, so as not to be back a moment too early.
 */
function statedWaitMs(refusal: string): number {
  const stated = /(?:retry in |"retryDelay":\s*")([\d.]+)s/.exec(refusal);
  return (stated ? Math.ceil(Number(stated[1]) * 1000) : MINUTE_MS) + 1000;
}

export class GeminiEmbedder implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  readonly #apiKey: string;
  readonly #maxAttempts: number;
  readonly #onWait: (ms: number) => void;
  readonly #baseUrl: string;
  readonly #sleep: (ms: number) => Promise<unknown>;

  constructor(options: GeminiEmbedderOptions) {
    if (!options.apiKey) throw new Error("GeminiEmbedder needs an apiKey");
    this.#apiKey = options.apiKey;
    this.model = options.model ?? "gemini-embedding-001";
    this.dimensions = options.dimensions ?? 768;
    this.#maxAttempts = options.maxAttempts ?? 3;
    this.#onWait = options.onWait ?? (() => {});
    this.#baseUrl = options.baseUrl ?? BASE;
    this.#sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  async embed(texts: string[], kind: "document" | "query"): Promise<number[][]> {
    if (texts.length === 0) return [];

    const requests = texts.map((text) => ({
      model: `models/${this.model}`,
      content: { parts: [{ text }] },
      taskType: TASK_TYPE[kind],
      outputDimensionality: this.dimensions,
    }));

    // An index can be finished a minute later. Whoever asked a question is looking at the screen.
    const patienceMs = kind === "document" ? PATIENCE_MS : 0;
    const json = await this.#call<BatchEmbedResponse>(`models/${this.model}:batchEmbedContents`, { requests }, patienceMs);
    const vectors = json.embeddings.map((e) => e.values);
    return this.dimensions === FULL_DIM ? vectors : vectors.map(normalize);
  }

  async #call<T>(path: string, body: unknown, patienceMs: number): Promise<T> {
    let failures = 0;
    for (;;) {
      const res = await fetch(`${this.#baseUrl}/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.#apiKey },
        body: JSON.stringify(body),
      });

      if (res.ok) return (await res.json()) as T;

      const text = await res.text();
      const waitMs = res.status === 429 ? statedWaitMs(text) : Infinity;
      if (waitMs <= patienceMs) {
        patienceMs -= waitMs;
        this.#onWait(waitMs);
        await this.#sleep(waitMs);
        continue;
      }

      failures++;
      // 4xx other than rate limiting is a bad request; retrying just repeats it.
      const mayPass = res.status === 429 || res.status >= 500;
      if (!mayPass || failures >= this.#maxAttempts) {
        throw new Error(`Gemini ${res.status} ${res.statusText}: ${text.slice(0, 600)}`);
      }
      await this.#sleep(2 ** failures * 250);
    }
  }
}
