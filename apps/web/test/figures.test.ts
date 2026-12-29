import { describe, expect, test } from "bun:test";
import { spread, voices } from "../src/figures.ts";

test("everybody who spoke, over all meetings", () => {
  const meetings = [
    { meetingId: "a", times: null, speakers: [{ name: "Ana", words: 60 }, { name: "Ben", words: 20 }] },
    { meetingId: "b", times: null, speakers: [{ name: "Ben", words: 120 }] },
  ];
  expect(voices(meetings)).toEqual([
    { name: "Ben", words: 140, share: 0.7, meetings: 2 },
    { name: "Ana", words: 60, share: 0.3, meetings: 1 },
  ]);
  expect(voices([{ meetingId: "a", times: null, speakers: [{ name: "Ana", words: 0 }] }])[0]!.share).toBe(0);
  expect(voices([])).toEqual([]);
});

describe("spread", () => {
  test("leaves marks alone that have room", () => {
    expect(spread([10, 50, 90], 6)).toEqual([10, 50, 90]);
    expect(spread([], 6)).toEqual([]);
  });
  test("moves the later one of two in the same place", () => {
    expect(spread([20, 20, 21], 6)).toEqual([20, 26, 32]);
  });
  test("keeps the last ones inside", () => {
    expect(spread([97, 99, 100], 6)).toEqual([88, 94, 100]);
  });
  test("makes do with less room when there are many", () => {
    const at = spread(Array.from({ length: 40 }, () => 100), 6);
    expect(at[0]!).toBeGreaterThanOrEqual(0);
    expect(at.at(-1)).toBe(100);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
  });
});
