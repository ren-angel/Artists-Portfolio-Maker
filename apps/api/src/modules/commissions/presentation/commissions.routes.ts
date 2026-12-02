import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { handle, requestStatuses } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { requireInternal, siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import { requestService } from "../application/requests.ts";

export function commissionRoutes(app: FastifyInstance, db: Database, env: Config) {
  const requests = requestService(db, env);

  // Web server → API: a visitor submitted the request form on a portfolio.
  // `client` is the visitor address the web server saw; only its keyed
  // digest is stored, for throttling.
  app.post("/internal/public/:handle/requests", async (req) => {
    requireInternal(req, env);
    const h = handle.parse((req.params as { handle: string }).handle);
    const { client, form } = z.object({ client: z.string().max(100), form: z.unknown() }).parse(req.body);
    return requests.submit(h, form, client);
  });

  app.get("/sites/:site/requests", async (req) => {
    const u = await account(db, req, env);
    const { status } = z.object({ status: z.enum(requestStatuses).optional() }).parse(req.query);
    return requests.list(u.id, siteId(req), status);
  });

  app.patch("/sites/:site/requests/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = z.object({ site: z.uuid(), id: z.uuid() }).parse(req.params);
    const { status } = z.object({ status: z.enum(requestStatuses) }).parse(req.body);
    return requests.setStatus(u.id, site, id, status);
  });
}
