/**
 * Pasted transcripts, in the shapes the common tools export them. What counts
 * is what `parseTranscript` makes of the result, so that is what is compared:
 * `[time, speaker, text]` per line.
 */

import { describe, expect, test } from "bun:test";
import { parseTranscript } from "@meetai/core";
import { toTranscript } from "../src/formats.ts";

const DAY = "2026-09-07";

function read(text: string): [string, string, string][] {
  const { lines, rejected } = parseTranscript(toTranscript(text, DAY));
  expect(rejected).toEqual([]);
  expect(lines.every((line) => line.date === DAY)).toBe(true);
  return lines.map((line) => [line.time, line.speaker, line.text]);
}

describe("toTranscript", () => {
  test("leaves the grammar alone, mistakes included", () => {
    const text = "Ana [10:00 2026-01-05]: Hello.\nBen 10:01: Hi.";
    expect(toTranscript(text, DAY)).toBe(text);
  });

  test("leaves text without speakers alone, so that the upload can be refused", () => {
    const text = "We met on Monday and talked about the budget.";
    expect(toTranscript(text, DAY)).toBe(text);
  });

  test("reads Zoom's WebVTT, joining the cues of one sentence", () => {
    expect(
      read(`\uFEFFWEBVTT\r
\r
1\r
00:00:03.240 --> 00:00:05.000\r
Ana Lee: Let's launch on\r
\r
2\r
00:00:05.000 --> 00:00:07.100\r
Ana Lee: the 21st.\r
\r
3\r
01:02:07.100 --> 01:02:09.000\r
Ben: Agreed.\r
`),
    ).toEqual([
      ["00:00", "Ana Lee", "Let's launch on the 21st."],
      ["01:02", "Ben", "Agreed."],
    ]);
  });

  test("reads Teams' WebVTT, where the speaker is a tag", () => {
    expect(
      read(`WEBVTT

00:00:03.369 --> 00:00:05.119
<v Lee, Ana>Who owns the login page?</v>

00:12:06.000 --> 00:12:07.000
<v Ben (Guest)>I do.</v>`),
    ).toEqual([
      ["00:00", "Lee, Ana", "Who owns the login page?"],
      ["00:12", "Ben (Guest)", "I do."],
    ]);
  });

  test("reads subtitles without names as one unnamed speaker", () => {
    expect(read("1\n00:00:01,000 --> 00:00:02,000\nFirst point.\n\n2\n00:01:03,000 --> 00:01:04,000\nSecond point.")).toEqual([
      ["00:00", "Speaker", "First point."],
      ["00:01", "Speaker", "Second point."],
    ]);
  });

  test("reads names on lines of their own, with times counted from the start", () => {
    expect(
      read(`Ana Lee  0:12
We are 20 percent over budget.
That has to change.

Ben  75:40
I'll cut the travel.`),
    ).toEqual([
      ["00:00", "Ana Lee", "We are 20 percent over budget. That has to change."],
      ["01:15", "Ben", "I'll cut the travel."],
    ]);
  });

  test("reads Google Meet, where a time stands over several turns", () => {
    expect(
      read(`Weekly sync - Transcript
Attendees
Ana Lee, Ben Ray

00:00:00

Ana Lee: Can we ship on Friday?
Ben Ray: Only if QA signs off.

00:05:00

Ana Lee: Then I'll ask them.`),
    ).toEqual([
      ["00:00", "Ana Lee", "Can we ship on Friday?"],
      ["00:00", "Ben Ray", "Only if QA signs off."],
      ["00:05", "Ana Lee", "Then I'll ask them."],
    ]);
  });

  test.each([
    ["[00:12:34] Ana: Hello.", "00:12"],
    ["(1:02:03) Ana: Hello.", "01:02"],
    ["14:05 - Ana: Hello.", "14:05"],
    ["Ana [14:05]: Hello.", "14:05"],
    ["2:05 PM Ana: Hello.", "14:05"],
    ["12:05 am Ana: Hello.", "00:05"],
    ["3:07 Ana: Hello.", "00:03"],
  ])("reads the time in %s", (row, time) => {
    expect(read(row)).toEqual([[time, "Ana", "Hello."]]);
  });

  test("is quick with text made to be slow", () => {
    const n = 100_000;
    const started = performance.now();
    for (const text of [`12:00${" ".repeat(n)}x`, `00:00:01.000 --> 00:00:02.000\n${"<".repeat(n)}`, `Ana 0:01\nBen 0:02\n${"x\n".repeat(n / 2)}`]) {
      toTranscript(text, DAY);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });

  test("reads plain dialogue, joining lines that were wrapped", () => {
    expect(read("Ana: The price is\n25 Euro.\n\nBen: Why? Because of https://example.com: it says so.")).toEqual([
      ["00:00", "Ana", "The price is 25 Euro."],
      ["00:00", "Ben", "Why? Because of https://example.com: it says so."],
    ]);
  });
});
