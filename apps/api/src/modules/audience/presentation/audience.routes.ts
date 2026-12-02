import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Database } from "@doodallery/db";
import { audienceLists, broadcastSchema, handle, membershipToken } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { requireInternal, siteId } from "../../../platform/http.ts";
import { assert } from "../../../platform/errors.ts";
import { account } from "../../identity/index.ts";
import { audienceService } from "../application/audience.ts";

export function audienceRoutes(app: FastifyInstance, db: Database, env: Config) {
  const audience = audienceService(db, env);

  // Web server → API: follow form on a series page or the Mail Club form.
  app.post("/internal/public/:handle/audience", async (req) => {
    requireInternal(req, env);
    const h = handle.parse((req.params as { handle: string }).handle);
    const b = z.object({ client: z.string().max(100), list: z.enum(audienceLists), form: z.unknown() }).parse(req.body);
    return audience.signup(h, b.list, b.form, b.client);
  });

  // Reader pages on the platform origin. Tokens come from URL fragments and
  // travel in bodies, never in URLs.
  const tokenBody = z.object({ token: membershipToken });
  app.post("/audience/lookup", async (req) => audience.lookup(tokenBody.parse(req.body).token));
  app.post("/audience/confirm", async (req) => audience.confirm(tokenBody.parse(req.body).token));
  app.post("/audience/unsubscribe", async (req) => {
    const b = tokenBody.extend({ id: z.uuid().optional() }).parse(req.body);
    return audience.unsubscribe(b.token, b.id);
  });
  // RFC 8058: posted by mail providers without cookies or origin.
  app.post("/audience/one-click/:token", async (req) =>
    audience.oneClick(z.object({ token: membershipToken }).parse(req.params).token),
  );

  app.get("/sites/:site/audience", async (req) => {
    const u = await account(db, req, env);
    return audience.overview(u.id, siteId(req));
  });
  app.get("/sites/:site/audience/members", async (req) => {
    const u = await account(db, req, env);
    const q = z.object({ list: z.enum(audienceLists), page: z.uuid().optional() }).parse(req.query);
    return audience.members(u.id, siteId(req), q.list, q.page);
  });
  app.post("/sites/:site/club/test", async (req) => {
    const u = await account(db, req, env);
    assert(u.verified, 403, "unverified");
    return audience.test(u.id, u.email, siteId(req), broadcastSchema.omit({ id: true }).parse(req.body));
  });
  app.post("/sites/:site/club/broadcasts", async (req) => {
    const u = await account(db, req, env);
    assert(u.verified, 403, "unverified");
    return audience.broadcast(u.id, siteId(req), broadcastSchema.parse(req.body));
  });
}
