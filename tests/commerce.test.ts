import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";

import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import {
  localDate,
  newCreative,
  STORE_BUYER_TERMS,
  STORE_SELLER_TERMS,
  type Draft,
  type InventoryItem,
  type PublicOrder,
  type PublicStore,
  type Quote,
  type StoreSettings,
} from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";
import { expireOrders } from "../apps/api/src/modules/commerce/index.ts";

/* Integration: the store (phase 7, §5 and §6.1). Manual orders hold stock,
   the artist's confirmation sells it and books the ledger, expiry releases
   it, a late confirmation without stock is flagged oversold, refunds are
   recorded with restock, digital items get short download links, and two
   buyers never get the same last unit. Phase 8: manual orders need the
   seller terms and a contact; orders keep the buyer terms version. Needs a
   migrated TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness(extra: Record<string, string> = {}) {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-store-"));
  const env = config({
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    PLATFORM_DOMAIN: "doodallery.test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOCAL_DATA_DIR: dir,
    BILLING_WEBHOOK_TOKEN: webhook,
    INTERNAL_TOKEN: internal,
    ...extra,
  });
  const app = await createApp(env, mock({ origin, webhookToken: webhook }), realNetwork);
  const { db, pool } = connect(process.env.TEST_DATABASE_URL);
  const request = (method: HTTPMethods, url: string, body?: object | Buffer, cookie = "", headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { origin, "x-doodallery-request": "1", cookie, ...headers }, payload: body });
  const inside = (url: string, body: object) => request("POST", url, body, "", { "x-internal-token": internal });
  async function artist(paid?: "artist" | "studio") {
    const email = "st-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Shop", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "st-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Moth Shop" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    return { cookie, email, site, handle, base: "/sites/" + site };
  }
  type A = Awaited<ReturnType<typeof artist>>;
  async function publish(a: A, change: (d: Draft) => void) {
    const s = (await request("GET", a.base, undefined, a.cookie)).json() as { version: number; draft: Draft };
    change(s.draft);
    const saved = await request("PUT", a.base, { version: s.version, draft: s.draft }, a.cookie);
    assert.equal(saved.statusCode, 200, saved.body);
    const p = await request("POST", a.base + "/publish", { version: saved.json().version }, a.cookie);
    assert.equal(p.statusCode, 200, p.body);
  }
  /** A product page sold through the store. */
  const product = (title: string, format: "physical" | "digital", price = 30) => ({
    id: crypto.randomUUID(),
    title,
    slug: title.toLowerCase().replace(/\W+/g, "-"),
    inNav: false,
    blocks: [],
    creative: { ...newCreative("product"), visible: true, sale: { price, currency: "BRL", checkout: "", available: true, format, orders: true } },
  });
  async function openStore(a: A, patch: object = {}) {
    const cur = (await request("GET", a.base + "/store/settings", undefined, a.cookie)).json().settings;
    const r = await request(
      "PUT",
      a.base + "/store/settings",
      {
        ...cur,
        mode: "manual",
        pixKey: "pix@moth.test",
        instructions: "Send the receipt.",
        refundPolicy: "7 days.",
        shipping: { flat: 1500, byState: { RJ: 2000 }, pickup: true, pickupNote: "Feira Plana" },
        contactEmail: "hello@moth.test",
        acceptTerms: true,
        ...patch,
      },
      a.cookie,
    );
    assert.equal(r.statusCode, 200, r.body);
  }
  const quote = (a: A, form: object) => inside(`/internal/public/${a.handle}/store/quote`, { form });
  const order = (a: A, form: object, client = "9.9.9.9") => inside(`/internal/public/${a.handle}/store/orders`, { client, form });
  const view = (a: A, id: string, key: string) => inside(`/internal/public/${a.handle}/orders/${id}`, { key });
  const buyer = (n = 1) => ({ name: "Bia Buyer", email: `buyer${n}-${crypto.randomUUID().slice(0, 6)}@example.test`, phone: "" });
  const address = { zip: "01310-100", street: "Av. Paulista", number: "1000", complement: "", district: "Bela Vista", city: "São Paulo", state: "SP" as const };
  const balance = async (variant: string) =>
    (await db.execute(sql`select stock,reserved from inventory_balances where variant_id=${variant}`)).rows[0] as { stock: number; reserved: number };
  const close = async () => {
    await app.close();
    await pool.end();
  };
  return { db, env, request, inside, artist, publish, product, openStore, quote, order, view, buyer, address, balance, close };
}

const today = () => localDate(new Date(), "America/Sao_Paulo");

test("store: hold, confirm, expire, late confirmation, oversold, ship, refund with restock, export", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const print = h.product("Moth print", "physical", 30);
    await h.publish(a, (d) => d.pages.push(print));
    const item = (await h.request("POST", a.base + "/inventory/items", { name: "Moth print", pageId: print.id, variants: [{ initialStock: 2, priceCents: 4500 }] }, a.cookie)).json() as InventoryItem;
    const variant = item.variants[0].id;

    // Showcase mode: the store lists products but takes no orders.
    const storeRes = await h.request("GET", `/public/${a.handle}/store`);
    assert.equal(storeRes.statusCode, 200, storeRes.body);
    let store = storeRes.json() as PublicStore;
    assert.equal(store.orders, false);
    assert.equal((await h.quote(a, { lines: [{ pageId: print.id, variantId: variant, quantity: 1 }], shipping: { method: "none" } })).statusCode, 404);

    await h.openStore(a);
    store = (await h.request("GET", `/public/${a.handle}/store`)).json() as PublicStore;
    assert.equal(store.orders, true);
    // The variant price wins over the draft price; stock is live.
    assert.deepEqual(store.products[0].variants, [{ id: variant, label: "", priceCents: 4500, available: 2 }]);

    // Quotes report issues instead of failing.
    const lines = [{ pageId: print.id, variantId: variant, quantity: 1 }];
    let q = (await h.quote(a, { lines, shipping: { method: "none" }, coupon: "NOPE" })).json() as Quote;
    assert.deepEqual(q.issues.map((i) => i.code).sort(), ["invalid_coupon", "shipping_required"]);
    await h.request("POST", a.base + "/store/coupons", { code: "moth10", percentBps: 1000 }, a.cookie);
    q = (await h.quote(a, { lines, shipping: { method: "ship", state: "RJ" }, coupon: "MOTH10" })).json() as Quote;
    assert.deepEqual([q.subtotalCents, q.discountCents, q.shippingCents, q.totalCents, q.issues], [4500, 450, 2000, 6050, []]);

    // Order A holds one unit and queues the buyer's and the artist's mail.
    const ra = await h.order(a, { lines, shipping: { method: "ship", state: "SP" }, coupon: "MOTH10", buyer: h.buyer(1), shipTo: h.address, accept: true });
    assert.equal(ra.statusCode, 200, ra.body);
    const A = ra.json() as { id: string; number: number; key: string };
    assert.equal(A.number, 1);
    assert.deepEqual(await h.balance(variant), { stock: 2, reserved: 1 });
    const mail = (await h.db.execute(sql`select dedupe_key,recipient from mail_outbox where dedupe_key like ${"order:" + A.id + ":%"} order by dedupe_key`)).rows;
    assert.deepEqual(mail.map((m) => m.dedupe_key), ["order:" + A.id + ":placed:artist", "order:" + A.id + ":placed:buyer"]);
    const pageA = (await h.view(a, A.id, A.key)).json() as PublicOrder;
    assert.equal(pageA.status, "awaiting_payment");
    assert.equal(pageA.payment.pixKey, "pix@moth.test");
    assert.equal(pageA.totalCents, 4500 - 450 + 1500);
    assert.equal((await h.view(a, A.id, "x".repeat(43))).statusCode, 404);

    // Two buyers race for the last unit: exactly one order is placed.
    const race = await Promise.all([1, 2].map((n) => h.order(a, { lines, shipping: { method: "pickup" }, buyer: h.buyer(10 + n), accept: true }, "8.8.8." + n)));
    assert.deepEqual(race.map((r) => r.statusCode).sort(), [200, 409]);
    assert.match(race.find((r) => r.statusCode === 409)!.json().error, /^(sold_out|out_of_stock|not_enough_stock)$/);
    const B = race.find((r) => r.statusCode === 200)!.json() as { id: string; key: string };
    assert.deepEqual(await h.balance(variant), { stock: 2, reserved: 2 });

    // Confirming A sells the held unit and books the sale (net of the coupon) and shipping.
    const confirmed = await h.request("POST", `${a.base}/orders/${A.id}/confirm-payment`, { method: "pix_direct", paidOn: today() }, a.cookie);
    assert.equal(confirmed.statusCode, 200, confirmed.body);
    assert.equal(confirmed.json().status, "paid");
    assert.deepEqual(await h.balance(variant), { stock: 1, reserved: 1 });
    const booked = (await h.db.execute(sql`select amount,source,channel,variant_id from ledger_entries where site_id=${a.site} and source='store' order by amount`)).rows;
    assert.deepEqual(booked.map((e) => [e.amount, e.source, e.channel, e.variant_id]), [[1500, "store", "store", null], [4050, "store", "store", variant]]);
    // Store entries cannot be edited.
    await assert.rejects(h.db.execute(sql`update ledger_entries set amount=1 where site_id=${a.site} and source='store'`));
    assert.equal((await h.request("POST", `${a.base}/orders/${A.id}/confirm-payment`, { method: "pix_direct", paidOn: today() }, a.cookie)).statusCode, 409);

    // B expires: its unit goes back and the buyer is told.
    await h.db.execute(sql`update orders set expires_at=now()-interval '1 minute' where id=${B.id}`);
    assert.ok((await expireOrders(h.db, h.env)) >= 1);
    assert.deepEqual(await h.balance(variant), { stock: 1, reserved: 0 });
    assert.equal(((await h.view(a, B.id, B.key)).json() as PublicOrder).status, "expired");
    // Paid late with stock still there: sold normally.
    const late = await h.request("POST", `${a.base}/orders/${B.id}/confirm-payment`, { method: "whatsapp", paidOn: today() }, a.cookie);
    assert.equal(late.json().oversold, false);
    assert.deepEqual(await h.balance(variant), { stock: 0, reserved: 0 });

    // C expires, the last unit is sold at a fair, then C is paid: oversold.
    await h.request("POST", a.base + "/inventory/movements", { variantId: variant, kind: "receipt", quantity: 1 }, a.cookie);
    const C = (await h.order(a, { lines, shipping: { method: "pickup" }, buyer: h.buyer(3), accept: true })).json() as { id: string };
    await h.db.execute(sql`update orders set expires_at=now()-interval '1 minute' where id=${C.id}`);
    await expireOrders(h.db, h.env);
    await h.request("POST", a.base + "/ledger/entries", { kind: "sale", occurredOn: today(), amount: 4500, quantity: 1, variantId: variant }, a.cookie);
    const over = (await h.request("POST", `${a.base}/orders/${C.id}/confirm-payment`, { method: "other", paidOn: today() }, a.cookie)).json();
    assert.equal(over.oversold, true);
    assert.deepEqual(await h.balance(variant), { stock: 0, reserved: 0 });
    assert.ok((await h.db.execute(sql`select from app_notices where dedupe_key=${"order:" + C.id + ":oversold"}`)).rows.length);

    // A ships with tracking (the buyer is emailed), then a partial refund brings one unit back.
    assert.equal((await h.request("POST", `${a.base}/orders/${A.id}/fulfillment`, { state: "picked_up" }, a.cookie)).statusCode, 409);
    const shipped = await h.request("POST", `${a.base}/orders/${A.id}/fulfillment`, { state: "shipped", trackingCode: "BR123" }, a.cookie);
    assert.equal(shipped.json().status, "shipped");
    assert.equal(((await h.view(a, A.id, A.key)).json() as PublicOrder).trackingCode, "BR123");
    assert.equal((await h.request("POST", `${a.base}/orders/${A.id}/refund`, { amountCents: 999999 }, a.cookie)).statusCode, 400);
    const itemA = shipped.json().items[0].id;
    const refunded = await h.request("POST", `${a.base}/orders/${A.id}/refund`, { amountCents: 2000, restock: [{ itemId: itemA, quantity: 1 }] }, a.cookie);
    assert.equal(refunded.statusCode, 200, refunded.body);
    assert.equal(refunded.json().status, "shipped");
    assert.equal(refunded.json().paymentState, "partially_refunded");
    assert.deepEqual(await h.balance(variant), { stock: 1, reserved: 0 });
    const refunds = (await h.db.execute(sql`select sum(amount)::int n from ledger_entries where site_id=${a.site} and kind='refund' and source='store'`)).rows[0];
    assert.equal(refunds.n, 2000);

    // Studio list, export and the LGPD export carry the orders.
    const list = (await h.request("GET", a.base + "/orders", undefined, a.cookie)).json();
    assert.equal(list.orders.length, 3);
    const csv = (await h.request("GET", a.base + "/orders/export", undefined, a.cookie)).body;
    assert.match(csv, /BR123/);
    const exp = (await h.request("GET", "/me/export", undefined, a.cookie)).json();
    assert.equal(exp.sites[0].business.store.orders.length, 3);
    // Another artist sees none of it.
    const other = await h.artist();
    assert.equal((await h.request("GET", `${a.base}/orders/${A.id}`, undefined, other.cookie)).statusCode, 404);

    // Open orders block account deletion.
    const D = (await h.order(a, { lines, shipping: { method: "pickup" }, buyer: h.buyer(4), accept: true })).json() as { id: string; key: string };
    assert.equal((await h.request("DELETE", "/me", { password: "a-long-test-password" }, a.cookie)).json().error, "open_orders");
    // The buyer cancels: the unit is released.
    assert.equal((await h.inside(`/internal/public/${a.handle}/orders/${D.id}/cancel`, { key: D.key })).statusCode, 200);
    assert.deepEqual(await h.balance(variant), { stock: 1, reserved: 0 });
  } finally {
    await h.close();
  }
});

test("store: digital delivery, pending limit, plan quotas and the STORE_ORDERS flag", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const wallpaper = h.product("Wallpaper", "digital", 12);
    await h.publish(a, (d) => d.pages.push(wallpaper));
    const png = await sharp({ create: { width: 16, height: 16, channels: 3, background: "#143856" } }).png().toBuffer();
    // C6: private files on the Free plan too.
    const up = await h.request("PUT", `${a.base}/products/${wallpaper.id}/file`, png, a.cookie, { "content-type": "application/octet-stream" });
    assert.equal(up.statusCode, 200, up.body);
    await h.openStore(a);
    const lines = [{ pageId: wallpaper.id, variantId: null, quantity: 1 }];
    const placed = await h.order(a, { lines, shipping: { method: "none" }, buyer: h.buyer(1), shipTo: null, accept: true });
    assert.equal(placed.statusCode, 200, placed.body);
    const o = placed.json() as { id: string; key: string };
    let page = (await h.view(a, o.id, o.key)).json() as PublicOrder;
    assert.equal(page.totalCents, 1200);
    assert.equal(page.lines[0].download, false);
    const item = page.lines[0].id;
    assert.equal((await h.inside(`/internal/public/${a.handle}/orders/${o.id}/download`, { key: o.key, item })).statusCode, 404);
    // Paid: digital-only orders are delivered at once and the file opens.
    const paid = (await h.request("POST", `${a.base}/orders/${o.id}/confirm-payment`, { method: "pix_direct", paidOn: today() }, a.cookie)).json();
    assert.equal(paid.status, "delivered");
    page = (await h.view(a, o.id, o.key)).json() as PublicOrder;
    assert.equal(page.lines[0].download, true);
    assert.equal(page.payment.pixKey, "", "payment details only while awaiting");
    const link = (await h.inside(`/internal/public/${a.handle}/orders/${o.id}/download`, { key: o.key, item })).json().url as string;
    const path = new URL(link).pathname.replace(/^\/api/, "");
    assert.equal((await h.request("GET", path)).statusCode, 200);
    // A full refund ends the links.
    await h.request("POST", `${a.base}/orders/${o.id}/refund`, { amountCents: 1200 }, a.cookie);
    assert.equal((await h.request("GET", path)).statusCode, 404);

    // Three unpaid orders per email at most.
    const email = h.buyer(2);
    for (let i = 0; i < 3; i++)
      assert.equal((await h.order(a, { lines, shipping: { method: "none" }, buyer: email, accept: true }, "7.7.7." + i)).statusCode, 200);
    assert.equal((await h.order(a, { lines, shipping: { method: "none" }, buyer: email, accept: true }, "7.7.7.9")).json().error, "too_many_pending");
    // The honeypot looks like a closed store.
    assert.equal((await h.order(a, { lines, shipping: { method: "none" }, buyer: h.buyer(5), accept: true, website: "spam" })).statusCode, 404);

    // Free: no coupons. (The store product quota is checked in domain tests:
    // today every plan's page limit is below it.)
    assert.equal((await h.request("POST", a.base + "/store/coupons", { code: "FREE10", percentBps: 1000 }, a.cookie)).json().error, "plan_limit");
  } finally {
    await h.close();
  }
  const off = await harness({ STORE_ORDERS: "off" });
  try {
    const a = await off.artist();
    const cur = (await off.request("GET", a.base + "/store/settings", undefined, a.cookie)).json();
    assert.equal(cur.ordersEnabled, false);
    assert.equal((await off.request("PUT", a.base + "/store/settings", { ...cur.settings, mode: "manual" }, a.cookie)).json().error, "store_orders_disabled");
  } finally {
    await off.close();
  }
});

test("store: seller terms and contact gate manual orders; orders keep the buyer terms", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const zine = h.product("Moth zine", "physical", 20);
    await h.publish(a, (d) => d.pages.push(zine));
    const current = async () => (await h.request("GET", a.base + "/store/settings", undefined, a.cookie)).json().settings as StoreSettings;
    const put = async (patch: object) =>
      h.request("PUT", a.base + "/store/settings", { ...(await current()), mode: "manual", shipping: { flat: null, byState: {}, pickup: true, pickupNote: "" }, ...patch }, a.cookie);
    const orders = async () => ((await h.request("GET", `/public/${a.handle}/store`)).json() as PublicStore).orders;

    // Showcase saves never ask for terms or a contact.
    assert.equal((await put({ mode: "showcase" })).statusCode, 200);
    assert.equal((await current()).termsVersion, null);
    // Manual mode: a contact first, then the seller terms. The store stays closed.
    assert.equal((await put({})).json().error, "store_contact_required");
    let r = await put({ contactEmail: "Hello@Moth.test" });
    assert.equal(r.statusCode, 403, r.body);
    assert.equal(r.json().error, "store_terms_required");
    assert.equal(await orders(), false);
    // A manual row without accepted terms (written before 0023) takes no orders.
    await h.db.execute(sql`update store_settings set mode='manual',contact_email='x@moth.test' where site_id=${a.site}`);
    assert.equal(await orders(), false);

    // Accepting records the version and time here and in the account's consents.
    r = await put({ contactEmail: "Hello@Moth.test", sellerInfo: "Moth Ink · São Paulo", acceptTerms: true });
    assert.equal(r.statusCode, 200, r.body);
    const accepted = r.json() as StoreSettings;
    assert.deepEqual([accepted.termsVersion, accepted.contactEmail, accepted.sellerInfo], [STORE_SELLER_TERMS, "hello@moth.test", "Moth Ink · São Paulo"]);
    assert.ok(accepted.termsAcceptedAt && !Number.isNaN(Date.parse(accepted.termsAcceptedAt)));
    const consent = await h.db.execute(
      sql`select c.version from consents c join users u on u.id=c.user_id where u.email=${a.email} and c.document='store-seller'`,
    );
    assert.deepEqual(consent.rows.map((x) => x.version), [STORE_SELLER_TERMS]);
    assert.equal(await orders(), true);
    // Later saves keep the acceptance without asking again.
    r = await put({ instructions: "Pix, then the receipt." });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal((r.json() as StoreSettings).termsAcceptedAt, accepted.termsAcceptedAt);

    // New terms: the old acceptance keeps the store open, the next save asks again.
    await h.db.execute(sql`update store_settings set terms_version_accepted='2000-01-old' where site_id=${a.site}`);
    assert.equal(await orders(), true);
    assert.equal((await put({})).json().error, "store_terms_required");
    r = await put({ acceptTerms: true });
    assert.equal((r.json() as StoreSettings).termsVersion, STORE_SELLER_TERMS);

    // Buyers see the contact and the seller details.
    const store = (await h.request("GET", `/public/${a.handle}/store`)).json() as PublicStore;
    assert.deepEqual([store.contactEmail, store.sellerInfo], ["hello@moth.test", "Moth Ink · São Paulo"]);
    const form = { lines: [{ pageId: zine.id, variantId: null, quantity: 1 }], shipping: { method: "pickup" }, buyer: h.buyer(7) };
    // The buyer terms must be accepted.
    assert.equal((await h.order(a, { ...form, accept: false })).statusCode, 400);
    const placed = await h.order(a, { ...form, accept: true });
    assert.equal(placed.statusCode, 200, placed.body);
    const o = placed.json() as { id: string; key: string };
    const row = await h.db.execute(sql`select terms_version from orders where id=${o.id}`);
    assert.equal(row.rows[0].terms_version, STORE_BUYER_TERMS);
    const detail = (await h.request("GET", a.base + "/orders/" + o.id, undefined, a.cookie)).json();
    assert.equal(detail.termsVersion, STORE_BUYER_TERMS);
    const page = (await h.view(a, o.id, o.key)).json() as PublicOrder;
    assert.deepEqual([page.contactEmail, page.sellerInfo], ["hello@moth.test", "Moth Ink · São Paulo"]);

    // Replies go to the other side of the sale; the buyer mail names the rights and the terms.
    const mail = (
      await h.db.execute(sql`select dedupe_key,recipient,body,headers->>'Reply-To' as "replyTo" from mail_outbox where dedupe_key like ${"order:" + o.id + ":placed:%"} order by dedupe_key`)
    ).rows as { dedupe_key: string; recipient: string; body: string; replyTo: string | null }[];
    assert.deepEqual(mail.map((m) => [m.dedupe_key.split(":").at(-1), m.replyTo]), [["artist", form.buyer.email], ["buyer", "hello@moth.test"]]);
    assert.match(mail[1].body, /CDC, art\. 49/);
    assert.match(mail[1].body, /hello@moth\.test/);
    assert.ok(mail[1].body.includes(origin + "/legal/store-buyer"));
  } finally {
    await h.close();
  }
});
