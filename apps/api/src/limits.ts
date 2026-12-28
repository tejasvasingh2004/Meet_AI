/**
 * How often something may happen. Counted in memory: one process serves the
 * demo, and a restart that forgives everyone is acceptable. This protects a
 * small GPU or a free API quota from one busy visitor; it is not a security
 * boundary.
 */

import { HttpError } from "./errors.ts";

export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export class RateLimiter {
  readonly #times = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one use by `key`. Returns 0, or the seconds until the next one is allowed, in which case it was not counted. */
  take(key: string): number {
    const now = this.now();
    const recent = (this.#times.get(key) ?? []).filter((t) => t > now - this.windowMs);
    if (recent.length >= this.limit) return Math.max(1, Math.ceil((recent[0]! + this.windowMs - now) / 1000));
    recent.push(now);
    this.#times.set(key, recent);
    if (this.#times.size > 5_000) this.#forgetIdle(now);
    return 0;
  }

  #forgetIdle(now: number): void {
    for (const [key, times] of this.#times) if (times.at(-1)! <= now - this.windowMs) this.#times.delete(key);
  }
}

/** One limit for each visitor, and one for all of them together. */
export class Allowance {
  constructor(
    private readonly what: string,
    private readonly perVisitor: RateLimiter,
    private readonly together: RateLimiter,
  ) {}

  /** Throws the 429 the visitor should see when either limit is reached. */
  spend(visitor: string): void {
    const own = this.perVisitor.take(visitor);
    if (own > 0) throw tooMany(`That is a lot of ${this.what} in a short time. Try again in ${duration(own)}.`, own);
    const shared = this.together.take("everyone");
    if (shared > 0) throw tooMany(`This demo has reached its daily limit of ${this.what}. Try again in ${duration(shared)}.`, shared);
  }
}

const tooMany = (message: string, seconds: number) =>
  new HttpError(429, "too_many_requests", message, { "retry-after": String(seconds) });

function duration(seconds: number): string {
  const [n, unit] = seconds < 90 ? [seconds, "second"] : seconds < 5400 ? [Math.ceil(seconds / 60), "minute"] : [Math.ceil(seconds / 3600), "hour"];
  return `${n} ${unit}${n === 1 ? "" : "s"}`;
}
