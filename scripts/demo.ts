/**
 * `bun run demo`: all of meetAI on this machine, with the sample meetings in it.
 *
 * Brings up what is missing (a Postgres, in Docker; the web app's build), then
 * the proxy and the API. No `.env` is needed; one that is there is respected.
 * It downloads no models: when one is missing it says what to run.
 */

import { SQL } from "bun";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { answers, ROOT, serve, settingsOf, stop, type Env } from "./serve.ts";

const POSTGRES = {
  container: "meetai-demo-pg",
  image: "pgvector/pgvector:pg17",
  url: "postgres://postgres:postgres@127.0.0.1:55432/meetai",
};
const OLLAMA_URL = "http://127.0.0.1:11434";
const CHAT_MODEL = "qwen3.5:4b";
const EMBED_MODEL = "qwen3-embedding:0.6b";

/** Something the person running this has to do first. */
class Missing extends Error {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

function run(...command: string[]): { ok: boolean; out: string } {
  if (!Bun.which(command[0]!)) return { ok: false, out: `${command[0]} is not installed` };
  const { exitCode, stdout, stderr } = Bun.spawnSync(command, { stdout: "pipe", stderr: "pipe" });
  return { ok: exitCode === 0, out: `${stdout}${stderr}`.trim() };
}

/** A `.env` can name a service of another setup. Where nothing answers, the demo uses its own, and says so. */
async function dropUnreachable(api: Env, name: string, path: string): Promise<void> {
  const url = api[name];
  if (!url || (await answers(`${url}${path}`))) return;
  console.log(`Nothing answers at ${url} (${name} in apps/api/.env); using one on this machine instead.`);
  delete api[name];
}

function startPostgres(): void {
  const { container, image, url } = POSTGRES;
  const state = run("docker", "container", "inspect", "--format", "{{.State.Running}}", container);
  if (state.out === "true") return;
  console.log(state.ok ? "Starting the database…" : "Creating the database (the first time, Docker downloads Postgres)…");
  const { hostname, port, password, pathname } = new URL(url);
  const env = ["-e", `POSTGRES_PASSWORD=${password}`, "-e", `POSTGRES_DB=${pathname.slice(1)}`];
  const started = state.ok
    ? run("docker", "start", container)
    : run("docker", "run", "-d", "--name", container, ...env, "-p", `${hostname}:${port}:5432`, image);
  if (started.ok) return;
  throw new Missing(
    `The demo keeps its data in Postgres, and could not start one with Docker:\n  ${started.out.split("\n").at(-1)}\n\n` +
      "Start Docker and try again, or name a Postgres that has pgvector in apps/api/.env:\n  DATABASE_URL=postgres://…",
  );
}

async function waitForPostgres(url: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const sql = new SQL(url, { max: 1, connectionTimeout: 5 });
    try {
      await sql`SELECT 1`;
      return;
    } catch (error) {
      if (attempt === 40) throw new Missing(`The database at ${new URL(url).host} does not answer: ${messageOf(error)}`);
      await Bun.sleep(500);
    } finally {
      await sql.close().catch(() => {});
    }
  }
}

/** Where Ollama keeps `name:tag`. Looked up on disk, because asking Ollama would start one without the proxy's settings. */
function isPulled(model: string, proxy: Env): boolean {
  const [name, tag = "latest"] = model.split(":");
  const models = proxy.OLLAMA_MODELS ?? join(homedir(), ".ollama", "models");
  return existsSync(join(models, "manifests", "registry.ollama.ai", "library", name!, tag));
}

function checkModels(api: Env): void {
  const proxy = settingsOf("proxy");
  const local: string[] = [];
  if (!api.PROXY_BASE_URL && (proxy.UPSTREAMS ?? "ollama").split(",").some((entry) => entry.trim() === "ollama")) {
    local.push(proxy.MODEL ?? CHAT_MODEL);
  }
  if ((api.EMBEDDER ?? "http") === "http" && api.EMBEDDER_BASE_URL === OLLAMA_URL) local.push(api.EMBED_MODEL ?? EMBED_MODEL);
  if (local.length === 0) return;

  if (!proxy.OLLAMA_BIN && !Bun.which("ollama")) {
    throw new Missing(
      "The models run in Ollama, which is not installed: https://ollama.com/download\n" +
        'To use hosted models instead, see "Without a GPU" in README.md.',
    );
  }
  const missing = local.filter((model) => !isPulled(model, proxy));
  if (missing.length > 0) {
    console.log(`Not found on this machine: ${missing.join(", ")}. If the start fails, run:\n${missing.map((m) => `  ollama pull ${m}`).join("\n")}\n`);
  }
}

/** Whoever asks first would wait for the embedding model to load. The answer does not matter, nor does a failure. */
async function warmUp(url: string): Promise<void> {
  await fetch(`${url}/api/projects/sample/ask`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ question: "Why was teletext left out?" }),
  }).catch(() => {});
}

function buildWeb(): void {
  console.log("Building the web app…");
  const built = Bun.spawnSync(["bun", "run", "build"], { cwd: join(ROOT, "apps", "web"), stdout: "pipe", stderr: "pipe" });
  if (built.exitCode !== 0) throw new Error(`the web app did not build:\n${built.stdout}${built.stderr}`);
}

try {
  const api = settingsOf("api");
  await dropUnreachable(api, "PROXY_BASE_URL", "/health");
  if (api.EMBEDDER_BASE_URL !== OLLAMA_URL) await dropUnreachable(api, "EMBEDDER_BASE_URL", "/v1/models");
  api.EMBEDDER_BASE_URL ??= OLLAMA_URL;

  checkModels(api);
  if (!api.DATABASE_URL) {
    startPostgres();
    api.DATABASE_URL = POSTGRES.url;
  }
  await waitForPostgres(api.DATABASE_URL);
  buildWeb();
  console.log("Starting the model, then the API. Loading a model can take a few minutes.\n");
  const url = await serve(api);
  console.log("\nAsking a first question, which loads what is not loaded yet…");
  await warmUp(url);
  console.log(`\n  meetAI is running at ${url}\n  Ctrl+C stops it. The database keeps running: \`docker stop ${POSTGRES.container}\` stops that too.\n`);
} catch (error) {
  console.error(`\n${error instanceof Missing || !(error instanceof Error) ? messageOf(error) : (error.stack ?? error.message)}\n`);
  await stop(1);
}
