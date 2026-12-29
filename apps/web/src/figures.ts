/** The arithmetic behind the dashboard. Pure, and tested in test/figures.test.ts. */

import type { MeetingFacts } from "@meetai/core";

export type Voice = { name: string; words: number; /** Of all words, 0 to 1. */ share: number; meetings: number };

/** Everybody who spoke in any of the meetings, whoever said most first. */
export function voices(meetings: MeetingFacts[]): Voice[] {
  const total = new Map<string, { words: number; meetings: number }>();
  for (const { speakers } of meetings) {
    for (const { name, words } of speakers) {
      const before = total.get(name) ?? { words: 0, meetings: 0 };
      total.set(name, { words: before.words + words, meetings: before.meetings + 1 });
    }
  }
  const all = [...total.values()].reduce((sum, { words }) => sum + words, 0);
  return [...total].map(([name, said]) => ({ name, ...said, share: all && said.words / all })).sort((a, b) => b.words - a.words);
}

/**
 * Moves marks that would cover each other apart. They keep their order and
 * stay between 0 and 100. `at` is in ascending order.
 */
export function spread(at: number[], gap: number): number[] {
  const room = Math.min(gap, 100 / at.length);
  const out: number[] = [];
  for (const x of at) out.push(Math.max(x, (out.at(-1) ?? -room) + room));
  for (let i = out.length - 1; i >= 0; i--) out[i] = Math.min(out[i]!, (out[i + 1] ?? 100 + room) - room);
  return out;
}
