# @meetai/web — the frontend

**Owner:** unit 5, frontend.

**Boundary:** a React app that consumes the HTTP API and nothing else. It
imports `@meetai/core` **type-only** for the request/response shapes and never
imports server code — importing a service function directly is how a monorepo
turns into a distributed monolith.

## What it does

Questions and meetings on the left, one meeting on the right. An answer is
shown with its receipts: the claim each statement rests on and the words that
were said. Following one marks those lines in the transcript, and the answer
stays where it is. On a narrow screen the two sides take turns.

## Layout

```
src/
  api.ts          one typed function per endpoint; the only place that calls fetch
  place.ts        every view as an address, down to single transcript lines
  navigation.tsx  the same, tied to the browser
  ownProject.ts   the visitor's own project, remembered in their browser
  text.ts         records into words: groups of claims, dates, citations
  App.tsx         the frame
  components/     ask box, answers, meeting list, meeting, transcript, paste form
test/             the pure parts: addresses and wording
```

React, Vite, Tailwind and TanStack Query, as the product spec suggests. There
is no router library: there are four kinds of address.

## Running

```bash
bun run dev:api                      # in one terminal, from the repo root
bun run dev:web                      # in another; hands /api on to the API
bun run --filter @meetai/web build   # into dist/, which the API then serves itself
```

`API_URL` points the development server at an API somewhere else.

## Contracts

- Consumes `@meetai/core/src/contracts/api.ts`. That file is the whole
  agreement with the backend; if a page needs a field that is not there, the
  change goes to core by PR, not to a local type.
- Ids and dates are strings. Render, do not parse, unless a component needs
  a `Date`.
- Progress is only ever what the job reports. Nothing here estimates it.

## Not built yet

The commitments ledger, the timeline and "what changed". Their endpoints answer
501 until project memory derives something.

## What this app must not do

- Call the model proxy directly. Everything goes through `apps/api`.
- Import from any `packages/*` other than `@meetai/core` (types only).
- Load anything from another host. The API's content security policy forbids it,
  which is why the fonts are bundled.
