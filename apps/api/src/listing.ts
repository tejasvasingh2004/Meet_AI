/**
 * The answer to "What was decided?" when nothing else is asked: how many
 * decisions there are, and some of them. The claims are sentences already, so
 * no model has to write anything, and none can leave most of them out.
 */

import type { Answer, EvidenceBundle } from "@meetai/core";
import type { Kind } from "./wanted.ts";

/** More would be a page, and there is one: the web app links to it. */
const SHOWN = 8;
/** With several kinds asked for at once, each still gets this many. */
const SHOWN_AT_LEAST = 3;

/** Null when there is nothing of any of these kinds. */
export function listing(kinds: Kind[], claims: EvidenceBundle[]): { answer: Answer; evidence: EvidenceBundle[] } | null {
  const limit = Math.max(SHOWN_AT_LEAST, Math.floor(SHOWN / kinds.length));
  const evidence: EvidenceBundle[] = [];
  const parts = kinds.map(({ types, one, many }) => {
    const all = claims.filter(({ proposition }) => types.includes(proposition.type));
    if (all.length === 0) return `No ${many} were recorded.`;
    const shown = surest(all, limit);
    const recorded = all.length === 1 ? `1 ${one} was recorded` : `${all.length} ${many} were recorded`;
    const sentences = shown.map((bundle) => `${sentence(bundle.proposition.text)} [${evidence.push(bundle)}]`);
    return `${recorded}${shown.length < all.length ? `. These are ${shown.length} of them` : ""}:\n${sentences.join(" ")}`;
  });
  if (evidence.length === 0) return null;
  const citations = evidence.map(({ proposition }) => ({ ...proposition.evidence, propositionId: proposition.id }));
  return { answer: { text: parts.join(" "), basis: "fact", citations, model: null }, evidence };
}

/**
 * At most `limit` claims, still in the order they were said. The meetings take
 * turns, each with the claims the extractor was surest of, so that a long
 * meeting does not crowd out the others.
 */
function surest(claims: EvidenceBundle[], limit: number): EvidenceBundle[] {
  const ranked = [...Map.groupBy(claims, ({ meeting }) => meeting.id).values()].flatMap((ofOne) =>
    ofOne.toSorted((a, b) => b.proposition.confidence - a.proposition.confidence).map((bundle, turn) => ({ bundle, turn })),
  );
  const kept = new Set(ranked.toSorted((a, b) => a.turn - b.turn).slice(0, limit).map(({ bundle }) => bundle));
  return claims.filter((bundle) => kept.has(bundle));
}

/** A number in brackets would be read as a citation. */
const sentence = (text: string) => {
  const clean = text.replace(/\[(\d+)\]/g, "($1)").trim();
  return /[.!?]$/.test(clean) ? clean : `${clean}.`;
};
