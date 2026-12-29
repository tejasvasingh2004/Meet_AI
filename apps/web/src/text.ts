/** Turning records into words. Pure, and tested in test/text.test.ts. */

import type { MeetingSummary, PropositionType, TranscriptLine } from "@meetai/core";

export type Tone = "decision" | "action" | "blocker" | "other";
export type Group = { title: string; one: string; many: string; tone: Tone };

const group = (title: string, one: string, many: string, tone: Tone = "other"): Group => ({ title, one, many, tone });

/** In the order they are shown: what people look for after a meeting comes first. */
export const GROUPS = {
  decisions: group("Decisions", "decision", "decisions", "decision"),
  actions: group("Action items", "action item", "action items", "action"),
  blockers: group("Blockers", "blocker", "blockers", "blocker"),
  questions: group("Open questions", "open question", "open questions"),
  risks: group("Risks", "risk", "risks", "blocker"),
  deadlines: group("Deadlines", "deadline", "deadlines"),
  requirements: group("Requirements and limits", "requirement", "requirements"),
  owners: group("Who owns what", "owner", "owners"),
  dependencies: group("Dependencies", "dependency", "dependencies"),
  reasons: group("Reasons", "reason", "reasons"),
  status: group("Status", "status update", "status updates"),
} satisfies Record<string, Group>;
export type GroupName = keyof typeof GROUPS;
export const GROUP_NAMES = Object.keys(GROUPS) as GroupName[];

/** The ones with a tab of their own, and a place on the timeline. The others hold what a meeting was about, not what came out of it. */
export const MAIN_GROUPS: GroupName[] = ["decisions", "actions", "blockers", "questions", "risks", "deadlines"];

/** Every kind of claim belongs to one group; the type makes a missing one an error. */
export const GROUP_OF: Record<PropositionType, GroupName> = {
  decision: "decisions",
  action_item: "actions",
  commitment: "actions",
  blocker: "blockers",
  open_question: "questions",
  risk: "risks",
  deadline: "deadlines",
  requirement: "requirements",
  constraint: "requirements",
  ownership: "owners",
  dependency: "dependencies",
  rationale: "reasons",
  status: "status",
};

export const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Titles without the words that all of them begin with: "Weekly sync, budget" and "Weekly sync, launch" are "budget" and "launch". */
export function shortTitles(titles: string[]): string[] {
  const [first, ...others] = titles.map((title) => title.split(" "));
  if (!first || others.length === 0) return titles;
  let same = 0;
  while (same < first.length - 1 && others.every((words) => same < words.length - 1 && words[same] === first[same])) same++;
  return titles.map((title) => title.split(" ").slice(same).join(" "));
}

/** "3 decisions, 2 action items, 4 more". */
export function summarize(counts: MeetingSummary["claimCounts"]): string {
  const perGroup = new Map<GroupName, number>();
  for (const [type, n] of Object.entries(counts) as Array<[PropositionType, number]>) {
    perGroup.set(GROUP_OF[type], (perGroup.get(GROUP_OF[type]) ?? 0) + n);
  }
  const headline: GroupName[] = ["decisions", "actions", "blockers"];
  const parts = headline.flatMap((name) => (perGroup.has(name) ? [count(perGroup.get(name)!, GROUPS[name].one, GROUPS[name].many)] : []));
  const rest = [...perGroup].filter(([name]) => !headline.includes(name)).reduce((sum, [, n]) => sum + n, 0);
  if (rest > 0) parts.push(parts.length > 0 ? `${rest} more` : count(rest, "item", "items"));
  return parts.join(", ") || "Nothing extracted";
}

/** "It costs 25 Euro. [1][2] It ships Friday. [3]" → each statement with the numbers of its citations. */
export function splitAnswer(text: string): Array<{ text: string; cites: number[] }> {
  const pieces = text.split(/((?:\[\d+\])+)/);
  const statements: Array<{ text: string; cites: number[] }> = [];
  for (let i = 0; i < pieces.length; i += 2) {
    const statement = pieces[i]!.trim();
    const cites = [...(pieces[i + 1] ?? "").matchAll(/\d+/g)].map(([n]) => Number(n));
    if (statement || cites.length > 0) statements.push({ text: statement, cites });
  }
  return statements;
}

/** Words long enough to mean something. */
const wordsIn = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu));

/**
 * The part of a long quote that a claim rests on: the sentence that shares most
 * words with it, and as many around it as fit. People talk for minutes, and the
 * words that count are seldom the first ones.
 */
export function excerpt(quote: string, claim: string, max = 220): string {
  if (quote.length <= max) return quote;
  const wanted = wordsIn(claim);
  const sentences = quote.split(/(?<=[.?!])\s+/);
  const shared = sentences.map((sentence) => wordsIn(sentence).intersection(wanted).size);
  let from = shared.indexOf(Math.max(...shared));
  let to = from + 1;
  const length = (start: number, end: number) => sentences.slice(start, end).join(" ").length;
  for (;;) {
    const [before, after] = [from > 0 && length(from - 1, to) <= max, to < sentences.length && length(from, to + 1) <= max];
    if (before && (!after || shared[from - 1]! > shared[to]!)) from--;
    else if (after) to++;
    else break;
  }
  return `${from > 0 ? "… " : ""}${sentences.slice(from, to).join(" ")}${to < sentences.length ? " …" : ""}`;
}

/** `2004-12-13` → `13 Dec 2004`. */
export const formatDate = (isoDate: string) =>
  new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${isoDate}T00:00:00Z`));

export const formatMs = (ms: number) => (ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`);

/** `qwen3.5:4b/extraction-v2/2026-09` → `qwen3.5:4b`. */
export const modelOf = (extractorVersion: string) => extractorVersion.replace(/\/extraction-.*$/, "");

/** A transcript pasted without times has the same stamp on every line, and showing it would only mislead. */
export const hasTimes = (lines: TranscriptLine[]) => lines.some((line) => line.time !== lines[0]!.time);
