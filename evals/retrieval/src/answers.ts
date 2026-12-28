/**
 * The whole chain, asked through the running app: search, the answering model,
 * and the checks on what it says.
 *
 *   bun run demo            # in one terminal
 *   bun run eval:answers    # in another; API_URL names an app somewhere else
 *
 * An answer is right when it cites a line the question is labelled with. That
 * says it points at the right place, not that every word of it is true, so the
 * answers are printed for somebody to read.
 */

import { Answer } from "@meetai/core";
import { isOutOfDomain, percentile, type GoldenQuery } from "./metrics.ts";
import { loadSet } from "./sets.ts";

const ASK_URL = `${process.env.API_URL ?? "http://127.0.0.1:3000"}/api/projects/sample/ask`;

/** About the remote control, but not said in any of the meetings: search finds something near, and the answer has to be no. */
const UNANSWERABLE = [
  "How long is the warranty?",
  "Who will supply the chips?",
  "What will the packaging look like?",
  "How much will be spent on advertising?",
  "Is the remote waterproof?",
  "How many people work at the company?",
  "Which patents does the design use?",
  "How heavy is the remote?",
  "Can the remote be recycled?",
  "Which factory will make the remote?",
  "Does it work for people who are blind?",
  "When does the remote go on sale?",
];

async function ask(question: string): Promise<{ answer: Answer; took: number }> {
  for (;;) {
    const started = performance.now();
    const response = await fetch(ASK_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ question }),
    });
    const body = (await response.json()) as { answer: unknown; error?: { message: string } };
    if (response.ok) return { answer: Answer.parse(body.answer), took: performance.now() - started };
    // The limit on questions per minute holds for this visitor too.
    if (response.status !== 429) throw new Error(`${response.status} for "${question}": ${body.error?.message}`);
    await Bun.sleep(5000);
  }
}

const citesLabel = ({ citations }: Answer, { answer = [] }: GoldenQuery) =>
  citations.some((c) => answer.some(({ meeting, lines: [first, last] }) => c.meetingId === meeting && c.lineIndexes.some((i) => i >= first && i <= last)));

const { golden } = loadSet({ EVAL_SET: "demo", EVAL_CLAIMS: undefined });
const questions: GoldenQuery[] = [...golden, ...UNANSWERABLE.map((query) => ({ query, kind: "unanswerable" }))];
const count = { asked: 0, answered: 0, right: 0, unanswerable: 0, refused: 0 };
const ms: number[] = [];

for (const question of questions) {
  const { answer, took } = await ask(question.query);
  const refused = answer.basis === "unknown";
  let verdict: string;
  if (isOutOfDomain(question)) {
    count.unanswerable++;
    if (refused) count.refused++;
    verdict = refused ? "refused" : "ANSWERED";
  } else {
    const right = citesLabel(answer, question);
    count.asked++;
    if (!refused) count.answered++;
    if (right) count.right++;
    verdict = refused ? "no answer" : right ? "right" : "ELSEWHERE";
  }
  // A question that finds nothing never reaches the model, and would flatter the time.
  if (answer.model !== null) ms.push(took);
  console.log(`${verdict.padEnd(9)} ${(took / 1000).toFixed(1).padStart(5)} s  ${question.query}\n${" ".repeat(19)}${answer.text}`);
}

const seconds = (p: number) => `${(percentile(ms, p) / 1000).toFixed(1)} s`;
console.log(`
${count.answered} of ${count.asked} questions answered, ${count.right} of them citing the right place
${count.refused} of ${count.unanswerable} questions without an answer in the meetings refused
an answer takes ${seconds(0.5)} at the median, ${seconds(0.95)} at the 95th percentile`);
