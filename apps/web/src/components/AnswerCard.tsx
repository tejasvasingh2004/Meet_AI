/**
 * An answer with its receipts: one for each citation, holding the claim it
 * rests on, the words that were said, and the way to the moment they were.
 */

import type { AnswerBasis, AskResponse, EvidenceBundle, Id, SearchHit } from "@meetai/core";
import { PlaceLink } from "../navigation.tsx";
import type { Place } from "../place.ts";
import { count, formatMs, splitAnswer } from "../text.ts";
import { Kind } from "./ui.tsx";

const BASIS: Record<AnswerBasis, string | null> = {
  fact: "Said in the meetings",
  inference: "Pieced together from what was said",
  estimate: "Only roughly what was said",
  unknown: null,
};
const VIA: Record<SearchHit["via"], string> = { hybrid: "same words and meaning", vector: "similar meaning", keyword: "same words" };

const momentOf = (project: Id, { meeting, lines }: EvidenceBundle): Place => ({
  page: "meeting",
  project,
  meeting: meeting.id,
  view: "transcript",
  lines: lines.map((line) => line.index),
});

export function AnswerCard({ project, question, response }: { project: Id; question: string; response: AskResponse }) {
  const { answer, evidence, hits, timing } = response;
  const bundleOf = new Map(evidence.map((bundle) => [bundle.proposition.id, bundle]));
  const cited = answer.citations.map((citation) => bundleOf.get(citation.propositionId)!);
  const basis = BASIS[answer.basis];

  return (
    <article>
      <h2 className="text-soft">{question}</h2>
      <p className="mt-1.5 text-lg leading-relaxed">
        {splitAnswer(answer.text).map(({ text, cites }, i) => (
          <span key={i}>
            {text}
            {cites.map((n) => (
              <PlaceLink
                key={n}
                to={momentOf(project, cited[n - 1]!)}
                aria-label={`Receipt ${n}`}
                className="ml-1 rounded-sm bg-marker px-1.5 font-mono text-sm hover:underline"
              >
                {n}
              </PlaceLink>
            ))}{" "}
          </span>
        ))}
      </p>
      {basis && <p className="mt-1 text-sm text-soft">{basis}</p>}

      {cited.length > 0 && (
        <ol className="mt-4 space-y-3">
          {cited.map((bundle, i) => (
            <Receipt key={bundle.proposition.id} n={i + 1} bundle={bundle} to={momentOf(project, bundle)} />
          ))}
        </ol>
      )}

      <details className="mt-4 text-sm text-soft">
        <summary className="cursor-pointer">
          Searched in {formatMs(timing.searchMs)}
          {answer.model ? `, answered in ${formatMs(timing.answerMs)} by ${answer.model}` : ", found nothing to answer from"}
        </summary>
        {evidence.length > 0 && (
          <>
            <p className="mt-2">The model was given {count(evidence.length, "passage", "passages")}, best match first:</p>
            <ol className="mt-1 space-y-1.5">
              {evidence.map((bundle, i) => (
                <li key={bundle.proposition.id}>
                  <PlaceLink to={momentOf(project, bundle)} className="text-carbon hover:underline">
                    {bundle.proposition.text}
                  </PlaceLink>{" "}
                  ({VIA[hits[i]!.via]})
                </li>
              ))}
            </ol>
          </>
        )}
      </details>
    </article>
  );
}

function Receipt({ n, bundle, to }: { n: number; bundle: EvidenceBundle; to: Place }) {
  const { proposition, meeting, lines } = bundle;
  return (
    <li className="receipt relative bg-paper px-4 pt-3 pb-6 hover:bg-carbon-wash">
      <div className="flex items-baseline gap-2">
        <span className="rounded-sm bg-marker px-1.5 font-mono text-sm">{n}</span>
        <Kind type={proposition.type} />
      </div>
      <p className="mt-1.5 font-medium">{proposition.text}</p>
      {lines.map((line) => (
        <blockquote key={line.index} className="mt-1.5 text-soft">
          <span className="line-clamp-4">“{line.text}”</span>
          <footer className="text-sm">
            {line.speaker}, <time className="font-mono">{line.time}</time>
          </footer>
        </blockquote>
      ))}
      {/* Stretched over the whole receipt. */}
      <PlaceLink to={to} className="mt-2 inline-block text-sm font-medium text-carbon after:absolute after:inset-0 hover:underline">
        Show in “{meeting.title}”
      </PlaceLink>
    </li>
  );
}
