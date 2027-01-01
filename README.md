# meetAI

**Ask your meetings, and get answers with receipts.**

meetAI reads meeting transcripts and picks out what was decided, who does what,
and what is blocked. Ask it a question, and every sentence of the answer links to
the exact line in the transcript it came from.

### [Try the live demo →](https://meetai-production-be5ab3ce.up.railway.app/)

No sign-up. Four sample meetings are ready to explore, or paste a transcript of your own.

[![An answer on the left, and the transcript line it came from highlighted on the right](docs/images/answer.png)](https://meetai-production-be5ab3ce.up.railway.app/)

## Features

- **Answers with citations.** Each statement opens the transcript at the words that support it.
- **Says no when it should.** If the meetings don't answer a question, so does meetAI.
- **Dashboard and timeline.** See what came up across all meetings, when, and who spoke.
- **A page for each kind.** Decisions, action items, blockers, open questions, risks and deadlines.
- **Your own transcripts.** Paste text, or open an export from Zoom, Teams or Google Meet.
- **Runs locally or hosted.** A 4B model on a laptop GPU with no API keys, or Gemini in the cloud.

## Screenshots

**Dashboard:** every mark is a moment in a meeting, one click away.

![Dashboard with decisions, action items, blockers, questions, risks and deadlines across four meetings](docs/images/dashboard.png)

| Timeline | Decisions |
| --- | --- |
| ![Timeline of what came out of each meeting](docs/images/timeline.png) | ![List of decisions, each with the words that were said](docs/images/decisions.png) |

## How it works

```mermaid
flowchart LR
  A[Transcript] --> B[Split into windows]
  B --> C[LLM extracts claims]
  C --> D[(Postgres + pgvector)]
  Q[Question] --> S[Hybrid search]
  D --> S
  S --> L[LLM writes the answer]
  L --> V[Code checks every citation]
  V --> R[Answer with receipts]
```

1. **Extract.** A language model reads the transcript in small windows and records claims, each tied to the lines it came from.
2. **Search.** Keyword search (BM25) and vector search are combined to find the claims that fit a question.
3. **Answer.** The model writes the answer. Code then drops any sentence that cites nothing, or names a figure its source does not contain.

## Tech stack

| | |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, TanStack Query |
| Backend | Bun, TypeScript, Zod |
| Data | PostgreSQL with pgvector |
| Models | Qwen3.5-4B through Ollama (local), Gemini (hosted) |
| Deployment | Docker, Railway |

## Quick start

You need [Bun](https://bun.sh), [Docker](https://docs.docker.com/get-docker/),
[Ollama](https://ollama.com/download) and a GPU with 6 GB.

```bash
bun install
ollama pull qwen3.5:4b && ollama pull qwen3-embedding:0.6b    # 4 GB, once
bun run demo                                                   # http://localhost:3000
```

This starts the database, the models, the API and the web app. Loading the models
takes two to three minutes. No GPU? [Use hosted models instead](docs/deployment.md#hosted-models-on-your-own-machine).

## Results

Measured on the four sample meetings, with questions worded differently from the meetings on purpose:

| | Local models | Live app |
| --- | --- | --- |
| Questions answered | 29 of 34 | 28 of 34 |
| Answers citing the right place | 27 of 29 | 26 of 28 |
| Unanswerable questions refused | 17 of 18 | 18 of 18 |
| Median time for an answer | 2.4 s | 3.0 s |

Citing the right place does not make every word right: of the 29 local answers,
20 were fully correct. [The evaluation](docs/evaluation.md) has the method, the
mistakes and the limits.

## Limits

- Small models make mistakes, mostly while extracting. That is why every claim is shown beside its source.
- Claims are not linked across meetings yet, so a changed decision shows up twice. This is the next step.
- English transcripts only. meetAI does not record or transcribe.
- There are no accounts: anyone with the link to a project can read and delete it.

## Project structure

```
apps/web        React frontend
apps/api        backend: HTTP API
apps/proxy      OpenAI-compatible server over Ollama or hosted models
packages/       core, ingestion, ai, memory, retrieval
evals/          quality measurements for extraction, search and answers
docs/           architecture, evaluation, deployment
```

## Development

```bash
bun run typecheck       # every package
bun test                # Postgres suites need TEST_DATABASE_URL
bun run dev:proxy       # the three parts, one by one
bun run dev:api
bun run dev:web
bun run eval:retrieval  # search quality
bun run eval:answers    # whole answers, through the running app
```

## Documentation

- [Architecture](docs/architecture.md): the modules and why they are split this way
- [Evaluation](docs/evaluation.md): every number, how it was measured, and known limits
- [Deployment](docs/deployment.md): settings for putting it online
- [Product spec](docs/product-spec.md): what the finished system is meant to do
- [Audit](docs/audit.md): a review of the code, with known issues
- [Work split](docs/work-split.md): how the work divides across the team

## Credits and license

The sample meetings are adapted from the
[AMI Meeting Corpus](https://groups.inf.ed.ac.uk/ami/),
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/); see
[the attribution](apps/api/demo/ATTRIBUTION.md).

`apps/proxy/` is under the [MIT license](apps/proxy/LICENSE). The rest is not
licensed for reuse yet; please open an issue to ask.
