/**
 * The pipeline against a scripted extractor and a recording indexer: what is
 * under test is the order of work, what the job record says along the way, and
 * that a retry neither repeats nor duplicates anything.
 */

import { beforeEach, describe, expect, test } from "bun:test";
import type {
  ExtractedProposition,
  ExtractionRequest,
  Extractor,
  Id,
  JobPatch,
  JobStore,
  Meeting,
  MeetingStore,
  NewProposition,
  ProcessingJob,
  Proposition,
  PropositionStore,
  TranscriptLine,
} from "@meetai/core";
import { processMeeting, type PipelineDeps } from "../src/pipeline.ts";

/** ~10 s of speech per line at the default pace, so `windowSeconds: 10` puts each line in its own window. */
const words = (topic: string) => `${topic} ${"filler ".repeat(22)}`.trim();
const LINES: TranscriptLine[] = ["budget", "battery", "casing"].map((topic, index) => ({
  index,
  speaker: "Ana",
  date: "2026-01-05",
  time: `10:0${index}`,
  text: words(topic),
}));

const MEETING: Meeting = {
  id: "m1",
  projectId: "p1",
  title: "Kickoff",
  heldAt: "2026-01-05",
  participants: ["Ana"],
  lineCount: LINES.length,
  createdAt: "2026-01-05T10:00:00.000Z",
};

const USAGE = { hops: 1, toolCalls: {}, promptTokens: 1, completionTokens: 1, reasoningTokens: 0, ms: 1 };
const claimFor = (r: ExtractionRequest): ExtractedProposition => ({
  text: `The ${r.window.lines[0]!.text.split(" ")[0]} was decided.`,
  type: "decision",
  speaker: "Ana",
  confidence: 0.9,
});

let job: ProcessingJob;
let patches: JobPatch[];
let claims: Map<Id, Proposition>;
let indexed: Id[][];
let requests: ExtractionRequest[];

function deps(extract: (r: ExtractionRequest) => ExtractedProposition[]): PipelineDeps {
  const extractor: Extractor = {
    version: "v1",
    async extract(request) {
      requests.push(request);
      return { propositions: extract(request), producedBy: "model-a/v1", usage: USAGE };
    },
  };
  return {
    meetings: { get: async () => MEETING, getTranscript: async () => LINES } as unknown as MeetingStore,
    jobs: {
      get: async () => job,
      update: async (_id: Id, patch: JobPatch) => {
        patches.push(patch);
        return (job = { ...job, ...patch });
      },
    } as unknown as JobStore,
    propositions: {
      async saveMany(input: NewProposition[]) {
        const saved = input.map((p, i) => ({ ...p, id: `w${p.windowIndex}.p${i}` }));
        for (const p of saved) claims.set(p.id, p);
        return saved;
      },
      listByMeeting: async () => [...claims.values()],
    } as unknown as PropositionStore,
    extractor,
    memory: { ingest: async () => ({ entities: [], mentions: [], states: [], changes: [] }) },
    indexer: { index: async (p) => void indexed.push(p.map((x) => x.id)), remove: async () => {} },
    windowSeconds: 1,
  };
}

beforeEach(() => {
  const at = "2026-01-05T10:00:00.000Z";
  job = { id: "j1", meetingId: "m1", status: "pending", stage: null, progress: null, attempts: 0, error: null, createdAt: at, updatedAt: at };
  patches = [];
  claims = new Map();
  indexed = [];
  requests = [];
});

describe("processMeeting", () => {
  test("runs the stages in order and completes", async () => {
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(job).toMatchObject({ status: "completed", stage: "index", attempts: 1, error: null, progress: { done: 3, total: 3 } });
    expect(patches.flatMap((p) => p.stage ?? [])).toEqual(["parse", "window", "extract", "persist", "memory", "index"]);
    expect(indexed).toEqual([["w0.p0", "w1.p0", "w2.p0"]]);
  });

  test("progress counts windows actually finished", async () => {
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(patches.flatMap((p) => (p.progress ? [p.progress.done] : []))).toEqual([0, 1, 2, 3]);
  });

  test("hands extraction the lines before the window, and links each claim to its line", async () => {
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(requests.map((r) => r.preceding.length)).toEqual([0, 1, 2]);
    expect([...claims.values()].map((p) => p.evidence)).toEqual([0, 1, 2].map((i) => ({ meetingId: "m1", lineIndexes: [i] })));
  });

  test("a failure records the stage and window; a retry resumes there", async () => {
    await processMeeting(
      deps((r) => {
        if (r.window.index === 1) throw new Error("no_tool_call");
        return [claimFor(r)];
      }),
      "j1",
    );
    expect(job).toMatchObject({ status: "failed", stage: "extract", error: "window 2 of 3: no_tool_call", progress: { done: 1, total: 3 } });
    expect(indexed).toEqual([]);

    requests = [];
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(requests.map((r) => r.window.index)).toEqual([1, 2]);
    expect(job).toMatchObject({ status: "completed", attempts: 2, error: null });
    expect(claims.size).toBe(3);
  });

  test("a window that held nothing worth keeping counts as done, and is not asked again", async () => {
    await processMeeting(
      deps((r) => {
        if (r.window.index === 2) throw new Error("no_tool_call");
        return [];
      }),
      "j1",
    );
    requests = [];
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(requests.map((r) => r.window.index)).toEqual([2]);
  });

  test("starts over when the transcript is now cut into a different number of windows", async () => {
    job = { ...job, status: "failed", progress: { done: 2, total: 9 } };
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(requests.map((r) => r.window.index)).toEqual([0, 1, 2]);
  });

  test("records on every claim which model produced it", async () => {
    await processMeeting(deps((r) => [claimFor(r)]), "j1");
    expect(new Set([...claims.values()].map((p) => p.extractorVersion))).toEqual(new Set(["model-a/v1"]));
  });

  test("credits nobody with a claim when the model names a speaker the meeting does not have", async () => {
    await processMeeting(deps((r) => [claimFor(r), { ...claimFor(r), speaker: "Laura" }]), "j1");
    expect([...claims.values()].map((p) => p.speaker)).toEqual(["Ana", null, "Ana", null, "Ana", null]);
    // The line it came from is still found.
    expect([...claims.values()].at(-1)!.evidence.lineIndexes).toEqual([2]);
  });

  test("asks a window a second time before giving up on it", async () => {
    let failures = 1;
    await processMeeting(
      deps((r) => {
        if (failures-- > 0) throw new Error("no_tool_call");
        return [claimFor(r)];
      }),
      "j1",
    );
    expect(job.status).toBe("completed");
  });
});
