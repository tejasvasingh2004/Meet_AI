/**
 * The eval's own database, `<name>_eval` beside the one it is given. It clears
 * its index whenever the claims change; doing that where the API keeps its index
 * would empty a running installation's search.
 */

import { SQL } from "bun";

export async function evalDatabase(databaseUrl: string): Promise<string> {
  const url = new URL(databaseUrl);
  const name = `${decodeURIComponent(url.pathname.slice(1)) || "postgres"}_eval`;
  const sql = new SQL(databaseUrl);
  try {
    const found = await sql`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (found.length === 0) await sql.unsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
  } finally {
    await sql.close();
  }
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.href;
}

/** For the log. Never the URL itself, which may carry a password. */
export function describeDatabase(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  return `Postgres at ${url.host}${url.pathname}`;
}
