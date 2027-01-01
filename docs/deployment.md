# Deployment

The [`Dockerfile`](../Dockerfile) holds the web app, the API and the proxy, and runs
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
[`apps/api/.env.example`](../apps/api/.env.example) cap what strangers can spend.

The live app runs this way on [Railway](https://railway.com): one service built
from the `Dockerfile`, and one Postgres. Only the API's port gets a public
address. The proxy listens inside the same container and must not have one.

## Hosted models on your own machine

Without a GPU, hosted models can extract, answer and embed. Ollama is then not
needed. Set these, then run `bun run demo`:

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
