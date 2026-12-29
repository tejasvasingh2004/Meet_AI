/**
 * The HTTP contract between `apps/api` and `apps/web`. The frontend imports
 * these type-only and talks JSON; the API validates request bodies with the
 * same schemas. This is the only file the frontend owner needs to read to
 * start, and the only file the API owner needs to keep true.
 *
 * Responses reuse the domain shapes directly — no parallel DTO layer to
 * drift. Routes are listed here as documentation; the API is the source of
 * truth for what is mounted. Every path is under `/api`; anything else the
 * server is asked for is the web app.
 *
 *   GET    /settings                                              → SettingsResponse
 *   POST   /projects                      CreateProjectRequest    → Project
 *   GET    /projects/:id                                          → Project
 *   GET    /projects/:id/overview                                 → OverviewResponse
 *   GET    /projects/:id/meetings                                 → MeetingSummary[]
 *   POST   /projects/:id/meetings         UploadMeetingRequest    → UploadMeetingResponse
 *   GET    /meetings/:id                                          → MeetingDetailResponse
 *   DELETE /meetings/:id                                          → null
 *   GET    /jobs/:id                                              → ProcessingJob
 *   POST   /jobs/:id/retry                                        → ProcessingJob
 *   GET    /projects/:id/commitments                              → Commitment[]
 *   GET    /projects/:id/timeline                                 → TimelineEntry[]
 *   GET    /meetings/:id/changes                                  → StateChange[]
 *   POST   /projects/:id/ask              AskRequest              → AskResponse
 *
 * There is no route that lists projects, on purpose: without accounts, the
 * unguessable project id is what keeps one visitor's meetings from another.
 *
 * Errors: any non-2xx body is `ErrorResponse`.
 */

import { z } from "zod";
import { Answer, EvidenceBundle } from "../answer.ts";
import { Meeting, ProcessingJob } from "../meeting.ts";
import { ClockTime, Id, IsoDate } from "../primitives.ts";
import { NewProject } from "../project.ts";
import { Proposition, PropositionType } from "../proposition.ts";
import { TranscriptLine } from "../transcript.ts";
import { SearchHit } from "./retrieval.ts";

/** What the UI has to know about this installation before the first click. */
export const SettingsResponse = z.object({
  /** The read-only project holding the sample meetings; null when the server was started without them. */
  sampleProjectId: Id.nullable(),
  /** Anything longer is refused. */
  limits: z.object({ transcriptChars: z.number().int().positive(), questionChars: z.number().int().positive() }),
  /** Where pasted text goes, to be shown beside the paste box. Null when it does not leave the installation. */
  pasteNotice: z.string().min(1).nullable(),
});
export type SettingsResponse = z.infer<typeof SettingsResponse>;

export const MeetingSummary = z.object({
  meeting: Meeting,
  job: ProcessingJob.nullable(),
  /** Claims extracted, by kind. A kind with none is absent. */
  claimCounts: z.partialRecord(PropositionType, z.number().int().positive()),
});
export type MeetingSummary = z.infer<typeof MeetingSummary>;

/** What a transcript tells about its meeting by itself. Counted, so there is no model that could get it wrong. */
export const MeetingFacts = z.object({
  meetingId: Id,
  /** The first stamp and the last. Null when all are the same: the transcript came without times. */
  times: z.object({ from: ClockTime, to: ClockTime }).nullable(),
  /** Everybody who spoke, whoever said most first. */
  speakers: z.array(z.object({ name: z.string().min(1), words: z.number().int().nonnegative() })),
});
export type MeetingFacts = z.infer<typeof MeetingFacts>;

/** All meetings of a project at once, oldest first: what the pages about more than one meeting are made of. */
export const OverviewResponse = z.object({
  meetings: z.array(MeetingFacts),
  /** Every claim with the words it came from, in the order they were said. */
  claims: z.array(EvidenceBundle),
});
export type OverviewResponse = z.infer<typeof OverviewResponse>;

export const CreateProjectRequest = NewProject;
export type CreateProjectRequest = z.infer<typeof CreateProjectRequest>;

export const UploadMeetingRequest = z.object({
  title: z.string().min(1),
  heldAt: IsoDate,
  /** Raw transcript text in the `Speaker [HH:MM YYYY-MM-DD]: text` grammar. Participants are derived from it. */
  transcript: z.string().min(1),
});
export type UploadMeetingRequest = z.infer<typeof UploadMeetingRequest>;

export const UploadMeetingResponse = z.object({
  meeting: Meeting,
  job: ProcessingJob,
});
export type UploadMeetingResponse = z.infer<typeof UploadMeetingResponse>;

export const MeetingDetailResponse = z.object({
  meeting: Meeting,
  job: ProcessingJob.nullable(),
  lines: z.array(TranscriptLine),
  propositions: z.array(Proposition),
});
export type MeetingDetailResponse = z.infer<typeof MeetingDetailResponse>;

export const AskRequest = z.object({
  question: z.string().trim().min(1),
  /** Ask about this meeting only. Absent: every meeting in the project. */
  meetingId: Id.optional(),
});
export type AskRequest = z.infer<typeof AskRequest>;

export const AskResponse = z.object({
  answer: Answer,
  /** Every bundle the answer was allowed to cite, so the UI can expand any citation without a second call. */
  evidence: z.array(EvidenceBundle),
  /**
   * How search ranked that evidence, and which leg found each piece:
   * `hits[i]` is about `evidence[i]`. Evidence past the end was not searched
   * for. "What are the action items?" is given all of them, and "Who was
   * there?" what can be counted in the transcript.
   */
  hits: z.array(SearchHit),
  /** Measured on the server for this request. */
  timing: z.object({ searchMs: z.number().nonnegative(), answerMs: z.number().nonnegative() }),
});
export type AskResponse = z.infer<typeof AskResponse>;

export const ErrorResponse = z.object({
  error: z.object({
    code: z.string().min(1),
    message: z.string(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;
