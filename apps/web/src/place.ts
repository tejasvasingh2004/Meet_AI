/**
 * Where the visitor is, as an address. Everything that can be looked at has
 * one, down to single transcript lines, so a citation is an ordinary link.
 *
 *   /                          the start page
 *   /new                       pasting a transcript
 *   /<project>                 a project
 *   /<project>/dashboard       all its meetings at a glance
 *   /<project>/timeline        what came out of them, one after the other
 *   /<project>/decisions       everything of one kind, for each group in text.ts
 *   /<project>/<meeting>       what was extracted from a meeting
 *   …#transcript               its transcript
 *   …#L73,74                   its transcript, at these lines (counted from 1)
 */

import type { EvidenceBundle, Id } from "@meetai/core";
import { GROUP_NAMES, type GroupName } from "./text.ts";

/** No store gives a meeting such an id, so these cannot be mistaken for one. */
export type ProjectView = "dashboard" | "timeline" | GroupName;
const PROJECT_VIEWS: ProjectView[] = ["dashboard", "timeline", ...GROUP_NAMES];

export type Place =
  | { page: "home"; project: Id | null }
  | { page: "new" }
  | { page: "project"; project: Id; view: ProjectView }
  | { page: "meeting"; project: Id; meeting: Id; view: "items" | "transcript"; /** Indexes, counted from 0. */ lines: number[] };

export function parsePlace(pathname: string, hash: string): Place {
  let parts: string[];
  try {
    parts = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  } catch {
    return { page: "home", project: null };
  }
  const [project, meeting] = parts;
  if (project === "new" && !meeting) return { page: "new" };
  if (!project || !meeting) return { page: "home", project: project ?? null };
  const view = PROJECT_VIEWS.find((name) => name === meeting);
  if (view) return { page: "project", project, view };
  const lines = /^#L\d+(,\d+)*$/.test(hash) ? hash.slice(2).split(",").map((n) => Number(n) - 1).filter((i) => i >= 0) : [];
  return { page: "meeting", project, meeting, view: lines.length > 0 || hash === "#transcript" ? "transcript" : "items", lines };
}

/** The moment a claim was made. */
export const momentOf = (project: Id, { meeting, lines }: EvidenceBundle): Place => ({
  page: "meeting",
  project,
  meeting: meeting.id,
  view: "transcript",
  lines: lines.map((line) => line.index),
});

export function hrefFor(place: Place): string {
  switch (place.page) {
    case "new":
      return "/new";
    case "home":
      return place.project ? `/${encodeURIComponent(place.project)}` : "/";
    case "project":
      return `/${encodeURIComponent(place.project)}/${place.view}`;
    case "meeting": {
      const path = `/${encodeURIComponent(place.project)}/${encodeURIComponent(place.meeting)}`;
      if (place.lines.length > 0) return `${path}#L${place.lines.map((i) => i + 1).join(",")}`;
      return place.view === "transcript" ? `${path}#transcript` : path;
    }
  }
}
