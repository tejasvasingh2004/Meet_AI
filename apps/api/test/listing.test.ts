import { describe, expect, test } from "bun:test";
import type { EvidenceBundle, PropositionType } from "@meetai/core";
import { listing } from "../src/listing.ts";
import type { Kind } from "../src/wanted.ts";

const DECISIONS: Kind = { types: ["decision"], one: "decision", many: "decisions" };
const RISKS: Kind = { types: ["risk"], one: "risk", many: "risks" };

let said = 0;
function claim(meeting: string, type: PropositionType, text: string, confidence = 0.8): EvidenceBundle {
  const id = `${meeting}.${said++}`;
  return {
    proposition: {
      id,
      text,
      type,
      speaker: null,
      confidence,
      meetingId: meeting,
      windowIndex: 0,
      evidence: { meetingId: meeting, lineIndexes: [said] },
      extractorVersion: "test",
      extractedAt: "2026-09-07T10:00:00Z",
    },
    meeting: { id: meeting, title: meeting, heldAt: "2026-09-07" },
    lines: [],
  };
}

describe("listing", () => {
  test("says how many there are and cites every one it names", () => {
    const [teletext, price, risk] = [claim("a", "decision", "Teletext is left out"), claim("a", "decision", "It costs 25 Euro."), claim("a", "risk", "It is late.")];
    const { answer, evidence } = listing([DECISIONS], [teletext, risk, price])!;
    expect(answer.text).toBe("2 decisions were recorded:\nTeletext is left out. [1] It costs 25 Euro. [2]");
    expect(answer).toMatchObject({ basis: "fact", model: null });
    expect(answer.citations.map((c) => c.propositionId)).toEqual([teletext.proposition.id, price.proposition.id]);
    expect(evidence).toEqual([teletext, price]);
  });

  test("names the surest of each meeting when there are many, in the order they were said", () => {
    const long = Array.from({ length: 20 }, (_, i) => claim("long", "decision", `Long ${i}.`, i === 19 ? 0.9 : 0.8));
    const short = [claim("short", "decision", "Short, unsure.", 0.5)];
    const { answer, evidence } = listing([DECISIONS], [...long, ...short])!;
    expect(answer.text).toStartWith("21 decisions were recorded. These are 8 of them:\nLong 0. [1]");
    expect(evidence.map((e) => e.proposition.text)).toEqual([...[0, 1, 2, 3, 4, 5, 19].map((i) => `Long ${i}.`), "Short, unsure."]);
  });

  test("goes through several kinds one after the other, and says when there is none of one", () => {
    const { answer } = listing([RISKS, DECISIONS], [claim("a", "decision", "We ship [2] on Friday.")])!;
    expect(answer.text).toBe("No risks were recorded. 1 decision was recorded:\nWe ship (2) on Friday. [1]");
  });

  test("is nothing when there is nothing to list", () => {
    expect(listing([RISKS], [claim("a", "decision", "We ship on Friday.")])).toBeNull();
    expect(listing([], [claim("a", "decision", "We ship on Friday.")])).toBeNull();
  });
});
