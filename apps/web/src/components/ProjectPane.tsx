/** All meetings of a project together: the dashboard, the timeline, and a page for each kind of claim. */

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { EvidenceBundle, Id, MeetingFacts, MeetingSummary } from "@meetai/core";
import { getOverview } from "../api.ts";
import { PlaceLink } from "../navigation.tsx";
import { momentOf, type Place, type ProjectView } from "../place.ts";
import { count, formatDate, GROUP_OF, GROUPS, MAIN_GROUPS, modelOf, type GroupName } from "../text.ts";
import { Dashboard } from "./Dashboard.tsx";
import { Item } from "./Items.tsx";
import { isRunning } from "./JobStatus.tsx";
import { Kind, Loading, Problem, toneOf } from "./ui.tsx";

export type ProjectPlace = Extract<Place, { page: "project" }>;

/** A meeting with what the overview knows about it. */
export type Told = { summary: MeetingSummary; facts: MeetingFacts | undefined; claims: EvidenceBundle[] };

export function ProjectPane({ place, meetings }: { place: ProjectPlace; meetings: MeetingSummary[] }) {
  const { project, view } = place;
  const overview = useQuery({
    // The list is kept up to date while a meeting is being read; whenever it changes, so does this.
    queryKey: ["overview", project, meetings.map(({ meeting, claimCounts }) => [meeting.id, claimCounts])],
    queryFn: () => getOverview(project),
    placeholderData: keepPreviousData,
  });
  const running = meetings.some(({ job }) => isRunning(job));
  const people = new Set(meetings.flatMap(({ meeting }) => meeting.participants)).size;
  const [first, last] = [meetings[0]!.meeting.heldAt, meetings.at(-1)!.meeting.heldAt].map(formatDate);
  const models = [...new Set(overview.data?.claims.map(({ proposition }) => modelOf(proposition.extractorVersion)))];

  const claimsOf = Map.groupBy(overview.data?.claims ?? [], ({ meeting }) => meeting.id);
  const told = meetings.map((summary): Told => ({
    summary,
    facts: overview.data?.meetings.find(({ meetingId }) => meetingId === summary.meeting.id),
    claims: claimsOf.get(summary.meeting.id) ?? [],
  }));
  const up: Place = view === "dashboard" ? { page: "home", project } : { ...place, view: "dashboard" };

  return (
    <div className="mx-auto max-w-5xl px-5 py-6 lg:px-10 lg:py-8">
      <PlaceLink to={up} className="mb-4 inline-block text-carbon hover:underline lg:hidden">
        ← {view === "dashboard" ? "Questions and meetings" : "Dashboard"}
      </PlaceLink>
      <header>
        <h2 className="text-2xl leading-tight font-bold">All meetings</h2>
        <p className="mt-1.5 text-soft">
          {count(meetings.length, "meeting", "meetings")}, {first === last ? first : `${first} to ${last}`} · {count(people, "person", "people")}
        </p>
        {models.length > 0 && <p className="text-sm text-soft">Extracted by {models.join(" and ")}. It can miss things or get them wrong.</p>}
      </header>
      <Tabs place={place} />
      {running && (
        <p role="status" className="mt-5 rounded-md bg-desk px-4 py-3">
          A meeting is still being read. What is found shows up here.
        </p>
      )}
      {overview.isPending && (
        <div className="mt-6">
          <Loading what="what was said" />
        </div>
      )}
      {overview.isError && (
        <div className="mt-6">
          <Problem error={overview.error} retry={overview.refetch} />
        </div>
      )}
      {overview.isSuccess &&
        (view === "dashboard" ? (
          <Dashboard project={project} told={told} />
        ) : view === "timeline" ? (
          <Timeline project={project} told={told} />
        ) : (
          <OneKind project={project} told={told} name={view} />
        ))}
    </div>
  );
}

/** On a narrow screen the dashboard has the same links, and there is a way back to it. */
function Tabs({ place }: { place: ProjectPlace }) {
  const { view } = place;
  const views: ProjectView[] = ["dashboard", "timeline", ...MAIN_GROUPS];
  if (!views.includes(view)) views.push(view);
  return (
    <nav aria-label="Views of all meetings" className="mt-6 flex flex-wrap gap-x-5 gap-y-1 border-b border-rule max-lg:hidden">
      {views.map((name) => (
        <PlaceLink
          key={name}
          to={{ ...place, view: name }}
          aria-current={view === name ? "page" : undefined}
          className="-mb-px border-b-2 border-transparent pb-2 font-medium text-carbon hover:border-rule aria-[current]:border-ink aria-[current]:text-ink"
        >
          {name === "dashboard" ? "Dashboard" : name === "timeline" ? "Timeline" : GROUPS[name].title}
        </PlaceLink>
      ))}
    </nav>
  );
}

function MeetingHeading({ project, told: { summary, facts } }: { project: Id; told: Told }) {
  const { id, title, heldAt } = summary.meeting;
  return (
    <>
      <h3 className="text-lg font-bold">
        <PlaceLink to={{ page: "meeting", project, meeting: id, view: "items", lines: [] }} className="hover:underline">
          {title}
        </PlaceLink>
      </h3>
      <p className="text-sm text-soft">
        {formatDate(heldAt)}
        {facts?.times && `, ${facts.times.from} to ${facts.times.to}`}
      </p>
    </>
  );
}

/** What came out of the meetings, one after the other. */
function Timeline({ project, told }: { project: Id; told: Told[] }) {
  return told.map((one) => {
    const claims = one.claims.filter(({ proposition }) => MAIN_GROUPS.includes(GROUP_OF[proposition.type]));
    return (
      <section key={one.summary.meeting.id} className="mt-8">
        <MeetingHeading project={project} told={one} />
        {claims.length === 0 && <p className="mt-2 text-soft">Nothing was decided, assigned or left open.</p>}
        <ol className="mt-2 ml-1 border-l border-rule">
          {claims.map((bundle) => (
            <li key={bundle.proposition.id} className="relative py-2 pr-3 pl-6 hover:bg-carbon-wash">
              <span className={`absolute top-4 -left-[5.5px] size-2.5 rounded-full bg-current ring-2 ring-paper ${toneOf(bundle.proposition.type)}`} />
              <p className="flex items-baseline gap-2">
                <Kind type={bundle.proposition.type} />
                {one.facts?.times && <time className="font-mono text-sm text-soft">{bundle.lines[0]?.time}</time>}
              </p>
              <PlaceLink to={momentOf(project, bundle)} className="after:absolute after:inset-0">
                {bundle.proposition.text}
              </PlaceLink>
            </li>
          ))}
        </ol>
      </section>
    );
  });
}

function OneKind({ project, told, name }: { project: Id; told: Told[]; name: GroupName }) {
  const { title, one: single, many } = GROUPS[name];
  const some = told
    .map((one) => ({ ...one, claims: one.claims.filter(({ proposition }) => GROUP_OF[proposition.type] === name) }))
    .filter(({ claims }) => claims.length > 0);
  if (some.length === 0) return <p className="mt-6 text-soft">No {many} were found in these meetings.</p>;
  return (
    <>
      <h3 className="mt-6 text-xl font-bold lg:hidden">{title}</h3>
      <p className="mt-1 text-soft lg:mt-6">
        {count(some.reduce((sum, { claims }) => sum + claims.length, 0), single, many)} in {count(some.length, "meeting", "meetings")}, in the order they came up.
      </p>
      {some.map((one) => (
        <section key={one.summary.meeting.id} className="mt-6">
          <MeetingHeading project={project} told={one} />
          <ul className="mt-1">
            {one.claims.map((bundle) => (
              <Item
                key={bundle.proposition.id}
                to={momentOf(project, bundle)}
                claim={bundle.proposition}
                quotes={bundle.lines}
                timed={Boolean(one.facts?.times)}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
