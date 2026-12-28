import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { localDate, newBlock, newCreative, type BusinessPreview, type Draft, type InventoryItem, type PlannerEvent, type PublicBusiness } from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";

/* Integration: the public business sections (phase 6). Live reads filtered
   by the published site, the module switch, each record's visibility and
   the sections in the snapshot; rounded numbers; the short cache and its
   invalidation; protected pages; the editor preview. Needs a migrated,
   disposable TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness() {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-public-"));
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
  const request = (method: HTTPMethods, url: string, body?: object, cookie = "", headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { origin, "x-doodallery-request": "1", cookie, ...headers }, payload: body });
  async function artist(paid?: "artist" | "studio") {
    const email = "bp-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Fairs", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "bp-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Fairs" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    return { cookie, email, site, handle };
  }
  type A = Awaited<ReturnType<typeof artist>>;
  const load = async (a: A) => (await request("GET", "/sites/" + a.site, undefined, a.cookie)).json() as { version: number; draft: Draft };
  async function publish(a: A, change: (d: Draft) => void) {
    const s = await load(a);
    change(s.draft);
    const saved = await request("PUT", "/sites/" + a.site, { version: s.version, draft: s.draft }, a.cookie);
    assert.equal(saved.statusCode, 200, saved.body);
    const p = await request("POST", `/sites/${a.site}/publish`, { version: saved.json().version }, a.cookie);
    assert.equal(p.statusCode, 200, p.body);
  }
  const read = (a: A, grants?: string) =>
    request("GET", `/public/${a.handle}/business`, undefined, "", grants ? { "x-access-grants": grants } : {});
  const event = async (a: A, body: object) => {
    const r = await request("POST", `/sites/${a.site}/planner/events`, body, a.cookie);
    assert.equal(r.statusCode, 201, r.body);
    return r.json() as PlannerEvent;
  };
  const close = async () => {
    await app.close();
    await pool.end();
  };
  return { db, request, artist, load, publish, read, event, close };
}

const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000), "America/Sao_Paulo");

test("public business: switches, record visibility, sections, rounding, cache, restriction", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const product = crypto.randomUUID();
    const past = newBlock("pastEvents");
    await h.publish(a, (d) => {
      d.pages[0].blocks.push(newBlock("upcomingEvents"), past, {
        ...newBlock("businessNumbers"),
        metrics: [{ key: "fairs" }, { key: "cities" }, { key: "pieces" }, { key: "since" }, { key: "revenue" }],
      });
      d.pages.push({ id: product, title: "Zine", slug: "zine", inNav: false, blocks: [], creative: { ...newCreative("product"), visible: true } });
    });
    // Going and public: listed. Private, not going or already over: not.
    await h.event(a, { name: "Feira Plana", status: "approved", startsOn: day(20), endsOn: day(21), startTime: "10:00", endTime: "18:00", city: "São Paulo", address: "Rua Augusta, 1", visibility: "public", notes: "secret note", boothPrice: 25000, contact: "@me" });
    const hidden = await h.event(a, { name: "Private fair", status: "confirmed", startsOn: day(10), city: "Curitiba", visibility: "private" });
    await h.event(a, { name: "Just applied", status: "applied", startsOn: day(30), visibility: "public" });
    await h.event(a, { name: "CCXP", status: "attended", startsOn: day(-400), endsOn: day(-398), city: "São Paulo", visibility: "public" });
    await h.event(a, { name: "Old private fair", status: "attended", startsOn: day(-30), city: "Rio de Janeiro", visibility: "private" });
    for (const quantity of [600, 634])
      await h.request("POST", `/sites/${a.site}/ledger/entries`, { kind: "sale", occurredOn: day(-5), amount: 1_234_567, quantity, channel: "event" }, a.cookie);
    const item = (await h.request("POST", `/sites/${a.site}/inventory/items`, { name: "Zine", pageId: product, lowStockAt: 3, stockVisibility: "exact", variants: [{ initialStock: 2 }] }, a.cookie)).json() as InventoryItem;

    // Every module is private until switched on: nothing is read.
    const off = await h.read(a);
    assert.equal(off.statusCode, 200);
    assert.equal(off.headers["cache-control"], "public, max-age=30, stale-while-revalidate=60");
    assert.deepEqual(off.json(), { upcoming: null, past: null, figures: null, stock: {}, currency: "BRL" });

    // Switching a module on drops the cached answer at once.
    await h.request("PUT", `/sites/${a.site}/business/visibility`, { events: true, past_events: true, metrics: true, stock: true }, a.cookie);
    const on = (await h.read(a)).json() as PublicBusiness;
    assert.deepEqual(on.upcoming, [{ name: "Feira Plana", city: "São Paulo", address: "Rua Augusta, 1", startsOn: day(20), endsOn: day(21), startTime: "10:00", endTime: "18:00" }]);
    assert.deepEqual(on.past?.map((e) => [e.name, e.address]), [["CCXP", ""]]);
    // Counts cover every attended fair. Free shows three numbers and never
    // money: revenue is dropped and "since" (the fifth) is past the limit.
    assert.deepEqual(on.figures, {
      fairs: { value: 2, approx: false },
      cities: { value: 2, approx: false },
      pieces: { value: 1200, approx: true },
    });
    assert.deepEqual(on.stock, { [product]: { badge: "low", available: 2 } });
    const raw = JSON.stringify(on);
    for (const secret of ["secret note", "25000", "@me", "Private fair", "Just applied", "Old private fair", "1234567"]) assert.ok(!raw.includes(secret), secret);

    // Anonymous answers are cached: a new sale shows only after expiry or a switch.
    await h.request("POST", `/sites/${a.site}/ledger/entries`, { kind: "sale", occurredOn: day(-1), amount: 1000, quantity: 1000, channel: "event" }, a.cookie);
    assert.equal(((await h.read(a)).json() as PublicBusiness).figures?.pieces?.value, 1200);
    // Making an event public, or a badge "badge only", applies at once.
    const patched = await h.request("PATCH", `/sites/${a.site}/planner/events/${hidden.id}`, { version: hidden.version, visibility: "public" }, a.cookie);
    assert.equal(patched.statusCode, 200, patched.body);
    const opened = (await h.read(a)).json() as PublicBusiness;
    assert.deepEqual(opened.upcoming?.map((e) => e.name), ["Private fair", "Feira Plana"]);
    assert.equal(opened.figures?.pieces?.value, 2200);
    await h.request("PATCH", `/sites/${a.site}/inventory/items/${item.id}`, { version: item.version, stockVisibility: "badge" }, a.cookie);
    assert.deepEqual(((await h.read(a)).json() as PublicBusiness).stock, { [product]: { badge: "low", available: null } });

    // Only sections in the active publication ask for data.
    await h.publish(a, (d) => {
      d.pages[0].blocks = d.pages[0].blocks.filter((b) => b.id !== past.id);
    });
    const without = (await h.read(a)).json() as PublicBusiness;
    assert.equal(without.past, null);
    assert.ok(without.upcoming?.length);

    // The editor preview shows every allowed number and the switches; owner only.
    const b = await h.artist();
    assert.equal((await h.request("GET", `/sites/${a.site}/business/public-preview`, undefined, b.cookie)).statusCode, 404);
    const preview = (await h.request("GET", `/sites/${a.site}/business/public-preview`, undefined, a.cookie)).json() as BusinessPreview;
    assert.deepEqual(preview.modules, { events: true, past_events: true, metrics: true, stock: true });
    assert.equal(preview.past?.length, 1);
    assert.ok(preview.figures?.sales && !preview.figures.revenue);
    assert.deepEqual(preview.figures?.since, { value: Number(day(-400).slice(0, 4)), approx: false });

    // A site that is not published, or whose owner is restricted, has nothing.
    assert.equal((await h.read(b)).statusCode, 404);
    await h.db.execute(sql`update users set restricted_at=now() where email=${a.email}`);
    assert.equal((await h.read(a)).statusCode, 404);
  } finally {
    await h.close();
  }
});

test("public business: money on paid plans, plan limits on read, protected pages", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const secret = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.pages[0].blocks.push({ ...newBlock("businessNumbers"), metrics: [{ key: "revenue" }, { key: "ticket" }, { key: "sales" }] });
      d.pages.push({ id: secret, title: "Clients", slug: "clients", inNav: false, blocks: [newBlock("upcomingEvents")] });
    });
    await h.request("PUT", `/sites/${a.site}/business/visibility`, { events: true, metrics: true }, a.cookie);
    await h.event(a, { name: "Client fair", status: "paid", startsOn: day(5), visibility: "public" });
    for (const amount of [1_234_567, 4_530])
      await h.request("POST", `/sites/${a.site}/ledger/entries`, { kind: "sale", occurredOn: day(-2), amount, channel: "store" }, a.cookie);
    const paid = (await h.read(a)).json() as PublicBusiness;
    // Revenue 12 390,97 → "+12 000"; average 6 195,48 → 6 100 (whole units, two digits).
    assert.deepEqual(paid.figures, { revenue: { value: 1_200_000, approx: true }, ticket: { value: 610_000, approx: true }, sales: { value: 2, approx: false } });
    assert.ok(paid.upcoming?.length, "the section on an open page asks for events");

    // Protecting the page: anonymous visitors no longer get its events; a grant does, uncached.
    assert.equal((await h.request("PUT", `/sites/${a.site}/access/page/${secret}`, { password: "client-pass-1" }, a.cookie)).statusCode, 200);
    await h.request("PUT", `/sites/${a.site}/business/visibility`, { events: true }, a.cookie);
    assert.equal(((await h.read(a)).json() as PublicBusiness).upcoming, null);
    const unlock = await h.request("POST", "/internal/access/unlock", { handle: a.handle, kind: "page", item: secret, password: "client-pass-1", client: "3.3.3.3" }, "", {
      "x-internal-token": internal,
    });
    const granted = await h.read(a, unlock.json().grant);
    assert.equal(granted.headers["cache-control"], "private, no-store");
    assert.deepEqual((granted.json() as PublicBusiness).upcoming?.map((e) => e.name), ["Client fair"]);

    // A lapsed plan reverts on the next read: money is dropped without republishing.
    await h.db.execute(sql`update subscriptions set status='expired' where user_id=(select id from users where email=${a.email})`);
    await h.request("PUT", `/sites/${a.site}/business/visibility`, { metrics: true }, a.cookie);
    assert.deepEqual(((await h.read(a)).json() as PublicBusiness).figures, { sales: { value: 2, approx: false } });
  } finally {
    await h.close();
  }
});
