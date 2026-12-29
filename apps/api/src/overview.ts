/**
 * Several meetings read as one: their claims in the order things were said,
 * each with its words, and what can be counted without a model.
 */

import {
  lineTimestampMs,
  type EvidenceBundle,
  type Id,
  type Meeting,
  type MeetingFacts,
  type OverviewResponse,
  type TranscriptLine,
} from "@meetai/core";
import type { Container } from "./container.ts";
import { requireProject } from "./meetings.ts";

export type MeetingRead = { meeting: Meeting; lines: TranscriptLine[]; claims: EvidenceBundle[] };

export async function overview(c: Container, projectId: Id): Promise<OverviewResponse> {
  await requireProject(c, projectId);
  const read = await readMeetings(c, projectId, await c.meetings.listByProject(projectId));
  return { meetings: read.map(({ meeting, lines }) => factsOf(meeting, lines)), claims: read.flatMap(({ claims }) => claims) };
}

/** These meetings of the project, in the order given. */
export async function readMeetings(c: Container, projectId: Id, meetings: Meeting[]): Promise<MeetingRead[]> {
  const claimsOf = Map.groupBy(await c.propositions.listByProject(projectId), (claim) => claim.meetingId);
  return Promise.all(
    meetings.map(async (meeting) => {
      const lines = await c.meetings.getTranscript(meeting.id);
      const claims = (claimsOf.get(meeting.id) ?? [])
        .toSorted((a, b) => a.evidence.lineIndexes[0]! - b.evidence.lineIndexes[0]!)
        .map((claim) => bundle(claim, meeting, lines));
      return { meeting, lines, claims };
    }),
  );
}

const bundle = (proposition: EvidenceBundle["proposition"], { id, title, heldAt }: Meeting, lines: TranscriptLine[]): EvidenceBundle => ({
  proposition,
  meeting: { id, title, heldAt },
  lines: proposition.evidence.lineIndexes.flatMap((i) => lines[i] ?? []),
});

export function factsOf(meeting: Meeting, lines: TranscriptLine[]): MeetingFacts {
  const words = new Map<string, number>();
  for (const { speaker, text } of lines) words.set(speaker, (words.get(speaker) ?? 0) + wordsIn(text));
  const timed = lines.some((line) => line.time !== lines[0]!.time);
  return {
    meetingId: meeting.id,
    times: timed ? { from: lines[0]!.time, to: lines.at(-1)!.time } : null,
    speakers: [...words].map(([name, said]) => ({ name, words: said })).sort((a, b) => b.words - a.words),
  };
}

const wordsIn = (text: string) => text.match(/\S+/g)?.length ?? 0;

/** What a receipt shows for somebody has to be more than an "Okay." */
const WORDS_WORTH_SHOWING = 5;

/**
 * The same facts as something an answer can cite: who spoke, and when. The
 * receipt shows each person speaking.
 */
export function factsAsEvidence({ meeting, lines }: MeetingRead): EvidenceBundle | null {
  const { speakers, times } = factsOf(meeting, lines);
  if (speakers.length === 0) return null;
  const all = speakers.reduce((sum, { words }) => sum + words, 0);
  const people = speakers.map(({ name, words }) => `${name} (${Math.round((100 * words) / Math.max(all, 1))}% of the words)`);
  const minutes = Math.round((lineTimestampMs(lines.at(-1)!) - lineTimestampMs(lines[0]!)) / 60_000);
  const text =
    `${speakers.length} ${speakers.length === 1 ? "person" : "people"} took part and spoke in this meeting: ${people.join(", ")}.` +
    (times ? ` It went from ${times.from} to ${times.to}, which is ${minutes} minute${minutes === 1 ? "" : "s"}.` : "");

  const shown = speakers.map(({ name }) => {
    const theirs = lines.filter((line) => line.speaker === name);
    return (theirs.find((line) => wordsIn(line.text) >= WORDS_WORTH_SHOWING) ?? theirs[0]!).index;
  });
  const claim: EvidenceBundle["proposition"] = {
    id: `${meeting.id}.facts`,
    meetingId: meeting.id,
    type: "status",
    text,
    speaker: null,
    confidence: 1,
    windowIndex: 0,
    evidence: { meetingId: meeting.id, lineIndexes: shown.sort((a, b) => a - b) },
    extractorVersion: "counted",
    extractedAt: meeting.createdAt,
  };
  return bundle(claim, meeting, lines);
}
