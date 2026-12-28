import { rows, sql, type Database, type Tx } from "@doodallery/db";
import { variantLabel, type VariantOptions } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { available } from "../domain/movements.ts";
import { lockVariant, move } from "./stock.ts";

/* Store orders and stock (§5). The store holds units when an order is
   placed (reserve), sells them when the artist confirms payment
   (store_sale) and lets them go when the order expires or is canceled
   (release). Every movement carries the order id, so what an order still
   holds is a sum over its movements. Balance rows are locked in variant id
   order so two orders never deadlock; the balance check (reserved <= stock)
   is the database's safety net. */

export type StoreLine = { variantId: string; quantity: number };

/** Same variant on two lines counts once, in a stable lock order. */
function merged(lines: StoreLine[]) {
  const by = new Map<string, number>();
  for (const l of lines) by.set(l.variantId, (by.get(l.variantId) ?? 0) + l.quantity);
  return [...by].sort(([a], [b]) => (a < b ? -1 : 1)).map(([variantId, quantity]) => ({ variantId, quantity }));
}

export type StoreVariantRow = { pageId: string; id: string; label: string; priceCents: number | null; tracked: boolean; available: number; archived: boolean };

/** Variants of the stock item linked to each product page (the most recently
    changed item when several link to one page), archived ones flagged. */
export async function storeVariants(db: Database | Tx, site: string, pages: string[]) {
  if (!pages.length) return [] as StoreVariantRow[];
  const r = await rows<{ page_id: string; id: string; options: VariantOptions; price_cents: number | null; tracked: boolean; stock: number; reserved: number; archived: boolean }>(
    db,
    sql`with item as (
        select distinct on (page_id) site_id,id,page_id from inventory_items
        where site_id=${site} and page_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(pages)}::jsonb)) and archived_at is null
        order by page_id,updated_at desc)
      select i.page_id,v.id,v.options,v.price_cents,v.tracked,b.stock,b.reserved,(v.archived_at is not null) as archived
      from item i join inventory_variants v on (v.site_id,v.item_id)=(i.site_id,i.id)
      join inventory_balances b on (b.site_id,b.variant_id)=(v.site_id,v.id)
      order by i.page_id,v.position,v.created_at`,
  );
  return r.map((v) => ({
    pageId: v.page_id,
    id: v.id,
    label: variantLabel(v.options),
    priceCents: v.price_cents,
    tracked: v.tracked,
    available: v.stock - v.reserved,
    archived: v.archived,
  }));
}

/** Holds the units of a new order, or fails with 409 out_of_stock. */
export async function holdForOrder(tx: Tx, site: string, order: string, lines: StoreLine[]) {
  for (const l of merged(lines))
    await move(tx, site, { variantId: l.variantId, kind: "reserve", quantity: l.quantity, orderId: order, actor: "system" });
}

async function held(tx: Tx, site: string, order: string) {
  return rows<{ variant_id: string; n: number }>(
    tx,
    sql`select variant_id,sum(d_reserved)::int n from inventory_movements
      where site_id=${site} and order_id=${order} group by variant_id having sum(d_reserved)>0 order by variant_id`,
  );
}

/** Turns what the order holds into sales (payment confirmed). */
export async function sellHeld(tx: Tx, site: string, order: string) {
  for (const h of await held(tx, site, order))
    await move(tx, site, { variantId: h.variant_id, kind: "store_sale", quantity: h.n, orderId: order, actor: "user" });
}

/** Lets go of what the order holds (expired or canceled). */
export async function releaseHeld(tx: Tx, site: string, order: string, note = "") {
  for (const h of await held(tx, site, order))
    await move(tx, site, { variantId: h.variant_id, kind: "release", quantity: h.n, orderId: order, note, actor: "system" });
}

/** A payment confirmed after the hold was let go: sells the units again when
    every line still has them, else changes nothing and returns false (the
    store marks the order oversold and the artist decides). */
export async function sellAgain(tx: Tx, site: string, order: string, lines: StoreLine[]) {
  const wanted = merged(lines);
  for (const l of wanted) {
    const v = await lockVariant(tx, site, l.variantId);
    if (!v || !v.tracked || available(v) < l.quantity) return false;
  }
  for (const l of wanted) {
    await move(tx, site, { variantId: l.variantId, kind: "reserve", quantity: l.quantity, orderId: order, actor: "user" });
    await move(tx, site, { variantId: l.variantId, kind: "store_sale", quantity: l.quantity, orderId: order, actor: "user" });
  }
  return true;
}

/** Units of a refunded order item that come back home. */
export async function restockFromOrder(tx: Tx, site: string, order: string, line: StoreLine, note: string) {
  assert(line.quantity > 0, 400, "invalid_quantity");
  await move(tx, site, { variantId: line.variantId, kind: "return", quantity: line.quantity, orderId: order, note, actor: "user" });
}
