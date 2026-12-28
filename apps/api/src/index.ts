/**
 * Process entry: build the container, make sure the samples are there, pick up
 * the jobs a previous process left, serve. Bun's built-in server is enough for
 * a dozen JSON endpoints and a folder of files; add a framework only if a real
 * need appears (middleware for auth, say), and justify it in
 * docs/architecture.md.
 */

import { join } from "node:path";
import { createApp } from "./app.ts";
import { createContainer } from "./container.ts";
import { seedSamples } from "./seed.ts";

const WEB_DIR = join(import.meta.dir, "..", "..", "web", "dist");

const container = await createContainer();
const { port, clientIpHeader, limits } = container.config;

console.log(`${await seedSamples(container)} sample meetings ready`);
const unfinished = await container.runner.resume(container.jobs);
if (unfinished > 0) console.log(`continuing ${unfinished} unfinished job${unfinished === 1 ? "" : "s"}`);

const app = await createApp(container, WEB_DIR);
const server = Bun.serve({
  port,
  // An answer is written while the connection waits, and a local model takes its time. The default is 10 s.
  idleTimeout: 255,
  // UTF-8 takes up to four bytes a character, and JSON escapes add to that; past this it is no transcript.
  maxRequestBodySize: Math.max(1_000_000, limits.transcriptChars * 8),
  fetch(request, self) {
    const forwarded = clientIpHeader && request.headers.get(clientIpHeader);
    return app(request, forwarded || self.requestIP(request)?.address || "unknown");
  },
});

console.log(`@meetai/api listening on ${server.url}`);
