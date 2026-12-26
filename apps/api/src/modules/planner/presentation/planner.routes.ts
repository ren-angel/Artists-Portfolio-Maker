import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { businessModules, calendarFeedCreate, eventStatuses, plannerEventCreate, plannerEventPatch, reminderRules } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { siteId } from "../../../platform/http.ts";
import { account } from "../../identity/index.ts";
import { eventSorts, plannerService } from "../application/events.ts";
import { reminderService } from "../application/reminders.ts";
import { digest } from "../../../platform/crypto.ts";
import { feedService, readFeed } from "../application/feeds.ts";

const ids = z.object({ site: z.uuid(), id: z.uuid() });
const listQuery = z.object({
  scope: z.enum(["upcoming", "past", "all"]).optional(),
  status: z
    .string()
    .max(300)
    .transform((s) => s.split(",").filter(Boolean))
    .pipe(z.array(z.enum(eventStatuses)).max(eventStatuses.length))
    .optional(),
  tag: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  sort: z.enum(eventSorts).optional(),
  dir: z.enum(["asc", "desc"]).optional(),
});

export function plannerRoutes(app: FastifyInstance, db: Database, env: Config) {
  const planner = plannerService(db);
  const reminders = reminderService(db);
  const feeds = feedService(db, env);

  app.get("/sites/:site/planner/events", async (req) => {
    const u = await account(db, req, env);
    return planner.list(u.id, siteId(req), listQuery.parse(req.query));
  });
  app.post("/sites/:site/planner/events", async (req, reply) => {
    const u = await account(db, req, env);
    const event = await planner.create(u.id, siteId(req), plannerEventCreate.parse(req.body));
    return reply.code(201).send(event);
  });
  app.get("/sites/:site/planner/events/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return planner.get(u.id, site, id);
  });
  app.patch("/sites/:site/planner/events/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return planner.update(u.id, site, id, plannerEventPatch.parse(req.body));
  });
  app.delete("/sites/:site/planner/events/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return planner.remove(u.id, site, id);
  });
  app.post("/sites/:site/planner/events/:id/status", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    const { status, version } = z.object({ status: z.enum(eventStatuses), version: z.int().positive() }).parse(req.body);
    return planner.move(u.id, site, id, status, version);
  });
  app.put("/sites/:site/planner/events/:id/photos", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    const { artIds } = z.object({ artIds: z.array(z.uuid()).max(100) }).parse(req.body);
    return planner.setPhotos(u.id, site, id, artIds);
  });

  // Business settings shared by the planner and later business modules.
  app.get("/sites/:site/business", async (req) => {
    const u = await account(db, req, env);
    return planner.business(u.id, siteId(req));
  });
  app.put("/sites/:site/business/time-zone", async (req) => {
    const u = await account(db, req, env);
    const { timeZone, auto } = z
      .object({ timeZone: z.string().trim().min(1).max(64), auto: z.boolean().default(false) })
      .parse(req.body);
    return planner.setTimeZone(u.id, siteId(req), timeZone, auto);
  });
  app.put("/sites/:site/business/visibility", async (req) => {
    const u = await account(db, req, env);
    const changes = z.partialRecord(z.enum(businessModules), z.boolean()).parse(req.body);
    return planner.setVisibility(u.id, siteId(req), changes);
  });

  // Reminder rules: the saved list, or the defaults while there is none.
  app.get("/sites/:site/planner/reminders", async (req) => {
    const u = await account(db, req, env);
    return reminders.get(u.id, siteId(req));
  });
  app.put("/sites/:site/planner/reminders", async (req) => {
    const u = await account(db, req, env);
    const { rules } = z.object({ rules: reminderRules }).parse(req.body);
    return reminders.put(u.id, siteId(req), rules);
  });
  app.delete("/sites/:site/planner/reminders", async (req) => {
    const u = await account(db, req, env);
    return reminders.reset(u.id, siteId(req));
  });

  // iCal: one event as a file, and subscribable feeds.
  app.get("/sites/:site/planner/events/:id/ics", async (req, reply) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    const file = await feeds.eventIcs(u.id, site, id);
    const ascii = file.name.normalize("NFD").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "event";
    return reply
      .header("Content-Type", "text/calendar; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${ascii}.ics"; filename*=UTF-8''${encodeURIComponent(file.name.slice(0, 60))}.ics`)
      .header("Cache-Control", "no-store")
      .send(file.body);
  });
  app.get("/sites/:site/planner/feeds", async (req) => {
    const u = await account(db, req, env);
    return feeds.list(u.id, siteId(req));
  });
  app.post("/sites/:site/planner/feeds", async (req, reply) => {
    const u = await account(db, req, env);
    return reply.code(201).send(await feeds.create(u.id, siteId(req), calendarFeedCreate.parse(req.body)));
  });
  app.post("/sites/:site/planner/feeds/:id/renew", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    return feeds.renew(u.id, site, id);
  });
  app.delete("/sites/:site/planner/feeds/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = ids.parse(req.params);
    await feeds.revoke(u.id, site, id);
    return { ok: true };
  });

  // Public feed address. Calendar services poll from shared addresses, so
  // the limit is per feed rather than per client.
  app.get(
    "/calendar/:file",
    {
      config: {
        rateLimit: {
          max: 30,
          timeWindow: "1 minute",
          keyGenerator: (req) => "calendar:" + digest(String((req.params as { file?: string }).file ?? "")),
        },
      },
    },
    async (req, reply) => {
      const { file } = z.object({ file: z.string().max(80) }).parse(req.params);
      const match = /^([A-Za-z0-9_-]{43})\.ics$/.exec(file);
      const body = match ? await readFeed(db, match[1]) : null;
      if (!body) return reply.code(404).header("Cache-Control", "no-store").send({ error: "not_found" });
      return reply
        .header("Content-Type", "text/calendar; charset=utf-8")
        .header("Cache-Control", "private, max-age=900")
        .header("X-Robots-Tag", "noindex")
        .send(body);
    },
  );
}
