import { sql, first, type Database, type Tx } from "@doodallery/db";
import type { Config } from "./config.ts";
import { keyed } from "./crypto.ts";
import { assert } from "./errors.ts";

/* Durable throttle for anonymous public forms. Fastify's limiter is
   per-process and server-to-server calls from the web app are exempt from
   it, so public submissions count here instead, keyed by a digest of the
   visitor address supplied by the web server. Raw addresses are never stored. */

/** Keyed digest of the visitor's address, bound to this deployment's secret. */
export const clientDigest = (env: Config, client: string) => keyed(env.INTERNAL_TOKEN, "client", client || "unknown");

/** Records one attempt and fails with 429 when the window already holds `max`. */
export async function throttle(db: Database | Tx, bucket: string, source: string, max: number, minutes: number) {
  const row = await first<{ n: number }>(
    db,
    sql`select count(*)::int n from throttle_hits where bucket=${bucket} and source=${source}
      and created_at > now() - make_interval(mins => ${minutes})`,
  );
  assert(row!.n < max, 429, "rate_limit");
  await db.execute(sql`insert into throttle_hits(bucket,source) values(${bucket},${source})`);
}

/** Public address of a portfolio on the platform domain. */
export function portfolioOrigin(env: Config, handle: string) {
  return env.PLATFORM_DOMAIN === "localhost"
    ? env.APP_ORIGIN + "/site/" + handle
    : "https://" + handle + "." + env.PLATFORM_DOMAIN;
}
