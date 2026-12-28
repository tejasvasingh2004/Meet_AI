/**
 * Puts the sample meetings through the real pipeline, with whichever model the
 * proxy serves, and keeps the claims in `claims/<id>.json`.
 *
 *   bun run --filter @meetai/api demo:extract -- [ES2002a ...]
 *
 * This is `processMeeting` with in-memory stores, not a second extraction path:
 * the samples show what a pasted meeting would have got. The file is written
 * after every window, so a run can be stopped and continued. To redo a
 * meeting, delete its file first.
 */

import { createExtractor } from "@meetai/ai";
import { parseTranscript, speakersOf, type Extractor } from "@meetai/core";
import { processMeeting } from "@meetai/ingestion";
import { InMemoryJobStore, InMemoryMeetingStore, InMemoryPropositionStore, NoopProjectMemory } from "@meetai/memory";
import { QwenProxyClient } from "@meetai/proxy/client";
import { claimsPath, readClaims, SAMPLE_PROJECT_ID, SAMPLES, transcriptPath, type SampleClaims, type SampleSpec } from "./samples.ts";

const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

async function extractSample(spec: SampleSpec, extractor: Extractor): Promise<void> {
  const earlier = await readClaims(spec.id);
  const meetings = new InMemoryMeetingStore();
  const propositions = new InMemoryPropositionStore(meetings);
  // The pipeline reports progress right after saving a window's claims, so that is the moment to write the file.
  const jobs = new (class extends InMemoryJobStore {
    override async update(...[id, patch]: Parameters<InMemoryJobStore["update"]>) {
      const job = await super.update(id, patch);
      if (patch.progress && patch.progress.done > (earlier?.progress.done ?? 0)) {
        const file: SampleClaims = { progress: patch.progress, claims: await propositions.listByMeeting(job.meetingId) };
        await Bun.write(claimsPath(spec.id), `${JSON.stringify(file, null, 2)}\n`);
      }
      return job;
    }
  })();

  const { lines } = parseTranscript(await Bun.file(transcriptPath(spec.id)).text());
  const meeting = await meetings.create(
    { projectId: SAMPLE_PROJECT_ID, title: spec.title, heldAt: spec.heldAt, participants: speakersOf(lines) },
    lines,
    spec.id,
  );
  const job = await jobs.create(meeting.id);
  if (earlier) {
    await propositions.saveMany(earlier.claims);
    await jobs.update(job.id, { progress: earlier.progress });
    console.log(`${spec.id}: ${earlier.progress.done}/${earlier.progress.total} windows already extracted`);
    if (earlier.progress.done === earlier.progress.total) return;
  }

  const logging: Extractor = {
    version: extractor.version,
    async extract(request, options) {
      const label = `${spec.id} window ${request.window.index + 1}/${request.window.total}`;
      try {
        const result = await extractor.extract(request, options);
        const { hops, toolCalls, ms } = result.usage;
        const tools = Object.entries(toolCalls).map(([name, n]) => `${name}×${n}`).join(" ");
        console.log(`${label}: ${result.propositions.length} claims in ${seconds(ms)}, ${hops} turns ${tools}`);
        for (const p of result.propositions) console.log(`    [${p.type}] ${p.speaker ?? "—"}: ${p.text}`);
        return result;
      } catch (error) {
        console.log(`${label}: ${error instanceof Error ? error.message : String(error)}`);
        throw error;
      }
    },
  };

  await processMeeting(
    {
      meetings,
      jobs,
      propositions,
      extractor: logging,
      memory: new NoopProjectMemory(),
      // Embedding belongs to the installation, not to the sample: the seeder indexes these claims with its own model.
      indexer: { index: async () => {}, remove: async () => {} },
    },
    job.id,
  );
  const done = await jobs.get(job.id);
  if (done?.status !== "completed") throw new Error(`${spec.id}: ${done?.error ?? "did not complete"}`);
  console.log(`${spec.id}: ${(await propositions.listByMeeting(meeting.id)).length} claims`);
}

if (import.meta.main) {
  const wanted = process.argv.slice(2);
  const unknown = wanted.filter((id) => !SAMPLES.some((s) => s.id === id));
  if (unknown.length) throw new Error(`no such sample: ${unknown.join(", ")} (have ${SAMPLES.map((s) => s.id).join(", ")})`);

  const proxy = new QwenProxyClient({ baseUrl: process.env.PROXY_BASE_URL, apiKey: process.env.PROXY_API_KEY });
  const extractor = createExtractor(proxy);
  for (const spec of SAMPLES) {
    if (wanted.length === 0 || wanted.includes(spec.id)) await extractSample(spec, extractor);
  }
}
