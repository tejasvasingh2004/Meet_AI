/** HttpEmbedder against a real local HTTP server that records what it was sent. */

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { HttpEmbedder } from "../src/embedder.ts";
import { norm } from "../src/vectors.ts";

let requests: Array<{ model: string; input: string[] }> = [];
let respond: (input: string[]) => Response;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    if (new URL(req.url).pathname !== "/v1/embeddings") return new Response("wrong path", { status: 404 });
    const body = (await req.json()) as { model: string; input: string[] };
    requests.push(body);
    return respond(body.input);
  },
});
afterAll(() => void server.stop(true));

const vectors = (input: string[]) => input.map((_, index) => ({ index, embedding: [3 + index, 4, 12, 99] }));
beforeEach(() => {
  requests = [];
  respond = (input) => Response.json({ data: vectors(input) });
});

const embedder = (over: Partial<{ model: string; dimensions: number; baseUrl: string }> = {}) =>
  new HttpEmbedder({ baseUrl: `http://127.0.0.1:${server.port}/`, model: "qwen3-embedding:0.6b", dimensions: 2, ...over });

describe("HttpEmbedder", () => {
  test("truncates to the asked width and renormalizes", async () => {
    const [v] = await embedder().embed(["claim"], "document");
    expect(v).toEqual([0.6, 0.8]);
    expect(norm(v!)).toBeCloseTo(1, 10);
  });

  test("words documents and queries differently, per model family", async () => {
    await embedder().embed(["who owns it?"], "document");
    await embedder().embed(["who owns it?"], "query");
    await embedder({ model: "nomic-embed-text" }).embed(["who owns it?"], "query");
    expect(requests.map((r) => r.input[0])).toEqual([
      "who owns it?",
      expect.stringMatching(/^Instruct: .+\nQuery:who owns it\?$/s) as unknown as string,
      "search_query: who owns it?",
    ]);
  });

  test("puts vectors back in request order", async () => {
    respond = (input) => Response.json({ data: vectors(input).reverse() });
    const [first, second] = await embedder().embed(["a", "b"], "document");
    expect(first![0]).toBeCloseTo(0.6, 10);
    expect(second![0]).toBeCloseTo(4 / Math.hypot(4, 4), 10);
  });

  test("asks nothing for no texts", async () => {
    expect(await embedder().embed([], "query")).toEqual([]);
    expect(requests).toEqual([]);
  });

  test("refuses what would silently cost recall or misalign claims", async () => {
    expect(() => embedder({ model: "mystery-embed" })).toThrow(/no task prompts known/);
    await expect(embedder({ dimensions: 8 }).embed(["a"], "document")).rejects.toThrow(/4-dimensional vectors; 8/);
    respond = () => Response.json({ data: [] });
    await expect(embedder().embed(["a"], "document")).rejects.toThrow(/0 vectors for 1 texts/);
    respond = () => new Response("model not found", { status: 404 });
    await expect(embedder().embed(["a"], "document")).rejects.toThrow(/404: model not found/);
    await expect(embedder({ baseUrl: "http://127.0.0.1:1" }).embed(["a"], "document")).rejects.toThrow(/cannot reach the embedding service/);
  });
});
