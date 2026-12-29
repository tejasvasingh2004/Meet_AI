# meetAI

**Project memory for teams that keep forgetting what they decided.**

Teams meet, decide things, promise dates, hit blockers, and change their minds.
A few weeks later nobody can reconstruct *why* a decision was made, who
committed to what, or which old agreement the new plan just contradicted. The
recording does not help — nobody rewatches an hour of video to find one sentence.

meetAI reads meeting transcripts and builds a **living memory of the project**
out of them: not a summary you read once, but structured claims that accumulate,
change, and can be questioned later, with the original transcript lines attached
as evidence.

## What that looks like

**Monday's meeting**

> Rahul will complete the payment API by Friday.

meetAI records a commitment — Rahul, payment API, due Friday — sourced to that
line in Monday's transcript.

**The following Monday**

> The payment API is still incomplete because the gateway documentation was delayed.

meetAI does not simply log a second fact. It recognises this as *the same
commitment*, now missed; that a blocker appeared; and that the blocker is
external. So a week later someone can ask:

> **Why is the payment API delayed?**

and get an answer that cites both meetings — rather than a summary telling them
the payment API was discussed.

The questions it is built to answer: what changed since the last meeting, who
committed to what, what is at risk, what is blocked, and which decision
contradicts which.

Recognising that two claims are about the same thing is the part still to be
built. What works today is everything around it, and you can try it.

## Demo

Four meetings of one design team go in. Out come their decisions, requirements,
owners and risks, each with the words that were said, and a question gets an
answer in which every sentence links to its place in the transcript. The start
page shows all four together: what came up, where in which meeting, and who spoke.

```bash
bun install
ollama pull qwen3.5:4b && ollama pull qwen3-embedding:0.6b    # 4 GB, once
bun run demo                                                   # http://localhost:3000
```

It needs [Bun](https://bun.sh), [Docker](https://docs.docker.com/get-docker/) for
the database, [Ollama](https://ollama.com/download) for the two models, and a
GPU with 6 GB. It needs no `.env`; one that is there is respected. The command
starts Postgres with pgvector, builds the web app and runs the proxy and the API
until Ctrl+C. Expect two to three minutes, nearly all of it for loading the models.

The claims of the sample meetings were extracted ahead of time with the same
model and are in the repository, so they are there at once. Your own transcript,
pasted or as a file from Zoom, Teams or Google Meet, goes through the same
pipeline while you watch.

**Without a GPU**, hosted models can do both jobs. Ollama is then not needed:

```bash
# apps/proxy/.env — any OpenAI-compatible service: address|model|variable with the key
UPSTREAMS=https://generativelanguage.googleapis.com/v1beta/openai|gemini-3.5-flash-lite|GEMINI_API_KEY|low/medium
GEMINI_API_KEY=...

# apps/api/.env
EMBEDDER=gemini
GEMINI_API_KEY=...
```

With a free Gemini key the first start takes a few minutes: the sample meetings
have 202 claims to embed, the free tier takes 100 a minute, and the start waits
for it. Later starts find them in the database.

### The meetings

Four meetings (ES2002a–d) of the [AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/),
published under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/): people
playing a design team that works on a television remote control. They are adapted;
[`ATTRIBUTION.md`](apps/api/demo/ATTRIBUTION.md) has the citation and every change.

### Measured

On 29 December 2026, on the laptop this was built on (RTX 3050 with 6 GB), with
the two models above. Every number can be measured again with the command given.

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
[`packages/retrieval`](packages/retrieval/README.md#eval-results) has all the
numbers and what they do not show.

**Answers**, asked through the running app (`bun run eval:answers`): 29 of the
same 34 questions were answered, 27 of them citing the right place. Read against
the transcripts, 20 answers are right, 7 contain a mistake and 2 miss the
question; [here they all are](evals/retrieval/results/answers-2026-12-29.md).
Six of the seven mistakes were already in the extracted claim. Of 18 questions
that the meetings do not answer, 12 of them about the remote control, 17 were
refused. An answer takes 2.4 s at the median, 3.7 s at the 95th percentile.

**Extraction**: the four meetings are 76 windows and took 22 minutes, 16.7 s for
the median window. No window failed (`bun apps/api/demo/extract.ts`).

### Known limits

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

## Putting it online

The [`Dockerfile`](Dockerfile) holds the web app, the API and the proxy, and runs
anywhere a container does. It has no GPU, so it uses hosted models, and it needs
a Postgres with pgvector. Its settings are environment variables:

| variable | |
| --- | --- |
| `DATABASE_URL` | the Postgres |
| `UPSTREAMS`, and the key it names | which hosted models answer, in order: when one is over its limit, the next is asked |
| `EMBEDDER=gemini`, `GEMINI_API_KEY` | the embedding model |
| `PASTE_NOTICE` | shown beside the paste box: where visitors' text is sent |
| `CLIENT_IP_HEADER` | the header in which the host passes on a visitor's address, for the limits per visitor |

`UPLOADS_PER_DAY`, `ASKS_PER_DAY` and the other limits in
[`apps/api/.env.example`](apps/api/.env.example) cap what strangers can spend.

## Status

Under active development. Where each part stands:

| Part | State |
| --- | --- |
| `apps/proxy` — LLM serving layer | Working: a local Qwen, or hosted models |
| `packages/ai` — extraction, answering, tools, prompts | Working; what the model says is checked in code before it is shown |
| `packages/ingestion` — formats, windowing, processing job | Working; a job continues after a restart |
| `packages/retrieval` — embeddings, index, search | Working: BM25 and vectors fused in Postgres, and measured |
| `packages/memory` — persistence, state, contradictions | Meetings, jobs and claims are stored. Entities, states and contradictions are not derived yet |
| `apps/api`, `apps/web` | Working: a dashboard and timeline over all meetings, transcripts, questions with citations |

Known issues are tracked in [`docs/audit.md`](docs/audit.md) rather than left
implicit — including a demonstrated case of the ambiguity resolver inventing a
referent.

Transcription and speaker diarization are **out of scope**. meetAI assumes the
transcript already exists. Exports of Zoom, Teams and Google Meet and plain
`Name: text` are converted to its own format, one line per turn:

```
Yash [15:03 2026-09-07]: I'm not convinced chunking the transcript is going to work.
```

## How it works

```
transcript → windows → extraction (LLM + tools) → propositions
                                                       │
                                                       ▼
                          memory ← entity resolution ← claims
                             │
                             ├── state changes, contradictions, timeline
                             └── retrieval → evidence-cited answers
```

Extraction runs against a **self-hosted Qwen3.5-4B on a laptop GPU** rather than
a hosted API, so the whole system runs end to end with no API keys and no
external dependency. That constraint shapes everything: small context windows,
JSON-schema constrained output, and tool calls instead of one giant prompt.

## Running it

`bun run demo` starts everything at once. For working on the parts:

```bash
bun install             # one lockfile covers every workspace
bun run typecheck       # every package, in parallel
bun test                # Postgres suites need TEST_DATABASE_URL, and are skipped without it
bun run dev:proxy       # the proxy — run this on the machine with the GPU
bun run dev:api         # the backend
bun run dev:web         # the frontend, reloading as you edit
bun run eval            # extraction quality against a live proxy
bun run eval:retrieval  # search quality over the sample meetings
bun run eval:answers    # whole answers, asked through the running app
```

The proxy can be on another machine: `PROXY_BASE_URL=http://your-host:8000 bun run eval`.

## Layout

```
apps/proxy      OpenAI-compatible LLM server over Ollama (MIT, standalone)
apps/api        backend: HTTP surface and composition root
apps/web        frontend: React, talks to the API over HTTP
packages/core   shared contracts — the domain model, as zod schemas
packages/*      one package per area: ingestion, ai, memory, retrieval
evals/          extraction and retrieval quality suites
scripts/        `bun run demo`, and what the container runs
docs/           product spec, architecture, audit, work split
```

## Documentation

- [`docs/product-spec.md`](docs/product-spec.md) — what the system is meant to do, in full
- [`docs/architecture.md`](docs/architecture.md) — the module boundaries, and why they are where they are
- [`docs/audit.md`](docs/audit.md) — an honest review of the codebase, including known bugs
- [`docs/work-split.md`](docs/work-split.md) — how the work divides across the team

## License

`apps/proxy/` is MIT — see [`apps/proxy/LICENSE`](apps/proxy/LICENSE). The rest
of the repository is not licensed for reuse yet; if you want to use it, open an
issue and ask.
