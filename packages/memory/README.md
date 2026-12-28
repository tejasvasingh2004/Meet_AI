# @meetai/memory — database, memory & change detection

**Owner:** unit 3, database, memory & change detection.

**Boundary:** everything that persists, and everything that turns claims
into time-aware project state. Propositions come in; entities, states, and
changes come out; the commitment ledger and timeline are read from here.
This package is the only one that will ever know which database was chosen.

## Layout

```
src/
  stores.ts          the four stores in memory, and the proposition id scheme both backends share
  pg-stores.ts       openPgStores(): the same four stores on Postgres
  project-memory.ts  ProjectMemory.ingest(): entity resolution → state derivation → change detection
  queries.ts         MemoryQueries: commitments, timeline, changes, entity history
test/                one suite run against both backends; Postgres needs TEST_DATABASE_URL
```

Working: the stores, in memory and on Postgres, held to the same tests.
Stubbed: `InMemoryProjectMemory` and `InMemoryMemoryQueries`. Until they
exist the API is wired to `NoopProjectMemory`, which records nothing and says
so, rather than to something that guesses.

## Contracts

- Provides every interface in `@meetai/core/src/contracts/memory.ts`.
- Consumes `Proposition`, `Entity`, `EntityState`, `StateChange`,
  `Commitment`, `TimelineEntry` from `@meetai/core`. The shapes are fixed
  there; propose changes by PR.
- Does not consume the proxy client. If a step needs a model (classifying a
  contradiction as intentional vs. accidental), ask unit 2 for a function
  behind an interface in core — do not write a prompt here.

## The model, in one paragraph

Spine: Source → Claim → Entity → State → Change. A `Proposition` (claim)
mentions `Entity`s. Memory derives `EntityState` records — one per *aspect*
(status, owner, deadline, blocked_by, decided) with `validFrom`/`validTo`,
never overwritten. A new state that differs from the current state of the
same aspect closes the old one and emits a `StateChange` with a kind (new,
delayed, reassigned, contradicted, …) and a classification (intentional,
correction, contradiction, unclear). `Commitment` and `TimelineEntry` are
views over those records.

## What this package must not do

- Choose the database in a way that leaks: no driver types in any export.
- Call the model directly.
- Chunk, extract, embed, or search.

## First tasks

1. `ProjectMemory.ingest` for the two aspects that matter for the review
   demo: `commitment` → owner + deadline + status states, and a second
   meeting's `status`/`blocker` propositions producing `delayed` / `blocked`
   changes. Idempotent per meeting.
2. `MemoryQueries.commitments` and `changes` — the two views the frontend
   needs first.
3. Then its tables, in `pg-stores.ts` beside the others. Write that schema only
   after the in-memory version has run a real meeting end to end.
