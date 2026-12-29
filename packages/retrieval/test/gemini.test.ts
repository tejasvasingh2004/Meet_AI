/** GeminiEmbedder against a local server that limits texts per minute the way Google's free tier does. */

import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { GeminiEmbedder } from "../src/embedders/gemini.ts";

/** The clock moves only while the embedder sleeps, so nothing here takes a minute. */
let now = 0;
let slept: number[] = [];
let taskTypes: string[] = [];
let respond: (texts: number) => Response;

const server = Bun.serve({
  port: 0,
  async fetch(req) {
    const { requests } = (await req.json()) as { requests: Array<{ taskType: string }> };
    taskTypes.push(requests[0]!.taskType);
    return respond(requests.length);
  },
});
afterAll(() => void server.stop(true));

const accept = (texts: number) => Response.json({ embeddings: Array.from({ length: texts }, () => ({ values: [3, 4] })) });

/** As the first deployment got it. The time is at the end, and sometimes in the details as well. */
const refuse = (hint: string, details: unknown[] = []) =>
  Response.json(
    {
      error: {
        code: 429,
        message: `You exceeded your current quota, please check your plan and billing details. \n* Quota exceeded for metric: generativelanguage.googleapis.com/embed_content_free_tier_requests, limit: 100, model: gemini-embedding-1.0, description: Embed content requests per minute limit exceeded on Free Tier.${hint}`,
        details,
      },
    },
    { status: 429 },
  );
const retryInfo = (retryDelay: string) => [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay }];

/** 100 texts a minute, and a request that does not fit into what is left is refused whole. */
function freeTier(): (texts: number) => Response {
  let start = now;
  let used = 0;
  return (texts) => {
    if (now - start >= 60_000) [start, used] = [now, 0];
    if (used + texts > 100) return refuse(`\nPlease retry in ${(start + 60_000 - now) / 1000}s.`);
    used += texts;
    return accept(texts);
  };
}

beforeEach(() => {
  now = 0;
  slept = [];
  taskTypes = [];
  respond = accept;
});

const embedder = (onWait?: (ms: number) => void) =>
  new GeminiEmbedder({
    apiKey: "key",
    dimensions: 2,
    baseUrl: `http://127.0.0.1:${server.port}`,
    onWait,
    sleep: async (ms) => {
      slept.push(ms);
      now += ms;
    },
  });

const claims = (count: number) => Array.from({ length: count }, (_, i) => `claim ${i}`);

describe("GeminiEmbedder", () => {
  test("embeds documents and questions as what they are, and normalizes", async () => {
    expect(await embedder().embed(["claim"], "document")).toEqual([[0.6, 0.8]]);
    await embedder().embed(["who owns it?"], "query");
    expect(taskTypes).toEqual(["RETRIEVAL_DOCUMENT", "RETRIEVAL_QUERY"]);
  });

  test("indexing waits for the next minute, as often as it has to", async () => {
    respond = freeTier();
    const announced: number[] = [];
    const gemini = embedder((ms) => announced.push(ms));
    // The sample meetings, on a database that holds none of them yet.
    for (const count of [15, 60, 64, 63]) {
      expect(await gemini.embed(claims(count), "document")).toHaveLength(count);
    }
    expect(slept).toEqual([61_000, 61_000]);
    expect(announced).toEqual(slept);
  });

  test.each([
    ["in the message", refuse("\nPlease retry in 37.916826247s."), 38_917],
    ["in the details, when the message has it in milliseconds", refuse("\nPlease retry in 848.116484ms.", retryInfo("0.848116484s")), 1_849],
    ["nowhere, so a minute", refuse(""), 61_000],
  ])("finds the time to wait %s", async (_, refusal, ms) => {
    respond = () => {
      respond = accept;
      return refusal;
    };
    await embedder().embed(["claim"], "document");
    expect(slept).toEqual([ms]);
  });

  test("a question is not kept waiting for a minute", async () => {
    respond = () => refuse("\nPlease retry in 37.9s.");
    await expect(embedder().embed(["who owns it?"], "query")).rejects.toThrow(/^Gemini 429/);
    expect(slept).toEqual([500, 1000]);
  });

  test("a limit that does not pass is reported", async () => {
    respond = () => refuse("\nPlease retry in 5h32m10.5s.", retryInfo("19930.5s"));
    await expect(embedder().embed(["claim"], "document")).rejects.toThrow(/^Gemini 429/);
    expect(slept).toEqual([500, 1000]);

    slept = [];
    respond = () => refuse("\nPlease retry in 59s.");
    await expect(embedder().embed(["claim"], "document")).rejects.toThrow(/^Gemini 429/);
    expect(slept).toEqual([60_000, 60_000, 500, 1000]);
  });

  test("tries again when the service failed, not when the request was wrong", async () => {
    respond = () => {
      respond = accept;
      return new Response("overloaded", { status: 503 });
    };
    await embedder().embed(["claim"], "query");
    expect(slept).toEqual([500]);

    slept = [];
    respond = () => new Response("API key not valid", { status: 400 });
    await expect(embedder().embed(["claim"], "document")).rejects.toThrow(/^Gemini 400.*API key not valid/);
    expect(slept).toEqual([]);
  });
});
