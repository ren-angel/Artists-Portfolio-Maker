import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import type { PublicStock } from "@doodallery/shared";
import { stockBadge } from "../domain/movements.ts";

/* Public reads of the inventory for the portfolio: the stock badge of a
   product page and how many products the artist keeps. Only items linked to
   the page, not archived and with a badge setting other than "hidden" show
   anything; counted units appear only with the "exact" setting. */

type Reader = Database | Tx;

/** Badge per product page. A page linked to several items uses the one
    edited last. The badge reflects the item's total across its tracked
    variants (what can still be sold online), so one sold-out size does not
    mark the whole product as sold out. Untracked items show no badge. */
export async function publicStock(db: Reader, site: string, pageIds: string[]) {
  if (!pageIds.length) return {} as Record<string, PublicStock>;
  const list = await rows<{ page: string; visibility: "badge" | "exact"; low: number | null; available: number }>(
    db,
    sql`select distinct on (i.page_id) i.page_id as page,i.stock_visibility as visibility,i.low_stock_at as low,
        sum(b.stock-b.reserved)::int as available
      from inventory_items i
      join inventory_variants v on (v.site_id,v.item_id)=(i.site_id,i.id) and v.tracked and v.archived_at is null
      join inventory_balances b on (b.site_id,b.variant_id)=(v.site_id,v.id)
      where i.site_id=${site} and i.archived_at is null and i.stock_visibility<>'hidden'
        and i.page_id in (select t.id::uuid from jsonb_array_elements_text(${JSON.stringify(pageIds)}::jsonb) t(id))
      group by i.site_id,i.id order by i.page_id,i.updated_at desc`,
  );
  return Object.fromEntries(
    list.map((r) => {
      const badge = stockBadge(r.available, r.low) as PublicStock["badge"];
      return [r.page, { badge, available: r.visibility === "exact" ? Math.max(0, r.available) : null }];
    }),
  ) as Record<string, PublicStock>;
}

/** Products the artist keeps in stock (items that are not archived). */
export const publicItemCount = async (db: Reader, site: string) =>
  (await first<{ n: number }>(db, sql`select count(*)::int n from inventory_items where site_id=${site} and archived_at is null`))!.n;
