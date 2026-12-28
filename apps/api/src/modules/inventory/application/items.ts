import { first, rows, sql, type Database, type Tx } from "@doodallery/db";
import {
  plans,
  variantLabel,
  type InventoryItem,
  type InventoryMovement,
  type InventoryVariant,
  type KitLine,
  type VariantOptions,
} from "@doodallery/shared";
import type { z } from "zod";
import type { itemCreate, itemPatch, kitReturn, kitSend, movementCreate, variantCreate, variantPatch } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { publicBusinessCache } from "../../../platform/public-cache.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planOf } from "../../entitlements/index.ts";
import { plannerEventFacts } from "../../planner/index.ts";
import { assertItemQuota, assertKitLine, assertVariantQuota, recount, stockBadge } from "../domain/movements.ts";
import { lockVariant, move } from "./stock.ts";

/* Inventory use cases. Every call starts with `owned` (authorizes and locks
   the site row, so quota checks and inserts cannot race). Items with
   history are archived, never deleted. */

type VariantRow = Omit<InventoryVariant, "available">;
const variantColumns = sql`v.id,v.item_id as "itemId",v.options,v.sku,v.cost_cents as "costCents",v.price_cents as "priceCents",
  v.tracked,v.position,(v.archived_at is not null) as archived,v.version,b.stock,b.reserved,b.away`;
const itemColumns = sql`i.id,i.name,i.sku,i.page_id as "pageId",i.art_id as "artId",i.low_stock_at as "lowStockAt",
  i.stock_visibility as "stockVisibility",i.notes,(i.archived_at is not null) as archived,i.version,i.created_at as "createdAt"`;

function assemble(items: Omit<InventoryItem, "variants" | "stock" | "away" | "available" | "badge">[], variants: VariantRow[]): InventoryItem[] {
  return items.map((i) => {
    const vs = variants.filter((v) => v.itemId === i.id).map((v) => ({ ...v, available: v.stock - v.reserved }));
    const live = vs.filter((v) => v.tracked && !v.archived);
    const sum = (k: "stock" | "away" | "available") => live.reduce((n, v) => n + v[k], 0);
    // An item is low or sold out when any tracked variant is.
    const badges = live.map((v) => stockBadge(v.available, i.lowStockAt));
    const badge = !live.length ? "untracked" : badges.includes("sold_out") ? "sold_out" : badges.includes("low") ? "low" : "available";
    return { ...i, variants: vs, stock: sum("stock"), away: sum("away"), available: sum("available"), badge };
  });
}

async function quotas(tx: Tx, s: Site) {
  return plans[await planOf(tx, s.owner_id)].quotas;
}
async function itemCount(tx: Tx, site: string) {
  return (await first<{ n: number }>(tx, sql`select count(*)::int n from inventory_items where site_id=${site} and archived_at is null`))!.n;
}
async function variantCount(tx: Tx, site: string, item: string) {
  return (await first<{ n: number }>(tx, sql`select count(*)::int n from inventory_variants where site_id=${site} and item_id=${item} and archived_at is null`))!.n;
}
async function assertSku(tx: Tx, site: string, sku: string | undefined, table: "items" | "variants", except?: string) {
  if (!sku) return;
  const t = table === "items" ? sql`inventory_items` : sql`inventory_variants`;
  const taken = await first(tx, sql`select 1 from ${t} where site_id=${site} and lower(sku)=lower(${sku}) and id is distinct from ${except ?? null}::uuid`);
  assert(!taken, 409, "sku_taken");
}
async function assertLinks(tx: Tx, site: string, f: { pageId?: string | null; artId?: string | null }) {
  if (f.pageId) assert(await first(tx, sql`select 1 from creative_pages where site_id=${site} and page_id=${f.pageId} and kind='product'`), 400, "invalid_page");
  if (f.artId) assert(await first(tx, sql`select 1 from artworks where site_id=${site} and id=${f.artId}`), 400, "invalid_artwork");
}

async function loadItems(tx: Tx, site: string, where = sql`true`) {
  const items = await rows<Omit<InventoryItem, "variants" | "stock" | "away" | "available" | "badge">>(
    tx,
    sql`select ${itemColumns} from inventory_items i where i.site_id=${site} and ${where} order by i.archived_at nulls first, lower(i.name)`,
  );
  if (!items.length) return [];
  const variants = await rows<VariantRow>(
    tx,
    sql`select ${variantColumns} from inventory_variants v join inventory_balances b on (b.site_id,b.variant_id)=(v.site_id,v.id)
      where v.site_id=${site} and v.item_id in (select t.id::uuid from jsonb_array_elements_text(${JSON.stringify(items.map((i) => i.id))}::jsonb) t(id))
      order by v.position, v.created_at`,
  );
  return assemble(items, variants);
}
async function loadItem(tx: Tx, site: string, id: string) {
  const [item] = await loadItems(tx, site, sql`i.id=${id}`);
  assert(item, 404, "not_found");
  return item;
}

async function insertVariant(tx: Tx, site: string, item: string, v: z.infer<typeof variantCreate>, position: number) {
  await assertSku(tx, site, v.sku, "variants");
  const r = await first<{ id: string }>(
    tx,
    sql`insert into inventory_variants(site_id,item_id,options,sku,cost_cents,price_cents,tracked,position)
      values(${site},${item},${JSON.stringify(v.options ?? {})}::jsonb,${v.sku ?? ""},${v.costCents ?? null},${v.priceCents ?? null},
        ${v.tracked ?? true},${position}) returning id`,
  );
  if (v.initialStock && (v.tracked ?? true))
    await move(tx, site, { variantId: r!.id, kind: "receipt", quantity: v.initialStock, note: "initial stock" });
  return r!.id;
}

export type ItemFilter = { q?: string; archived?: boolean; low?: boolean };

export function inventoryService(db: Database) {
  return {
    async list(user: string, site: string, f: ItemFilter) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const where = sql`(${f.archived ? sql`true` : sql`i.archived_at is null`})
          and (${f.q ?? null}::text is null or i.name ilike '%'||${f.q ?? ""}||'%' or i.sku ilike '%'||${f.q ?? ""}||'%')`;
        let items = await loadItems(tx, site, where);
        if (f.low) items = items.filter((i) => i.badge === "low" || i.badge === "sold_out");
        const q = await quotas(tx, s);
        return { items, quota: { used: await itemCount(tx, site), limit: q.inventoryItems }, variantLimit: q.variantsPerItem };
      });
    },
    async get(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        return loadItem(tx, site, id);
      });
    },
    async create(user: string, site: string, input: z.infer<typeof itemCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const q = await quotas(tx, s);
        assertItemQuota(await itemCount(tx, site), q.inventoryItems);
        const variants = input.variants?.length ? input.variants : [{}];
        assert(variants.length <= q.variantsPerItem, 409, "variant_limit");
        await assertSku(tx, site, input.sku, "items");
        await assertLinks(tx, site, input);
        const r = await first<{ id: string }>(
          tx,
          sql`insert into inventory_items(site_id,name,sku,page_id,art_id,low_stock_at,stock_visibility,notes)
            values(${site},${input.name},${input.sku ?? ""},${input.pageId ?? null},${input.artId ?? null},${input.lowStockAt ?? null},
              ${input.stockVisibility ?? "hidden"},${input.notes ?? ""}) returning id`,
        );
        for (const [i, v] of variants.entries()) await insertVariant(tx, site, r!.id, v, i);
        return loadItem(tx, site, r!.id);
      });
    },
    async update(user: string, site: string, id: string, patch: z.infer<typeof itemPatch>) {
      // A stock badge turned off disappears from the public site at once.
      const result = await db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const cur = await first<{ version: number; archived: boolean; name: string; sku: string; page_id: string | null; art_id: string | null;
          low_stock_at: number | null; stock_visibility: string; notes: string }>(
          tx,
          sql`select version,(archived_at is not null) archived,name,sku,page_id,art_id,low_stock_at,stock_visibility,notes
            from inventory_items where site_id=${site} and id=${id} for update`,
        );
        assert(cur, 404, "not_found");
        assert(cur.version === patch.version, 409, "conflict");
        if (patch.archived === false && cur.archived) assertItemQuota(await itemCount(tx, site), (await quotas(tx, s)).inventoryItems);
        if (patch.sku !== undefined) await assertSku(tx, site, patch.sku, "items", id);
        await assertLinks(tx, site, patch);
        const n = {
          name: patch.name ?? cur.name,
          sku: patch.sku ?? cur.sku,
          page: patch.pageId !== undefined ? patch.pageId : cur.page_id,
          art: patch.artId !== undefined ? patch.artId : cur.art_id,
          low: patch.lowStockAt !== undefined ? patch.lowStockAt : cur.low_stock_at,
          vis: patch.stockVisibility ?? cur.stock_visibility,
          notes: patch.notes ?? cur.notes,
          archived: patch.archived ?? cur.archived,
        };
        await tx.execute(sql`update inventory_items set name=${n.name},sku=${n.sku},page_id=${n.page},art_id=${n.art},low_stock_at=${n.low},
          stock_visibility=${n.vis},notes=${n.notes},archived_at=${n.archived ? (cur.archived ? sql`archived_at` : sql`now()`) : null},
          version=version+1,updated_at=now() where site_id=${site} and id=${id}`);
        return loadItem(tx, site, id);
      });
      publicBusinessCache.delete(site);
      return result;
    },
    /** Only an item with no movements and no sales can be deleted. */
    async remove(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        assert(await first(tx, sql`select 1 from inventory_items where site_id=${site} and id=${id} for update`), 404, "not_found");
        const used = await first(
          tx,
          sql`select 1 from inventory_movements m join inventory_variants v on (v.site_id,v.id)=(m.site_id,m.variant_id)
            where v.site_id=${site} and v.item_id=${id} limit 1`,
        );
        assert(!used, 409, "item_has_history");
        // A sale that names the item keeps it too (restrictive foreign key).
        await tx.execute(sql`savepoint item_delete`);
        try {
          await tx.execute(sql`delete from inventory_items where site_id=${site} and id=${id}`);
        } catch (e) {
          const code = (e as { code?: string; cause?: { code?: string } }).code ?? (e as { cause?: { code?: string } }).cause?.code;
          if (code !== "23503") throw e;
          await tx.execute(sql`rollback to savepoint item_delete`);
          assert(false, 409, "item_has_history");
        }
        return { ok: true };
      });
    },
    async addVariant(user: string, site: string, item: string, v: z.infer<typeof variantCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        assert(await first(tx, sql`select 1 from inventory_items where site_id=${site} and id=${item} for update`), 404, "not_found");
        assertVariantQuota(await variantCount(tx, site, item), (await quotas(tx, s)).variantsPerItem);
        const pos = await first<{ n: number }>(tx, sql`select coalesce(max(position)+1,0)::int n from inventory_variants where site_id=${site} and item_id=${item}`);
        await insertVariant(tx, site, item, v, pos!.n);
        return loadItem(tx, site, item);
      });
    },
    async updateVariant(user: string, site: string, item: string, id: string, p: z.infer<typeof variantPatch>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const cur = await first<{ version: number; archived: boolean; options: VariantOptions; sku: string; cost_cents: number | null;
          price_cents: number | null; tracked: boolean; position: number }>(
          tx,
          sql`select version,(archived_at is not null) archived,options,sku,cost_cents,price_cents,tracked,position
            from inventory_variants where site_id=${site} and item_id=${item} and id=${id} for update`,
        );
        assert(cur, 404, "not_found");
        assert(cur.version === p.version, 409, "conflict");
        if (p.sku !== undefined) await assertSku(tx, site, p.sku, "variants", id);
        if (p.archived === false && cur.archived) assertVariantQuota(await variantCount(tx, site, item), (await quotas(tx, s)).variantsPerItem);
        if (p.archived === true && !cur.archived) {
          // The last live variant cannot go: every item keeps one.
          assert((await variantCount(tx, site, item)) > 1, 409, "last_variant");
        }
        if (p.tracked === false && cur.tracked) {
          const b = await lockVariant(tx, site, id);
          assert(b && b.stock === 0 && b.away === 0 && b.reserved === 0, 409, "variant_has_stock");
        }
        await tx.execute(sql`update inventory_variants set options=${JSON.stringify(p.options ?? cur.options)}::jsonb,sku=${p.sku ?? cur.sku},
          cost_cents=${p.costCents !== undefined ? p.costCents : cur.cost_cents},price_cents=${p.priceCents !== undefined ? p.priceCents : cur.price_cents},
          tracked=${p.tracked ?? cur.tracked},position=${p.position ?? cur.position},
          archived_at=${(p.archived ?? cur.archived) ? (cur.archived ? sql`archived_at` : sql`now()`) : null},version=version+1
          where site_id=${site} and id=${id}`);
        return loadItem(tx, site, item);
      });
    },
    async recordMovement(user: string, site: string, input: z.infer<typeof movementCreate>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        if (input.kind === "adjustment") {
          const b = await lockVariant(tx, site, input.variantId);
          assert(b, 400, "invalid_variant");
          const diff = recount(b.stock, input.counted);
          assert(diff !== null, 409, "nothing_changed");
          await move(tx, site, { variantId: input.variantId, kind: "adjustment", quantity: diff, note: input.note });
        } else await move(tx, site, { variantId: input.variantId, kind: input.kind, quantity: input.quantity, note: input.note });
        const v = await first<{ item_id: string }>(tx, sql`select item_id from inventory_variants where site_id=${site} and id=${input.variantId}`);
        return loadItem(tx, site, v!.item_id);
      });
    },
    async movements(user: string, site: string, f: { variant?: string; item?: string; event?: string }) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const list = await rows<InventoryMovement & { options: VariantOptions }>(
          tx,
          sql`select m.id,m.variant_id as "variantId",v.item_id as "itemId",i.name as "itemName",v.options,m.kind,m.quantity,
              m.d_stock as "dStock",m.d_away as "dAway",m.event_id as "eventId",e.name as "eventName",m.ledger_entry_id as "ledgerEntryId",
              m.note,m.actor,m.created_at as "createdAt"
            from inventory_movements m join inventory_variants v on (v.site_id,v.id)=(m.site_id,m.variant_id)
            join inventory_items i on (i.site_id,i.id)=(v.site_id,v.item_id)
            left join planner_events e on (e.site_id,e.id)=(m.site_id,m.event_id)
            where m.site_id=${site}
              and (${f.variant ?? null}::uuid is null or m.variant_id=${f.variant ?? null}::uuid)
              and (${f.item ?? null}::uuid is null or v.item_id=${f.item ?? null}::uuid)
              and (${f.event ?? null}::uuid is null or m.event_id=${f.event ?? null}::uuid)
            order by m.created_at desc limit 300`,
        );
        return { movements: list.map(({ options, ...m }) => ({ ...m, variantLabel: variantLabel(options) })) };
      });
    },
    async kit(user: string, site: string, event: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        assert(await plannerEventFacts(tx, site, event), 404, "not_found");
        return { lines: await kitLines(tx, site, event) };
      });
    },
    async sendKit(user: string, site: string, event: string, input: z.infer<typeof kitSend>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const e = await plannerEventFacts(tx, site, event);
        assert(e, 404, "not_found");
        assert(e.status !== "canceled" && e.status !== "rejected" && e.status !== "skipped", 409, "event_closed");
        // Locks go in variant order so two sends cannot deadlock.
        for (const l of [...input.lines].sort((a, b) => a.variantId.localeCompare(b.variantId)))
          await move(tx, site, { variantId: l.variantId, kind: "to_event", quantity: l.quantity, eventId: event });
        return { lines: await kitLines(tx, site, event) };
      });
    },
    async returnKit(user: string, site: string, event: string, input: z.infer<typeof kitReturn>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        assert(await plannerEventFacts(tx, site, event), 404, "not_found");
        for (const l of [...input.lines].sort((a, b) => a.variantId.localeCompare(b.variantId))) {
          const out = await first<{ away: number }>(
            tx,
            sql`select coalesce(sum(d_away),0)::int away from inventory_movements where site_id=${site} and event_id=${event} and variant_id=${l.variantId}`,
          );
          assertKitLine(out!.away, l);
          // Everything comes home, then what sold and what was lost leaves:
          // each movement keeps one fixed effect per kind.
          await move(tx, site, { variantId: l.variantId, kind: "from_event", quantity: out!.away, eventId: event });
          if (l.sold) await move(tx, site, { variantId: l.variantId, kind: "manual_sale", quantity: l.sold, eventId: event, note: "kit check-in" });
          if (l.lost) await move(tx, site, { variantId: l.variantId, kind: "loss", quantity: l.lost, eventId: event, note: "kit check-in" });
        }
        return { lines: await kitLines(tx, site, event) };
      });
    },
    /** Low and sold-out variants for the dashboard. */
    async low(user: string, site: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const items = (await loadItems(tx, site, sql`i.archived_at is null and i.low_stock_at is not null`)).filter(
          (i) => i.badge === "low" || i.badge === "sold_out",
        );
        return {
          variants: items.flatMap((i) =>
            i.variants
              .filter((v) => v.tracked && !v.archived && stockBadge(v.available, i.lowStockAt) !== "available")
              .map((v) => ({ itemId: i.id, variantId: v.id, name: i.name, label: variantLabel(v.options), available: v.available, away: v.away, lowStockAt: i.lowStockAt })),
          ),
        };
      });
    },
  };
}

async function kitLines(tx: Tx, site: string, event: string): Promise<KitLine[]> {
  const list = await rows<Omit<KitLine, "variantLabel"> & { options: VariantOptions }>(
    tx,
    sql`select k.variant_id as "variantId",v.item_id as "itemId",i.name as "itemName",v.options,k.sent,k.back,k.sold,k.lost,k.away,b.stock
      from event_kits k join inventory_variants v on (v.site_id,v.id)=(k.site_id,k.variant_id)
      join inventory_items i on (i.site_id,i.id)=(v.site_id,v.item_id)
      join inventory_balances b on (b.site_id,b.variant_id)=(k.site_id,k.variant_id)
      where k.site_id=${site} and k.event_id=${event} and (k.sent>0 or k.sold>0)
      order by lower(i.name), v.position`,
  );
  return list.map(({ options, ...l }) => ({ ...l, variantLabel: variantLabel(options) }));
}

export type ImportedItem = {
  name: string;
  lowStockAt: number | null;
  notes: string;
  variants: { options: VariantOptions; sku: string; priceCents: number | null; costCents: number | null; stock: number }[];
};

/** Adds imported items (each with its variants and initial stock) with the
    same quotas as the form. The caller holds the site lock (`owned`). A SKU
    that is already taken is left blank instead of failing the import. */
export async function importItems(tx: Tx, s: Site, items: ImportedItem[]) {
  const q = await quotas(tx, s);
  let count = await itemCount(tx, s.id);
  const skus = new Set(
    (await rows<{ sku: string }>(tx, sql`select lower(sku) sku from inventory_variants where site_id=${s.id} and sku<>''
      union select lower(sku) from inventory_items where site_id=${s.id} and sku<>''`)).map((r) => r.sku),
  );
  for (const item of items) {
    assertItemQuota(count++, q.inventoryItems);
    assertVariantQuota(item.variants.length - 1, q.variantsPerItem);
    const r = await first<{ id: string }>(
      tx,
      sql`insert into inventory_items(site_id,name,low_stock_at,notes) values(${s.id},${item.name},${item.lowStockAt},${item.notes}) returning id`,
    );
    for (const [i, v] of item.variants.entries()) {
      const sku = v.sku && !skus.has(v.sku.toLowerCase()) ? v.sku : "";
      if (sku) skus.add(sku.toLowerCase());
      await insertVariant(tx, s.id, r!.id, { options: v.options, sku, priceCents: v.priceCents, costCents: v.costCents, initialStock: v.stock }, i);
    }
  }
  return items.length;
}

/** Item names and taken SKUs, to skip what is already in stock. */
export async function itemKeys(tx: Tx, site: string) {
  const names = await rows<{ name: string }>(tx, sql`select name from inventory_items where site_id=${site}`);
  const skus = await rows<{ sku: string }>(
    tx,
    sql`select sku from inventory_variants where site_id=${site} and sku<>'' union select sku from inventory_items where site_id=${site} and sku<>''`,
  );
  return { names: names.map((r) => r.name), skus: skus.map((r) => r.sku) };
}

/** Every variant with its item and balance, for spreadsheet exports. */
export const itemsForExport = (tx: Tx, site: string) =>
  rows<{ item: string; itemSku: string; options: VariantOptions; sku: string; priceCents: number | null; costCents: number | null;
    stock: number; reserved: number; away: number; tracked: boolean; lowStockAt: number | null; archived: boolean; notes: string }>(
    tx,
    sql`select i.name item,i.sku "itemSku",v.options,v.sku,v.price_cents "priceCents",v.cost_cents "costCents",b.stock,b.reserved,b.away,
        v.tracked,i.low_stock_at "lowStockAt",(i.archived_at is not null or v.archived_at is not null) archived,i.notes
      from inventory_items i join inventory_variants v on (v.site_id,v.item_id)=(i.site_id,i.id)
      join inventory_balances b on (b.site_id,b.variant_id)=(v.site_id,v.id)
      where i.site_id=${site} order by lower(i.name),v.position`,
  );

/** Stock movements in a period (site days), for spreadsheet exports. */
export const movementsForExport = (tx: Tx, site: string, zone: string, from: string, to: string) =>
  rows<{ day: string; item: string; options: VariantOptions; kind: string; quantity: number; dStock: number; dAway: number;
    event: string | null; note: string; actor: string }>(
    tx,
    sql`select (m.created_at at time zone ${zone})::date::text as day,i.name item,v.options,m.kind,m.quantity,m.d_stock "dStock",m.d_away "dAway",
        e.name event,m.note,m.actor
      from inventory_movements m join inventory_variants v on (v.site_id,v.id)=(m.site_id,m.variant_id)
      join inventory_items i on (i.site_id,i.id)=(v.site_id,v.item_id)
      left join planner_events e on (e.site_id,e.id)=(m.site_id,m.event_id)
      where m.site_id=${site} and (m.created_at at time zone ${zone})::date between ${from}::date and ${to}::date
      order by m.created_at,m.id`,
  );
