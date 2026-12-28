/**
 * The grader itself, and the labels it reads: a mistake in either would move a
 * published number without anything failing.
 */

import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseTranscript, type Proposition } from "@meetai/core";
import { loadEvalEnv } from "../src/env.ts";
import { grade, isRelevant, percentile, summarize, type GoldenQuery } from "../src/metrics.ts";
import { recordedPasses } from "../src/sets.ts";

const claim = (id: string, meetingId: string, lineIndexes: number[], text: string): Proposition => ({
  id,
  meetingId,
  windowIndex: 0,
  text,
  type: "decision",
  speaker: null,
  confidence: 1,
  evidence: { meetingId, lineIndexes },
  extractorVersion: "test",
  extractedAt: "2026-01-01T00:00:00.000Z",
});

const price = claim("price", "m1", [10], "The remote sells for 25 Euro.");
const teletext = claim("teletext", "m1", [10, 11], "Teletext is not required.");
const colour = claim("colour", "m2", [10], "The remote is yellow.");
const corpus = [price, teletext, colour];

const ask = (query: Partial<GoldenQuery>): GoldenQuery => ({ query: "?", kind: "test", ...query });
const hits = (...claims: Proposition[]) => claims.map((c) => ({ claim: c, score: 0.5 }));

describe("isRelevant", () => {
  test("a claim is relevant when it cites one of the labelled lines of that meeting", () => {
    const query = ask({ answer: [{ meeting: "m1", lines: [11, 12] }] });
    expect(corpus.filter((c) => isRelevant(c, query))).toEqual([teletext]);
  });

  test("a line that says several things is told apart by what the claim mentions", () => {
    const query = ask({ answer: [{ meeting: "m1", lines: [10, 10], mentions: ["teletext"] }] });
    expect(corpus.filter((c) => isRelevant(c, query))).toEqual([teletext]);
  });

  test("a mention has to begin a word", () => {
    const query = ask({ answer: [{ meeting: "m1", lines: [10, 10], mentions: ["ui", "red"] }] });
    expect(isRelevant(teletext, query)).toBe(false); // "reqUIREd"
    expect(isRelevant({ ...price, text: "The UI Designer sets the price." }, query)).toBe(true);
  });

  test("without lines, the words of the claim decide", () => {
    expect(corpus.filter((c) => isRelevant(c, ask({ expect: ["25 euro"] })))).toEqual([price]);
  });
});

describe("the numbers", () => {
  const found = ask({ answer: [{ meeting: "m1", lines: [10, 10], mentions: ["teletext"] }] });
  const missed = ask({ answer: [{ meeting: "m2", lines: [10, 10] }] });
  const neverExtracted = ask({ answer: [{ meeting: "m2", lines: [99, 99] }] });
  const outside = ask({});

  test("shares are over the questions with a claim to find, and the rest is counted", () => {
    const summary = summarize([
      grade(found, hits(price, teletext), corpus),
      grade(missed, hits(price), corpus),
      grade(neverExtracted, hits(price), corpus),
      grade(outside, [], corpus),
    ]);
    expect(summary).toEqual({
      total: 4,
      inDomain: 3,
      answerable: 2,
      outOfDomain: 1,
      hitAt1: 0,
      hitAt3: 0.5,
      recallAtK: 0.5,
      mrr: 0.25,
      outOfDomainRejected: 1,
    });
  });

  test("a question nothing answers passes only when nothing is returned", () => {
    expect(grade(outside, [], corpus).passed).toBe(true);
    expect(grade(outside, hits(price), corpus).passed).toBe(false);
  });

  test("percentiles are samples, not interpolations", () => {
    const samples = [5, 1, 4, 2, 3];
    expect([percentile(samples, 0.5), percentile(samples, 0.95), percentile([], 0.5)]).toEqual([3, 5, 0]);
  });
});

test("a run is held only against a result that was measured the same way", () => {
  const recorded = (vars: Record<string, string | undefined>, model = "qwen3-embedding:0.6b/768") => recordedPasses(loadEvalEnv(vars), model);
  expect(recorded({})).toBeGreaterThan(0);
  expect(recorded({ EVAL_MODE: "hybrid" })).toBe(recorded({}));
  for (const other of [{ EVAL_MODE: "vector" }, { EVAL_TOP_K: "8" }, { EVAL_KIND: "fact" }, { EVAL_MIN_SCORE: "0.3" }]) {
    expect(recorded(other)).toBeUndefined();
  }
  expect(recorded({}, "another-model/768")).toBeUndefined();
});

test.each(["demo-questions.json", "generated-questions.json"])("every label in %s names lines that are in the transcript", (file) => {
  const root = join(import.meta.dir, "..", "..", "..");
  const golden = JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", file), "utf8")) as GoldenQuery[];
  const length = new Map<string, number>();
  for (const { query, answer = [] } of golden) {
    for (const { meeting, lines: [first, last] } of answer) {
      if (!length.has(meeting)) {
        const text = readFileSync(join(root, "apps", "api", "demo", "meetings", `${meeting}.txt`), "utf8");
        length.set(meeting, parseTranscript(text).lines.length);
      }
      expect(first, query).toBeLessThanOrEqual(last);
      expect(last, query).toBeLessThan(length.get(meeting)!);
    }
  }
  expect(length.size).toBe(4);
});
