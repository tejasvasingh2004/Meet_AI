/**
 * The proxy and the API, run as one. This is what a server runs
 * (`bun scripts/serve.ts`, see the Dockerfile), and what `bun run demo` ends in.
 *
 * Every app keeps its own `.env`; all that is decided here is that the API finds
 * the proxy, and that neither is left running without the other.
 */

import type { Subprocess } from "bun";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";

export const ROOT = join(import.meta.dir, "..");

export type Env = Record<string, string | undefined>;

/** An app's settings: its own `.env`, and over that the environment. */
export function settingsOf(app: "api" | "proxy"): Env {
  const path = join(ROOT, "apps", app, ".env");
  return { ...(existsSync(path) ? parseEnv(readFileSync(path, "utf8")) : {}), ...process.env };
}

/**
 * What takes long is loading a model into memory for the first time, or embedding the samples with a free
 * Gemini key, which can mean waiting for its limit per minute three times. Railway's health check allows as much.
 */
const START_TIMEOUT_MS = 300_000;
/** A little longer than the proxy gives its own Ollama to stop. */
const STOP_TIMEOUT_MS = 20_000;

const children: Subprocess[] = [];
let stopping = false;

function start(app: "api" | "proxy", entry: string, env: Env): void {
  const child = Bun.spawn(["bun", entry], { cwd: join(ROOT, "apps", app), env, stdio: ["ignore", "inherit", "inherit"] });
  children.push(child);
  void child.exited.then(async (code) => {
    // Ctrl+C reaches every process at once, and this one may be the last to hear of it.
    await Bun.sleep(200);
    if (stopping) return;
    console.error(`\nThe ${app} stopped (exit code ${code}). Its last lines above say why.`);
    void stop(1);
  });
}

/** Any answer will do: what counts is that somebody is listening. */
export async function answers(url: string): Promise<boolean> {
  return fetch(url, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
}

async function waitFor(name: string, url: string): Promise<void> {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await answers(url))) {
    if (Date.now() > deadline) throw new Error(`the ${name} did not answer at ${url} within ${START_TIMEOUT_MS / 1000} s`);
    await Bun.sleep(300);
  }
}

export async function stop(code: number): Promise<never> {
  if (stopping) return new Promise(() => {});
  stopping = true;
  const running = () => children.filter((child) => child.exitCode === null && child.signalCode === null);
  // Ctrl+C in a terminal has reached the children too, but a signal to this process alone has not.
  if (process.platform !== "win32") for (const child of running()) child.kill("SIGTERM");
  // On Windows nothing but Ctrl+C asks a process to stop, so without it there is nothing to wait for.
  const patience = process.platform === "win32" && code !== 0 ? 0 : STOP_TIMEOUT_MS;
  await Promise.race([Promise.all(children.map((child) => child.exited)), Bun.sleep(patience)]);
  for (const child of running()) {
    // The proxy's Ollama is a child of its own, and on Windows it outlives a proxy that is killed.
    if (process.platform === "win32") Bun.spawnSync(["taskkill", "/pid", String(child.pid), "/t", "/f"], { stdout: "ignore", stderr: "ignore" });
    else child.kill("SIGKILL");
  }
  process.exit(code);
}

/** Starts what is not running yet, and returns the address once the API answers. */
export async function serve(api: Env = settingsOf("api")): Promise<string> {
  process.once("SIGINT", () => void stop(0));
  process.once("SIGTERM", () => void stop(0));

  const apiPort = api.PORT ?? "3000";
  if (!api.PROXY_BASE_URL) {
    const proxy = settingsOf("proxy");
    // `PORT` in the environment is where the outside expects the API, so the proxy keeps out of its way.
    const port = apiPort === "8000" ? "8001" : "8000";
    api = { ...api, PROXY_BASE_URL: `http://127.0.0.1:${port}` };
    if (await answers(`${api.PROXY_BASE_URL}/health`)) {
      console.log(`Using the proxy that is already running at ${api.PROXY_BASE_URL}`);
    } else {
      // The embedding model shares the proxy's Ollama. What it reads is a sentence long, and with the
      // proxy's own context it would take 2.4 GB of the GPU instead of 1.0, and crowd out the other model.
      start("proxy", "src/server/index.ts", { OLLAMA_CONTEXT_LENGTH: "512", ...proxy, PORT: port });
      await waitFor("proxy", `${api.PROXY_BASE_URL}/health`);
    }
  }
  start("api", "src/index.ts", api);
  await waitFor("API", `http://127.0.0.1:${apiPort}/api/health`);
  return `http://localhost:${apiPort}`;
}

if (import.meta.main) {
  await serve().then(
    (url) => console.log(`meetAI is up at ${url}`),
    (error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      return stop(1);
    },
  );
}
