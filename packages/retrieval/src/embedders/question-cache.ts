/**
 * Remembers the vectors of recent questions, in front of any other embedder.
 *
 * Partly to save the call: most visitors click one of the same few examples.
 * But mainly so that a question gets the same answer twice. A local model that
 * still has the text in its prompt cache computes slightly different numbers
 * the second time (a cosine of 0.9997 between the two), which is enough to swap
 * claims that rank close together, and with them what the answer rests on.
 */

import type { Embedder } from "@meetai/core";
import type { Vector } from "../vectors.ts";

/** 768 numbers are 6 kB, so this is at most 3 MB. */
const REMEMBERED = 500;

export class QuestionCache implements Embedder {
  readonly model: string;
  readonly dimensions: number;
  readonly #embedder: Embedder;
  readonly #limit: number;
  /** Least recently asked first. Promises, so that two people asking at once share one call. */
  readonly #vectors = new Map<string, Promise<Vector>>();

  constructor(embedder: Embedder, limit = REMEMBERED) {
    this.model = embedder.model;
    this.dimensions = embedder.dimensions;
    this.#embedder = embedder;
    this.#limit = limit;
  }

  async embed(texts: string[], kind: "document" | "query"): Promise<Vector[]> {
    return kind === "query" ? Promise.all(texts.map((text) => this.#question(text))) : this.#embedder.embed(texts, kind);
  }

  #question(text: string): Promise<Vector> {
    const vector = this.#vectors.get(text) ?? this.#ask(text);
    this.#vectors.delete(text);
    this.#vectors.set(text, vector);
    if (this.#vectors.size > this.#limit) this.#vectors.delete(this.#vectors.keys().next().value!);
    return vector;
  }

  async #ask(text: string): Promise<Vector> {
    try {
      const [vector] = await this.#embedder.embed([text], "query");
      if (!vector) throw new Error(`${this.model} returned no vector for a question`);
      return vector;
    } catch (error) {
      this.#vectors.delete(text);
      throw error;
    }
  }
}
