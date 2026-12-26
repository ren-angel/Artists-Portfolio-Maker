import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import {
  ledgerAttachmentPatch,
  ledgerChannels,
  ledgerEntryCreate,
  ledgerEntryPatch,
  ledgerKinds,
  reportCompares,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import type { Storage } from "../../media/index.ts";
import { ledgerService } from "../application/entries.ts";
import { attachmentService } from "../application/attachments.ts";

const ids = z.object({ site: z.uuid(), id: z.uuid() });
const listQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  kind: z.enum(ledgerKinds).optional(),
  channel: z.enum(ledgerChannels).optional(),
  event: z.uuid().optional(),
  q: z.string().trim().max(100).optional(),
});
const summaryQuery = z.object({ from: z.iso.date(), to: z.iso.date(), compare: z.enum(reportCompares).optional() });

export function ledgerRoutes(app: FastifyInstance, db: Database, env: Config, store: Storage) {
  const ledger = ledgerService(db);
  const attachments = attachmentService(db, env, store);

  app.get("/sites/:site/ledger/entries", async (req) => {
    const u = await account(db, req, env);
    return ledger.list(u.id, siteId(req), listQuery.parse(req.query));
  });
  app.post("/sites/:site/ledger/entries", async (req, reply) => {
    const u = await account(db, req, env);
    return reply.code(201).send(await ledger.create(u.id, siteId(req), ledgerEntryCreate.parse(req.body)));
  });
  app.patch("/sites/:site/ledger/entries/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return ledger.update(u.id, site, id, ledgerEntryPatch.parse(req.body));
  });
  app.delete("/sites/:site/ledger/entries/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return ledger.remove(u.id, site, id);
  });

  app.get("/sites/:site/ledger/summary", async (req) => {
    const u = await account(db, req, env);
    return ledger.summary(u.id, siteId(req), summaryQuery.parse(req.query));
  });
  app.get("/sites/:site/ledger/events/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return ledger.eventResult(u.id, site, id);
  });
  app.post("/sites/:site/ledger/events/:id/costs", async (req, reply) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    const { cost } = z.object({ cost: z.enum(["booth", "application"]) }).parse(req.body);
    return reply.code(201).send(await ledger.recordEventCost(u.id, site, id, cost));
  });

  app.get("/sites/:site/ledger/attachments", async (req) => {
    const u = await account(db, req, env);
    return attachments.list(u.id, siteId(req));
  });
  app.post(
    "/sites/:site/ledger/attachments",
    { bodyLimit: env.MAX_UPLOAD_BYTES, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } },
    async (req, reply) => {
      const u = await account(db, req, env);
      return reply.code(201).send(await attachments.upload(u, siteId(req), req.body));
    },
  );
  app.patch("/sites/:site/ledger/attachments/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return attachments.update(u.id, site, id, ledgerAttachmentPatch.parse(req.body));
  });
  app.delete("/sites/:site/ledger/attachments/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return attachments.remove(u.id, site, id);
  });
  app.get("/sites/:site/ledger/attachments/:id/file", async (req, reply) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    const { file, body } = await attachments.file(u.id, site, id);
    return reply.type(file.mime).header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff").send(body);
  });
}
