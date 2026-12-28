/**
 * The meeting-processing job: the one place the units are called in order.
 *
 *   parse → window → extract (per window) → persist → memory → index
 *
 * Each step is a `JobStage`; the job record is updated as each begins, so a
 * failure says where it failed. Extraction dominates — minutes against
 * milliseconds — so claims are saved as each window finishes rather than at
 * the end: `progress` counts windows really done, and a retry resumes at the
 * first window that has no claims from this extractor version instead of
 * paying for the finished ones again.
 *
 * Collaborators arrive as an object so the composition root chooses them.
 * Nothing is returned or thrown for a job that fails: the job record is the
 * result, and the caller has usually stopped waiting by then.
 */

import type {
  Extractor,
  ExtractionResult,
  ExtractionRequest,
  Id,
  Indexer,
  JobStage,
  JobStore,
  MeetingStore,
  ProjectMemory,
  Proposition,
  PropositionStore,
} from "@meetai/core";
import { linkEvidence } from "./evidence.ts";
import { windowBySpeakingTime } from "./windows.ts";

export type PipelineDeps = {
  meetings: MeetingStore;
  jobs: JobStore;
  propositions: PropositionStore;
  extractor: Extractor;
  memory: ProjectMemory;
  indexer: Indexer;
  /** Window sizing; see windows.ts for why the default is 150 s. */
  windowSeconds?: number;
};

/** A small model occasionally ends a window without submitting; asking once more usually works. */
const ATTEMPTS_PER_WINDOW = 2;

export async function processMeeting(deps: PipelineDeps, jobId: Id): Promise<void> {
  const { meetings, jobs, propositions } = deps;
  const job = await jobs.get(jobId);
  if (!job) throw new Error(`job ${jobId} does not exist`);

  const enter = (stage: JobStage) => jobs.update(jobId, { stage });
  await jobs.update(jobId, { status: "processing", stage: "parse", progress: null, error: null, attempts: job.attempts + 1 });

  try {
    const meeting = await meetings.get(job.meetingId);
    if (!meeting) throw new Error(`meeting ${job.meetingId} does not exist`);
    const lines = await meetings.getTranscript(meeting.id);
    if (lines.length === 0) throw new Error("the transcript has no lines");

    await enter("window");
    const windows = windowBySpeakingTime(lines, { targetSeconds: deps.windowSeconds });

    const finished = new Set(
      (await propositions.listByMeeting(meeting.id))
        .filter((p) => p.extractorVersion === deps.extractor.version)
        .map((p) => p.windowIndex),
    );
    let done = 0;
    await jobs.update(jobId, { stage: "extract", progress: { done, total: windows.length } });
    for (const window of windows) {
      if (!finished.has(window.index)) {
        const { propositions: claims } = await extractWithRetry(deps.extractor, {
          meeting: { title: meeting.title, heldAt: meeting.heldAt, participants: meeting.participants },
          window,
          preceding: lines.slice(0, window.lines[0]!.index),
        });
        const extractedAt = new Date().toISOString();
        await propositions.saveMany(
          claims.map((claim) => ({
            ...claim,
            meetingId: meeting.id,
            windowIndex: window.index,
            evidence: { meetingId: meeting.id, lineIndexes: linkEvidence(claim, window.lines) },
            extractorVersion: deps.extractor.version,
            extractedAt,
          })),
        );
      }
      done += 1;
      await jobs.update(jobId, { progress: { done, total: windows.length } });
    }

    await enter("persist");
    const saved: Proposition[] = await propositions.listByMeeting(meeting.id);

    await enter("memory");
    await deps.memory.ingest(meeting.id, saved);

    await enter("index");
    await deps.indexer.index(saved);

    await jobs.update(jobId, { status: "completed" });
  } catch (error) {
    // `stage` is left where it was: that is what says where the job failed.
    await jobs.update(jobId, { status: "failed", error: error instanceof Error ? error.message : String(error) });
  }
}

async function extractWithRetry(extractor: Extractor, request: ExtractionRequest): Promise<ExtractionResult> {
  let last: unknown;
  for (let attempt = 1; attempt <= ATTEMPTS_PER_WINDOW; attempt++) {
    try {
      return await extractor.extract(request);
    } catch (error) {
      last = error;
    }
  }
  const { index, total } = request.window;
  throw new Error(`window ${index + 1} of ${total}: ${last instanceof Error ? last.message : String(last)}`);
}
