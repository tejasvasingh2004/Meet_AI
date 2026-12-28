# @meetai/evals-retrieval

Measures search, and the answers built on it, over the sample meetings.

**Search**, instead of eyeballing it: index a set of extracted claims,
ask a fixed set of questions, and print `hit@1`, `hit@3`, `recall@k`, `MRR`, the
out-of-domain rejection rate and the time a search takes — once per search mode,
so one table shows what the vector leg, the keyword leg, and their fusion each
contribute.

```bash
bun run eval:retrieval                                         # the sample meetings; vector, keyword, hybrid
EVAL_SET=kickoff bun run eval:retrieval                        # this project's own kickoff
EVAL_SET=generated bun run eval:retrieval                      # the 202 questions the settings were tuned on
EVAL_MODE=vector bun run eval:retrieval                        # one leg on its own
EMBEDDER=gemini GEMINI_API_KEY=... bun run eval:retrieval      # a hosted embedding model
```

It needs a Postgres with pgvector and an embedding model, and looks for both
where `bun run demo` puts them; `DATABASE_URL` and `EMBEDDER_BASE_URL` say
otherwise. `src/env.ts` lists every variable. Results are in
[`packages/retrieval/README.md`](../../packages/retrieval/README.md).

The per-query lines are printed for the `hybrid` run (or the single mode asked
for), each hit tagged with the leg that found it — `v`, `k`, or `vk` — and the
comparison table follows.

It exits with an error when hybrid search passes fewer questions than are on
record for the embedding model, in `src/sets.ts`. One question in fifty is let
through, and always one: a local model's vectors come out slightly different each
time it is loaded. A run that asks something else, or with other settings, is not
compared.

The index is a real Postgres, the same code the API runs: a run against a
throwaway stand-in would report numbers nobody else can reproduce. It lives in a
database of its own, `<name>_eval` beside the one it is given, because the eval
empties it whenever the claims change. It is kept between runs, so a second run
embeds only the questions. `EVAL_REINDEX=1` rebuilds it, and is needed after
changing the model or the width.

## Whole answers

```bash
bun run demo           # in one terminal
bun run eval:answers   # in another; API_URL names an app somewhere else
```

This asks the running app: the `demo` questions, and twelve about the remote
control that nobody in the meetings answers ("How long is the warranty?"). Search
finds something near for those, so it is up to the answering model to say no. It
counts how many questions get an answer, how many answers cite a labelled line,
and how many of the unanswerable are refused, with the time each takes.

A right citation is not yet a true sentence, so every answer is printed to be
read; [`results/answers-2026-12-29.md`](results/answers-2026-12-29.md) has them with
a verdict each. The answering prompt was chosen on generated questions and the
first six of the twelve, not on the labelled ones.

## The three sets

- **`demo`** — the claims of the four sample meetings, read from
  `apps/api/demo/claims`: what a visitor of the demo searches. The questions are
  in `fixtures/demo-questions.json`.
- **`generated`** — the same claims, with a question for each that
  `qwen3.5:4b` wrote from it: half as somebody would type it in a search box,
  half in other words than the claim (`EVAL_KIND=search-box` or `paraphrase`
  runs one half). They are rough, and only the lines that one claim cites count
  as the answer, so the shares are low. They are here to tune on, which leaves
  the questions labelled by hand to test with.
- **`kickoff`** — 44 claims from this project's kickoff, with 17 questions. It
  has the shape of `evals/propositions`' `out/latest/claims.json`, so that
  eval's output can be fed to this one with `EVAL_CLAIMS`.

The `demo` questions are labelled with **transcript lines**, not with claims: an
answer is where it was said. A claim is relevant when it cites one of those
lines, so the labels survive a new extraction, and a claim that is right but
points at the wrong place does not count. A line that says several things also
names the words the claim has to mention.

That makes two kinds of failure visible. "Not found" is a retrieval miss. "Never
extracted" means no claim covers the answer at all, so no search could have
found it; the shares leave those questions out, and the number of them is
printed beneath the table.

How far to trust it:

- Forty questions about one team's meetings, written from the transcripts with an
  AI assistant, not collected from real users. It is good for comparing two
  versions of this search, and says little about other people's meetings.
- The questions avoid the words of the claims on purpose, which is hard on the
  keyword leg.
- The labels were completed once, by judging the top five of all three modes
  against the transcripts. Labels were added and removed; a later version of the
  search may find a right claim that nobody has judged yet.
- The score floor was chosen on the same unrelated questions it is graded on.

## Why out-of-domain queries are in the golden set

A retriever that always returns its nearest record scores perfectly on
in-domain questions, because every one of them has an answer. The
`out-of-domain` queries pass only when *nothing* clears the score floor — they
are what stops a good-looking score from hiding a system that answers
everything, confidently, whether it knows or not. The floor is on cosine in
every mode, keyword included, because it is the only score whose meaning does
not depend on the rest of the result list.
