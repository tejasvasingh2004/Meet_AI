/** What was extracted from a meeting, by kind, each with the words it came from. */

import type { Proposition, TranscriptLine } from "@meetai/core";
import { PlaceLink } from "../navigation.tsx";
import { GROUP_NAMES, GROUP_OF, GROUPS, hasTimes } from "../text.ts";
import type { MeetingPlace } from "./MeetingPane.tsx";
import { toneOf } from "./ui.tsx";

type Props = { place: MeetingPlace; lines: TranscriptLine[]; claims: Proposition[]; running: boolean };

export function Items({ place, lines, claims, running }: Props) {
  if (claims.length === 0) {
    return <p className="mt-6 text-soft">{running ? "Nothing yet." : "Nothing worth keeping was found in this meeting."}</p>;
  }
  const groups = Map.groupBy(claims, (claim) => GROUP_OF[claim.type]);
  const timed = hasTimes(lines);
  return GROUP_NAMES.filter((name) => groups.has(name)).map((name) => (
    <section key={name} aria-labelledby={name} className="mt-8">
      <h3 id={name} className={`text-lg font-bold ${toneOf(groups.get(name)![0]!.type)}`}>
        {GROUPS[name].title}
      </h3>
      <ul className="mt-1">
        {groups.get(name)!.map((claim) => (
          <Item key={claim.id} place={place} claim={claim} quotes={claim.evidence.lineIndexes.map((i) => lines[i]!)} timed={timed} />
        ))}
      </ul>
    </section>
  ));
}

function Item({ place, claim, quotes, timed }: { place: MeetingPlace; claim: Proposition; quotes: TranscriptLine[]; timed: boolean }) {
  return (
    <li className="relative -mx-3 border-b border-rule px-3 py-3 last:border-0 hover:bg-carbon-wash">
      <PlaceLink to={{ ...place, view: "transcript", lines: claim.evidence.lineIndexes }} className="font-medium after:absolute after:inset-0">
        {claim.text}
      </PlaceLink>
      {quotes.map((line) => (
        <blockquote key={line.index} className="mt-1 max-w-[70ch] text-soft">
          {timed && <time className="mr-2 font-mono text-sm text-carbon">{line.time}</time>}
          {line.speaker}: “{line.text}”
        </blockquote>
      ))}
    </li>
  );
}
