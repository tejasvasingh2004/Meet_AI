/**
 * One behavioural suite, run against every store backend: the in-memory
 * stores are the reference, and the Postgres stores must agree with them.
 *
 * The Postgres run needs a server and skips unless `TEST_DATABASE_URL` is set.
 * It is destructive: every `meetai_` table in that database is dropped first.
 * Do not point it at a database you want to keep.
 */

import { SQL } from "bun";
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { JobStore, MeetingStore, NewProposition, ProjectStore, PropositionStore, TranscriptLine } from "@meetai/core";
import { InMemoryJobStore, InMemoryMeetingStore, InMemoryProjectStore, InMemoryPropositionStore } from "../src/stores.ts";
import { openPgStores, type PgStores } from "../src/pg-stores.ts";

/**
 * What `promise` rejected with. Used instead of `expect(promise).rejects`, which
 * waits by running the event loop synchronously and so never sees the reply a
 * `Bun.sql` query is waiting for: the test hangs (Bun 1.3.14 on Windows).
 */
async function rejection(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected a rejection");
}

type Stores = { projects: ProjectStore; meetings: MeetingStore; jobs: JobStore; propositions: PropositionStore };

const line = (index: number, speaker: string, text: string): TranscriptLine => ({
  index,
  speaker,
  date: "2026-09-07",
  time: `15:0${index}`,
  text,
});

const LINES = [line(0, "Rahul", "I'll finish the payment API by Friday."), line(1, "Yash", "Okay."), line(2, "Rahul", "Docs are late.")];

function claim(meetingId: string, windowIndex: number, text: string): NewProposition {
  return {
    meetingId,
    windowIndex,
    text,
    type: "commitment",
    speaker: "Rahul",
    confidence: 0.9,
    evidence: { meetingId, lineIndexes: [0] },
    extractorVersion: "test",
    extractedAt: "2026-09-07T15:00:00.000Z",
  };
}

function suite(name: string, open: () => Promise<Stores>, skip = false) {
  describe.skipIf(skip)(name, () => {
    let s: Stores;
    beforeEach(async () => {
      s = await open();
    });

    test("projects round-trip and list", async () => {
      const p = await s.projects.create({ name: "Payments", members: ["Rahul"] });
      expect(await s.projects.get(p.id)).toEqual(p);
      expect((await s.projects.list()).map((x) => x.id)).toContain(p.id);
      expect(await s.projects.get("missing")).toBeNull();
    });

    test("meetings derive lineCount and hydrate lines in index order", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: ["Rahul", "Yash"] }, LINES);
      expect(m.lineCount).toBe(3);
      expect(await s.meetings.getTranscript(m.id)).toEqual(LINES);
      // Duplicates collapse, order is by index, out-of-range indexes are dropped.
      expect((await s.meetings.getLines(m.id, [2, 0, 2, 9])).map((l) => l.index)).toEqual([0, 2]);
    });

    test("meetings list by project, oldest first", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const other = await s.projects.create({ name: "Other", members: [] });
      const later = await s.meetings.create({ projectId: p.id, title: "Later", heldAt: "2026-09-14", participants: [] }, LINES);
      const earlier = await s.meetings.create({ projectId: p.id, title: "Earlier", heldAt: "2026-09-07", participants: [] }, LINES);
      await s.meetings.create({ projectId: other.id, title: "Elsewhere", heldAt: "2026-09-01", participants: [] }, LINES);
      expect((await s.meetings.listByProject(p.id)).map((m) => m.id)).toEqual([earlier.id, later.id]);
    });

    test("jobs patch and return the latest per meeting", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: [] }, LINES);
      const first = await s.jobs.create(m.id);
      expect(first).toMatchObject({ status: "pending", stage: null, attempts: 0, error: null });
      const updated = await s.jobs.update(first.id, { status: "processing", stage: "extract", attempts: 1 });
      expect(updated).toMatchObject({ status: "processing", stage: "extract", attempts: 1 });
      expect(await s.jobs.get(first.id)).toEqual(updated);
      await Bun.sleep(2);
      const second = await s.jobs.create(m.id);
      expect((await s.jobs.getByMeeting(m.id))?.id).toBe(second.id);
      expect(await rejection(s.jobs.update("missing", { status: "failed" }))).toContain("missing");
    });

    test("a given id is kept, and cannot be taken twice", async () => {
      const p = await s.projects.create({ name: "Sample", members: [] }, "sample");
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: [] }, LINES, "ES2002a");
      expect([p.id, m.id]).toEqual(["sample", "ES2002a"]);
      expect(await rejection(s.projects.create({ name: "Other", members: [] }, "sample"))).toMatch(/exists|duplicate/);
      expect(await rejection(s.meetings.create({ projectId: p.id, title: "Other", heldAt: "2026-09-07", participants: [] }, LINES, "ES2002a"))).toMatch(
        /exists|duplicate/,
      );
      expect((await s.projects.get("sample"))?.name).toBe("Sample");
    });

    test("unfinished jobs are the pending and processing ones, oldest first", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: [] }, LINES);
      const jobs = [];
      for (const status of ["completed", "processing", "failed", "pending"] as const) {
        const job = await s.jobs.create(m.id);
        jobs.push(await s.jobs.update(job.id, { status }));
        await Bun.sleep(2);
      }
      expect((await s.jobs.listUnfinished()).map((j) => j.id)).toEqual([jobs[1]!.id, jobs[3]!.id]);
    });

    test("saveMany assigns stable ids and replaces a window whole", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: [] }, LINES);
      const first = await s.propositions.saveMany([claim(m.id, 0, "a"), claim(m.id, 0, "b"), claim(m.id, 1, "c")]);
      expect(first.map((x) => x.id)).toEqual([`${m.id}.w0.p0`, `${m.id}.w0.p1`, `${m.id}.w1.p0`]);

      // A retried window 0 with fewer claims: its leftover must not survive, window 1 is untouched.
      await s.propositions.saveMany([claim(m.id, 0, "a2")]);
      const all = await s.propositions.listByMeeting(m.id);
      expect(all.map((x) => [x.id, x.text])).toEqual([
        [`${m.id}.w0.p0`, "a2"],
        [`${m.id}.w1.p0`, "c"],
      ]);
    });

    test("a meeting is deleted with its jobs and claims, and nothing else goes", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const make = (title: string) => s.meetings.create({ projectId: p.id, title, heldAt: "2026-09-07", participants: [] }, LINES);
      const [gone, kept] = [await make("Gone"), await make("Kept")];
      const jobs = [await s.jobs.create(gone.id), await s.jobs.create(kept.id)];
      await s.propositions.saveMany([claim(gone.id, 0, "a"), claim(kept.id, 0, "b")]);

      await s.propositions.deleteByMeeting(gone.id);
      await s.jobs.deleteByMeeting(gone.id);
      await s.meetings.delete(gone.id);

      expect([await s.meetings.get(gone.id), await s.jobs.get(jobs[0]!.id)]).toEqual([null, null]);
      expect(await s.meetings.getTranscript(gone.id)).toEqual([]);
      expect((await s.meetings.listByProject(p.id)).map((m) => m.id)).toEqual([kept.id]);
      expect((await s.propositions.listByProject(p.id)).map((x) => x.text)).toEqual(["b"]);
      expect(await s.jobs.get(jobs[1]!.id)).not.toBeNull();
    });

    test("getMany keeps request order and skips unknown ids; listByProject scopes", async () => {
      const p = await s.projects.create({ name: "Payments", members: [] });
      const other = await s.projects.create({ name: "Other", members: [] });
      const m = await s.meetings.create({ projectId: p.id, title: "Monday", heldAt: "2026-09-07", participants: [] }, LINES);
      const o = await s.meetings.create({ projectId: other.id, title: "Else", heldAt: "2026-09-07", participants: [] }, LINES);
      const [a, b] = await s.propositions.saveMany([claim(m.id, 0, "a"), claim(m.id, 0, "b")]);
      await s.propositions.saveMany([claim(o.id, 0, "x")]);
      expect((await s.propositions.getMany([b!.id, "missing", a!.id])).map((x) => x.text)).toEqual(["b", "a"]);
      expect((await s.propositions.listByProject(p.id)).map((x) => x.text)).toEqual(["a", "b"]);
    });
  });
}

suite("in-memory stores", async () => {
  const meetings = new InMemoryMeetingStore();
  return {
    projects: new InMemoryProjectStore(),
    meetings,
    jobs: new InMemoryJobStore(),
    propositions: new InMemoryPropositionStore(meetings),
  };
});

const TEST_URL = process.env.TEST_DATABASE_URL;
let pg: PgStores | undefined;
suite(
  "postgres stores",
  async () => {
    await pg?.close();
    const admin = new SQL(TEST_URL!);
    await admin.unsafe(
      "DROP TABLE IF EXISTS meetai_propositions, meetai_jobs, meetai_meetings, meetai_projects CASCADE",
    );
    await admin.close();
    pg = await openPgStores(TEST_URL!);
    return pg;
  },
  TEST_URL === undefined,
);
afterAll(async () => {
  await pg?.close();
});

test.skipIf(TEST_URL === undefined)("postgres stores keep records as JSON objects, not as encoded strings", async () => {
  const stores = await openPgStores(TEST_URL!);
  const sql = new SQL(TEST_URL!);
  try {
    const p = await stores.projects.create({ name: 'Quotes " and \\ backslashes', members: [] });
    const rows = await sql.unsafe("SELECT jsonb_typeof(data) AS kind, data->>'name' AS name FROM meetai_projects WHERE id = $1", [p.id]);
    expect([...rows]).toEqual([{ kind: "object", name: 'Quotes " and \\ backslashes' }]);
  } finally {
    await sql.close();
    await stores.close();
  }
});

test.skipIf(TEST_URL === undefined)("opening the stores from several processes at once does not race on the schema", async () => {
  const opened = await Promise.all(Array.from({ length: 5 }, () => openPgStores(TEST_URL!)));
  await Promise.all(opened.map((s) => s.close()));
});
