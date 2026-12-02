import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { handle, plans, sharePassword, type PlanId, type ProtectedKind } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { requireInternal, siteId } from "../../../platform/http.ts";
import { digest, hashSharePassword, token, verifySharePassword } from "../../../platform/crypto.ts";
import { clientDigest, portfolioOrigin, throttle } from "../../../platform/throttle.ts";
import { account } from "../../identity/index.ts";
import { owned } from "../../tenancy/index.ts";
import { entitlement } from "../../entitlements/index.ts";
import { issueGrant } from "../application/access.ts";

const kinds = z.enum(["page", "gallery"]);
const item = z.object({ site: z.uuid(), kind: kinds, item: z.uuid() });

/** The draft item must exist and the home page can never be protected. */
async function assertItem(tx: Tx, site: { id: string; home: string }, kind: ProtectedKind, id: string) {
  assert(!(kind === "page" && id === site.home), 409, "protect_home");
  const table = kind === "page" ? sql`pages` : sql`galleries`;
  assert(await first(tx, sql`select 1 from ${table} where site_id=${site.id} and id=${id}`), 404, "not_found");
}

/** Public address of a protected item in the active publication, or "". */
async function itemPath(db: Database, site: string, kind: ProtectedKind, id: string) {
  const row = await first<{ slug: string | null }>(
    db,
    kind === "page"
      ? sql`select p->>'slug' slug from sites s join revisions r on (r.site_id,r.id)=(s.id,s.published_id),
          jsonb_array_elements(r.snapshot->'pages') p where s.id=${site} and p->>'id'=${id}::text`
      : sql`select g->>'slug' slug from sites s join revisions r on (r.site_id,r.id)=(s.id,s.published_id),
          jsonb_array_elements(r.snapshot->'galleries') g where s.id=${site} and g->>'id'=${id}::text`,
  );
  if (!row?.slug) return "";
  return kind === "page" ? "/" + row.slug : "/galleries/" + row.slug;
}

export function accessRoutes(app: FastifyInstance, db: Database, env: Config) {
  // Studio: list protection and links (link tokens are shown only once).
  app.get("/sites/:site/access", async (req) => {
    const u = await account(db, req, env);
    return db.transaction(async (tx) => {
      const s = await owned(tx, siteId(req), u.id);
      const { features, plan } = await entitlement(tx, env, u.id);
      return {
        entitled: features.privateSharing,
        linkLimit: plans[plan as PlanId].quotas.shareLinks,
        items: await rows(
          tx,
          sql`select kind,item_id as id,password_hash is not null as "hasPassword",version,updated_at as "updatedAt"
            from protected_items where site_id=${s.id} order by created_at`,
        ),
        links: await rows(
          tx,
          sql`select id,kind,item_id as "itemId",label,created_at as "createdAt",revoked_at as "revokedAt"
            from share_links where site_id=${s.id} order by created_at desc limit 200`,
        ),
      };
    });
  });

  // Protect an item, or change its password. A changed password ends every
  // grant issued for the previous one; links keep working.
  app.put("/sites/:site/access/:kind/:item", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } } }, async (req) => {
    const u = await account(db, req, env);
    const p = item.parse(req.params);
    const { password } = z
      .object({ password: z.string().min(sharePassword.min).max(sharePassword.max).nullable() })
      .parse(req.body);
    const hash = password ? await hashSharePassword(password) : null;
    return db.transaction(async (tx) => {
      const s = await owned(tx, p.site, u.id);
      assert((await entitlement(tx, env, u.id)).features.privateSharing, 403, "plan_required");
      assert(!u.restricted, 403, "account_restricted");
      await assertItem(tx, s, p.kind, p.item);
      await tx.execute(sql`insert into protected_items(site_id,kind,item_id,password_hash) values(${s.id},${p.kind},${p.item},${hash})
        on conflict (site_id,kind,item_id) do update set password_hash=excluded.password_hash,
          version=protected_items.version+1,updated_at=now()`);
      return { ok: true };
    });
  });

  // Removing protection makes the item public again (it was already published).
  app.delete("/sites/:site/access/:kind/:item", async (req) => {
    const u = await account(db, req, env);
    const p = item.parse(req.params);
    return db.transaction(async (tx) => {
      await owned(tx, p.site, u.id);
      await tx.execute(sql`delete from protected_items where site_id=${p.site} and kind=${p.kind} and item_id=${p.item}`);
      return { ok: true };
    });
  });

  app.post("/sites/:site/access/:kind/:item/links", async (req) => {
    const u = await account(db, req, env);
    const p = item.parse(req.params);
    const { label } = z.object({ label: z.string().trim().max(80).default("") }).parse(req.body ?? {});
    const value = token();
    return db.transaction(async (tx) => {
      const s = await owned(tx, p.site, u.id);
      const { features, plan } = await entitlement(tx, env, u.id);
      assert(features.privateSharing, 403, "plan_required");
      assert(!u.restricted, 403, "account_restricted");
      assert(
        await first(tx, sql`select 1 from protected_items where site_id=${s.id} and kind=${p.kind} and item_id=${p.item}`),
        409,
        "not_protected",
      );
      const active = await first<{ n: number }>(
        tx,
        sql`select count(*)::int n from share_links where site_id=${s.id} and revoked_at is null`,
      );
      assert(active!.n < plans[plan as PlanId].quotas.shareLinks, 409, "share_limit");
      const link = await first<{ id: string }>(
        tx,
        sql`insert into share_links(site_id,kind,item_id,token_digest,label) values(${s.id},${p.kind},${p.item},${digest(value)},${label}) returning id`,
      );
      return { id: link!.id, url: portfolioOrigin(env, s.handle) + "/s/" + value };
    });
  });

  app.delete("/sites/:site/access/links/:id", async (req) => {
    const u = await account(db, req, env);
    const { site, id } = z.object({ site: z.uuid(), id: z.uuid() }).parse(req.params);
    return db.transaction(async (tx) => {
      await owned(tx, site, u.id);
      await tx.execute(sql`update share_links set revoked_at=coalesce(revoked_at,now()) where site_id=${site} and id=${id}`);
      return { ok: true };
    });
  });

  const publicSite = (h: string) =>
    first<{ id: string; handle: string }>(
      db,
      sql`select s.id,s.handle from sites s join users u on u.id=s.owner_id
        where s.handle=${h} and s.published_id is not null and u.restricted_at is null`,
    );

  // Web server → API: a visitor submitted a password on a locked page.
  app.post("/internal/access/unlock", async (req) => {
    requireInternal(req, env);
    const b = z
      .object({ handle, kind: kinds, item: z.uuid(), password: z.string().min(1).max(sharePassword.max), client: z.string().max(100) })
      .parse(req.body);
    const s = await publicSite(b.handle);
    assert(s, 404, "not_found");
    await throttle(db, "unlock:" + s.id + ":" + b.item, clientDigest(env, b.client), 10, 15);
    const row = await first<{ password_hash: string | null; version: number }>(
      db,
      sql`select password_hash,version from protected_items where site_id=${s.id} and kind=${b.kind} and item_id=${b.item}`,
    );
    assert(row, 404, "not_found");
    assert(await verifySharePassword(b.password, row.password_hash), 403, "wrong_password");
    return { ...issueGrant(env, { s: s.id, k: b.kind, i: b.item, v: row.version, l: null }), path: await itemPath(db, s.id, b.kind, b.item) };
  });

  // Web server → API: a visitor opened a private link.
  app.post("/internal/access/redeem", async (req) => {
    requireInternal(req, env);
    const b = z
      .object({ handle, token: z.string().regex(/^[A-Za-z0-9_-]{43}$/), client: z.string().max(100) })
      .parse(req.body);
    const s = await publicSite(b.handle);
    assert(s, 404, "not_found");
    await throttle(db, "redeem:" + s.id, clientDigest(env, b.client), 30, 15);
    const link = await first<{ id: string; kind: ProtectedKind; item: string; version: number }>(
      db,
      sql`select l.id,l.kind,l.item_id as item,p.version from share_links l
        join protected_items p on (p.site_id,p.kind,p.item_id)=(l.site_id,l.kind,l.item_id)
        where l.site_id=${s.id} and l.token_digest=${digest(b.token)} and l.revoked_at is null`,
    );
    assert(link, 404, "not_found");
    return {
      ...issueGrant(env, { s: s.id, k: link.kind, i: link.item, v: link.version, l: link.id }),
      path: await itemPath(db, s.id, link.kind, link.item),
    };
  });
}
