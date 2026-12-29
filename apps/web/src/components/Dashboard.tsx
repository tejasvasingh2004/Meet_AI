/**
 * All meetings at a glance: what came up, where it was said, and who spoke.
 * Nothing here is an estimate. Everything drawn is a count, or a place in a
 * transcript that can be opened.
 */

import type { EvidenceBundle, Id } from "@meetai/core";
import { spread, voices } from "../figures.ts";
import { PlaceLink } from "../navigation.tsx";
import { momentOf } from "../place.ts";
import { capitalize, count, formatDate, GROUP_NAMES, GROUP_OF, GROUPS, MAIN_GROUPS, shortTitles, type GroupName } from "../text.ts";
import type { Told } from "./ProjectPane.tsx";
import { toneOf } from "./ui.tsx";

/** In percent of a meeting's width: about the size of a mark. */
const MARK_GAP = 6;
const VOICES_SHOWN = 8;

export function Dashboard({ project, told }: { project: Id; told: Told[] }) {
  const perGroup = Map.groupBy(told.flatMap(({ claims }) => claims), ({ proposition }) => GROUP_OF[proposition.type]);
  const rest = GROUP_NAMES.filter((name) => !MAIN_GROUPS.includes(name) && perGroup.has(name));
  return (
    <>
      <CameUp project={project} told={told} counted={(name) => perGroup.get(name)?.length ?? 0} />
      {rest.length > 0 && (
        <p className="mt-4 text-soft">
          Also recorded:{" "}
          {rest.map((name, i) => (
            <span key={name}>
              {i > 0 && ", "}
              <PlaceLink to={{ page: "project", project, view: name }} className="text-carbon hover:underline">
                {count(perGroup.get(name)!.length, GROUPS[name].one, GROUPS[name].many)}
              </PlaceLink>
            </span>
          ))}
          .
        </p>
      )}
      <WhoSpoke told={told} />
    </>
  );
}

/** A row for each kind, a column for each meeting, and a mark wherever something of that kind was said. */
function CameUp({ project, told, counted }: { project: Id; told: Told[]; counted: (name: GroupName) => number }) {
  const titles = shortTitles(told.map(({ summary }) => summary.meeting.title));
  const sameDay = new Set(told.map(({ summary }) => summary.meeting.heldAt)).size === 1;
  return (
    <section aria-labelledby="came-up" className="mt-7">
      <h3 id="came-up" className="text-lg font-bold">
        What came up
      </h3>
      <p className="text-soft max-md:hidden">Each mark is a place in a transcript, from the first word on the left to the last on the right. Click one to read it.</p>
      <PlaceLink to={{ page: "project", project, view: "timeline" }} className="text-carbon hover:underline lg:hidden">
        See all of it on a timeline
      </PlaceLink>
      <table className="mt-4 w-full table-fixed">
        <thead className="max-md:hidden">
          <tr className="align-bottom">
            <td className="w-48" />
            {told.map(({ summary: { meeting }, facts }, i) => (
              <th key={meeting.id} scope="col" className="px-2 pb-2 text-left text-sm font-normal text-soft">
                <PlaceLink
                  to={{ page: "meeting", project, meeting: meeting.id, view: "items", lines: [] }}
                  className="block font-medium text-carbon hover:underline"
                >
                  {capitalize(titles[i]!)}
                </PlaceLink>
                {sameDay && facts?.times ? facts.times.from : formatDate(meeting.heldAt)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {MAIN_GROUPS.map((name) => (
            <tr key={name} className="border-t border-rule">
              <th scope="row" className="text-left font-normal">
                <PlaceLink to={{ page: "project", project, view: name }} className="flex items-baseline gap-3 py-1.5 hover:bg-carbon-wash">
                  <span className="w-8 text-right text-xl font-bold">{counted(name)}</span>
                  <span className="text-carbon">{counted(name) === 1 ? capitalize(GROUPS[name].one) : GROUPS[name].title}</span>
                </PlaceLink>
              </th>
              {told.map((one, column) => (
                <td key={one.summary.meeting.id} className="px-2 max-md:hidden">
                  <Marks
                    project={project}
                    claims={one.claims.filter(({ proposition }) => GROUP_OF[proposition.type] === name)}
                    lineCount={one.summary.meeting.lineCount}
                    timed={Boolean(one.facts?.times)}
                    alongAll={(x) => (column + x / 100) / told.length}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

type MarksProps = {
  project: Id;
  claims: EvidenceBundle[];
  lineCount: number;
  timed: boolean;
  /** From a place in this meeting, 0 to 100, to one in the whole row, 0 to 1. */
  alongAll: (x: number) => number;
};

function Marks({ project, claims, lineCount, timed, alongAll }: MarksProps) {
  const at = spread(claims.map(({ lines }) => (100 * (lines[0]?.index ?? 0)) / Math.max(lineCount - 1, 1)), MARK_GAP);
  return (
    <ul className="relative h-10 before:absolute before:inset-x-0 before:top-1/2 before:h-px before:bg-rule">
      {claims.map((bundle, i) => (
        <li key={bundle.proposition.id} className="absolute inset-y-0 w-4 -translate-x-1/2" style={{ left: `${at[i]}%` }}>
          <PlaceLink to={momentOf(project, bundle)} className="group grid size-full place-items-center rounded-sm hover:z-10">
            <span className={`size-2.5 rounded-full bg-current ring-2 ring-paper group-hover:scale-140 ${toneOf(bundle.proposition.type)}`} />
            {/* Always there for a screen reader. It hangs over the row by as much as the mark is along it, and so never leaves the page. */}
            <span
              className="pointer-events-none absolute bottom-[calc(100%-0.25rem)] left-1/2 z-10 w-72 rounded-md bg-ink px-3 py-2 text-sm text-paper opacity-0 shadow-lg group-hover:opacity-100 group-focus-visible:opacity-100"
              style={{ transform: `translateX(${-100 * alongAll(at[i]!)}%)` }}
            >
              <span className="block font-medium">{bundle.proposition.text}</span>
              <span className="mt-0.5 block opacity-80">
                {bundle.lines[0]?.speaker}
                {timed && `, ${bundle.lines[0]?.time}`}
              </span>
            </span>
          </PlaceLink>
        </li>
      ))}
    </ul>
  );
}

function WhoSpoke({ told }: { told: Told[] }) {
  const people = voices(told.flatMap(({ facts }) => facts ?? []));
  const shown = people.slice(0, VOICES_SHOWN);
  return (
    <section aria-labelledby="who-spoke" className="mt-9">
      <h3 id="who-spoke" className="text-lg font-bold">
        Who spoke
      </h3>
      <p className="text-soft">Share of all words{told.length > 1 && " in these meetings"}, counted in the transcripts.</p>
      <table className="mt-3 w-full max-w-2xl table-fixed">
        <tbody>
          {shown.map(({ name, words, share, meetings }) => (
            <tr key={name} title={`${words.toLocaleString("en-US")} words in ${count(meetings, "meeting", "meetings")}`}>
              <th scope="row" className="w-44 truncate py-1 pr-3 text-left font-normal">
                {name}
              </th>
              <td>
                <span className="flex items-center gap-2">
                  <span className="h-3 rounded-r-sm bg-soft" style={{ width: `calc((100% - 3.5rem) * ${share / (shown[0]!.share || 1)})` }} />
                  {Math.round(share * 100)}%
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {people.length > shown.length && <p className="mt-1 text-sm text-soft">and {people.length - shown.length} more</p>}
    </section>
  );
}
