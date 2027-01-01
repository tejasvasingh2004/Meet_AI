# Evaluation

How well meetAI works on its four sample meetings, and where it does not.

## With the local models

On 29 December 2026, on the laptop this was built on (RTX 3050 with 6 GB), with
`qwen3.5:4b` and `qwen3-embedding:0.6b`. Every number can be measured again with the command given.

**Search**, over the 202 claims of the four meetings: 34 questions, labelled with
the transcript lines that answer them, and 6 that nothing answers
(`bun run eval:retrieval`).

| | recall@5 | MRR |
| --- | --- | --- |
| vectors alone | 81.8% | 0.694 |
| keywords alone (BM25) | 60.6% | 0.487 |
| both, fused the textbook way | 75.8% | 0.598 |
| **both, as it is now** | **84.8%** | **0.624** |

A search takes 181 ms at the median and 251 ms at the 95th percentile, nearly all
of it for embedding the question. Textbook rank fusion made search worse than
vectors alone. Letting a keyword match count only for as much of the question as
it covers fixed that. On these questions, which avoid the words of the meetings
on purpose, it draws level with vectors; on queries as people type them into a
search box it is well ahead (80.2% against 69.3%).
[`packages/retrieval`](../packages/retrieval/README.md#eval-results) has all the
numbers and what they do not show.

**Answers**, asked through the running app (`bun run eval:answers`): 29 of the
same 34 questions were answered, 27 of them citing the right place. Read against
the transcripts, 20 answers are right, 7 contain a mistake and 2 miss the
question; [here they all are](../evals/retrieval/results/answers-2026-12-29.md).
Six of the seven mistakes were already in the extracted claim. Of 18 questions
that the meetings do not answer, 12 of them about the remote control, 17 were
refused. An answer takes 2.4 s at the median, 3.7 s at the 95th percentile.

**Extraction**: the four meetings are 76 windows and took 22 minutes, 16.7 s for
the median window. No window failed (`bun apps/api/demo/extract.ts`).

## On the live app

The same 52 questions, asked on 29 December 2026 through the public link, where
`gemini-3.5-flash-lite` answers and `gemini-embedding-001` does the embedding
(`API_URL=<address> bun run eval:answers`). The claims are the same, extracted by
the local model.

| | local models | live app |
| --- | --- | --- |
| answered, of 34 | 29 | 28 |
| of those, citing the right place | 27 | 26 |
| refused, of 18 the meetings do not answer | 17 | 18 |
| time for an answer, median | 2.4 s | 3.0 s |
| time for an answer, 95th percentile | 3.7 s | 6.4 s |

The live answers were checked for citing the right place. They were not read
against the transcripts one by one, as the local ones were.

## Known limits

- **A 4B model makes mistakes**, mostly while extracting. It turned "a remote in
  the shape of an apple" into "an Apple product", and a height of 2.5 cm into a
  cost. That is why every claim is shown beside the words it came from, and none
  are corrected by hand.
- **Claims are not linked across meetings.** When a later meeting changes a
  decision, both versions are found, and only the dates tell which one holds.
- **The numbers come from one team's four meetings.** An AI assistant wrote the
  questions and judged the answers. They compare versions of this system; they do
  not predict how it does on your meetings.
- **English only**, and transcripts only: nothing is recorded or transcribed.
- **No accounts.** Whoever has the link to a project can read and delete it.
