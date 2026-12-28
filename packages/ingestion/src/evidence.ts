/**
 * Claim → the transcript lines it came from.
 *
 * The extractor returns claims without saying which lines support them, and
 * every claim needs a source (`Evidence`, product spec §35). The candidates are
 * few — one window's lines — so this is a small lexical ranking, not a search:
 * content words shared by the claim and a line, weighted by how rare the word
 * is within the window, with a preference for lines the claim's own speaker
 * said. Deterministic and free, so it runs on every claim and can be tested.
 *
 * When no line shares a content word with the claim, the whole window is cited.
 * That is the honest answer — "said somewhere in here" — where picking a line
 * anyway would attach a quote that does not support the claim.
 */

import type { TranscriptLine } from "@meetai/core";

/** A second or third line is cited only if it supports the claim nearly as well as the best one. */
const RUNNER_UP_RATIO = 0.6;
const MAX_LINES = 3;
/** Speakers are often who a claim is about rather than who said it, so this is a nudge, not a filter. */
const SAME_SPEAKER_BOOST = 1.25;

const STOPWORDS = new Set(
  ("a about after all also an and any are as at be because been but by can could did do does for from get go going gonna had has have he her him his " +
    "how i if in into is it its just kind know like may me mean might more most my no not now of oh okay on one only or our out right she should so " +
    "some than that the their them then there these they thing think this those to too uh um up us use very want was we well were what when where which " +
    "who will with would yeah yes you your").split(" "),
);

const UNITS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

/** Spoken numbers as digits — people say "twenty five", claims say "25" — including prices like "twelve fifty". */
function spokenNumbers(words: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!;
    const next = words[i + 1] ?? "";
    const tens = TENS[word];
    const unit = UNITS[word];
    if (tens !== undefined) out.push(String(tens + ((UNITS[next] ?? 10) < 10 ? UNITS[next]! : 0)));
    else if (unit !== undefined) {
      out.push(String(unit));
      if (TENS[next] !== undefined) out.push(`${unit}.${TENS[next]}`);
    }
  }
  return out;
}

/** Enough stemming to match "designs"/"designing"/"designed"; not a linguistic stemmer. */
function stem(word: string): string {
  if (/\d/.test(word) || word.length < 5) return word;
  return word.replace(/(?:ing|ed|es|s|e)$/, "");
}

export function contentTerms(text: string): Set<string> {
  const words = text.toLowerCase().replace(/[’']/g, "").match(/\d+(?:\.\d+)?|\p{L}+/gu) ?? [];
  return new Set([...words.filter((w) => !STOPWORDS.has(w)).map(stem), ...spokenNumbers(words)]);
}

/** Indexes (into the meeting's transcript) of the lines supporting a claim, ascending. Never empty for a non-empty window. */
export function linkEvidence(claim: { text: string; speaker: string | null }, lines: readonly TranscriptLine[]): number[] {
  const lineTerms = lines.map((l) => contentTerms(l.text));
  const lineCount = new Map<string, number>();
  for (const terms of lineTerms) for (const t of terms) lineCount.set(t, (lineCount.get(t) ?? 0) + 1);

  const claimTerms = contentTerms(claim.text);
  const scored = lines
    .map((line, i) => {
      let score = 0;
      for (const t of claimTerms) if (lineTerms[i]!.has(t)) score += Math.log(1 + lines.length / lineCount.get(t)!);
      return { index: line.index, score: line.speaker === claim.speaker ? score * SAME_SPEAKER_BOOST : score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || a.index - b.index);

  const best = scored[0];
  if (!best) return lines.map((l) => l.index);
  return scored
    .filter((s) => s.score >= best.score * RUNNER_UP_RATIO)
    .slice(0, MAX_LINES)
    .map((s) => s.index)
    .sort((a, b) => a - b);
}
