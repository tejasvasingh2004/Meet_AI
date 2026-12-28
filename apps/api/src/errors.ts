/**
 * Errors on their way to a client. An `HttpError` carries a message written for
 * whoever made the request; everything else is logged here and answered with a
 * sentence that gives nothing away about the inside of the server.
 */

import type { ErrorResponse } from "@meetai/core";
import { QwenProxyError } from "@meetai/proxy/client";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly headers: Record<string, string> = {},
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const notFound = (what: string) => new HttpError(404, "not_found", `This ${what} does not exist.`);

export const notImplemented = (what: string) => new HttpError(501, "not_implemented", `not implemented: ${what}`);

export function errorResponse(error: unknown): Response {
  const known = asHttpError(error);
  // Below 500 it is the request that was wrong, and the response already says how.
  if (known.status >= 500 && known !== error) console.error(error);
  const body: ErrorResponse = { error: { code: known.code, message: known.message } };
  return Response.json(body, { status: known.status, headers: known.headers });
}

function asHttpError(error: unknown): HttpError {
  if (error instanceof HttpError) return error;
  if (isZodError(error)) {
    const problems = error.issues.map(({ path, message }) => (path.length ? `${path.join(".")}: ${message}` : message));
    return new HttpError(400, "invalid_request", problems.join("; "));
  }
  if (error instanceof QwenProxyError) {
    if (error.code === "structured_output_invalid") {
      return new HttpError(502, "no_answer", "The language model did not manage to put an answer together. Try asking in other words.");
    }
    return error.status === 429 || error.code === "queue_timeout"
      ? new HttpError(503, "model_busy", "The language model is busy. Try again in a moment.", { "retry-after": String(error.retryAfterSeconds ?? 20) })
      : new HttpError(503, "model_unavailable", "The language model is not answering right now. Meetings that are already processed can still be read.");
  }
  return new HttpError(500, "internal", "Something went wrong on the server.");
}

/** By name: the error may come from another package's copy of zod. */
function isZodError(error: unknown): error is Error & { issues: Array<{ path: PropertyKey[]; message: string }> } {
  return error instanceof Error && error.name === "ZodError" && "issues" in error;
}
