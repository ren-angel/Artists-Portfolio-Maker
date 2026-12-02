import { connect } from "@doodallery/db";
import { config } from "../platform/config.ts";
import { tick } from "./scheduler.ts";

/* `pnpm jobs`: one scheduler pass, for deployments that run it from cron
   or a platform scheduler every minute (SCHEDULER_INTERVAL_SECONDS=0). */
const env = config();
const { db, pool } = connect(env.DATABASE_URL);
try {
  console.log(JSON.stringify({ job: "scheduler", ...(await tick(db, env)) }));
} finally {
  await pool.end();
}
