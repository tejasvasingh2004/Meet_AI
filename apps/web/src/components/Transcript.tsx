/**
 * The transcript, with what was extracted written in the margin beside the
 * line it came from. Cited lines are marked, and the first one is scrolled to.
 *
 * On a wide screen everything sits in one grid: a note starts in the row of
 * its line and may run on until the next note begins, so it opens no gap in
 * the text. On a narrow one the notes simply follow their line.
 */

import { Fragment, useEffect, type CSSProperties } from "react";
import type { Proposition, TranscriptLine } from "@meetai/core";
import { hasTimes } from "../text.ts";
import type { MeetingPlace } from "./MeetingPane.tsx";
import { Kind } from "./ui.tsx";

const lineId = (index: number) => `line-${index + 1}`;
const inRow = (row: string | number) => ({ "--row": row }) as CSSProperties;

export function Transcript({ place, lines, claims }: { place: MeetingPlace; lines: TranscriptLine[]; claims: Proposition[] }) {
  const cited = new Set(place.lines);
  const notes = Map.groupBy(claims, (claim) => claim.evidence.lineIndexes[0]!);
  const starts = [...notes.keys()].sort((a, b) => a - b);
  const timed = hasTimes(lines);

  useEffect(() => {
    const [first] = place.lines;
    if (first === undefined) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(lineId(first))?.scrollIntoView({ block: "center", behavior: calm ? "instant" : "smooth" });
  }, [place]);

  return (
    <div className="mt-5 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 xl:grid-cols-[auto_minmax(0,1fr)_17rem] xl:gap-x-6">
      {lines.map((line, i) => {
        const turn = line.speaker !== lines[i - 1]?.speaker;
        const beside = notes.get(i);
        const end = starts[starts.indexOf(i) + 1] ?? lines.length;
        return (
          <Fragment key={line.index}>
            <time className={`font-mono text-sm leading-7 text-soft xl:[grid-row:var(--row)] ${turn ? "pt-3" : ""}`} style={inRow(i + 1)}>
              {timed && (turn || line.time !== lines[i - 1]?.time) ? line.time : ""}
            </time>
            <div id={lineId(i)} className={`scroll-mt-24 leading-7 xl:[grid-row:var(--row)] ${turn ? "pt-3" : ""}`} style={inRow(i + 1)}>
              {turn && <p className="font-semibold">{line.speaker}</p>}
              <p>{cited.has(i) ? <mark className="bg-marker box-decoration-clone px-1 py-0.5 text-ink">{line.text}</mark> : line.text}</p>
            </div>
            {beside && (
              <aside
                className="col-start-2 my-2 space-y-3 self-start border-l-2 border-rule pl-3 text-sm xl:col-start-3 xl:my-0 xl:pt-3 xl:[grid-row:var(--row)]"
                style={inRow(`${i + 1} / ${end + 1}`)}
              >
                {beside.map((claim) => (
                  <div key={claim.id}>
                    <Kind type={claim.type} />
                    <p>{claim.text}</p>
                  </div>
                ))}
              </aside>
            )}
          </Fragment>
        );
      })}
    </div>
  );
}
