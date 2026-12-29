import { describe, expect, test } from "bun:test";
import type { TranscriptLine } from "@meetai/core";
import { excerpt, formatDate, formatMs, hasTimes, modelOf, shortTitles, splitAnswer, summarize } from "../src/text.ts";

describe("splitAnswer", () => {
  test("gives each statement its own citations", () => {
    expect(splitAnswer("It costs 25 Euro. [1][2] It ships on Friday. [3]")).toEqual([
      { text: "It costs 25 Euro.", cites: [1, 2] },
      { text: "It ships on Friday.", cites: [3] },
    ]);
  });

  test("leaves text without citations, and other brackets, as they are", () => {
    expect(splitAnswer("The meetings don't answer that.")).toEqual([{ text: "The meetings don't answer that.", cites: [] }]);
    expect(splitAnswer("They said [sic] so. [1]")).toEqual([{ text: "They said [sic] so.", cites: [1] }]);
  });
});

describe("summarize", () => {
  test("names what people look for first and counts the rest", () => {
    expect(summarize({ decision: 1, commitment: 1, action_item: 2, risk: 3, status: 1 })).toBe("1 decision, 3 action items, 4 more");
  });
  test("a meeting with none of those, or nothing at all", () => {
    expect(summarize({ requirement: 1 })).toBe("1 item");
    expect(summarize({})).toBe("Nothing extracted");
  });
});

describe("excerpt", () => {
  const talk =
    "Um just want to tell you that you have three new requirements. Nobody uses teletext very much anymore. " +
    "They also suggested that we only use the remote control to control the television, not the VCR or anything else. " +
    "I think the worry is that it becomes too complex. So we are just gonna keep it simple. And the other thing was the slogan.";

  test("finds the words a claim rests on, wherever they were said", () => {
    const found = excerpt(talk, "The remote control will only be used for the television, not VCR or DVD devices.", 180);
    expect(found).toBe(
      "… They also suggested that we only use the remote control to control the television, not the VCR or anything else. I think the worry is that it becomes too complex. …",
    );
    expect(excerpt(talk, "There will be a slogan.", 60)).toBe("… And the other thing was the slogan.");
  });
  test("leaves a short quote whole, and never cuts inside a sentence", () => {
    expect(excerpt("Yeah. Friday.", "They ship on Friday.")).toBe("Yeah. Friday.");
    const endless = "and then ".repeat(60).trim();
    expect(excerpt(endless, "Something else.")).toBe(endless);
  });
});

test("titles lose the words they all begin with, but never all of them", () => {
  expect(shortTitles(["Remote control design — kickoff", "Remote control design — detailed design"])).toEqual(["kickoff", "detailed design"]);
  expect(shortTitles(["Budget", "Launch sync"])).toEqual(["Budget", "Launch sync"]);
  expect(shortTitles(["Weekly sync", "Weekly sync two"])).toEqual(["sync", "sync two"]);
  expect(shortTitles(["Weekly sync"])).toEqual(["Weekly sync"]);
  expect(shortTitles([])).toEqual([]);
});

test("dates, durations and model names", () => {
  expect(formatDate("2004-12-13")).toBe("13 Dec 2004");
  expect([formatMs(84.2), formatMs(3210)]).toEqual(["84 ms", "3.2 s"]);
  expect(modelOf("qwen3.5:4b/extraction-v2/2026-09")).toBe("qwen3.5:4b");
  expect(modelOf("vendor/model-x/extraction-v3/2026-12")).toBe("vendor/model-x");
});

test("a transcript pasted without times is recognised", () => {
  const line = (index: number, time: string): TranscriptLine => ({ index, speaker: "Ana", date: "2026-01-05", time, text: "x" });
  expect(hasTimes([line(0, "00:00"), line(1, "00:00")])).toBe(false);
  expect(hasTimes([line(0, "00:00"), line(1, "00:01")])).toBe(true);
  expect(hasTimes([])).toBe(false);
});
