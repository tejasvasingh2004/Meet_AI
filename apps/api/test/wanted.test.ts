import { describe, expect, test } from "bun:test";
import type { Meeting } from "@meetai/core";
import { whatIsWanted } from "../src/wanted.ts";

const meeting = (id: string, title: string): Meeting => ({
  id,
  title,
  projectId: "p",
  heldAt: "2026-09-07",
  participants: [],
  lineCount: 0,
  createdAt: "2026-09-07T10:00:00Z",
});
const MEETINGS = [meeting("a", "Remote control design — kickoff"), meeting("b", "Remote control design — detailed design"), meeting("c", "Launch sync (example)")];

/** `decision` · `facts` · `decision in b` · null for an ordinary question. */
function wanted(question: string): string | null {
  const found = whatIsWanted(question, MEETINGS);
  if (!found) return null;
  const what = [...found.types, ...(found.facts ? ["facts"] : [])].join(" ");
  return found.meetings.length === MEETINGS.length ? what : `${what} in ${found.meetings.map((m) => m.id).join(" ")}`;
}

const TODO = "action_item commitment ownership";

describe("questions that ask for all of something", () => {
  test.each([
    ["what are the total members in the meeting", "facts"],
    ["Who's in the call?", "facts"],
    ["Who spoke the most?", "facts"],
    ["How long was the meeting?", "facts"],
    ["What did they decide?", "decision"],
    ["action items", TODO],
    ["What do we still have to do?", TODO],
    ["Any follow-ups?", TODO],
    ["Who does what?", "ownership action_item commitment"],
    ["Are there any blockers?", "blocker risk"],
    ["What is not decided yet?", "open_question"],
    ["Who decided?", "decision facts"],
  ])("%s", (question, expected) => {
    expect(wanted(question)).toBe(expected);
  });

  test("can name the meeting they are about", () => {
    expect(wanted("Who was in the kickoff?")).toBe("facts in a");
    expect(wanted("What was decided in the detailed design meeting?")).toBe("decision in b");
    expect(wanted("What was decided in the retrospective?")).toBeNull();
  });
});

describe("ordinary questions", () => {
  test.each([
    "What did they decide about teletext?",
    "Why did they decide to leave out teletext?",
    "What does Arjun have to do?",
    "How many people work at the company?",
    "What did people talk about?",
    // A word from a title is not a meeting unless the question says "in" or "from" it.
    "When is the launch?",
    "Why?",
  ])("%s", (question) => {
    expect(wanted(question)).toBeNull();
  });
});
