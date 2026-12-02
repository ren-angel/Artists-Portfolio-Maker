import type { Database } from "@doodallery/db";
import type { Config } from "../platform/config.ts";
import { releaseDue } from "../modules/portfolio/index.ts";
import { deliver } from "../modules/notifications/index.ts";

/* Minute jobs: scheduled chapter releases, then the mail outbox. Runs
   in-process from main.ts every SCHEDULER_INTERVAL_SECONDS, or once per
   invocation with `pnpm jobs` from an external scheduler. Both are safe to
   run concurrently: releases lock their site and mail rows are claimed
   with SKIP LOCKED. */

export async function tick(db: Database, env: Config) {
  const result = { released: 0, sent: 0 };
  try {
    result.released = await releaseDue(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "releases", error: (err as Error).message }));
  }
  try {
    result.sent = await deliver(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "outbox", error: (err as Error).message }));
  }
  return result;
}
