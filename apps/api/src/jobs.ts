/**
 * Runs processing jobs one at a time, in the order they came. One at a time
 * because the model serves one request at a time anyway: two meetings side by
 * side would both be slow. In-process because there is one process; the job
 * record in the database is what survives a restart, and `resume` picks the
 * unfinished ones up again where they stopped.
 */

import type { Id, JobStore } from "@meetai/core";

export class JobRunner {
  readonly #waiting: Id[] = [];
  #current: Id | null = null;
  #idle: Promise<void> = Promise.resolve();

  /** `run` records a job's failure on the job itself; if it throws, not even that was possible. */
  constructor(private readonly run: (jobId: Id) => Promise<void>) {}

  enqueue(jobId: Id): void {
    if (jobId === this.#current || this.#waiting.includes(jobId)) return;
    this.#waiting.push(jobId);
    if (this.#current === null) this.#idle = this.#drain();
  }

  /** Queues every job a previous process left unfinished. */
  async resume(jobs: JobStore): Promise<number> {
    const unfinished = await jobs.listUnfinished();
    for (const job of unfinished) this.enqueue(job.id);
    return unfinished.length;
  }

  /** Resolves when nothing is running or waiting. */
  idle(): Promise<void> {
    return this.#idle;
  }

  async #drain(): Promise<void> {
    for (let next = this.#waiting.shift(); next !== undefined; next = this.#waiting.shift()) {
      this.#current = next;
      try {
        await this.run(next);
      } catch (error) {
        console.error(`job ${next} could not be run:`, error);
      }
    }
    this.#current = null;
  }
}
