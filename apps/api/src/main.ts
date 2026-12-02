import { config } from "./platform/config.ts";
import { createApp } from "./app.ts";
import { connect } from "@doodallery/db";
import { tick } from "./jobs/scheduler.ts";
const env = config();
const app = await createApp(env);
// Scheduled chapters and queued email. Set SCHEDULER_INTERVAL_SECONDS=0 to
// run `pnpm jobs` from an external scheduler instead.
let timer: NodeJS.Timeout | undefined;
let jobs: ReturnType<typeof connect> | undefined;
if (env.SCHEDULER_INTERVAL_SECONDS > 0 && env.NODE_ENV !== "test") {
  jobs = connect(env.DATABASE_URL);
  let running = false;
  timer = setInterval(() => {
    if (running) return;
    running = true;
    void tick(jobs!.db, env).finally(() => (running = false));
  }, env.SCHEDULER_INTERVAL_SECONDS * 1000);
  timer.unref();
}
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    clearInterval(timer);
    void app.close().then(() => jobs?.pool.end());
  });
await app.listen({ port: env.PORT, host: env.HOST });
