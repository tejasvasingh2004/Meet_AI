# @meetai/ingestion — transcript intake and the processing job

**Owner:** unit 1, ingestion & deployment. The same owner has
`apps/api` (the HTTP surface and composition root) and deployment.

**Boundary:** a raw transcript comes in; a job runs the pipeline in order;
progress is visible through the job record. This package decides *how
transcripts are cut* and *in what order the other units run*. It does not
decide what a proposition is, how entities are resolved, or how search works.

## Layout

```
src/
  formats.ts     toTranscript(): exports from Zoom, Teams, Meet and plain "Name: text" → the line grammar
  windows.ts     windowBySpeakingTime(): lines → TranscriptWindow[]   (working code, moved from the eval harness)
  pipeline.ts    processMeeting(): parse → window → extract → persist → memory → index
  evidence.ts    linkEvidence(): which lines of its window a claim rests on
  config.ts      loadConfig(): the API process's env
test/            bun test — no server, no model
```

Transcript *parsing* is not here: `parseTranscript` lives in `@meetai/core`
because the line grammar is the system's input contract and every unit reads
it. `formats.ts` comes before it, not instead of it: it writes other formats
in the grammar, and `parseTranscript` reads the result. An upload that is in the
grammar already is not touched, and `rejected` refuses its mistakes with line
numbers.

## Contracts

- Consumes `Extractor` (from `@meetai/ai`), `MeetingStore` / `JobStore` /
  `PropositionStore` / `ProjectMemory` (from `@meetai/memory`), `Indexer`
  (from `@meetai/retrieval`) — all as interfaces from `@meetai/core`, injected
  through `PipelineDeps`. Never import those packages here; the API's
  composition root wires them.
- Provides `TranscriptWindow`s to extraction and the `ExtractionRequest`
  (window + preceding lines + meeting context).

## What this package must not do

- Call the proxy. Extraction is behind the `Extractor` interface.
- Know the database. Stores are interfaces; the API passes implementations.
- Contain a prompt.

## The processing job

Claims are saved after every window, not at the end: a one-hour meeting is
many minutes of GPU time, and a crash in window 20 must not cost the first 19.
Running the same job again continues after the last finished window, and saving
a window replaces it, so a retry cannot duplicate anything.
A window gets two attempts; then the job stops as `failed`, with the stage and
window it failed in, and `processMeeting` returns rather than throws.

The extractor says which window a claim came from, not which line.
`linkEvidence` narrows that to at most three lines by shared content words,
weighted by how rare each word is in the window, preferring the claim's own
speaker. When nothing matches it cites the whole window: a wide citation is
honest, a wrong one is not.

## First tasks

1. Decide the job runner. For the prototype an in-process queue (one meeting
   at a time — the GPU serves two requests concurrently at most) is enough;
   BullMQ/Redis only if a second API instance ever exists.
2. Deployment: the proxy already runs on the Nitro; the API + embedding
   service run on the Mac for the demo. Write it down in `apps/api/README.md`.
