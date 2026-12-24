import { first, sql, type Database, type Tx } from "@doodallery/db";
import { assert } from "../../../platform/errors.ts";
import { digest } from "../../../platform/crypto.ts";

/* Download grants for private product files. A grant is a bearer link whose
   digest is stored; every use re-checks that the product is still published,
   available and owned by an unrestricted account. Other contexts (the store)
   issue grants through this module's index. */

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
    await first(
      tx,
      sql`update product_assets set grant_digest=${digest(token)},grant_expires=now()+interval '5 minutes'
        where site_id=${site} and page_id=${page} and ${liveProduct(site, page)} returning id`,
    ),
    409,
    "publish_product_first",
  );
}

export type GrantedFile = { site_id: string; id: string; name: string; bytes: number };

/** The file a valid, unexpired grant opens, or a 404. */
export async function resolveDownload(db: Database, token: string) {
  const f = await first<GrantedFile>(
    db,
    sql`select site_id,id,name,bytes from product_assets a
      where grant_digest=${digest(token)} and grant_expires>now() and ${liveProduct(sql`a.site_id`, sql`a.page_id`)}`,
  );
  assert(f, 404, "not_found");
  return f;
}
