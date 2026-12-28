import { describe, expect, test } from "bun:test";
import type { TranscriptLine } from "@meetai/core";
import { contentTerms, linkEvidence } from "../src/evidence.ts";

const lines = (offset: number, ...turns: Array<[speaker: string, text: string]>): TranscriptLine[] =>
  turns.map(([speaker, text], i) => ({ index: offset + i, speaker, text, date: "2026-01-05", time: "10:00" }));

describe("linkEvidence", () => {
  const window = lines(
    40,
    ["Ana", "Right, so um the budget is fine."],
    ["Ben", "I'll send the battery supplier the drawings by Friday."],
    ["Ana", "Yeah."],
    ["Ana", "We want to sell it for twenty five Euro and keep the cost at twelve fifty."],
  );

  test("returns transcript indexes, not window positions", () => {
    expect(linkEvidence({ text: "Ben will send the drawings to the battery supplier by Friday.", speaker: "Ben" }, window)).toEqual([41]);
  });

  test("matches spoken numbers to digits", () => {
    expect(linkEvidence({ text: "The target price is 25 Euro.", speaker: null }, window)).toEqual([43]);
    expect(contentTerms("twelve fifty").has("12.50")).toBe(true);
  });

  test("prefers the claim's speaker between equally good lines", () => {
    // Four equal lines, room for three: without the preference the last one loses on position.
    const tie = lines(0, ["Ana", "Rubber casing."], ["Ana", "Rubber casing."], ["Ana", "Rubber casing."], ["Ben", "Rubber casing."]);
    expect(linkEvidence({ text: "The casing is rubber.", speaker: "Ana" }, tie)).toEqual([0, 1, 2]);
    expect(linkEvidence({ text: "The casing is rubber.", speaker: "Ben" }, tie)).toEqual([0, 1, 3]);
  });

  test("cites several lines when the support is spread, in transcript order", () => {
    const spread = lines(0, ["Ana", "Rubber casing, definitely."], ["Ben", "Mm-hmm."], ["Ana", "And the casing is spongy rubber."]);
    expect(linkEvidence({ text: "The casing will be rubber.", speaker: "Ana" }, spread)).toEqual([0, 2]);
  });

  test("cites the whole window when nothing matches, rather than a wrong line", () => {
    expect(linkEvidence({ text: "Shipping starts in Norway.", speaker: null }, window)).toEqual([40, 41, 42, 43]);
  });
});
