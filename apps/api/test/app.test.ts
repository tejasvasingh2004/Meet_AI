/**
 * The HTTP surface, driven through `createApp` with in-memory stores and
 * stand-ins for the model and the index. No port, no database, no GPU.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AskResponse,
  MeetingDetailResponse,
  MeetingSummary,
  OverviewResponse,
  SettingsResponse,
  UploadMeetingResponse,
  type EvidenceBundle,
  type NewProposition,
  type Proposition,
  type SearchQuery,
} from "@meetai/core";
import { loadConfig } from "@meetai/ingestion";
import {
  InMemoryJobStore,
  InMemoryMeetingStore,
  InMemoryMemoryQueries,
  InMemoryProjectStore,
  InMemoryPropositionStore,
  NoopProjectMemory,
} from "@meetai/memory";
import { QwenProxyError } from "@meetai/proxy/client";
import { SAMPLE_PROJECT, SAMPLE_PROJECT_ID } from "../demo/samples.ts";
import { createApp, type App } from "../src/app.ts";
import { assemble, type Container } from "../src/container.ts";
import { seedSamples } from "../src/seed.ts";

const TRANSCRIPT = ["Asha [10:00 2026-09-07]: We ship on Friday.", "Ravi [10:01 2026-09-07]: I will write the release notes."].join("\n");
const UPLOAD = { title: "Release sync", heldAt: "2026-09-07", transcript: TRANSCRIPT };

/** Every claim ever indexed, returned for any question that is allowed to see its meeting. */
class FakeIndex {
  readonly claims = new Map<string, Proposition>();
  readonly queries: SearchQuery[] = [];
  async index(claims: Proposition[]) {
    for (const claim of claims) this.claims.set(claim.id, claim);
  }
  async remove(ids: string[]) {
    for (const id of ids) this.claims.delete(id);
  }
  async search(query: SearchQuery) {
    this.queries.push(query);
    const inScope = [...this.claims.values()].filter((c) => query.filters?.meetingIds?.includes(c.meetingId));
    return inScope.slice(0, query.limit).map((c, i) => ({ propositionId: c.id, score: 1 / (i + 1), via: "hybrid" as const }));
  }
}

let app: App;
let container: Container;
let index: FakeIndex;
/** Replace to make the model behave differently. */
let extract: () => Promise<void>;
let answer: (question: string, evidence: EvidenceBundle[]) => Promise<string>;

async function start(env: Record<string, string> = {}, webDir = join(import.meta.dir, "never-built")) {
  const meetings = new InMemoryMeetingStore();
  index = new FakeIndex();
  extract = async () => {};
  answer = async () => "They ship on Friday [1].";
  container = assemble({
    config: loadConfig({ PROXY_BASE_URL: "http://proxy.test", EMBEDDER_BASE_URL: "http://embedder.test", DATABASE_URL: "postgres://db.test/x", ...env }),
    projects: new InMemoryProjectStore(),
    meetings,
    jobs: new InMemoryJobStore(),
    propositions: new InMemoryPropositionStore(meetings),
    memory: new NoopProjectMemory(),
    queries: new InMemoryMemoryQueries(),
    extractor: {
      version: "test",
      async extract({ window }) {
        await extract();
        const line = window.lines[0]!;
        return {
          propositions: [{ text: `${line.speaker} says: ${line.text}`, type: "decision", speaker: line.speaker, confidence: 0.9 }],
          producedBy: "fake/test",
          usage: { hops: 1, toolCalls: {}, promptTokens: 1, completionTokens: 1, reasoningTokens: 0, ms: 1 },
        };
      },
    },
    answerer: {
      version: "test",
      async answer(question, evidence) {
        const text = await answer(question, evidence);
        const citations = evidence.slice(0, 1).map(({ proposition }) => ({ ...proposition.evidence, propositionId: proposition.id }));
        return { text, basis: evidence.length ? "fact" : "unknown", citations, model: "fake" };
      },
    },
    indexer: index,
    searcher: index,
  });
  app = await createApp(container, webDir);
}

async function call(method: string, path: string, body?: unknown, visitor = "1.1.1.1") {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const response = await app(new Request(`http://api.test${path}`, { method, body: body === undefined ? undefined : raw }), visitor);
  const text = await response.text();
  return { status: response.status, headers: response.headers, body: text.startsWith("{") || text.startsWith("[") || text === "null" ? JSON.parse(text) : text };
}

const newProject = async () => (await call("POST", "/api/projects", { name: "Mine", members: [] })).body.id as string;
const upload = async (projectId: string, body: unknown = UPLOAD, visitor?: string) => call("POST", `/api/projects/${projectId}/meetings`, body, visitor);

/** A project with one processed meeting. */
async function processed() {
  const projectId = await newProject();
  const { meeting, job } = (await upload(projectId)).body as UploadMeetingResponse;
  await container.runner.idle();
  return { projectId, meetingId: meeting.id, jobId: job.id };
}

beforeEach(() => start());

describe("adding a meeting", () => {
  test("answers before the work is done, and the job then finishes in the background", async () => {
    let release = () => {};
    extract = () => new Promise((resolve) => (release = resolve));
    const projectId = await newProject();
    const response = await upload(projectId);

    expect(response.status).toBe(200);
    const { meeting, job } = UploadMeetingResponse.parse(response.body);
    expect(meeting.participants).toEqual(["Asha", "Ravi"]);
    expect(job.status).toBe("pending");
    await Bun.sleep(5);
    expect((await call("GET", `/api/jobs/${job.id}`)).body.status).toBe("processing");

    release();
    await container.runner.idle();
    const detail = MeetingDetailResponse.parse((await call("GET", `/api/meetings/${meeting.id}`)).body);
    expect(detail.job?.status).toBe("completed");
    expect(detail.lines).toHaveLength(2);
    expect(detail.propositions.map((p) => p.text)).toEqual(["Asha says: We ship on Friday."]);
    expect([...index.claims.keys()]).toEqual(detail.propositions.map((p) => p.id));
  });

  test("the list says how many claims of each kind a meeting has", async () => {
    const { projectId, meetingId } = await processed();
    const list = MeetingSummary.array().parse((await call("GET", `/api/projects/${projectId}/meetings`)).body);
    expect(list.map((m) => [m.meeting.id, m.job?.status, m.claimCounts])).toEqual([[meetingId, "completed", { decision: 1 }]]);
  });

  test("a transcript exported from another tool is taken as it is", async () => {
    const transcript = "WEBVTT\n\n1\n00:00:03.240 --> 00:00:05.000\nAna: We ship on Friday.\n\n2\n00:02:05.000 --> 00:02:07.100\nBen: Agreed.";
    const { status, body } = await upload(await newProject(), { ...UPLOAD, transcript });
    expect(status).toBe(200);
    expect(body.meeting.participants).toEqual(["Ana", "Ben"]);
    const { lines } = (await call("GET", `/api/meetings/${body.meeting.id}`)).body;
    expect(lines[1]).toMatchObject({ speaker: "Ben", time: "00:02", date: UPLOAD.heldAt, text: "Agreed." });
  });

  test("text that does not say who is speaking is refused with an example", async () => {
    const response = await upload(await newProject(), { ...UPLOAD, transcript: "We talked about the budget." });
    expect([response.status, response.body.error.code]).toEqual([400, "transcript_format"]);
    expect(response.body.error.message).toContain('"Priya: ');
  });

  test("a line that breaks the format is refused with its number", async () => {
    const response = await upload(await newProject(), { ...UPLOAD, transcript: `${TRANSCRIPT}\nno stamp here\n\nnor here` });
    expect([response.status, response.body.error.code]).toEqual([400, "transcript_format"]);
    expect(response.body.error.message).toContain("Lines 3, 5 do not.");
  });

  test("a transcript that is too long is refused", async () => {
    await start({ MAX_TRANSCRIPT_CHARS: "50" });
    const response = await upload(await newProject());
    expect([response.status, response.body.error.code]).toEqual([413, "transcript_too_long"]);
  });

  test("a missing field is named", async () => {
    const response = await upload(await newProject(), { title: "x", transcript: TRANSCRIPT });
    expect([response.status, response.body.error.code]).toEqual([400, "invalid_request"]);
    expect(response.body.error.message).toContain("heldAt");
  });

  test("nobody can add to the samples", async () => {
    await container.projects.create(SAMPLE_PROJECT, SAMPLE_PROJECT_ID);
    expect((await upload(SAMPLE_PROJECT_ID)).status).toBe(403);
  });

  test("uploads are limited for each visitor, and a refused transcript does not count", async () => {
    await start({ UPLOADS_PER_HOUR: "1" });
    const projectId = await newProject();
    expect((await upload(projectId, { ...UPLOAD, transcript: "wrong" })).status).toBe(400);
    expect((await upload(projectId)).status).toBe(200);
    const refused = await upload(projectId);
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(3500);
    expect((await upload(projectId, UPLOAD, "2.2.2.2")).status).toBe(200);
  });

  test("a failed job can be retried", async () => {
    extract = async () => { throw new Error("the model said nothing"); };
    const { meetingId, jobId } = await processed();
    const failed = (await call("GET", `/api/jobs/${jobId}`)).body;
    expect([failed.status, failed.stage]).toEqual(["failed", "extract"]);
    expect(failed.error).toContain("the model said nothing");

    extract = async () => {};
    expect((await call("POST", `/api/jobs/${jobId}/retry`)).body.status).toBe("pending");
    await container.runner.idle();
    const { job, propositions } = (await call("GET", `/api/meetings/${meetingId}`)).body;
    expect([job.status, job.error, propositions.length]).toEqual(["completed", null, 1]);
  });
});

describe("deleting a meeting", () => {
  test("removes it from the stores and from the index", async () => {
    const { projectId, meetingId, jobId } = await processed();
    expect((await call("DELETE", `/api/meetings/${meetingId}`)).status).toBe(200);
    expect((await call("GET", `/api/meetings/${meetingId}`)).status).toBe(404);
    expect((await call("GET", `/api/jobs/${jobId}`)).status).toBe(404);
    expect((await call("GET", `/api/projects/${projectId}/meetings`)).body).toEqual([]);
    expect(index.claims.size).toBe(0);
  });

  test("the samples stay", async () => {
    await container.projects.create(SAMPLE_PROJECT, SAMPLE_PROJECT_ID);
    await container.meetings.create({ projectId: SAMPLE_PROJECT_ID, title: "Kickoff", heldAt: "2004-12-13", participants: [] }, [], "ES2002a");
    expect((await call("DELETE", "/api/meetings/ES2002a")).status).toBe(403);
    expect(await container.meetings.get("ES2002a")).not.toBeNull();
  });
});

describe("all meetings at once", () => {
  /** A processed meeting whose claims came out of the model in another order than they were said. */
  async function told(projectId: string, title: string, heldAt: string) {
    const { meeting } = (await upload(projectId, { title, heldAt, transcript: "Ana [09:00 2026-09-01]: Okay.\nBen [09:05 2026-09-01]: We need three more servers for that.\nAna [09:10 2026-09-01]: Agreed, three." })).body as UploadMeetingResponse;
    await container.runner.idle();
    await container.propositions.deleteByMeeting(meeting.id);
    const claim = (text: string, line: number): NewProposition => ({
      text,
      type: "requirement",
      speaker: null,
      confidence: 0.9,
      meetingId: meeting.id,
      windowIndex: 0,
      evidence: { meetingId: meeting.id, lineIndexes: [line] },
      extractorVersion: "test",
      extractedAt: "2026-09-07T10:00:00Z",
    });
    await container.propositions.saveMany([claim(`${title}: agreed`, 2), claim(`${title}: three servers`, 1)]);
    return meeting.id;
  }

  test("every claim with its words in the order they were said, and who spoke", async () => {
    const projectId = await newProject();
    const second = await told(projectId, "Second", "2026-09-02");
    const first = await told(projectId, "First", "2026-09-01");
    await told(await newProject(), "Somebody else's", "2026-09-01");

    const { meetings, claims } = OverviewResponse.parse((await call("GET", `/api/projects/${projectId}/overview`)).body);
    expect(claims.map((c) => [c.proposition.text, c.meeting.title, c.lines.map((l) => l.text)])).toEqual([
      ["First: three servers", "First", ["We need three more servers for that."]],
      ["First: agreed", "First", ["Agreed, three."]],
      ["Second: three servers", "Second", ["We need three more servers for that."]],
      ["Second: agreed", "Second", ["Agreed, three."]],
    ]);
    const facts = { times: { from: "09:00", to: "09:10" }, speakers: [{ name: "Ben", words: 7 }, { name: "Ana", words: 3 }] };
    expect(meetings).toEqual([{ meetingId: first, ...facts }, { meetingId: second, ...facts }]);
  });

  test("a transcript without times has none, and an unknown project has nothing", async () => {
    const projectId = await newProject();
    await upload(projectId, { ...UPLOAD, transcript: "Ana: We ship on Friday.\nBen: Agreed." });
    expect((await call("GET", `/api/projects/${projectId}/overview`)).body.meetings[0].times).toBeNull();
    expect((await call("GET", "/api/projects/nope/overview")).status).toBe(404);
  });
});

describe("asking", () => {
  test("returns the answer with the evidence it was given, down to the lines", async () => {
    const { projectId, meetingId } = await processed();
    const response = await call("POST", `/api/projects/${projectId}/ask`, { question: "When do we ship?" });
    expect(response.status).toBe(200);
    const { answer, evidence, hits, timing } = AskResponse.parse(response.body);
    expect(answer.text).toBe("They ship on Friday [1].");
    expect(evidence.map((e) => [e.meeting.title, e.lines.map((l) => l.text)])).toEqual([["Release sync", ["We ship on Friday."]]]);
    expect(answer.citations[0]).toEqual({ propositionId: evidence[0]!.proposition.id, meetingId, lineIndexes: [0] });
    expect(hits.map((h) => h.via)).toEqual(["hybrid"]);
    expect(timing.searchMs).toBeGreaterThanOrEqual(0);
  });

  test("who was there is counted in the transcript, on top of what search finds", async () => {
    const { projectId } = await processed();
    const { evidence, hits } = AskResponse.parse((await call("POST", `/api/projects/${projectId}/ask`, { question: "How many people attended?" })).body);
    expect([hits.length, evidence.length]).toEqual([1, 2]);
    const { proposition, lines } = evidence[1]!;
    expect(proposition.text).toBe(
      "2 people took part and spoke in this meeting: Ravi (60% of the words), Asha (40% of the words). It went from 10:00 to 10:01, which is 1 minute.",
    );
    expect(proposition.extractorVersion).toBe("counted");
    expect(lines.map((l) => l.speaker)).toEqual(["Asha", "Ravi"]);
  });

  test("a question for all of a kind is answered from the claims, and neither search nor the model is asked", async () => {
    const { projectId } = await processed();
    const { answer, evidence, hits } = (await call("POST", `/api/projects/${projectId}/ask`, { question: "What was decided?" })).body as AskResponse;
    expect(answer.text).toStartWith("1 decision was recorded:\n");
    expect(answer.model).toBeNull();
    expect(evidence.map((e) => [e.proposition.type, e.lines.length])).toEqual([["decision", 1]]);
    expect([hits, index.queries]).toEqual([[], []]);

    // There are no blockers, but perhaps something was said that amounts to one.
    await call("POST", `/api/projects/${projectId}/ask`, { question: "Any blockers?" });
    expect(index.queries.map((q) => q.text)).toEqual(["Any blockers?"]);
  });

  test("never looks at another project's meetings, however the evidence is found", async () => {
    const [mine, theirs] = [await processed(), await processed()];
    for (const question of ["When do we ship?", "Who was there?", "What was decided?"]) {
      const { evidence } = (await call("POST", `/api/projects/${mine.projectId}/ask`, { question })).body as AskResponse;
      expect([...new Set(evidence.map((e) => e.meeting.id))]).toEqual([mine.meetingId]);
    }

    // Their meeting, asked for through my project.
    const sneaky = await call("POST", `/api/projects/${mine.projectId}/ask`, { question: "When?", meetingId: theirs.meetingId });
    expect(sneaky.status).toBe(404);
  });

  test("does not search at all when the project has no meetings", async () => {
    let given: EvidenceBundle[] | undefined;
    answer = async (_question, evidence) => ((given = evidence), "The meetings don't answer that.");
    const { answer: got } = (await call("POST", `/api/projects/${await newProject()}/ask`, { question: "When?" })).body;
    expect(got.basis).toBe("unknown");
    expect(given).toEqual([]);
    expect(index.queries).toEqual([]);
  });

  test("a claim that was deleted after it was found is left out", async () => {
    const { projectId, meetingId } = await processed();
    await container.propositions.deleteByMeeting(meetingId);
    const { evidence, hits } = (await call("POST", `/api/projects/${projectId}/ask`, { question: "When do we ship?" })).body;
    expect([evidence, hits]).toEqual([[], []]);
  });

  test("refuses a question that is empty or too long", async () => {
    const projectId = await newProject();
    expect((await call("POST", `/api/projects/${projectId}/ask`, { question: "   " })).status).toBe(400);
    expect((await call("POST", `/api/projects/${projectId}/ask`, { question: "x".repeat(501) })).body.error.code).toBe("question_too_long");
  });

  test("everyone together has a daily limit", async () => {
    await start({ ASKS_PER_DAY: "2" });
    const projectId = await newProject();
    const statuses = [];
    for (const visitor of ["a", "b", "c"]) statuses.push((await call("POST", `/api/projects/${projectId}/ask`, { question: "When?" }, visitor)).status);
    expect(statuses).toEqual([200, 200, 429]);
  });
});

describe("errors", () => {
  const log = spyOn(console, "error");
  beforeEach(() => void log.mockImplementation(() => {}));
  afterEach(() => void log.mockReset());

  test("a model that is down is reported as that, without its address", async () => {
    const { projectId } = await processed();
    answer = async () => { throw new QwenProxyError(0, "proxy_unreachable", "Cannot reach qwen-proxy at http://10.0.0.7:8000"); };
    const response = await call("POST", `/api/projects/${projectId}/ask`, { question: "When?" });
    expect([response.status, response.body.error.code]).toEqual([503, "model_unavailable"]);
    expect(response.body.error.message).not.toContain("10.0.0.7");
  });

  test("a model that answers with something unusable is not reported as down", async () => {
    const { projectId } = await processed();
    answer = async () => { throw new QwenProxyError(502, "structured_output_invalid", "Model output did not match response_format after one retry"); };
    const response = await call("POST", `/api/projects/${projectId}/ask`, { question: "When?" });
    expect([response.status, response.body.error.code]).toEqual([502, "no_answer"]);
  });

  test("anything unexpected gives nothing away", async () => {
    const { projectId } = await processed();
    answer = async () => { throw new Error("password=hunter2"); };
    const response = await call("POST", `/api/projects/${projectId}/ask`, { question: "When?" });
    expect(response.status).toBe(500);
    expect(JSON.stringify(response.body)).not.toContain("hunter2");
    expect(log).toHaveBeenCalledTimes(1);
  });

  test("unknown ids, routes and bodies", async () => {
    expect((await call("GET", "/api/projects/nope/meetings")).status).toBe(404);
    expect((await call("GET", "/api/nope")).status).toBe(404);
    expect((await call("GET", "/api/meetings/%")).status).toBe(404);
    expect((await call("POST", "/api/projects", "{not json")).body.error.code).toBe("invalid_json");
    expect((await call("GET", `/api/projects/${await newProject()}/timeline`)).status).toBe(501);
    expect(log).not.toHaveBeenCalled();
  });
});

test("the samples are put in once, and again when their files have changed", async () => {
  const id = "ES2002a";
  const read = async () => ({ detail: MeetingDetailResponse.parse((await call("GET", `/api/meetings/${id}`)).body), indexed: index.claims.size });
  const count = await seedSamples(container);
  const { detail, indexed } = await read();
  expect(count).toBe(4);
  expect(detail.job?.status).toBe("completed");
  expect(indexed).toBeGreaterThan(detail.propositions.length);

  const create = spyOn(container.meetings, "create");
  await seedSamples(container);
  expect(create).not.toHaveBeenCalled();

  // As a start with an older version of the files would have left it.
  await container.meetings.delete(id);
  const older = detail.lines.map((line) => ({ ...line, text: line.text.replace("TV", "T_V_") }));
  await container.meetings.create({ ...detail.meeting, title: "Kickoff" }, older, id);
  create.mockClear();
  await seedSamples(container);
  expect(create).toHaveBeenCalledTimes(1);
  const again = await read();
  expect([again.detail.meeting.title, again.detail.lines, again.detail.propositions]).toEqual([detail.meeting.title, detail.lines, detail.propositions]);
  expect([again.detail.job?.status, again.indexed]).toEqual(["completed", indexed]);
});

test("settings tell the web app about the samples, the limits and where pasted text goes", async () => {
  expect(SettingsResponse.parse((await call("GET", "/api/settings")).body)).toEqual({
    sampleProjectId: null,
    limits: { transcriptChars: 100_000, questionChars: 500 },
    pasteNotice: null,
  });
  await start({ PASTE_NOTICE: "Goes to a hosted model." });
  await container.projects.create(SAMPLE_PROJECT, SAMPLE_PROJECT_ID);
  const { sampleProjectId, pasteNotice } = (await call("GET", "/api/settings")).body;
  expect([sampleProjectId, pasteNotice]).toEqual([SAMPLE_PROJECT_ID, "Goes to a hosted model."]);
});

test("without a built web app there is still the API", async () => {
  expect((await call("GET", "/")).status).toBe(404);
  expect((await call("GET", "/api/health")).body).toEqual({ status: "ok" });
});

test("everything outside /api is the web app, and only files that were built are served", async () => {
  const dir = await mkdtemp(join(tmpdir(), "meetai-web-"));
  try {
    await Bun.write(join(dir, "dist", "index.html"), "<title>app</title>");
    await Bun.write(join(dir, "dist", "assets", "app-1a2b.js"), "run()");
    await Bun.write(join(dir, "secret.txt"), "secret");
    await start({}, join(dir, "dist"));

    const page = await call("GET", "/");
    expect([page.status, page.body]).toEqual([200, "<title>app</title>"]);
    expect(page.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect((await call("GET", "/meetings/ES2002a")).body).toBe("<title>app</title>");
    expect((await call("GET", "/assets/app-1a2b.js")).headers.get("cache-control")).toContain("immutable");
    for (const path of ["/secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/assets/gone.js"]) {
      const response = await call("GET", path);
      expect(response.body).not.toBe("secret");
      expect(response.status).toBe(404);
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
