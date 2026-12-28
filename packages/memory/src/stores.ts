/**
 * Persistence. Four small stores, each an interface from @meetai/core, each
 * implemented once per backend: `InMemory*` here (plain Maps — the reference
 * implementation and what the tests and a database-less run use) and `Pg*` in
 * `pg-stores.ts`. Both backends share the id scheme below, so a proposition
 * keeps its id whichever store holds it.
 */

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

const now = (): string => new Date().toISOString();

/**
 * Proposition ids are derived, not random: (meeting, window, position in the
 * window's output). Saving a window again therefore *replaces* its claims under
 * the same ids — the idempotence `PropositionStore.saveMany` promises — and the
 * search index, which is keyed by proposition id, stays in step without a
 * separate delete.
 */
export function propositionId(p: Pick<NewProposition, "meetingId" | "windowIndex">, position: number): Id {
  return `${p.meetingId}.w${p.windowIndex}.p${position}`;
}

/** Assigns ids per (meeting, window) group, in input order. */
export function withIds(input: NewProposition[]): Proposition[] {
  const positions = new Map<string, number>();
  return input.map((p) => {
    const key = `${p.meetingId}\u0000${p.windowIndex}`;
    const position = positions.get(key) ?? 0;
    positions.set(key, position + 1);
    return { ...p, id: propositionId(p, position) };
  });
}

/** The (meeting, window) groups a batch touches, which `saveMany` replaces whole. */
export function windowKeys(input: NewProposition[]): Array<{ meetingId: Id; windowIndex: number }> {
  const seen = new Map<string, { meetingId: Id; windowIndex: number }>();
  for (const p of input) seen.set(`${p.meetingId}\u0000${p.windowIndex}`, { meetingId: p.meetingId, windowIndex: p.windowIndex });
  return [...seen.values()];
}

export class InMemoryProjectStore implements ProjectStore {
  readonly #projects = new Map<Id, Project>();

  async create(input: NewProject, id: Id = crypto.randomUUID()): Promise<Project> {
    if (this.#projects.has(id)) throw new Error(`project ${id} already exists`);
    const project: Project = { ...input, members: [...input.members], id, createdAt: now() };
    this.#projects.set(project.id, project);
    return { ...project };
  }
  async get(id: Id): Promise<Project | null> {
    const p = this.#projects.get(id);
    return p ? { ...p } : null;
  }
  async list(): Promise<Project[]> {
    return [...this.#projects.values()].map((p) => ({ ...p }));
  }
}

export class InMemoryMeetingStore implements MeetingStore {
  readonly #meetings = new Map<Id, Meeting>();
  readonly #lines = new Map<Id, TranscriptLine[]>();

  async create(input: NewMeeting, lines: TranscriptLine[], id: Id = crypto.randomUUID()): Promise<Meeting> {
    if (this.#meetings.has(id)) throw new Error(`meeting ${id} already exists`);
    const meeting: Meeting = {
      ...input,
      participants: [...input.participants],
      id,
      lineCount: lines.length,
      createdAt: now(),
    };
    this.#meetings.set(meeting.id, meeting);
    this.#lines.set(meeting.id, lines.map((l) => ({ ...l })));
    return { ...meeting };
  }
  async get(id: Id): Promise<Meeting | null> {
    const m = this.#meetings.get(id);
    return m ? { ...m } : null;
  }
  async listByProject(projectId: Id): Promise<Meeting[]> {
    return [...this.#meetings.values()]
      .filter((m) => m.projectId === projectId)
      .sort((a, b) => a.heldAt.localeCompare(b.heldAt) || a.createdAt.localeCompare(b.createdAt))
      .map((m) => ({ ...m }));
  }
  async getTranscript(meetingId: Id): Promise<TranscriptLine[]> {
    return (this.#lines.get(meetingId) ?? []).map((l) => ({ ...l }));
  }
  async getLines(meetingId: Id, indexes: number[]): Promise<TranscriptLine[]> {
    const lines = this.#lines.get(meetingId) ?? [];
    return [...new Set(indexes)]
      .sort((a, b) => a - b)
      .flatMap((i) => (lines[i] ? [{ ...lines[i]! }] : []));
  }
  async delete(id: Id): Promise<void> {
    this.#meetings.delete(id);
    this.#lines.delete(id);
  }
}

export class InMemoryJobStore implements JobStore {
  readonly #jobs = new Map<Id, ProcessingJob>();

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
    this.#jobs.set(job.id, job);
    return { ...job };
  }
  async get(id: Id): Promise<ProcessingJob | null> {
    const j = this.#jobs.get(id);
    return j ? { ...j } : null;
  }
  async getByMeeting(meetingId: Id): Promise<ProcessingJob | null> {
    const jobs = [...this.#jobs.values()].filter((j) => j.meetingId === meetingId);
    const latest = jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
    return latest ? { ...latest } : null;
  }
  async listUnfinished(): Promise<ProcessingJob[]> {
    return [...this.#jobs.values()]
      .filter((j) => j.status === "pending" || j.status === "processing")
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      .map((j) => ({ ...j }));
  }
  async update(id: Id, patch: JobPatch): Promise<ProcessingJob> {
    const job = this.#jobs.get(id);
    if (!job) throw new Error(`job ${id} does not exist`);
    const next: ProcessingJob = { ...job, ...patch, updatedAt: now() };
    this.#jobs.set(id, next);
    return { ...next };
  }
  async deleteByMeeting(meetingId: Id): Promise<void> {
    for (const [id, j] of this.#jobs) if (j.meetingId === meetingId) this.#jobs.delete(id);
  }
}

export class InMemoryPropositionStore implements PropositionStore {
  readonly #props = new Map<Id, Proposition>();
  readonly #meetings: MeetingStore;

  /** Propositions carry a meeting, not a project; the meeting store answers which project that is. */
  constructor(meetings: MeetingStore) {
    this.#meetings = meetings;
  }

  async saveMany(input: NewProposition[]): Promise<Proposition[]> {
    for (const { meetingId, windowIndex } of windowKeys(input)) {
      for (const [id, p] of this.#props) {
        if (p.meetingId === meetingId && p.windowIndex === windowIndex) this.#props.delete(id);
      }
    }
    const saved = withIds(input);
    for (const p of saved) this.#props.set(p.id, p);
    return saved.map((p) => ({ ...p }));
  }
  async getMany(ids: Id[]): Promise<Proposition[]> {
    return ids.flatMap((id) => {
      const p = this.#props.get(id);
      return p ? [{ ...p }] : [];
    });
  }
  async listByMeeting(meetingId: Id): Promise<Proposition[]> {
    return [...this.#props.values()].filter((p) => p.meetingId === meetingId).sort(byPosition);
  }
  async listByProject(projectId: Id): Promise<Proposition[]> {
    const meetings = new Set((await this.#meetings.listByProject(projectId)).map((m) => m.id));
    return [...this.#props.values()].filter((p) => meetings.has(p.meetingId)).sort(byPosition);
  }
  async deleteByMeeting(meetingId: Id): Promise<void> {
    for (const [id, p] of this.#props) if (p.meetingId === meetingId) this.#props.delete(id);
  }
}

/** Transcript order: window, then position within the window. */
function byPosition(a: Proposition, b: Proposition): number {
  return a.meetingId.localeCompare(b.meetingId) || a.windowIndex - b.windowIndex || positionOf(a) - positionOf(b);
}

function positionOf(p: Proposition): number {
  const m = /\.p(\d+)$/.exec(p.id);
  return m ? Number(m[1]) : 0;
}
