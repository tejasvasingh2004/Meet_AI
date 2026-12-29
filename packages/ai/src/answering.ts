/**
 * Question + retrieved evidence → answer with citations. The second job of
 * this package (the first is extraction), and the only place answer prose is
 * generated: the API runs retrieval, hydrates the hits, and hands the bundles
 * here.
 *
 * The no-evidence policy (product spec §35) is enforced in code, not asked for
 * in the prompt. The model writes sentences, each naming the evidence it rests
 * on, and a sentence survives only if
 *
 * - at least one number it names is evidence it was really given, and
 * - every figure in it appears in that evidence, in digits or in words, or in
 *   the question. A wrong price with a genuine citation beside it is the most
 *   convincing mistake a small model makes, and the cheapest to catch.
 *
 * If nothing survives, the answer is `unknown`. With no evidence at all the
 * model is not asked: there is nothing it could say that would be allowed.
 */

import { z } from "zod";
import { AnswerBasis, type Answer, type Answerer, type Citation, type EvidenceBundle } from "@meetai/core";
import type { QwenProxyClient } from "@meetai/proxy/client";
import { figuresIn, spokenFiguresIn } from "./figures.ts";
import { ANSWERING_PROMPT } from "./prompts/answering.ts";

/** Bump when the prompt or the checks change in a way that alters output. */
export const ANSWERER_VERSION = "answering-v3/2026-12";

const UNKNOWN_TEXT = "The meetings don't answer that.";

/** One very long utterance must not crowd out the other evidence. */
const MAX_LINE_CHARS = 400;

/** Four sentences take about 150, a list of 30 requirements 450. Without a limit, a model that repeats itself keeps somebody waiting for minutes. */
const MAX_TOKENS = 800;

/**
 * Little is required, because a small model at times forgets the basis, or
 * writes it into the sentence, or after it as an entry of its own. An entry
 * without text or sources is dropped below.
 */
const Draft = z.object({
  sentences: z.array(
    z.object({
      sources: z.array(z.number().int()).optional(),
      text: z.string().optional(),
      basis: AnswerBasis.optional(),
    }),
  ),
  basis: AnswerBasis.optional(),
});

const { $schema: _omit, ...DRAFT_SCHEMA } = z.toJSONSchema(Draft, { target: "draft-7", io: "input" });

export function createAnswerer(client: Pick<QwenProxyClient, "extract">): Answerer {
  return {
    version: ANSWERER_VERSION,
    async answer(question, evidence): Promise<Answer> {
      if (evidence.length === 0) return unknown(null);
      const { value, completion } = await client.extract<unknown>(
        [
          { role: "system", content: ANSWERING_PROMPT },
          { role: "user", content: `${formatEvidence(evidence)}\n\nQuestion: ${question}` },
        ],
        DRAFT_SCHEMA,
        { max_tokens: MAX_TOKENS },
      );
      return checkedAnswer(Draft.parse(value), question, evidence, completion.model);
    },
  };
}

const unknown = (model: string | null): Answer => ({ text: UNKNOWN_TEXT, basis: "unknown", citations: [], model });

/** What the model reads: evidence numbered from 1, the claim first and then who said what. */
export function formatEvidence(evidence: EvidenceBundle[]): string {
  return evidence
    .map(({ proposition, meeting, lines }, i) => {
      const quotes = lines.map((l) => `    ${l.speaker} at ${l.time}: "${shorten(l.text)}"`);
      return [`[${i + 1}] ${proposition.type}, from "${meeting.title}" on ${meeting.heldAt}: ${proposition.text}`, ...quotes].join("\n");
    })
    .join("\n\n");
}

const shorten = (text: string) => (text.length > MAX_LINE_CHARS ? `${text.slice(0, MAX_LINE_CHARS)}…` : text);

/** The draft with everything unsupported removed, and its evidence numbers turned into citations. */
function checkedAnswer(draft: z.infer<typeof Draft>, question: string, evidence: EvidenceBundle[], model: string): Answer {
  // Not said: then the careful one.
  const basis = draft.basis ?? draft.sentences.find((s) => s.basis)?.basis ?? "inference";
  if (basis === "unknown") return unknown(model);

  const cited: EvidenceBundle[] = [];
  const sentences: string[] = [];
  for (const { text = "", sources = [] } of draft.sentences) {
    const clean = stripMarkers(text);
    const support = [...new Set(sources)].flatMap((n) => evidence[n - 1] ?? []);
    if (!clean || support.length === 0 || !figuresAreSupported(clean, question, support)) continue;
    const markers = support.map((bundle) => {
      if (!cited.includes(bundle)) cited.push(bundle);
      return `[${cited.indexOf(bundle) + 1}]`;
    });
    sentences.push(`${clean} ${markers.join("")}`);
  }
  if (sentences.length === 0) return unknown(model);

  const citations: Citation[] = cited.map(({ proposition }) => ({ ...proposition.evidence, propositionId: proposition.id }));
  return { text: sentences.join(" "), basis, citations, model };
}

/** Citations are attached from `sources`; a number the model also typed into the prose would be in the wrong numbering. */
const stripMarkers = (text: string) =>
  text
    .replace(/\s*\[\d+(?:\s*,\s*\d+)*\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    // "It is red. sources [2]" has only the word left by now.
    .replace(/([.!?]) \(?sources?[ :.,]*\)?$/i, "$1");

/** Only digits are held against the sentence: a "two" may be a count the model made itself. */
function figuresAreSupported(sentence: string, question: string, support: EvidenceBundle[]): boolean {
  const said = [
    question,
    ...support.flatMap(({ proposition, meeting, lines }) => [proposition.text, meeting.title, meeting.heldAt, ...lines.flatMap((l) => [l.text, l.time])]),
  ].join("\n");
  const known = figuresIn(said).union(spokenFiguresIn(said));
  return figuresIn(sentence).isSubsetOf(known);
}
