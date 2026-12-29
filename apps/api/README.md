# @meetai/api — the backend process

**Owner:** unit 1, ingestion & deployment, together with
`packages/ingestion`.

**Boundary:** the HTTP surface the frontend talks to, and the composition
root where the five units are wired together. Routes are thin; every piece
of logic lives in a package. This is the only place that imports more than
one unit package.

## Layout

```
src/
  index.ts       the process: container, samples, unfinished jobs, Bun.serve
  app.ts         request → response: /api goes to the routes, the rest is the web app
  routes.ts      one entry per endpoint in @meetai/core/src/contracts/api.ts; thin handlers
  meetings.ts    adding, reading and deleting meetings; retrying a job
  overview.ts    all meetings of a project at once, and what can be counted without a model
  ask.ts         question → search → evidence → answer
  wanted.ts      recognises questions that ask for all of something, which are not searched for
  listing.ts     answers them from the stored claims, without a model
  seed.ts        puts the sample meetings into the database, if they are not there
  jobs.ts        runs processing jobs one at a time, in the background
  limits.ts      how much one visitor, and all of them together, may ask of the model
  errors.ts      what a client is told when something fails
  container.ts   createContainer(): chooses implementations, hands them to each other
demo/            the sample meetings, and the scripts that made them
test/            the HTTP surface with in-memory stores and a scripted model
```

No framework. `Bun.serve` and a 20-line matcher cover a dozen JSON endpoints.
If a real need for Express appears, add it and say why in
`docs/architecture.md`.

## Endpoints

See `@meetai/core/src/contracts/api.ts` — the request/response schemas are
the contract with `apps/web`, and that file's header lists every route. Three
of them (commitments, timeline, changes) answer 501: they read what project
memory derives, and nothing derives it yet.

There are no accounts. A project's id is random and no route lists projects,
so knowing the id is what gives access to its meetings.

## Configuration

`.env` in this directory (never at the repo root — the proxy runs on a
different machine). `.env.example` explains each key; `loadConfig` in
`@meetai/ingestion` defines them. The least that works:

```
PROXY_BASE_URL=http://127.0.0.1:8000
EMBEDDER_BASE_URL=http://127.0.0.1:11434
DATABASE_URL=postgres://localhost/meetai
```

The index is Postgres + pgvector, and `DATABASE_URL` is required — a
`postgres://` URL to a server with the `vector` extension. The same one in
development as anywhere else; there is no embedded fallback.

## What this app must not do

- Contain a prompt, a SQL string, an embedding call, or a chunking loop.
- Let the frontend reach the proxy. Everything goes through here.

## Running

```bash
bun run dev:api       # from the repo root
bun test apps/api     # no database, model or port needed
```
