import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { localDate, type InventoryItem, type KitLine, type LedgerEntry, type PlannerEvent } from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";

/* Integration: inventory items and variants, movements and balances,
   low-stock notices, fair kits and sales with a product from the ledger.
   Needs a migrated, disposable TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness() {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-stock-"));
  const env = config({
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    PLATFORM_DOMAIN: "doodallery.test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOCAL_DATA_DIR: dir,
    BILLING_WEBHOOK_TOKEN: webhook,
    INTERNAL_TOKEN: internal,
  });
  const app = await createApp(env, mock({ origin, webhookToken: webhook }), realNetwork);
  const { db, pool } = connect(process.env.TEST_DATABASE_URL);
  const request = (method: HTTPMethods, url: string, body?: object | Buffer, cookie = "", headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { origin, "x-doodallery-request": "1", cookie, ...headers }, payload: body });
  async function artist(paid?: "artist" | "studio") {
    const email = "st-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Planner", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "st-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Planner" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    const base = "/sites/" + site + "/inventory";
    return { cookie, site, base };
  }
  return { app, db, pool, env, request, artist };
}

const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000), "America/Sao_Paulo");


type Items = { items: InventoryItem[]; quota: { used: number; limit: number }; variantLimit: number };

test("stock items: variants, quotas, SKUs, links, archive and delete, tenant isolation", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const made = await h.request("POST", a.base + "/items", { name: "Print A4", sku: "PR-A4", lowStockAt: 3, variants: [{ priceCents: 4000, costCents: 900, initialStock: 12 }] }, a.cookie);
    assert.equal(made.statusCode, 201, made.body);
    const item = made.json() as InventoryItem;
    assert.deepEqual([item.variants.length, item.stock, item.available, item.badge, item.stockVisibility], [1, 12, 12, "available", "hidden"]);
    // A default variant is created when none is given.
    const plain = (await h.request("POST", a.base + "/items", { name: "Zine" }, a.cookie)).json() as InventoryItem;
    assert.deepEqual([plain.variants.length, plain.variants[0].options, plain.stock], [1, {}, 0]);
    assert.equal((await h.request("POST", a.base + "/items", { name: "Dup", sku: "pr-a4" }, a.cookie)).json().error, "sku_taken");
    assert.equal((await h.request("POST", a.base + "/items", { name: "Bad", artId: crypto.randomUUID() }, a.cookie)).json().error, "invalid_artwork");
    assert.equal((await h.request("POST", a.base + "/items", { name: "Bad", pageId: crypto.randomUUID() }, a.cookie)).json().error, "invalid_page");
    // Variants: Free allows three per item, and the last one cannot be archived.
    const url = a.base + "/items/" + item.id;
    await h.request("POST", url + "/variants", { options: { size: "A3" }, initialStock: 2 }, a.cookie);
    const three = (await h.request("POST", url + "/variants", { options: { size: "A5" } }, a.cookie)).json() as InventoryItem;
    assert.equal(three.variants.length, 3);
    assert.equal((await h.request("POST", url + "/variants", { options: { size: "A6" } }, a.cookie)).json().error, "variant_limit");
    const only = plain.variants[0];
    assert.equal((await h.request("PATCH", a.base + "/items/" + plain.id + "/variants/" + only.id, { version: 1, archived: true }, a.cookie)).json().error, "last_variant");
    // Stock counting cannot be turned off while units are at home.
    const a3 = three.variants.find((v) => v.options.size === "A3")!;
    assert.equal((await h.request("PATCH", url + "/variants/" + a3.id, { version: a3.version, tracked: false }, a.cookie)).json().error, "variant_has_stock");
    // Item quota: 30 live items on Free; archived ones do not count.
    await h.db.execute(sql`insert into inventory_items(site_id,name) select ${a.site},'filler '||g from generate_series(1,28) g`);
    assert.equal((await h.request("POST", a.base + "/items", { name: "One too many" }, a.cookie)).json().error, "item_limit");
    const arch = await h.request("PATCH", a.base + "/items/" + plain.id, { version: 1, archived: true }, a.cookie);
    assert.equal(arch.json().archived, true);
    assert.equal((await h.request("POST", a.base + "/items", { name: "Fits now" }, a.cookie)).statusCode, 201);
    const list = (await h.request("GET", a.base + "/items?q=print", undefined, a.cookie)).json() as Items;
    assert.deepEqual([list.items.length, list.quota.used, list.quota.limit, list.variantLimit], [1, 30, 30, 3]);
    assert.equal((await h.request("GET", a.base + "/items?archived=1&q=zine", undefined, a.cookie)).json().items.length, 1);
    // An item without history can be deleted; one with movements is archived instead.
    assert.equal((await h.request("DELETE", a.base + "/items/" + plain.id, undefined, a.cookie)).statusCode, 200);
    assert.equal((await h.request("DELETE", url, undefined, a.cookie)).json().error, "item_has_history");
    // Another tenant sees nothing.
    assert.equal((await h.request("GET", url, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("GET", "/sites/" + b.site + "/inventory/items/" + item.id, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("POST", "/sites/" + b.site + "/inventory/movements", { kind: "receipt", variantId: item.variants[0].id, quantity: 1 }, b.cookie)).json().error, "invalid_variant");
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("stock movements: reasons, recounts, never negative, and one low-stock notice per crossing", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const item = (await h.request("POST", a.base + "/items", { name: "Sticker pack", lowStockAt: 3, variants: [{ initialStock: 6 }] }, a.cookie)).json() as InventoryItem;
    const v = item.variants[0].id;
    const move = (body: object) => h.request("POST", a.base + "/movements", { variantId: v, ...body }, a.cookie);
    const stock = async () => ((await h.request("GET", a.base + "/items/" + item.id, undefined, a.cookie)).json() as InventoryItem).stock;
    assert.equal((await move({ kind: "loss", quantity: 2, note: "rain" })).statusCode, 201);
    assert.equal(await stock(), 4);
    assert.equal((await move({ kind: "loss", quantity: 5 })).json().error, "out_of_stock");
    assert.equal(await stock(), 4);
    // Going from 4 to 3 crosses the mark: one notice.
    await move({ kind: "loss", quantity: 1 });
    await move({ kind: "loss", quantity: 1 }); // already low: no second notice
    const notices = async () =>
      ((await h.request("GET", "/sites/" + a.site + "/notices", undefined, a.cookie)).json().notices as { kind: string; titleKey: string; link: string }[]).filter((n) => n.kind === "stock");
    let n = await notices();
    assert.deepEqual(n.map((x) => x.titleKey), ["low_stock"]);
    assert.equal(n[0].link, "/studio?tab=inventory&item=" + item.id);
    // A recount records the difference; a recount to the same number is refused.
    assert.equal((await move({ kind: "adjustment", counted: 10 })).statusCode, 201);
    assert.equal(await stock(), 10);
    assert.equal((await move({ kind: "adjustment", counted: 10 })).json().error, "nothing_changed");
    // Back above the mark and then down to zero warns again, as sold out.
    await move({ kind: "adjustment", counted: 0 });
    n = await notices();
    assert.deepEqual(n.map((x) => x.titleKey).sort(), ["low_stock", "sold_out"]);
    await move({ kind: "return", quantity: 1 });
    const history = (await h.request("GET", a.base + "/movements?item=" + item.id, undefined, a.cookie)).json().movements as { kind: string; dStock: number }[];
    assert.deepEqual(history.map((m) => m.kind), ["return", "adjustment", "adjustment", "loss", "loss", "loss", "receipt"]);
    // The balance is always the sum of the movements.
    const sum = (await h.db.execute(sql`select sum(d_stock)::int s from inventory_movements where site_id=${a.site} and variant_id=${v}`)).rows[0].s;
    assert.equal(sum, await stock());
    const low = (await h.request("GET", a.base + "/low", undefined, a.cookie)).json().variants as { available: number }[];
    assert.deepEqual(low.map((x) => x.available), [1]);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("sales with a product move stock; fair kits are sent, sold from and checked back in", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const item = (await h.request("POST", a.base + "/items", { name: "Print A4", variants: [{ priceCents: 4000, costCents: 1000, initialStock: 10 }] }, a.cookie)).json() as InventoryItem;
    const v = item.variants[0].id;
    const ledger = "/sites/" + a.site + "/ledger/entries";
    const stock = async () => {
      const i = (await h.request("GET", a.base + "/items/" + item.id, undefined, a.cookie)).json() as InventoryItem;
      return [i.stock, i.away];
    };
    // A sale from home takes the units; the entry names the product.
    const sale = (await h.request("POST", ledger, { kind: "sale", occurredOn: day(), amount: 8000, quantity: 2, variantId: v }, a.cookie)).json() as LedgerEntry;
    assert.deepEqual([sale.itemId, sale.productName], [item.id, "Print A4"]);
    assert.deepEqual(await stock(), [8, 0]);
    // Editing the quantity moves the difference; deleting gives the units back.
    await h.request("PATCH", ledger + "/" + sale.id, { version: 1, quantity: 3 }, a.cookie);
    assert.deepEqual(await stock(), [7, 0]);
    await h.request("DELETE", ledger + "/" + sale.id, undefined, a.cookie);
    assert.deepEqual(await stock(), [10, 0]);
    // Selling more than is at home is refused, and nothing is recorded.
    assert.equal((await h.request("POST", ledger, { kind: "sale", occurredOn: day(), amount: 1, quantity: 11, variantId: v }, a.cookie)).json().error, "out_of_stock");
    assert.equal((await h.request("GET", ledger, undefined, a.cookie)).json().entries.length, 0);
    // A product without a quantity counts one piece.
    const one = (await h.request("POST", ledger, { kind: "sale", occurredOn: day(), amount: 4000, variantId: v }, a.cookie)).json() as LedgerEntry;
    assert.equal(one.quantity, 1);
    assert.deepEqual(await stock(), [9, 0]);

    // The kit: send 6, sell 2 at the fair (no stock move yet), check in.
    const fair = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Feira Plana", startsOn: day() }, a.cookie)).json() as PlannerEvent;
    const kit = "/sites/" + a.site + "/inventory/kits/" + fair.id;
    const sent = await h.request("POST", kit + "/send", { lines: [{ variantId: v, quantity: 6 }] }, a.cookie);
    assert.equal(sent.statusCode, 200, sent.body);
    assert.deepEqual(await stock(), [3, 6]);
    assert.equal((await h.request("POST", kit + "/send", { lines: [{ variantId: v, quantity: 4 }] }, a.cookie)).json().error, "out_of_stock");
    await h.request("POST", ledger, { kind: "sale", occurredOn: day(), amount: 8000, quantity: 2, variantId: v, eventId: fair.id }, a.cookie);
    assert.deepEqual(await stock(), [3, 6]);
    assert.equal((await h.request("POST", kit + "/return", { lines: [{ variantId: v, back: 4, sold: 1, lost: 0 }] }, a.cookie)).json().error, "kit_mismatch");
    const back = (await h.request("POST", kit + "/return", { lines: [{ variantId: v, back: 3, sold: 2, lost: 1 }] }, a.cookie)).json().lines as KitLine[];
    assert.deepEqual([back[0].sent, back[0].back, back[0].sold, back[0].lost, back[0].away], [6, 6, 2, 1, 0]);
    assert.deepEqual(await stock(), [6, 0]);
    assert.equal((await h.request("POST", kit + "/return", { lines: [{ variantId: v, back: 0, sold: 0, lost: 0 }] }, a.cookie)).json().error, "nothing_to_return");

    // Deleting an event with a kit out brings it home.
    const other = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Canceled fair" }, a.cookie)).json() as PlannerEvent;
    await h.request("POST", "/sites/" + a.site + "/inventory/kits/" + other.id + "/send", { lines: [{ variantId: v, quantity: 2 }] }, a.cookie);
    assert.deepEqual(await stock(), [4, 2]);
    await h.request("DELETE", "/sites/" + a.site + "/planner/events/" + other.id, undefined, a.cookie);
    assert.deepEqual(await stock(), [6, 0]);

    // The sold item cannot be deleted, and the dashboard ranks it.
    assert.equal((await h.request("DELETE", a.base + "/items/" + item.id, undefined, a.cookie)).json().error, "item_has_history");
    const sum = (await h.request("GET", "/sites/" + a.site + "/ledger/summary?from=" + day(-1) + "&to=" + day(), undefined, a.cookie)).json();
    assert.deepEqual(sum.products, [{ id: item.id, name: "Print A4", revenue: 12000, pieces: 3, margin: null }]);
    // Paid plans see the margin: revenue minus pieces times the unit cost.
    const p = await h.artist("artist");
    const pi = (await h.request("POST", p.base + "/items", { name: "Zine", variants: [{ costCents: 500, initialStock: 5 }] }, p.cookie)).json() as InventoryItem;
    await h.request("POST", "/sites/" + p.site + "/ledger/entries", { kind: "sale", occurredOn: day(), amount: 3000, quantity: 2, variantId: pi.variants[0].id }, p.cookie);
    const paid = (await h.request("GET", "/sites/" + p.site + "/ledger/summary?from=" + day(-1) + "&to=" + day(), undefined, p.cookie)).json();
    assert.equal(paid.products[0].margin, 2000);
    // The LGPD export carries items, balances and movements.
    const exp = (await h.request("GET", "/me/export", undefined, p.cookie)).json() as { sites: { business: { inventory: { variants: { stock: number }[] }[]; stockMovements: unknown[] } }[] };
    assert.equal(exp.sites[0].business.inventory[0].variants[0].stock, 3);
    assert.equal(exp.sites[0].business.stockMovements.length, 2);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});
