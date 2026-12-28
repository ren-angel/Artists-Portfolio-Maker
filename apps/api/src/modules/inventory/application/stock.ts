import { first, rows, sql, type Tx } from "@doodallery/db";
import { variantLabel, type MovementKind, type VariantOptions } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { notify } from "../../notifications/index.ts";
import { applyMovement, available, crossedLow, type Balance } from "../domain/movements.ts";

/* The one place that writes movements. It locks the variant's balance row,
   checks the result with the pure rule (the database check is the safety
   net), inserts the movement (the trigger updates the balance) and warns
   once when availability crosses the item's low-stock mark. */

export type MovementInput = {
  variantId: string;
  kind: MovementKind;
  quantity: number;
  eventId?: string | null;
  ledgerEntryId?: string | null;
  orderId?: string | null;
  note?: string;
  actor?: "user" | "system";
};

type Locked = Balance & { tracked: boolean; item_id: string; name: string; options: VariantOptions; low_stock_at: number | null; archived: boolean };

export async function lockVariant(tx: Tx, site: string, variant: string) {
  return first<Locked>(
    tx,
    sql`select b.stock,b.reserved,b.away,v.tracked,v.item_id,i.name,v.options,i.low_stock_at,
        (v.archived_at is not null or i.archived_at is not null) as archived
      from inventory_balances b join inventory_variants v on (v.site_id,v.id)=(b.site_id,b.variant_id)
      join inventory_items i on (i.site_id,i.id)=(v.site_id,v.item_id)
      where b.site_id=${site} and b.variant_id=${variant} for update of b`,
  );
}

export async function move(tx: Tx, site: string, m: MovementInput) {
  const v = await lockVariant(tx, site, m.variantId);
  assert(v, 400, "invalid_variant");
  assert(v.tracked, 409, "untracked_variant");
  const next = applyMovement(v, m.kind, m.quantity);
  const r = await first<{ id: string }>(
    tx,
    sql`insert into inventory_movements(site_id,variant_id,kind,quantity,d_stock,d_reserved,d_away,event_id,ledger_entry_id,order_id,note,actor)
      values(${site},${m.variantId},${m.kind},${m.quantity},${next.stock - v.stock},${next.reserved - v.reserved},${next.away - v.away},
        ${m.eventId ?? null},${m.ledgerEntryId ?? null},${m.orderId ?? null},${m.note ?? ""},${m.actor ?? "user"}) returning id`,
  );
  if (crossedLow(available(v), available(next), v.low_stock_at)) {
    const label = variantLabel(v.options);
    await notify(tx, {
      site,
      key: "low:" + m.variantId + ":" + r!.id,
      kind: "stock",
      titleKey: available(next) <= 0 ? "sold_out" : "low_stock",
      params: { name: label ? v.name + " (" + label + ")" : v.name, available: available(next) },
      link: "/studio?tab=inventory&item=" + v.item_id,
    });
  }
  return { id: r!.id, before: v as Balance, after: next };
}

/** Units of a variant still out in an event's kit. */
export async function awayAt(tx: Tx, site: string, event: string, variant: string) {
  const r = await first<{ away: number }>(
    tx,
    sql`select coalesce(sum(d_away),0)::int away from inventory_movements where site_id=${site} and event_id=${event} and variant_id=${variant}`,
  );
  return r!.away;
}

export type VariantFacts = { id: string; itemId: string; tracked: boolean; name: string; label: string };
/** What the ledger needs to know about a variant it links to. */
export async function variantFacts(tx: Tx, site: string, variant: string): Promise<VariantFacts | null> {
  const v = await first<{ id: string; item_id: string; tracked: boolean; name: string; options: VariantOptions }>(
    tx,
    sql`select v.id,v.item_id,v.tracked,i.name,v.options from inventory_variants v
      join inventory_items i on (i.site_id,i.id)=(v.site_id,v.item_id) where v.site_id=${site} and v.id=${variant}`,
  );
  return v ? { id: v.id, itemId: v.item_id, tracked: v.tracked, name: v.name, label: variantLabel(v.options) } : null;
}

/** A manual sale with a product: takes the units from home, unless the
    variant is out in this event's kit, where checking the kit back in counts
    what sold. Returns the movement id, or null when nothing moved. */
export async function recordSaleStock(
  tx: Tx,
  site: string,
  s: { variantId: string; quantity: number; eventId: string | null; entryId: string },
) {
  const v = await variantFacts(tx, site, s.variantId);
  assert(v, 400, "invalid_variant");
  if (!v.tracked) return null;
  if (s.eventId && (await awayAt(tx, site, s.eventId, s.variantId)) > 0) return null;
  const m = await move(tx, site, { variantId: s.variantId, kind: "manual_sale", quantity: s.quantity, eventId: s.eventId, ledgerEntryId: s.entryId });
  return m.id;
}

/** Undoes the stock side of a sale entry (deleted or changed): what its
    sale took from home comes back as a "returned" movement. */
export async function reverseSaleStock(tx: Tx, site: string, entryId: string, note: string) {
  const taken = await rows<{ variant_id: string; n: number }>(
    tx,
    sql`select variant_id, (-sum(d_stock))::int n from inventory_movements
      where site_id=${site} and ledger_entry_id=${entryId} and kind in ('manual_sale','return') group by variant_id`,
  );
  for (const t of taken.filter((x) => x.n > 0))
    await move(tx, site, { variantId: t.variant_id, kind: "return", quantity: t.n, ledgerEntryId: entryId, note });
}
