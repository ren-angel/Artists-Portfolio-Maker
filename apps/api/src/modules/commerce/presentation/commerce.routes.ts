import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { handle } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { requireInternal, siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import { publicStore } from "../application/catalog.ts";
import { orderService, type SaleRecorder } from "../application/orders.ts";
import { settingsService } from "../application/settings.ts";

/* Store routes. The studio side is for the owning artist. Buyers reach the
   store only through the web server (portfolio hosts cannot call the API):
   it forwards with the internal token, the visitor address for keyed
   throttling and, for an order, the key from the order link. */

const orderParams = z.object({ site: z.uuid(), id: z.uuid() });
const publicOrder = z.object({ handle, id: z.uuid() });
const key = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const noStore = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export function commerceRoutes(app: FastifyInstance, db: Database, env: Config, sales: SaleRecorder) {
  const orders = orderService(db, env, sales);
  const settings = settingsService(db, env);

  // ---------------------------------------------------------------- public
  app.get("/public/:handle/store", async (req, reply) => {
    const h = handle.parse((req.params as { handle: string }).handle);
    reply.headers(noStore);
    return publicStore(db, env, h);
  });
  app.post("/internal/public/:handle/store/quote", async (req) => {
    requireInternal(req, env);
    const h = handle.parse((req.params as { handle: string }).handle);
    return orders.quote(h, z.object({ form: z.unknown() }).parse(req.body).form);
  });
  app.post("/internal/public/:handle/store/orders", async (req) => {
    requireInternal(req, env);
    const h = handle.parse((req.params as { handle: string }).handle);
    const { client, form } = z.object({ client: z.string().max(100), form: z.unknown() }).parse(req.body);
    return orders.place(h, form, client);
  });
  app.post("/internal/public/:handle/orders/:id", async (req, reply) => {
    requireInternal(req, env);
    const p = publicOrder.parse(req.params);
    reply.headers(noStore);
    return orders.publicOrder(p.handle, p.id, z.object({ key }).parse(req.body).key);
  });
  app.post("/internal/public/:handle/orders/:id/cancel", async (req) => {
    requireInternal(req, env);
    const p = publicOrder.parse(req.params);
    return orders.buyerCancel(p.handle, p.id, z.object({ key }).parse(req.body).key);
  });
  app.post("/internal/public/:handle/orders/:id/download", async (req, reply) => {
    requireInternal(req, env);
    const p = publicOrder.parse(req.params);
    const b = z.object({ key, item: z.uuid() }).parse(req.body);
    reply.headers(noStore);
    return orders.download(p.handle, p.id, b.key, b.item);
  });

  // ---------------------------------------------------------------- studio
  app.get("/sites/:site/store/settings", async (req) => {
    const u = await account(db, req, env);
    return settings.get(u.id, siteId(req));
  });
  app.put("/sites/:site/store/settings", async (req) => {
    const u = await account(db, req, env);
    return settings.put(u.id, siteId(req), req.body);
  });
  app.get("/sites/:site/store/coupons", async (req) => {
    const u = await account(db, req, env);
    return settings.coupons(u.id, siteId(req));
  });
  app.post("/sites/:site/store/coupons", async (req, reply) => {
    const u = await account(db, req, env);
    reply.code(201);
    return settings.createCoupon(u.id, siteId(req), req.body);
  });
  app.delete("/sites/:site/store/coupons/:id", async (req) => {
    const u = await account(db, req, env);
    const p = orderParams.parse(req.params);
    return settings.archiveCoupon(u.id, p.site, p.id);
  });

  app.get("/sites/:site/orders", async (req) => {
    const u = await account(db, req, env);
    const { state } = z.object({ state: z.string().max(30).optional() }).parse(req.query);
    return orders.list(u.id, siteId(req), state);
  });
  app.get("/sites/:site/orders/export", async (req, reply) => {
    const u = await account(db, req, env);
    const csv = await orders.exportCsv(u.id, siteId(req));
    return reply
      .header("Cache-Control", "private, no-store")
      .header("Content-Disposition", 'attachment; filename="orders.csv"')
      .type("text/csv; charset=utf-8")
      .send(csv);
  });
  app.get("/sites/:site/orders/:id", async (req) => {
    const u = await account(db, req, env);
    const p = orderParams.parse(req.params);
    return orders.get(u.id, p.site, p.id);
  });
  app.post("/sites/:site/orders/:id/confirm-payment", async (req) => {
    const u = await account(db, req, env);
    const p = orderParams.parse(req.params);
    return orders.confirm(u.id, p.site, p.id, req.body);
  });
  app.post("/sites/:site/orders/:id/fulfillment", async (req) => {
    const u = await account(db, req, env);
    const p = orderParams.parse(req.params);
    return orders.fulfill(u.id, p.site, p.id, req.body);
  });
  app.post("/sites/:site/orders/:id/refund", async (req) => {
    const u = await account(db, req, env);
    const p = orderParams.parse(req.params);
    return orders.refund(u.id, p.site, p.id, req.body);
  });
}
