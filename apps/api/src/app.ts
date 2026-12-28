import Fastify, { LogController } from "fastify";
import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import { connect, sql } from "@doodallery/db";
import { config, type Config } from "./platform/config.ts";
import { hasInternalToken, registerHttpPolicy } from "./platform/http.ts";
import { authRoutes } from "./modules/identity/index.ts";
import { complianceRoutes } from "./modules/compliance/index.ts";
import { siteRoutes, editorRoutes } from "./modules/portfolio/index.ts";
import { discoveryRoutes } from "./modules/discovery/index.ts";
import { mediaRoutes, prune, storage } from "./modules/media/index.ts";
import { productRoutes } from "./modules/products/index.ts";
import { billingRoutes, endAll, provider as billingProvider, type BillingProvider } from "./modules/billing/index.ts";
import { domainRoutes, realNetwork, type Network } from "./modules/domains/index.ts";
import { analyticsRoutes } from "./modules/analytics/index.ts";
import { adminRoutes } from "./modules/administration/index.ts";
import { commissionRoutes } from "./modules/commissions/index.ts";
import { audienceRoutes } from "./modules/audience/index.ts";
import { accessRoutes } from "./modules/access/index.ts";
import { migrationRoutes } from "./modules/migration/index.ts";
import { plannerRoutes } from "./modules/planner/index.ts";
import { ledgerRoutes, storeSaleRecorder } from "./modules/ledger/index.ts";
import { inventoryRoutes } from "./modules/inventory/index.ts";
import { noticeRoutes } from "./modules/notifications/index.ts";
import { assertNoOpenOrders, commerceRoutes } from "./modules/commerce/index.ts";

/* Composition root: builds adapters from configuration and registers each
   bounded context's routes. Modules communicate only through their index.ts. */

export async function createApp(
  env: Config = config(),
  billing: BillingProvider = billingProvider(env),
  network: Network = realNetwork,
) {
  const { pool, db } = connect(env.DATABASE_URL);
  const app = Fastify({
    logger: env.NODE_ENV !== "test",
    // Request bodies, cookies and tokens are never logged; failures log codes only.
    logController: new LogController({ disableRequestLogging: true }),
    // Behind trusted proxies the client address comes from X-Forwarded-For.
    trustProxy: env.trustedProxies.length ? env.trustedProxies : false,
    bodyLimit: 2 * 1024 ** 2,
  });
  app.addHook("onClose", () => pool.end());
  await app.register(cookie);
  await app.register(rateLimit, {
    max: 900,
    timeWindow: "1 minute",
    // Server-to-server calls from the web app (public SSR, analytics, catalog)
    // share one address; they authenticate with the internal token instead.
    allowList: (req) => hasInternalToken(req, env),
  });
  registerHttpPolicy(app, env);

  const store = storage(env);
  authRoutes(app, db, env, {
    beforeDelete: async (id) => {
      await assertNoOpenOrders(db, id);
      await endAll(db, billing, id);
    },
    releaseAssets: prune,
  });
  complianceRoutes(app, db, env);
  siteRoutes(app, db, env);
  editorRoutes(app, db, env);
  discoveryRoutes(app, db, env);
  mediaRoutes(app, db, env, store);
  productRoutes(app, db, env, store);
  billingRoutes(app, db, env, billing);
  domainRoutes(app, db, env, network);
  analyticsRoutes(app, db, env);
  adminRoutes(app, db, env, billing);
  commissionRoutes(app, db, env);
  audienceRoutes(app, db, env);
  accessRoutes(app, db, env);
  migrationRoutes(app, db, env, store);
  plannerRoutes(app, db, env);
  ledgerRoutes(app, db, env, store);
  inventoryRoutes(app, db, env);
  noticeRoutes(app, db, env);
  // The ledger books store sales through this port (commerce never imports it).
  commerceRoutes(app, db, env, storeSaleRecorder);

  app.get("/health", async (_req, reply) => {
    try {
      // Parse the columns required by the current draft and commercial routes.
      // LIMIT 0 checks compatibility even on an empty portfolio database.
      await db.execute(sql`select s.discoverable,a.details,b.period_end,c.follow,h.release_at,q.status,o.dedupe_key,
          m.token,n.recipients,x.version,l.token_digest,i.planned,s.time_zone,e.status,t.title_key,g.kind,g.variant_id,pf.namespace,la.platform,ib.away,od.stock_state,dg.order_item_id
        from sites s, artworks a, subscriptions b, creative_pages c, product_assets f, comic_chapters h,
          commission_requests q, mail_outbox o, audience_members m, chapter_notices n, protected_items x,
          share_links l, imports i, planner_events e, app_notices t, ledger_entries g, private_files pf, ledger_attachments la, inventory_balances ib, orders od, download_grants dg limit 0`);
      return { ok: true, billing: billing.name, live: billing.live };
    } catch {
      return reply.code(503).send({ ok: false });
    }
  });
  return app;
}
