/**
 * The four stores on Postgres, reached through `Bun.sql` — the same server the
 * retrieval index uses (`DATABASE_URL`), in tables prefixed `meetai_`.
 *
 * Each record is kept whole as `jsonb` next to the few columns it is looked up
 * or ordered by. The domain shapes are owned by @meetai/core and change there;
 * keeping the record as JSON means a new optional field does not need a
 * migration here, and nothing read back carries a driver type (timestamps are
 * the ISO strings the schemas say they are, never `Date`).
 *
 * Behaviour matches the `InMemory*` stores, which are the reference: same id
 * scheme, same ordering, same idempotence (`stores.test.ts` runs one suite
 * against both).
 */

import { SQL } from "bun";
import type {
  Id,
  JobPatch,
  JobStore,
  Meeting,
  MeetingStore,
  NewMeeting,
  NewProject,
  NewProposition,
  ProcessingJob,
  Project,
  ProjectStore,
  Proposition,
  PropositionStore,
  TranscriptLine,
} from "@meetai/core";
import { withIds, windowKeys } from "./stores.ts";

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meetai_projects (
     id text PRIMARY KEY,
     created_at text NOT NULL,
     data jsonb NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS meetai_meetings (
     id text PRIMARY KEY,
     project_id text NOT NULL REFERENCES meetai_projects(id) ON DELETE CASCADE,
     held_at text NOT NULL,
     created_at text NOT NULL,
     data jsonb NOT NULL,
     lines jsonb NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS meetai_meetings_project ON meetai_meetings (project_id)`,
  `CREATE TABLE IF NOT EXISTS meetai_jobs (
     id text PRIMARY KEY,
     meeting_id text NOT NULL REFERENCES meetai_meetings(id) ON DELETE CASCADE,
     created_at text NOT NULL,
     data jsonb NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS meetai_jobs_meeting ON meetai_jobs (meeting_id)`,
  `CREATE TABLE IF NOT EXISTS meetai_propositions (
     id text PRIMARY KEY,
     meeting_id text NOT NULL REFERENCES meetai_meetings(id) ON DELETE CASCADE,
     window_index int NOT NULL,
     position int NOT NULL,
     data jsonb NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS meetai_propositions_window ON meetai_propositions (meeting_id, window_index)`,
];

/** Arbitrary but fixed: whoever holds it is creating this package's tables. */
const SCHEMA_LOCK = 7_201_104;

type Q = <T>(text: string, params?: readonly unknown[]) => Promise<T[]>;

const now = (): string => new Date().toISOString();

/**
 * Values go in as JSON text cast in SQL (`$1::text::jsonb`) and come back
 * parsed. The double cast is deliberate: a string bound straight to `::jsonb`
 * is encoded again by the driver and stored as one JSON *string*, which reads
 * back fine and silently defeats every jsonb operator.
 */
function json<T>(value: unknown): T {
  return value as T;
}

export type PgStores = {
  projects: ProjectStore;
  meetings: MeetingStore;
  jobs: JobStore;
  propositions: PropositionStore;
  close(): Promise<void>;
};

/** Opens the pool and creates the tables if they are missing. Idempotent. */
export async function openPgStores(url: string): Promise<PgStores> {
  if (!/^postgres(ql)?:\/\//.test(url)) throw new Error("url must be a postgres:// connection string");
  const sql = new SQL(url);
  const q: Q = async <T>(text: string, params: readonly unknown[] = []) => await sql.unsafe<T[]>(text, [...params]);
  try {
    await sql.begin(async (tx) => {
      // Two processes starting together would race on CREATE TABLE IF NOT EXISTS.
      await tx.unsafe(`SELECT pg_advisory_xact_lock(${SCHEMA_LOCK})`);
      for (const statement of SCHEMA) await tx.unsafe(statement);
    });
  } catch (error) {
    await sql.close();
    throw error;
  }
  return {
    projects: new PgProjectStore(q),
    meetings: new PgMeetingStore(q),
    jobs: new PgJobStore(q),
    propositions: new PgPropositionStore(q, sql),
    close: () => sql.close(),
  };
}

class PgProjectStore implements ProjectStore {
  constructor(private readonly q: Q) {}

  async create(input: NewProject, id: Id = crypto.randomUUID()): Promise<Project> {
    const project: Project = { ...input, id, createdAt: now() };
    await this.q(`INSERT INTO meetai_projects (id, created_at, data) VALUES ($1, $2, $3::text::jsonb)`, [
      project.id,
      project.createdAt,
      JSON.stringify(project),
    ]);
    return project;
  }
  async get(id: Id): Promise<Project | null> {
    const [row] = await this.q<{ data: unknown }>(`SELECT data FROM meetai_projects WHERE id = $1`, [id]);
    return row ? json<Project>(row.data) : null;
  }
  async list(): Promise<Project[]> {
    const rows = await this.q<{ data: unknown }>(`SELECT data FROM meetai_projects ORDER BY created_at, id`);
    return rows.map((r) => json<Project>(r.data));
  }
}

class PgMeetingStore implements MeetingStore {
  constructor(private readonly q: Q) {}

  async create(input: NewMeeting, lines: TranscriptLine[], id: Id = crypto.randomUUID()): Promise<Meeting> {
    const meeting: Meeting = { ...input, id, lineCount: lines.length, createdAt: now() };
    await this.q(
      `INSERT INTO meetai_meetings (id, project_id, held_at, created_at, data, lines)
       VALUES ($1, $2, $3, $4, $5::text::jsonb, $6::text::jsonb)`,
      [meeting.id, meeting.projectId, meeting.heldAt, meeting.createdAt, JSON.stringify(meeting), JSON.stringify(lines)],
    );
    return meeting;
  }
  async get(id: Id): Promise<Meeting | null> {
    const [row] = await this.q<{ data: unknown }>(`SELECT data FROM meetai_meetings WHERE id = $1`, [id]);
    return row ? json<Meeting>(row.data) : null;
  }
  async listByProject(projectId: Id): Promise<Meeting[]> {
    const rows = await this.q<{ data: unknown }>(
      `SELECT data FROM meetai_meetings WHERE project_id = $1 ORDER BY held_at, created_at, id`,
      [projectId],
    );
    return rows.map((r) => json<Meeting>(r.data));
  }
  async getTranscript(meetingId: Id): Promise<TranscriptLine[]> {
    const [row] = await this.q<{ lines: unknown }>(`SELECT lines FROM meetai_meetings WHERE id = $1`, [meetingId]);
    return row ? json<TranscriptLine[]>(row.lines) : [];
  }
  async getLines(meetingId: Id, indexes: number[]): Promise<TranscriptLine[]> {
    const lines = await this.getTranscript(meetingId);
    return [...new Set(indexes)]
      .sort((a, b) => a - b)
      .flatMap((i) => (lines[i] ? [lines[i]!] : []));
  }
  async delete(id: Id): Promise<void> {
    await this.q(`DELETE FROM meetai_meetings WHERE id = $1`, [id]);
  }
}

class PgJobStore implements JobStore {
  constructor(private readonly q: Q) {}

  async create(meetingId: Id): Promise<ProcessingJob> {
    const at = now();
    const job: ProcessingJob = {
      id: crypto.randomUUID(),
      meetingId,
      status: "pending",
      stage: null,
      progress: null,
      attempts: 0,
      error: null,
      createdAt: at,
      updatedAt: at,
    };
    await this.q(`INSERT INTO meetai_jobs (id, meeting_id, created_at, data) VALUES ($1, $2, $3, $4::text::jsonb)`, [
      job.id,
      meetingId,
      at,
      JSON.stringify(job),
    ]);
    return job;
  }
  async get(id: Id): Promise<ProcessingJob | null> {
    const [row] = await this.q<{ data: unknown }>(`SELECT data FROM meetai_jobs WHERE id = $1`, [id]);
    return row ? json<ProcessingJob>(row.data) : null;
  }
  async getByMeeting(meetingId: Id): Promise<ProcessingJob | null> {
    const [row] = await this.q<{ data: unknown }>(
      `SELECT data FROM meetai_jobs WHERE meeting_id = $1 ORDER BY created_at DESC, id DESC LIMIT 1`,
      [meetingId],
    );
    return row ? json<ProcessingJob>(row.data) : null;
  }
  async listUnfinished(): Promise<ProcessingJob[]> {
    const rows = await this.q<{ data: unknown }>(
      `SELECT data FROM meetai_jobs WHERE data->>'status' IN ('pending', 'processing') ORDER BY created_at, id`,
    );
    return rows.map((r) => json<ProcessingJob>(r.data));
  }
  async update(id: Id, patch: JobPatch): Promise<ProcessingJob> {
    const current = await this.get(id);
    if (!current) throw new Error(`job ${id} does not exist`);
    const next: ProcessingJob = { ...current, ...patch, updatedAt: now() };
    await this.q(`UPDATE meetai_jobs SET data = $2::text::jsonb WHERE id = $1`, [id, JSON.stringify(next)]);
    return next;
  }
  async deleteByMeeting(meetingId: Id): Promise<void> {
    await this.q(`DELETE FROM meetai_jobs WHERE meeting_id = $1`, [meetingId]);
  }
}

class PgPropositionStore implements PropositionStore {
  constructor(
    private readonly q: Q,
    private readonly sql: SQL,
  ) {}

  async saveMany(input: NewProposition[]): Promise<Proposition[]> {
    const saved = withIds(input);
    // Replace whole windows atomically: a retried window can produce fewer
    // claims than the first attempt, and its leftovers must not survive.
    await this.sql.begin(async (tx) => {
      for (const { meetingId, windowIndex } of windowKeys(input)) {
        await tx.unsafe(`DELETE FROM meetai_propositions WHERE meeting_id = $1 AND window_index = $2`, [meetingId, windowIndex]);
      }
      for (const p of saved) {
        const position = Number(/\.p(\d+)$/.exec(p.id)?.[1] ?? 0);
        await tx.unsafe(
          `INSERT INTO meetai_propositions (id, meeting_id, window_index, position, data) VALUES ($1, $2, $3, $4, $5::text::jsonb)`,
          [p.id, p.meetingId, p.windowIndex, position, JSON.stringify(p)],
        );
      }
    });
    return saved;
  }
  async getMany(ids: Id[]): Promise<Proposition[]> {
    if (ids.length === 0) return [];
    const rows = await this.q<{ id: string; data: unknown }>(
      `SELECT id, data FROM meetai_propositions WHERE id IN (SELECT jsonb_array_elements_text($1::text::jsonb))`,
      [JSON.stringify(ids)],
    );
    const byId = new Map(rows.map((r) => [r.id, json<Proposition>(r.data)]));
    return ids.flatMap((id) => byId.get(id) ?? []);
  }
  async listByMeeting(meetingId: Id): Promise<Proposition[]> {
    const rows = await this.q<{ data: unknown }>(
      `SELECT data FROM meetai_propositions WHERE meeting_id = $1 ORDER BY window_index, position`,
      [meetingId],
    );
    return rows.map((r) => json<Proposition>(r.data));
  }
  async listByProject(projectId: Id): Promise<Proposition[]> {
    const rows = await this.q<{ data: unknown }>(
      `SELECT p.data FROM meetai_propositions p JOIN meetai_meetings m ON m.id = p.meeting_id
       WHERE m.project_id = $1 ORDER BY p.meeting_id, p.window_index, p.position`,
      [projectId],
    );
    return rows.map((r) => json<Proposition>(r.data));
  }
  async deleteByMeeting(meetingId: Id): Promise<void> {
    await this.q(`DELETE FROM meetai_propositions WHERE meeting_id = $1`, [meetingId]);
  }
}
