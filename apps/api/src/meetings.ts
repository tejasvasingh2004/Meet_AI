/**
 * Everything a client can do with meetings: add one, look at them, delete one.
 * Adding returns as soon as the transcript is stored; the work happens in a
 * background job, because it takes a model minutes, not milliseconds.
 */

import {
  parseTranscript,
  speakersOf,
  UploadMeetingRequest,
  type Id,
  type Meeting,
  type MeetingDetailResponse,
  type MeetingSummary,
  type ProcessingJob,
  type Project,
  type Proposition,
  type UploadMeetingResponse,
} from "@meetai/core";
import { toTranscript } from "@meetai/ingestion";
import { SAMPLE_PROJECT_ID } from "../demo/samples.ts";
import type { Container } from "./container.ts";
import { HttpError, notFound } from "./errors.ts";

/** Enough rejected lines to see the pattern, not a page of them. */
const REJECTED_LINES_SHOWN = 5;

export async function requireProject(c: Container, id: Id): Promise<Project> {
  const project = await c.projects.get(id);
  if (!project) throw notFound("project");
  return project;
}

/** The samples are shared by every visitor, so nobody may change them. */
function refuseSamples(projectId: Id): void {
  if (projectId === SAMPLE_PROJECT_ID) throw new HttpError(403, "read_only", "The sample meetings cannot be changed.");
}

export async function uploadMeeting(c: Container, projectId: Id, body: unknown, visitor: string): Promise<UploadMeetingResponse> {
  const { title, heldAt, transcript } = UploadMeetingRequest.parse(body);
  await requireProject(c, projectId);
  refuseSamples(projectId);

  const limit = c.config.limits.transcriptChars;
  if (transcript.length > limit) {
    const [is, max] = [transcript.length, limit].map((n) => n.toLocaleString("en-US"));
    throw new HttpError(413, "transcript_too_long", `The transcript is ${is} characters long; the most this server takes is ${max}.`);
  }
  const { lines, rejected } = parseTranscript(toTranscript(transcript, heldAt));
  if (lines.length === 0) {
    throw new HttpError(
      400,
      "transcript_format",
      `This does not say who is speaking. Start each turn with a name, like "Priya: I will call them tomorrow.", or use a file exported from Zoom, Teams or Google Meet.`,
    );
  }
  if (rejected.length > 0) {
    const where = rejected.slice(0, REJECTED_LINES_SHOWN).map((r) => r.lineNumber);
    const more = rejected.length - where.length;
    throw new HttpError(
      400,
      "transcript_format",
      `Every line has to look like "Name [10:02 2026-09-07]: what was said". ` +
        `Line${rejected.length === 1 ? "" : "s"} ${where.join(", ")}${more > 0 ? ` and ${more} more` : ""} ${rejected.length === 1 ? "does" : "do"} not.`,
    );
  }

  // Counted only now, so that fixing the format of a transcript costs nothing.
  c.uploads.spend(visitor);
  const meeting = await c.meetings.create({ projectId, title, heldAt, participants: speakersOf(lines) }, lines);
  const job = await c.jobs.create(meeting.id);
  c.runner.enqueue(job.id);
  return { meeting, job };
}

export async function listMeetings(c: Container, projectId: Id): Promise<MeetingSummary[]> {
  await requireProject(c, projectId);
  const [meetings, claims] = await Promise.all([c.meetings.listByProject(projectId), c.propositions.listByProject(projectId)]);
  const claimsOf = Map.groupBy(claims, (claim) => claim.meetingId);
  return Promise.all(
    meetings.map(async (meeting) => ({
      meeting,
      job: await c.jobs.getByMeeting(meeting.id),
      claimCounts: countByType(claimsOf.get(meeting.id) ?? []),
    })),
  );
}

function countByType(claims: Proposition[]): MeetingSummary["claimCounts"] {
  const counts: MeetingSummary["claimCounts"] = {};
  for (const { type } of claims) counts[type] = (counts[type] ?? 0) + 1;
  return counts;
}

async function requireMeeting(c: Container, id: Id): Promise<Meeting> {
  const meeting = await c.meetings.get(id);
  if (!meeting) throw notFound("meeting");
  return meeting;
}

export async function meetingDetail(c: Container, id: Id): Promise<MeetingDetailResponse> {
  const meeting = await requireMeeting(c, id);
  const [job, lines, propositions] = await Promise.all([
    c.jobs.getByMeeting(id),
    c.meetings.getTranscript(id),
    c.propositions.listByMeeting(id),
  ]);
  return { meeting, job, lines, propositions };
}

/**
 * Deletes at once, even while the meeting is being processed: someone who
 * pasted the wrong text should not have to wait. The running job then finds
 * its records gone and stops there.
 */
export async function deleteMeeting(c: Container, id: Id): Promise<null> {
  const meeting = await requireMeeting(c, id);
  refuseSamples(meeting.projectId);
  await removeMeeting(c, id);
  return null;
}

/** The meeting with everything that was made from it. */
export async function removeMeeting(c: Pick<Container, "meetings" | "jobs" | "propositions" | "indexer">, id: Id): Promise<void> {
  const claims = await c.propositions.listByMeeting(id);
  await c.indexer.remove(claims.map((claim) => claim.id));
  await c.propositions.deleteByMeeting(id);
  await c.jobs.deleteByMeeting(id);
  await c.meetings.delete(id);
}

export async function getJob(c: Container, id: Id): Promise<ProcessingJob> {
  const job = await c.jobs.get(id);
  if (!job) throw notFound("job");
  return job;
}

/** Continues a failed job at the window it stopped at. Any other job is already on its way, and is returned as it is. */
export async function retryJob(c: Container, id: Id, visitor: string): Promise<ProcessingJob> {
  const job = await getJob(c, id);
  if (job.status !== "failed") return job;
  c.uploads.spend(visitor);
  const pending = await c.jobs.update(id, { status: "pending", error: null });
  c.runner.enqueue(id);
  return pending;
}
