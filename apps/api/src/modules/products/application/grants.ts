import { first, rows, sql, type Database, type Tx } from "@doodallery/db";
import { assert } from "../../../platform/errors.ts";
import { digest } from "../../../platform/crypto.ts";

/* Download grants for private product files (C5, 0022). A grant is a short
   bearer link whose digest is stored, with a use limit. The artist issues
   manual grants (for sales made elsewhere; the newest revokes the older
   ones of that product) and the store issues one per click on a paid order
   item. Every use re-checks the owner, and manual grants also re-check that
   the product is still published and on sale. Order grants stay valid while
   the store keeps them (it revokes them on a full refund), so a buyer who
   paid can still download after the product sells out. */

const GRANT_MINUTES = 5;

/** SQL predicate: the product page is in the site's active publication and on sale. */
export const liveProduct = (site: unknown, page: unknown) => sql`exists (
  select from sites s join users u on u.id=s.owner_id
  join revisions r on (r.site_id,r.id)=(s.id,s.published_id),
  lateral jsonb_array_elements(r.snapshot->'pages') p
  where s.id=${site} and u.restricted_at is null and p->>'id'=${page}::text
    and p->'creative'->>'kind'='product' and p->'creative'->'sale'->>'available'='true'
)`;

/** Replaces the product's artist-issued grant with `token` for five minutes.
    The caller has already authorized the artist and checked the plan. */
export async function issueManualGrant(tx: Tx, site: string, page: string, token: string) {
  assert(
    await first(tx, sql`select from product_assets where site_id=${site} and page_id=${page} and ${liveProduct(site, page)}`),
    409,
    "publish_product_first",
  );
  await tx.execute(
    sql`update download_grants set revoked_at=now() where site_id=${site} and page_id=${page} and order_item_id is null and revoked_at is null`,
  );
  await tx.execute(
    sql`insert into download_grants(site_id,page_id,token_digest,expires_at,max_uses)
      values(${site},${page},${digest(token)},now()+make_interval(mins=>${GRANT_MINUTES}),100)`,
  );
}

/** Product pages (of `pages`) that have a private file to deliver. */
export async function pagesWithFiles(tx: Tx | Database, site: string, pages: string[]) {
  if (!pages.length) return new Set<string>();
  const r = await rows<{ page_id: string }>(
    tx,
    sql`select page_id from product_assets where site_id=${site} and page_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(pages)}::jsonb))`,
  );
  return new Set(r.map((x) => x.page_id));
}

/** A five-minute, three-use link for one paid order item. The store checks
    the order; at most 50 links per item keep a leaked order page cheap. */
export async function issueOrderGrant(tx: Tx, site: string, orderItem: string, page: string, token: string) {
  assert((await pagesWithFiles(tx, site, [page])).has(page), 404, "not_found");
  const issued = await first<{ n: number }>(
    tx,
    sql`select count(*)::int n from download_grants where site_id=${site} and order_item_id=${orderItem}`,
  );
  assert(issued!.n < 50, 429, "rate_limit");
  await tx.execute(
    sql`insert into download_grants(site_id,page_id,order_item_id,token_digest,expires_at,max_uses)
      values(${site},${page},${orderItem},${digest(token)},now()+make_interval(mins=>${GRANT_MINUTES}),3)`,
  );
}

/** Ends every link of these order items (full refund). */
export async function revokeOrderGrants(tx: Tx, site: string, orderItems: string[]) {
  if (!orderItems.length) return;
  await tx.execute(
    sql`update download_grants set revoked_at=now()
      where site_id=${site} and order_item_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(orderItems)}::jsonb)) and revoked_at is null`,
  );
}

export type GrantedFile = { site_id: string; id: string; name: string; bytes: number };

/** The file a valid grant opens (one use is spent), or a 404. */
export async function resolveDownload(db: Database, token: string) {
  const f = await first<GrantedFile>(
    db,
    sql`with g as (
        update download_grants g set uses=uses+1
        where token_digest=${digest(token)} and revoked_at is null and expires_at>now() and uses<max_uses
          and exists (select from sites s join users u on u.id=s.owner_id where s.id=g.site_id and u.restricted_at is null)
          and (order_item_id is not null or ${liveProduct(sql`g.site_id`, sql`g.page_id`)})
        returning site_id,page_id)
      select a.site_id,a.id,a.name,a.bytes from g join product_assets a on (a.site_id,a.page_id)=(g.site_id,g.page_id)`,
  );
  assert(f, 404, "not_found");
  return f;
}
