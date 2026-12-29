/**
 * The HTTP surface, one entry per endpoint in
 * @meetai/core/src/contracts/api.ts. Handlers are thin: they name the function
 * that does the work and pass on what the request said. No business logic here
 * — a handler that grows past a line or two is doing another file's job.
 */

import { CreateProjectRequest, type SettingsResponse } from "@meetai/core";
import { SAMPLE_PROJECT_ID } from "../demo/samples.ts";
import { ask } from "./ask.ts";
import type { Container } from "./container.ts";
import { notImplemented } from "./errors.ts";
import { deleteMeeting, getJob, listMeetings, meetingDetail, requireProject, retryJob, uploadMeeting } from "./meetings.ts";
import { overview } from "./overview.ts";

export type RouteRequest = {
  /** The path's `:name` segments. */
  params: Record<string, string>;
  /** Parsed JSON, not validated yet. `undefined` when there was none. */
  body: unknown;
  /** Who is asking, as far as counting goes: an address. */
  visitor: string;
};

export type Route = {
  method: "GET" | "POST" | "DELETE";
  path: string;
  handle: (c: Container, request: RouteRequest) => Promise<unknown>;
};

export const routes: Route[] = [
  { method: "GET", path: "/health", handle: async () => ({ status: "ok" }) },
  { method: "GET", path: "/settings", handle: settings },
  { method: "POST", path: "/projects", handle: async (c, { body }) => c.projects.create(CreateProjectRequest.parse(body)) },
  { method: "GET", path: "/projects/:id", handle: (c, { params }) => requireProject(c, params.id!) },
  { method: "GET", path: "/projects/:id/overview", handle: (c, { params }) => overview(c, params.id!) },
  { method: "GET", path: "/projects/:id/meetings", handle: (c, { params }) => listMeetings(c, params.id!) },
  { method: "POST", path: "/projects/:id/meetings", handle: (c, { params, body, visitor }) => uploadMeeting(c, params.id!, body, visitor) },
  { method: "GET", path: "/meetings/:id", handle: (c, { params }) => meetingDetail(c, params.id!) },
  { method: "DELETE", path: "/meetings/:id", handle: (c, { params }) => deleteMeeting(c, params.id!) },
  { method: "GET", path: "/jobs/:id", handle: (c, { params }) => getJob(c, params.id!) },
  { method: "POST", path: "/jobs/:id/retry", handle: (c, { params, visitor }) => retryJob(c, params.id!, visitor) },
  { method: "POST", path: "/projects/:id/ask", handle: (c, { params, body, visitor }) => ask(c, params.id!, body, visitor) },
  // These read what project memory derives from claims, and nothing derives it yet.
  { method: "GET", path: "/projects/:id/commitments", handle: async () => { throw notImplemented("GET /projects/:id/commitments"); } },
  { method: "GET", path: "/projects/:id/timeline", handle: async () => { throw notImplemented("GET /projects/:id/timeline"); } },
  { method: "GET", path: "/meetings/:id/changes", handle: async () => { throw notImplemented("GET /meetings/:id/changes"); } },
];

async function settings({ config, projects }: Container): Promise<SettingsResponse> {
  const { transcriptChars, questionChars } = config.limits;
  return {
    sampleProjectId: (await projects.get(SAMPLE_PROJECT_ID))?.id ?? null,
    limits: { transcriptChars, questionChars },
    pasteNotice: config.pasteNotice ?? null,
  };
}

/** Matches a request path against a route's `:param` pattern. */
export function matchRoute(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
  const segments = pathname.split("/").filter(Boolean);
  for (const route of routes) {
    if (route.method !== method) continue;
    const pattern = route.path.split("/").filter(Boolean);
    if (pattern.length !== segments.length) continue;
    const params: Record<string, string> = {};
    const matches = pattern.every((part, i) => {
      if (!part.startsWith(":")) return part === segments[i];
      const value = decode(segments[i]!);
      if (value !== null) params[part.slice(1)] = value;
      return value !== null;
    });
    if (matches) return { route, params };
  }
  return null;
}

/** A path like `/meetings/%` is nobody's id, not a server error. */
function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}
