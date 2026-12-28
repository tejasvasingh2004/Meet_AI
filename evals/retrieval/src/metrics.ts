/**
 * Retrieval metrics. Deliberately boring and deterministic: no model runs here,
 * so a number moving means retrieval changed, not that the weather did.
 *
 *   hit@1     the top result is relevant
 *   hit@3     something relevant is in the top 3
 *   recall@k  something relevant is anywhere in the top k
 *   MRR       1/rank of the first relevant result, 0 if absent
 *
 * A question nothing in the corpus answers cannot be a retrieval miss, so these
 * are over the questions that have a relevant claim to find; how many do not is
 * reported beside them, because to the person asking it is a miss all the same.
 *
 * Out-of-domain queries are scored inversely: they pass when *nothing* clears
 * the score floor. Without them a retriever that always returns its nearest
 * record looks perfect, because every in-domain query has an answer.
 */

import type { Proposition } from "@meetai/core";

export interface GoldenQuery {
  query: string;
  kind: string;
  /** Case-insensitive substrings; a claim containing any of them is relevant. */
  expect?: string[];
  /**
   * Where in the transcripts the answer is said: a meeting and a first and last
   * line. A claim that cites any of those lines is relevant. Labelling the
   * source and not the claims keeps the question set valid when they are
   * extracted again, and grades the citation along with the claim.
   *
   * One line of speech can state several things. `mentions` then says which is
   * meant: some word in the claim also has to start with one of these.
   */
  answer?: Array<{ meeting: string; lines: [number, number]; mentions?: string[] }>;
}

export interface GradedHit {
  claim: Proposition;
  score: number;
  relevant: boolean;
}

export interface GradedQuery {
  query: GoldenQuery;
  hits: GradedHit[];
  /** 1-based rank of the first relevant hit; 0 when there is none. */
  firstRelevantRank: number;
  /** Whether the corpus holds a relevant claim at all. */
  answerable: boolean;
  passed: boolean;
}

export interface Summary {
  total: number;
  inDomain: number;
  answerable: number;
  outOfDomain: number;
  hitAt1: number;
  hitAt3: number;
  recallAtK: number;
  mrr: number;
  outOfDomainRejected: number;
}

export const isOutOfDomain = (q: GoldenQuery): boolean => !q.expect?.length && !q.answer?.length;

export function isRelevant(claim: Proposition, { expect = [], answer = [] }: GoldenQuery): boolean {
  const text = claim.text.toLowerCase();
  if (expect.some((e) => text.includes(e.toLowerCase()))) return true;
  return answer.some(({ meeting, lines: [first, last], mentions }) => {
    const { meetingId, lineIndexes } = claim.evidence;
    if (meetingId !== meeting || !lineIndexes.some((line) => line >= first && line <= last)) return false;
    return !mentions || mentions.some((start) => new RegExp(`(?<![a-z0-9])${RegExp.escape(start)}`, "i").test(claim.text));
  });
}

export function grade(query: GoldenQuery, hits: Array<{ claim: Proposition; score: number }>, corpus: readonly Proposition[]): GradedQuery {
  const graded: GradedHit[] = hits.map((h) => ({ ...h, relevant: isRelevant(h.claim, query) }));
  const firstRelevantRank = graded.findIndex((h) => h.relevant) + 1;
  // An out-of-domain query passes by returning nothing at all: anything that
  // survived the score floor is a false positive by definition.
  const passed = isOutOfDomain(query) ? graded.length === 0 : firstRelevantRank > 0;
  return { query, hits: graded, firstRelevantRank, answerable: corpus.some((claim) => isRelevant(claim, query)), passed };
}

export function summarize(results: readonly GradedQuery[]): Summary {
  const inDomain = results.filter((r) => !isOutOfDomain(r.query));
  const outOfDomain = results.filter((r) => isOutOfDomain(r.query));
  const answerable = inDomain.filter((r) => r.answerable);
  const share = (n: number) => (answerable.length === 0 ? 0 : n / answerable.length);
  const within = (k: number) => share(answerable.filter((r) => r.firstRelevantRank > 0 && r.firstRelevantRank <= k).length);

  return {
    total: results.length,
    inDomain: inDomain.length,
    answerable: answerable.length,
    outOfDomain: outOfDomain.length,
    hitAt1: within(1),
    hitAt3: within(3),
    recallAtK: within(Infinity),
    mrr: share(answerable.reduce((sum, r) => sum + (r.firstRelevantRank > 0 ? 1 / r.firstRelevantRank : 0), 0)),
    outOfDomainRejected: outOfDomain.length === 0 ? 1 : outOfDomain.filter((r) => r.passed).length / outOfDomain.length,
  };
}

/** The value a share `p` of the samples is at or below. */
export function percentile(samples: readonly number[], p: number): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))] ?? 0;
}
