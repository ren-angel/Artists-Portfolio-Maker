import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { localDate, type LedgerAttachment, type LedgerEntry, type LedgerTotals, type PlannerEvent } from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";

/* Integration: the ledger (entries, quota, dashboard summary, event result)
   and metric attachments stored as private files. Needs a migrated,
   disposable TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness() {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-ledger-"));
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
    const email = "lg-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Planner", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "lg-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Planner" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    const base = "/sites/" + site + "/ledger";
    return { cookie, site, base };
  }
  return { app, db, pool, env, request, artist };
}

const day = (offset = 0) => localDate(new Date(Date.now() + offset * 86_400_000), "America/Sao_Paulo");

test("ledger entries: create, edit with versions, filters, locked store entries and tenant isolation", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const made = await h.request("POST", a.base + "/entries", { kind: "sale", occurredOn: day(), amount: 2500, quantity: 2, description: "Zine" }, a.cookie);
    assert.equal(made.statusCode, 201, made.body);
    const e = made.json() as LedgerEntry;
    assert.deepEqual([e.channel, e.source, e.version, e.eventName], ["other", "manual", 1, null]);
    assert.equal((await h.request("POST", a.base + "/entries", { kind: "sale", occurredOn: day(), amount: 25.5 }, a.cookie)).statusCode, 400);
    // Mutations need the request header like every other studio call.
    assert.equal((await h.app.inject({ method: "POST", url: a.base + "/entries", headers: { origin, cookie: a.cookie }, payload: { kind: "sale", occurredOn: day(), amount: 1 } })).statusCode, 403);
    const edited = await h.request("PATCH", a.base + "/entries/" + e.id, { version: 1, amount: 3000 }, a.cookie);
    assert.equal(edited.json().amount, 3000);
    assert.equal((await h.request("PATCH", a.base + "/entries/" + e.id, { version: 1, amount: 1 }, a.cookie)).json().error, "conflict");
    // An event link must be one of the site's events; the channel follows it.
    const ev = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Feira Plana" }, a.cookie)).json() as PlannerEvent;
    const theirs = (await h.request("POST", "/sites/" + b.site + "/planner/events", { name: "Deles" }, b.cookie)).json() as PlannerEvent;
    const atFair = (await h.request("POST", a.base + "/entries", { kind: "expense", occurredOn: day(-40), amount: 900, eventId: ev.id, category: "Impressão" }, a.cookie)).json() as LedgerEntry;
    assert.deepEqual([atFair.channel, atFair.eventName], ["event", "Feira Plana"]);
    assert.equal((await h.request("POST", a.base + "/entries", { kind: "sale", occurredOn: day(), amount: 1, eventId: theirs.id }, a.cookie)).json().error, "invalid_event");
    // Filters and totals.
    const list = async (q = "") => (await h.request("GET", a.base + "/entries" + q, undefined, a.cookie)).json() as { entries: LedgerEntry[]; totals: LedgerTotals; quota: { used: number; limit: number } };
    const all = await list();
    assert.equal(all.entries.length, 2);
    assert.deepEqual([all.totals.revenue, all.totals.cost, all.totals.profit, all.totals.pieces], [3000, 900, 2100, 2]);
    assert.deepEqual(all.quota, { used: 2, limit: 150 });
    assert.deepEqual((await list("?kind=expense")).entries.map((x) => x.id), [atFair.id]);
    assert.deepEqual((await list("?event=" + ev.id)).entries.map((x) => x.id), [atFair.id]);
    assert.deepEqual((await list("?q=zin")).entries.map((x) => x.id), [e.id]);
    assert.deepEqual((await list("?from=" + day(-1))).entries.map((x) => x.id), [e.id]);
    // Store entries are read-only through the API.
    const store = (await h.db.execute(sql`insert into ledger_entries(site_id,kind,occurred_on,amount,source,source_key)
      values(${a.site},'sale',${day()},5000,'store',${"order:" + a.site + ":sale"}) returning id`)).rows[0].id as string;
    assert.equal((await h.request("PATCH", a.base + "/entries/" + store, { version: 1, amount: 1 }, a.cookie)).json().error, "entry_locked");
    assert.equal((await h.request("DELETE", a.base + "/entries/" + store, undefined, a.cookie)).json().error, "entry_locked");
    // Another tenant sees nothing.
    assert.equal((await h.request("GET", a.base + "/entries", undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("PATCH", "/sites/" + b.site + "/ledger/entries/" + e.id, { version: 2, amount: 1 }, b.cookie)).statusCode, 404);
    // Deleting the event keeps its entries, unlinked.
    await h.request("DELETE", "/sites/" + a.site + "/planner/events/" + ev.id, undefined, a.cookie);
    assert.equal((await list("?kind=expense")).entries[0].eventId, null);
    assert.equal((await h.request("DELETE", a.base + "/entries/" + e.id, undefined, a.cookie)).statusCode, 200);
    assert.equal((await list("?q=zin")).entries.length, 0);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("ledger quota counts manual entries of the last 30 days and never blocks editing", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    await h.db.execute(sql`insert into ledger_entries(site_id,kind,occurred_on,amount)
      select ${a.site},'sale',${day()},100 from generate_series(1,149)`);
    // Older entries and store sales do not count.
    await h.db.execute(sql`insert into ledger_entries(site_id,kind,occurred_on,amount,created_at) values(${a.site},'sale',${day()},100,now()-interval '31 days')`);
    await h.db.execute(sql`insert into ledger_entries(site_id,kind,occurred_on,amount,source,source_key) values(${a.site},'sale',${day()},100,'store','order:q')`);
    const last = await h.request("POST", a.base + "/entries", { kind: "sale", occurredOn: day(), amount: 100 }, a.cookie);
    assert.equal(last.statusCode, 201);
    assert.equal((await h.request("POST", a.base + "/entries", { kind: "sale", occurredOn: day(), amount: 100 }, a.cookie)).json().error, "entry_limit");
    assert.equal((await h.request("PATCH", a.base + "/entries/" + last.json().id, { version: 1, amount: 200 }, a.cookie)).statusCode, 200);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("ledger summary, event results and recording planner fees", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const p = await h.artist("artist");
    const fair = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Feira Plana", startsOn: day(-3), status: "approved", boothPrice: 18050, applicationFee: 3000 }, a.cookie)).json() as PlannerEvent;
    const add = (body: object, who = a) => h.request("POST", who.base + "/entries", body, who.cookie);
    await add({ kind: "sale", occurredOn: day(-3), amount: 12000, quantity: 4, eventId: fair.id });
    await add({ kind: "sale", occurredOn: day(-3), amount: 8000, quantity: 2, eventId: fair.id });
    await add({ kind: "fee", occurredOn: day(-3), amount: 400, eventId: fair.id, category: "Maquininha" });
    await add({ kind: "sale", occurredOn: day(-3), amount: 5000, channel: "instagram" });
    await add({ kind: "refund", occurredOn: day(-2), amount: 1000, channel: "instagram" });
    // Booth fee: pending until paid; recorded once; editable afterwards.
    const result = async () => (await h.request("GET", a.base + "/events/" + fair.id, undefined, a.cookie)).json();
    const r0 = await result();
    assert.deepEqual([r0.totals.revenue, r0.totals.cost, r0.costs.booth.amount, r0.costs.booth.recorded], [20000, 400, 18050, false]);
    const booth = await h.request("POST", a.base + "/events/" + fair.id + "/costs", { cost: "booth" }, a.cookie);
    assert.equal(booth.statusCode, 201, booth.body);
    assert.deepEqual([booth.json().amount, booth.json().category, booth.json().sourceKey], [18050, "Estande", "planner:" + fair.id + ":booth"]);
    assert.equal((await h.request("POST", a.base + "/events/" + fair.id + "/costs", { cost: "booth" }, a.cookie)).json().error, "already_recorded");
    assert.equal((await h.request("POST", a.base + "/events/" + fair.id + "/costs", { cost: "application" }, a.cookie)).statusCode, 201);
    const plain = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Grátis" }, a.cookie)).json() as PlannerEvent;
    assert.equal((await h.request("POST", a.base + "/events/" + plain.id + "/costs", { cost: "booth" }, a.cookie)).json().error, "nothing_to_record");
    const r1 = await result();
    assert.deepEqual([r1.totals.cost, r1.totals.profit, r1.costs.booth.recorded, r1.entries.length], [21450, -1450, true, 5]);

    // Summary: totals, a month series without gaps, events by profit, channels and categories.
    const sum = (await h.request("GET", a.base + "/summary?from=" + day(-60) + "&to=" + day() + "&compare=previous", undefined, a.cookie)).json();
    assert.deepEqual([sum.totals.revenue, sum.totals.cost, sum.totals.profit, sum.totals.saleCount, sum.totals.ticket], [24000, 21450, 2550, 3, 8000]);
    assert.ok(sum.months.length >= 2 && sum.months.length <= 4);
    assert.equal(sum.months.reduce((n: number, m: { totals: LedgerTotals }) => n + m.totals.revenue, 0), 24000);
    assert.deepEqual(sum.events.map((e: { name: string; totals: LedgerTotals }) => [e.name, e.totals.profit]), [["Feira Plana", -1450]]);
    assert.deepEqual(sum.channels.map((c: { channel: string }) => c.channel), ["event", "instagram"]);
    assert.equal(sum.categories[0].category, "Estande");
    // The free plan compares nothing and reaches back 12 months.
    assert.equal(sum.compare, null);
    assert.equal(sum.reports, "basic");
    const old = (await h.request("GET", a.base + "/summary?from=2000-01-01&to=" + day(), undefined, a.cookie)).json();
    assert.equal(old.from, old.historyStart);
    assert.equal((await h.request("GET", a.base + "/summary?from=" + day() + "&to=" + day(-5), undefined, a.cookie)).json().error, "invalid_period");
    // Paid plans compare with the previous period and see everything.
    await add({ kind: "sale", occurredOn: day(-40), amount: 1000 }, p);
    await add({ kind: "sale", occurredOn: day(-5), amount: 3000 }, p);
    const paid = (await h.request("GET", p.base + "/summary?from=" + day(-29) + "&to=" + day() + "&compare=previous", undefined, p.cookie)).json();
    assert.deepEqual([paid.totals.revenue, paid.compare.kind, paid.compare.totals.revenue, paid.historyStart], [3000, "previous", 1000, null]);
    assert.equal((await h.request("GET", a.base + "/summary?from=" + day(-1) + "&to=" + day(), undefined, p.cookie)).statusCode, 404);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("metric attachments are private files that count in storage and leave with the attachment", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const png = await sharp({ create: { width: 40, height: 30, channels: 3, background: "#e86" } }).png().toBuffer();
    const up = await h.request("POST", a.base + "/attachments", png, a.cookie, { "content-type": "application/octet-stream" });
    assert.equal(up.statusCode, 201, up.body);
    const att = up.json() as LedgerAttachment;
    assert.deepEqual([att.capturedOn, att.platform, att.figures], [day(), "", []]);
    assert.equal((await h.request("POST", a.base + "/attachments", Buffer.from("not an image"), a.cookie, { "content-type": "application/octet-stream" })).json().error, "invalid_image");
    const edited = await h.request("PATCH", a.base + "/attachments/" + att.id, { version: 1, platform: "Instagram", caption: "Junho", figures: [{ name: "Seguidores", value: 1200 }] }, a.cookie);
    assert.deepEqual(edited.json().figures, [{ name: "Seguidores", value: 1200 }]);
    assert.equal((await h.request("PATCH", a.base + "/attachments/" + att.id, { version: 1, caption: "x" }, a.cookie)).json().error, "conflict");
    const file = await h.request("GET", a.base + "/attachments/" + att.id + "/file", undefined, a.cookie);
    assert.equal(file.statusCode, 200);
    assert.equal(file.headers["content-type"], "image/webp");
    assert.match(String(file.headers["cache-control"]), /no-store/);
    assert.equal((await h.request("GET", a.base + "/attachments/" + att.id + "/file", undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("GET", "/sites/" + b.site + "/ledger/attachments/" + att.id + "/file", undefined, b.cookie)).statusCode, 404);
    const listed = (await h.request("GET", a.base + "/attachments", undefined, a.cookie)).json();
    assert.deepEqual([listed.used, listed.limit, listed.attachments[0].platform], [1, 20, "Instagram"]);
    // The bytes count in storage.
    const stored = (await h.db.execute(sql`select id,bytes from private_files where site_id=${a.site}`)).rows[0];
    const bytes = Number(stored.bytes);
    assert.ok(bytes > 0);
    // The LGPD export lists it with its download address.
    const exp = (await h.request("GET", "/me/export", undefined, a.cookie)).json() as { sites: { business: { metricAttachments: { file: string }[] } }[] };
    assert.match(exp.sites[0].business.metricAttachments[0].file, new RegExp("/api/sites/" + a.site + "/ledger/attachments/" + att.id + "/file$"));
    // Deleting it removes the file row and queues the object.
    assert.equal((await h.request("DELETE", a.base + "/attachments/" + att.id, undefined, a.cookie)).statusCode, 200);
    assert.equal((await h.db.execute(sql`select 1 from private_files where site_id=${a.site}`)).rows.length, 0);
    // (The rejected upload above also left its key queued; that object was never written.)
    assert.equal((await h.db.execute(sql`select 1 from garbage where object_key=${"private/ledger/" + a.site + "/" + stored.id}`)).rows.length, 1);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});
