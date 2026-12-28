/**
 * The sample meetings: what they are called, and where their files are. See
 * ATTRIBUTION.md for the source and licence.
 *
 * Each meeting has a transcript (`meetings/`, written by convert-ami.ts) and
 * the claims a model extracted from it (`claims/`, written by extract.ts).
 * Both are checked in: the demo opens with real extracted meetings without
 * spending any model time, and the claims have the same ids on every
 * installation, which is what lets an eval name the ones it expects.
 */

import { join } from "node:path";
import { ProcessingJob, Proposition, type NewProject } from "@meetai/core";

export type SampleSpec = {
  /** AMI's own name for the meeting, and its id in the demo. */
  id: string;
  title: string;
  heldAt: string;
  /** Assumed: AMI records the date and the elapsed time, not the start. */
  start: string;
};

/** ES2002 is one design team's four-meeting series: kickoff, functional, conceptual and detailed design. */
export const SAMPLES: SampleSpec[] = [
  { id: "ES2002a", title: "Remote control design — kickoff", heldAt: "2004-12-13", start: "09:00" },
  { id: "ES2002b", title: "Remote control design — functional design", heldAt: "2004-12-13", start: "10:00" },
  { id: "ES2002c", title: "Remote control design — conceptual design", heldAt: "2004-12-13", start: "11:00" },
  { id: "ES2002d", title: "Remote control design — detailed design", heldAt: "2004-12-13", start: "13:00" },
];

export const SAMPLE_PROJECT_ID = "sample";
export const SAMPLE_PROJECT: NewProject = {
  name: "Remote control design (AMI corpus)",
  members: ["Project Manager", "Industrial Designer", "UI Designer", "Marketing Expert"],
};

export const transcriptPath = (id: string): string => join(import.meta.dir, "meetings", `${id}.txt`);
export const claimsPath = (id: string): string => join(import.meta.dir, "claims", `${id}.json`);

/** One file under `claims/`. Finished when `progress.done` equals `progress.total`. */
export type SampleClaims = { progress: NonNullable<ProcessingJob["progress"]>; claims: Proposition[] };

export async function readClaims(id: string): Promise<SampleClaims | null> {
  const file = Bun.file(claimsPath(id));
  if (!(await file.exists())) return null;
  const { progress, claims } = (await file.json()) as Record<keyof SampleClaims, unknown>;
  return { progress: ProcessingJob.shape.progress.unwrap().parse(progress), claims: Proposition.array().parse(claims) };
}
