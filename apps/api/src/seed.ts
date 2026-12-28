/**
 * Puts the sample meetings into this installation's database: the transcript,
 * the claims that were extracted from it ahead of time, and a job that says it
 * is done. Runs at every start and only does what is missing, so a visitor
 * always finds processed meetings and no start pays for them twice.
 *
 * The claims are not extracted here, but they are embedded here: vectors
 * belong to the embedding model of the installation.
 */

import { parseTranscript, speakersOf } from "@meetai/core";
import { readClaims, SAMPLE_PROJECT, SAMPLE_PROJECT_ID, SAMPLES, transcriptPath, type SampleClaims, type SampleSpec } from "../demo/samples.ts";
import type { Container } from "./container.ts";

type Stores = Pick<Container, "projects" | "meetings" | "jobs" | "propositions" | "indexer">;

/** Returns how many sample meetings there are. One whose claims were never finished is left out. */
export async function seedSamples(c: Stores): Promise<number> {
  const ready: Array<{ spec: SampleSpec; sample: SampleClaims }> = [];
  for (const spec of SAMPLES) {
    const sample = await readClaims(spec.id);
    if (sample && sample.progress.done === sample.progress.total) ready.push({ spec, sample });
  }
  if (ready.length === 0) return 0;
  if (!(await c.projects.get(SAMPLE_PROJECT_ID))) await c.projects.create(SAMPLE_PROJECT, SAMPLE_PROJECT_ID);
  for (const { spec, sample } of ready) await seedMeeting(c, spec, sample);
  return ready.length;
}

async function seedMeeting(c: Stores, spec: SampleSpec, { claims, progress }: SampleClaims): Promise<void> {
  if (!(await c.meetings.get(spec.id))) {
    const { lines } = parseTranscript(await Bun.file(transcriptPath(spec.id)).text());
    const { title, heldAt } = spec;
    await c.meetings.create({ projectId: SAMPLE_PROJECT_ID, title, heldAt, participants: speakersOf(lines) }, lines, spec.id);
  }

  const stored = await c.propositions.listByMeeting(spec.id);
  if (!Bun.deepEquals(stored, claims)) {
    // The samples were extracted again since. What is there belongs to the earlier run.
    await c.indexer.remove(stored.map((claim) => claim.id));
    await c.propositions.deleteByMeeting(spec.id);
    await c.propositions.saveMany(claims);
  }
  await c.indexer.index(claims);

  const job = (await c.jobs.getByMeeting(spec.id)) ?? (await c.jobs.create(spec.id));
  if (job.status !== "completed") await c.jobs.update(job.id, { status: "completed", stage: "index", progress });
}
