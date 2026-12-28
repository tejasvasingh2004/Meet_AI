/**
 * One request in, one response out: `/api/*` goes to the routes, anything else
 * is the web app. Serving both from one place means one deployment, one link,
 * and no cross-origin rules to get wrong.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Container } from "./container.ts";
import { errorResponse, HttpError } from "./errors.ts";
import { matchRoute } from "./routes.ts";

const API = "/api";

const HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy":
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

export type App = (request: Request, visitor: string) => Promise<Response>;

/** `webDir` holds the built web app. If it was never built there is only the API. */
export async function createApp(container: Container, webDir: string): Promise<App> {
  const web = existsSync(webDir) ? await listFiles(webDir) : new Map<string, string>();
  return async (request, visitor) => {
    const response = await respond(container, web, request, visitor).catch(errorResponse);
    for (const [name, value] of Object.entries(HEADERS)) response.headers.set(name, value);
    return response;
  };
}

async function respond(container: Container, web: Map<string, string>, request: Request, visitor: string): Promise<Response> {
  const { pathname } = new URL(request.url);
  if (pathname !== API && !pathname.startsWith(`${API}/`)) return serveWeb(web, request.method, pathname);

  const match = matchRoute(request.method, pathname.slice(API.length));
  if (!match) throw new HttpError(404, "not_found", `There is no ${request.method} ${pathname}.`);
  const body = request.method === "POST" ? await readJson(request) : undefined;
  const result = await match.route.handle(container, { params: match.params, body, visitor });
  return Response.json(result, { headers: { "cache-control": "no-store" } });
}

async function readJson(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    throw new HttpError(400, "invalid_json", "The request body is not valid JSON.");
  }
}

/** Served path → file. Listed once, so a request can only ever name a file that was built. */
async function listFiles(dir: string): Promise<Map<string, string>> {
  const files = new Map<string, string>();
  for await (const name of new Bun.Glob("**/*").scan({ cwd: dir, onlyFiles: true })) {
    files.set(`/${name.replaceAll("\\", "/")}`, join(dir, name));
  }
  return files;
}

function serveWeb(web: Map<string, string>, method: string, pathname: string): Response {
  if (method !== "GET" && method !== "HEAD") throw new HttpError(405, "method_not_allowed", `${method} is not possible here.`);
  const file = web.get(pathname);
  if (file) {
    // The build puts a hash of the content in the names of everything under /assets.
    const cache = pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache";
    return new Response(Bun.file(file), { headers: { "cache-control": cache } });
  }
  // Every other address is a page of the web app, which reads it in the browser.
  const index = web.get("/index.html");
  if (!index || /\.\w+$/.test(pathname)) throw new HttpError(404, "not_found", `There is nothing at ${pathname}.`);
  return new Response(Bun.file(index), { headers: { "cache-control": "no-cache" } });
}
