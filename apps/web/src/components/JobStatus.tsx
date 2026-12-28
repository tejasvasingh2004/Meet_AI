/** How far a meeting's processing is. The numbers are the job's own: parts of the transcript really finished. */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { ProcessingJob } from "@meetai/core";
import { retryJob } from "../api.ts";
import { Button } from "./ui.tsx";

export const isRunning = (job: ProcessingJob | null | undefined): boolean => job?.status === "pending" || job?.status === "processing";

export function describeJob(job: ProcessingJob): string {
  const { status, stage, progress } = job;
  if (status === "pending") return "Waiting for its turn";
  if (status === "completed") return "Processed";
  if (stage === "extract" && progress) {
    const part = `part ${Math.min(progress.done + 1, progress.total)} of ${progress.total}`;
    return status === "failed" ? `Stopped at ${part}` : `Reading ${part}`;
  }
  if (status === "failed") return "Processing stopped";
  return stage === "index" ? "Making it searchable" : "Processing";
}

export function JobStatus({ job }: { job: ProcessingJob }) {
  const queries = useQueryClient();
  const retry = useMutation({ mutationFn: () => retryJob(job.id), onSuccess: () => queries.invalidateQueries() });
  const { status, progress, error } = job;
  if (status === "completed") return null;
  return (
    <section aria-live="polite" className="mt-5 rounded-md bg-desk p-4">
      <p className="font-medium">{describeJob(job)}</p>
      {progress && (
        <progress
          aria-label="Parts of the transcript read"
          value={progress.done}
          max={progress.total}
          className="mt-2 block h-2 w-full appearance-none overflow-hidden rounded-full [&::-moz-progress-bar]:bg-carbon [&::-webkit-progress-bar]:bg-rule [&::-webkit-progress-value]:bg-carbon"
        />
      )}
      {isRunning(job) && <p className="mt-2 text-sm text-soft">What was found so far is shown below. You can close this page; it goes on without you.</p>}
      {status === "failed" && (
        <>
          {error && <p className="mt-2 font-mono text-sm break-words text-soft">{error}</p>}
          <Button className="mt-3" disabled={retry.isPending} onClick={() => retry.mutate()}>
            {retry.isPending ? "Starting again…" : "Continue from there"}
          </Button>
          {retry.isError && <p className="mt-2 text-blocker">{retry.error.message}</p>}
        </>
      )}
    </section>
  );
}
