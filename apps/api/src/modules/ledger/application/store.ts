import { sql, type Tx } from "@doodallery/db";
import type { StoreRefund, StoreSale } from "@doodallery/shared";
import { variantFacts } from "../../inventory/index.ts";

/* The ledger side of the store (§1). The composition root hands these to
   commerce as its SaleRecorder port, so commerce never imports the ledger.
   They run in the same transaction that marks the order paid or refunded:
   either both happen or neither does. Entries use source 'store' (immutable
   by trigger) and a source key per order item, so a retry never books a
   sale twice. Stock is not touched here: the store already moved it. */

export type SaleRecorder = {
  recordPaid(tx: Tx, site: string, sale: StoreSale): Promise<void>;
  recordRefund(tx: Tx, site: string, refund: StoreRefund): Promise<void>;
};

async function itemOf(tx: Tx, site: string, variant: string | null) {
  return variant ? ((await variantFacts(tx, site, variant))?.itemId ?? null) : null;
}

export const storeSaleRecorder: SaleRecorder = {
  async recordPaid(tx, site, s) {
    for (const l of s.lines.filter((x) => x.amountCents > 0)) {
      const item = await itemOf(tx, site, l.variantId);
      await tx.execute(
        sql`insert into ledger_entries(site_id,kind,occurred_on,amount,currency,quantity,channel,item_id,variant_id,description,category,source,source_key)
          values(${site},'sale',${s.occurredOn},${l.amountCents},${s.currency},${l.quantity},'store',${item},${item ? l.variantId : null},
            ${("#" + s.number + " · " + l.title).slice(0, 300)},'',${"store"},${"order:" + s.orderId + ":item:" + l.orderItemId})
          on conflict (site_id,source_key) do nothing`,
      );
    }
    if (s.shippingCents > 0)
      await tx.execute(
        sql`insert into ledger_entries(site_id,kind,occurred_on,amount,currency,channel,description,category,source,source_key)
          values(${site},'sale',${s.occurredOn},${s.shippingCents},${s.currency},'store',${"#" + s.number + " · frete"},'shipping',
            ${"store"},${"order:" + s.orderId + ":shipping"})
          on conflict (site_id,source_key) do nothing`,
      );
  },
  async recordRefund(tx, site, r) {
    for (const l of r.lines.filter((x) => x.amountCents > 0)) {
      const item = await itemOf(tx, site, l.variantId);
      await tx.execute(
        sql`insert into ledger_entries(site_id,kind,occurred_on,amount,currency,channel,item_id,variant_id,description,category,source,source_key)
          values(${site},'refund',${r.occurredOn},${l.amountCents},${r.currency},'store',${item},${item ? l.variantId : null},
            ${("#" + r.number + " · " + l.title).slice(0, 300)},'',${"store"},
            ${"order:" + r.orderId + ":refund:" + r.sequence + ":" + l.orderItemId})
          on conflict (site_id,source_key) do nothing`,
      );
    }
  },
};
