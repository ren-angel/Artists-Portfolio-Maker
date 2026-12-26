import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import type { Config } from "../../../platform/config.ts";
import { siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import { owned } from "../../tenancy/index.ts";
import { listNotices, readAllNotices, readNotice } from "../application/notices.ts";

export function noticeRoutes(app: FastifyInstance, db: Database, env: Config) {
  app.get("/sites/:site/notices", async (req) => {
    const u = await account(db, req, env);
    const site = siteId(req);
    return db.transaction(async (tx) => {
      await owned(tx, site, u.id);
      return listNotices(tx, site);
    });
  });
  app.post("/sites/:site/notices/:id/read", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = z.object({ site: z.uuid(), id: z.uuid() }).parse(req.params);
    return db.transaction(async (tx) => {
      await owned(tx, site, u.id);
      await readNotice(tx, site, id);
      return { ok: true };
    });
  });
  app.post("/sites/:site/notices/read", async (req) => {
    const u = await account(db, req, env);
    const site = siteId(req);
    return db.transaction(async (tx) => {
      await owned(tx, site, u.id);
      await readAllNotices(tx, site);
      return { ok: true };
    });
  });
}
