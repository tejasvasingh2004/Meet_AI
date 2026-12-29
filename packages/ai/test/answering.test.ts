/**
 * The answerer against a scripted model: what is under test is everything the
 * model is not trusted with — that a citation is real, that a figure came from
 * the evidence, and that "nothing survived" becomes `unknown`.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import type { AnswerBasis, EvidenceBundle, TranscriptLine } from "@meetai/core";
import type { ChatMessage } from "@meetai/proxy/types";
import { createAnswerer, formatEvidence } from "../src/answering.ts";
import { figuresIn, spokenFiguresIn } from "../src/figures.ts";

const line = (index: number, speaker: string, text: string): TranscriptLine => ({ index, speaker, date: "2026-01-05", time: "10:04", text });

function bundle(id: string, text: string, lines: TranscriptLine[]): EvidenceBundle {
  return {
    proposition: {
      id,
      text,
      type: "constraint",
      speaker: "Ana",
      confidence: 0.9,
      meetingId: "m1",
      windowIndex: 0,
      evidence: { meetingId: "m1", lineIndexes: lines.map((l) => l.index) },
      extractorVersion: "test",
      extractedAt: "2026-01-05T10:00:00.000Z",
    },
    meeting: { id: "m1", title: "Kickoff", heldAt: "2026-01-05" },
    lines,
  };
}

const PRICE = bundle("m1.w0.p0", "The selling price is 25 Euro.", [line(7, "Ana", "so we sell it for twenty five Euro")]);
const COST = bundle("m1.w0.p1", "Production cost is at most 12.50 Euro.", [line(9, "Ana", "not more than twelve fifty")]);
const EVIDENCE = [PRICE, COST];

type Draft = { basis?: AnswerBasis; sentences: Array<{ text?: string; sources?: number[]; basis?: AnswerBasis }> };
let asked: ChatMessage[][];
beforeEach(() => void (asked = []));

function answererSaying(draft: Draft) {
  return createAnswerer({
    extract: async (messages: ChatMessage[]) => {
      asked.push(messages);
      return { value: draft, completion: { model: "model-a" } };
    },
  } as unknown as Parameters<typeof createAnswerer>[0]);
}
const fact = (...sentences: Draft["sentences"]): Draft => ({ basis: "fact", sentences });

describe("createAnswerer", () => {
  test("numbers citations by first use and points them at transcript lines", async () => {
    const answer = await answererSaying(
      fact({ text: "It may cost 12.50 Euro to make.", sources: [2] }, { text: "It sells for 25 Euro, twice the cost.", sources: [1, 2] }),
    ).answer("What does it cost?", EVIDENCE);
    expect(answer).toEqual({
      text: "It may cost 12.50 Euro to make. [1] It sells for 25 Euro, twice the cost. [2][1]",
      basis: "fact",
      citations: [
        { meetingId: "m1", lineIndexes: [9], propositionId: "m1.w0.p1" },
        { meetingId: "m1", lineIndexes: [7], propositionId: "m1.w0.p0" },
      ],
      model: "model-a",
    });
  });

  test("drops a sentence that cites nothing, or evidence it was not given", async () => {
    const answer = await answererSaying(
      fact({ text: "It sells for 25 Euro.", sources: [1] }, { text: "It will be a hit.", sources: [] }, { text: "It is made in Pune.", sources: [3, 0, -1] }),
    ).answer("Price?", EVIDENCE);
    expect(answer.text).toBe("It sells for 25 Euro. [1]");
    expect(answer.citations).toHaveLength(1);
  });

  test("drops a sentence whose figure is not in the evidence it cites", async () => {
    const wrong = await answererSaying(fact({ text: "It sells for 35 Euro.", sources: [1] })).answer("Price?", EVIDENCE);
    expect(wrong).toEqual({ text: "The meetings don't answer that.", basis: "unknown", citations: [], model: "model-a" });
    // 12.50 is real, but it is the other claim's figure: the citation shown would not support it.
    const misplaced = await answererSaying(fact({ text: "It sells for 12.50 Euro.", sources: [1] })).answer("Price?", EVIDENCE);
    expect(misplaced.basis).toBe("unknown");
  });

  test("accepts figures from the question, the meeting's date and another way of writing the same number", async () => {
    for (const text of ["Yes, all 4 regions pay 25 Euro.", "On 5 January 2026 the price was set at 25.0 Euro."]) {
      expect((await answererSaying(fact({ text, sources: [1] })).answer("Do the 4 regions pay the same?", EVIDENCE)).basis).toBe("fact");
    }
  });

  test("accepts a figure that was said in words", async () => {
    const spoken = [bundle("m1.w0.p0", "The selling price is twenty-five Euros.", [line(7, "Ana", "so we sell it for twenty five Euro, make fifty million")])];
    const answerTo = async (text: string) => (await answererSaying(fact({ text, sources: [1] })).answer("Price?", spoken)).basis;
    expect(await answerTo("It sells for 25 Euro, to make 50 million.")).toBe("fact");
    expect(await answerTo("It sells for 35 Euro.")).toBe("unknown");
  });

  test("replaces markers the model typed itself", async () => {
    const answer = await answererSaying(fact({ text: "It costs 12.50 Euro [2] to make [1, 2].", sources: [2] })).answer("Cost?", EVIDENCE);
    expect(answer.text).toBe("It costs 12.50 Euro to make. [1]");
    const announced = await answererSaying(
      fact({ text: "It costs 12.50 Euro. sources [2]", sources: [2] }, { text: "It has other sources.", sources: [2] }),
    ).answer("Cost?", EVIDENCE);
    expect(announced.text).toBe("It costs 12.50 Euro. [1] It has other sources. [1]");
  });

  test("an unknown answer carries no citations, whatever else the draft says", async () => {
    const answer = await answererSaying({ basis: "unknown", sentences: [{ text: "It sells for 25 Euro.", sources: [1] }] }).answer("Colour?", EVIDENCE);
    expect(answer).toMatchObject({ basis: "unknown", citations: [] });
  });

  test("finds the basis inside a sentence, and takes the careful one when there is none", async () => {
    const price = { text: "It sells for 25 Euro.", sources: [1] };
    const basisOf = async (draft: Draft) => (await answererSaying(draft).answer("Price?", EVIDENCE)).basis;
    expect(await basisOf({ sentences: [{ ...price, basis: "estimate" }] })).toBe("estimate");
    expect(await basisOf({ sentences: [price, { basis: "estimate" }] })).toBe("estimate");
    expect(await basisOf({ sentences: [price] })).toBe("inference");
    expect(await basisOf({ sentences: [] })).toBe("unknown");
  });

  test("does not ask the model when there is no evidence", async () => {
    const answer = await answererSaying(fact({ text: "Sure!", sources: [1] })).answer("Anything?", []);
    expect(answer).toMatchObject({ basis: "unknown", citations: [], model: null });
    expect(asked).toEqual([]);
  });

  test("shows the model numbered claims with who said what and when", async () => {
    await answererSaying(fact()).answer("Price?", EVIDENCE);
    const user = asked[0]!.at(-1)!.content as string;
    expect(user).toStartWith('[1] constraint, from "Kickoff" on 2026-01-05: The selling price is 25 Euro.\n    Ana at 10:04: "so we sell it');
    expect(user).toEndWith("Question: Price?");
    expect(formatEvidence([bundle("x", "Long.", [line(1, "Ana", "a".repeat(5000))])]).length).toBeLessThan(600);
  });
});

test("figuresIn reads digits as numbers", () => {
  expect(figuresIn("from 40,000 to 1,250,000.50, version 2, two tries")).toEqual(new Set([40000, 1250000.5, 2]));
  expect(figuresIn("in 2004, 13 people")).toEqual(new Set([2004, 13]));
});

test.each([
  ["twenty five Euro", [25]],
  ["Twenty-five, not thirty", [25, 30]],
  ["fifteen to thirty five", [15, 35]],
  ["not more than twelve fifty", [12, 50, 12.5]],
  ["we're at sixteen point eight", [16, 8, 16.8, 0.8]],
  ["point five Euro to play with", [5, 0.5]],
  ["fifty million", [50, 50_000_000]],
  ["one hundred and fifty", [1, 100, 150, 50]],
  ["someone won often", []],
])("spokenFiguresIn(%p)", (text, figures) => {
  expect([...spokenFiguresIn(text)].sort()).toEqual([...figures].sort());
});
