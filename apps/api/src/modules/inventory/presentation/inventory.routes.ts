import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { itemCreate, itemPatch, kitReturn, kitSend, movementCreate, variantCreate, variantPatch } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import { inventoryService } from "../application/items.ts";

const ids = z.object({ site: z.uuid(), id: z.uuid() });
const variantIds = z.object({ site: z.uuid(), id: z.uuid(), variant: z.uuid() });
const eventIds = z.object({ site: z.uuid(), event: z.uuid() });
const flag = z.enum(["1", "true", "0", "false"]).transform((v) => v === "1" || v === "true");
const listQuery = z.object({ q: z.string().trim().min(1).max(100).optional(), archived: flag.optional(), low: flag.optional() });
const movementQuery = z.object({ variant: z.uuid().optional(), item: z.uuid().optional(), event: z.uuid().optional() });

export function inventoryRoutes(app: FastifyInstance, db: Database, env: Config) {
  const inv = inventoryService(db);

  app.get("/sites/:site/inventory/items", async (req) => {
    const u = await account(db, req, env);
    return inv.list(u.id, siteId(req), listQuery.parse(req.query));
  });
  app.post("/sites/:site/inventory/items", async (req, reply) => {
    const u = await account(db, req, env);
    return reply.code(201).send(await inv.create(u.id, siteId(req), itemCreate.parse(req.body)));
  });
  app.get("/sites/:site/inventory/items/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return inv.get(u.id, site, id);
  });
  app.patch("/sites/:site/inventory/items/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return inv.update(u.id, site, id, itemPatch.parse(req.body));
  });
  app.delete("/sites/:site/inventory/items/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return inv.remove(u.id, site, id);
  });
  app.post("/sites/:site/inventory/items/:id/variants", async (req, reply) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return reply.code(201).send(await inv.addVariant(u.id, site, id, variantCreate.parse(req.body)));
  });
  app.patch("/sites/:site/inventory/items/:id/variants/:variant", async (req) => {
    const u = await account(db, req, env);
    const { site, id, variant } = variantIds.parse(req.params);
    return inv.updateVariant(u.id, site, id, variant, variantPatch.parse(req.body));
  });
  app.get("/sites/:site/inventory/movements", async (req) => {
    const u = await account(db, req, env);
    return inv.movements(u.id, siteId(req), movementQuery.parse(req.query));
  });
  app.post("/sites/:site/inventory/movements", async (req, reply) => {
    const u = await account(db, req, env);
    return reply.code(201).send(await inv.recordMovement(u.id, siteId(req), movementCreate.parse(req.body)));
  });
  app.get("/sites/:site/inventory/low", async (req) => {
    const u = await account(db, req, env);
    return inv.low(u.id, siteId(req));
  });
  app.get("/sites/:site/inventory/kits/:event", async (req) => {
    const u = await account(db, req, env);
    const { site, event } = eventIds.parse(req.params);
    return inv.kit(u.id, site, event);
  });
  app.post("/sites/:site/inventory/kits/:event/send", async (req) => {
    const u = await account(db, req, env);
    const { site, event } = eventIds.parse(req.params);
    return inv.sendKit(u.id, site, event, kitSend.parse(req.body));
  });
  app.post("/sites/:site/inventory/kits/:event/return", async (req) => {
    const u = await account(db, req, env);
    const { site, event } = eventIds.parse(req.params);
    return inv.returnKit(u.id, site, event, kitReturn.parse(req.body));
  });
}
