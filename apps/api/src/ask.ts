/**
 * Question → search → evidence → answer. Search is told which meetings the
 * question may be answered from, because the index knows nothing of projects:
 * that filter is what keeps one visitor's meetings out of another's answers.
 *
 * A question that asks for all of something is not searched for (wanted.ts),
 * and when it asks for nothing else, no model is needed either (listing.ts).
 */

import { AskRequest, type Answer, type AskResponse, type EvidenceBundle, type Id, type Meeting, type SearchHit } from "@meetai/core";
import type { Container } from "./container.ts";
import { HttpError, notFound } from "./errors.ts";
import { listing } from "./listing.ts";
import { requireProject } from "./meetings.ts";
import { factsAsEvidence, readMeetings } from "./overview.ts";
import { whatIsWanted } from "./wanted.ts";

/** What the answering model gets to read. More would not fit beside the question in a small model's context. */
const EVIDENCE_LIMIT = 8;

/** The answer is there already when it takes no model to give it. */
type Found = Pick<AskResponse, "hits" | "evidence"> & { answer?: Answer };

export async function ask(c: Container, projectId: Id, body: unknown, visitor: string): Promise<AskResponse> {
  const { question, meetingId } = AskRequest.parse(body);
  const limit = c.config.limits.questionChars;
  if (question.length > limit) throw new HttpError(400, "question_too_long", `Ask in ${limit} characters or fewer.`);

  await requireProject(c, projectId);
  const all = await c.meetings.listByProject(projectId);
  const meetings = meetingId === undefined ? all : all.filter((m) => m.id === meetingId);
  if (meetingId !== undefined && meetings.length === 0) throw notFound("meeting");
  c.asks.spend(visitor);

  const started = performance.now();
  const { hits, evidence, answer: ready } = await gather(c, projectId, question, meetings);
  const found = performance.now();
  const answer = ready ?? (await c.answerer.answer(question, evidence));
  return {
    answer,
    evidence,
    hits,
    timing: { searchMs: Math.round(found - started), answerMs: Math.round(performance.now() - found) },
  };
}

async function gather(c: Container, projectId: Id, question: string, meetings: Meeting[]): Promise<Found> {
  const wanted = whatIsWanted(question, meetings);
  if (!wanted) return search(c, projectId, question, meetings);

  const read = await readMeetings(c, projectId, wanted.meetings);
  const list = listing(wanted.kinds, read.flatMap(({ claims }) => claims));
  if (list && !wanted.facts) return { hits: [], ...list };
  const { hits, evidence } = list ? { hits: [], evidence: list.evidence } : await search(c, projectId, question, wanted.meetings);
  const facts = wanted.facts ? read.flatMap((one) => factsAsEvidence(one) ?? []) : [];
  return { hits, evidence: [...evidence, ...facts] };
}

async function search(c: Container, projectId: Id, question: string, meetings: Meeting[]): Promise<Found> {
  // An empty filter means "no filter", so with no meetings there is nothing to ask the index.
  if (meetings.length === 0) return { hits: [], evidence: [] };
  const ranked = await c.searcher.search({
    projectId,
    text: question,
    limit: EVIDENCE_LIMIT,
    filters: { meetingIds: meetings.map((m) => m.id) },
  });
  const [claims, meetingOf] = [await c.propositions.getMany(ranked.map((h) => h.propositionId)), new Map(meetings.map((m) => [m.id, m]))];
  const claimOf = new Map(claims.map((claim) => [claim.id, claim]));

  const hits: SearchHit[] = [];
  const evidence: EvidenceBundle[] = [];
  for (const hit of ranked) {
    const proposition = claimOf.get(hit.propositionId);
    const meeting = proposition && meetingOf.get(proposition.meetingId);
    // Deleted between the search and now.
    if (!proposition || !meeting) continue;
    const { id, title, heldAt } = meeting;
    hits.push(hit);
    evidence.push({ proposition, meeting: { id, title, heldAt }, lines: await c.meetings.getLines(id, proposition.evidence.lineIndexes) });
  }
  return { hits, evidence };
}
