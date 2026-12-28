/**
 * Text → vectors, over HTTP to a self-hosted embedding service. The service is
 * a separate process, so this is a thin client, not a model host: it speaks the
 * OpenAI-compatible `POST /v1/embeddings`, which Ollama, vLLM, llama.cpp and
 * TEI all serve.
 *
 * `kind` is not decorative. These models are trained with the task written into
 * the text, and each has its own wording; embedding a question as if it were a
 * document costs real recall (see README, "Prior findings"). `TASK_PROMPTS`
 * holds the published wording per model family. An unknown model is refused
 * rather than embedded without one, because the loss would be silent.
 */

import type { Embedder } from "@meetai/core";
import { normalize, type Vector } from "./vectors.ts";

type TaskPrompts = Record<"document" | "query", (text: string) => string>;

/** Keyed by model name without its tag. Wording is each model card's own. */
const TASK_PROMPTS: Record<string, TaskPrompts> = {
  "qwen3-embedding": {
    document: (text) => text,
    query: (text) => `Instruct: Given a question about a project's meetings, retrieve the recorded claims that answer it\nQuery:${text}`,
  },
  "nomic-embed-text": {
    document: (text) => `search_document: ${text}`,
    query: (text) => `search_query: ${text}`,
  },
  embeddinggemma: {
    document: (text) => `title: none | text: ${text}`,
    query: (text) => `task: search result | query: ${text}`,
  },
};

export interface HttpEmbedderOptions {
  /** The service's root, without `/v1`: `http://127.0.0.1:11434` for Ollama. */
  baseUrl: string;
  model: string;
  /** May be narrower than the model's own width: these models are Matryoshka-trained, so a prefix of the vector is a vector. */
  dimensions: number;
  /** The first call may have to load the model. */
  timeoutMs?: number;
}

interface EmbeddingsResponse {
  data?: Array<{ index: number; embedding: Vector }>;
}

export class HttpEmbedder implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  readonly #url: string;
  readonly #prompts: TaskPrompts;
  readonly #timeoutMs: number;

  constructor(options: HttpEmbedderOptions) {
    const family = options.model.split(":")[0]!.split("/").at(-1)!;
    const prompts = TASK_PROMPTS[family];
    if (!prompts) {
      throw new Error(`no task prompts known for embedding model "${options.model}"; add them to TASK_PROMPTS (known: ${Object.keys(TASK_PROMPTS).join(", ")})`);
    }
    this.model = options.model;
    this.dimensions = options.dimensions;
    this.#url = `${options.baseUrl.replace(/\/+$/, "")}/v1/embeddings`;
    this.#prompts = prompts;
    this.#timeoutMs = options.timeoutMs ?? 60_000;
  }

  async embed(texts: string[], kind: "document" | "query"): Promise<number[][]> {
    if (texts.length === 0) return [];

    let res: Response;
    try {
      res = await fetch(this.#url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ model: this.model, input: texts.map(this.#prompts[kind]) }),
        signal: AbortSignal.timeout(this.#timeoutMs),
      });
    } catch (error) {
      throw new Error(`cannot reach the embedding service at ${this.#url}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (!res.ok) throw new Error(`embedding service responded ${res.status}: ${(await res.text()).slice(0, 300)}`);

    const { data = [] } = (await res.json()) as EmbeddingsResponse;
    if (data.length !== texts.length) throw new Error(`embedding service returned ${data.length} vectors for ${texts.length} texts`);
    // The API orders results by `index`, not by position in the array.
    return [...data].sort((a, b) => a.index - b.index).map(({ embedding }) => {
      if (embedding.length < this.dimensions) {
        throw new Error(`${this.model} returns ${embedding.length}-dimensional vectors; ${this.dimensions} were asked for`);
      }
      return normalize(embedding.slice(0, this.dimensions));
    });
  }
}
