import type { Database } from "@doodallery/db";
import type { Config } from "../platform/config.ts";
import { releaseDue } from "../modules/portfolio/index.ts";
import { deliver } from "../modules/notifications/index.ts";
import { sendReminders } from "../modules/planner/index.ts";
import { expireOrders } from "../modules/commerce/index.ts";

/* Minute jobs: scheduled chapter releases, planner reminders, unpaid store
   orders past their hold (they release stock), then the
   mail outbox (so reminder emails leave in the same pass). Runs
   in-process from main.ts every SCHEDULER_INTERVAL_SECONDS, or once per
   invocation with `pnpm jobs` from an external scheduler. Both are safe to
   run concurrently: releases lock their site and mail rows are claimed
   with SKIP LOCKED. */

export async function tick(db: Database, env: Config) {
  const result = { released: 0, reminders: 0, expiredOrders: 0, sent: 0 };
  try {
    result.released = await releaseDue(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "releases", error: (err as Error).message }));
  }
  try {
    result.reminders = await sendReminders(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "reminders", error: (err as Error).message }));
  }
  try {
    result.expiredOrders = await expireOrders(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "orders", error: (err as Error).message }));
  }
  try {
    result.sent = await deliver(db, env);
  } catch (err) {
    console.error(JSON.stringify({ job: "scheduler", step: "outbox", error: (err as Error).message }));
  }
  return result;
}
