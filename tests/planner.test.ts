import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { localDate, type CalendarFeed, type Draft, type PlannerEvent } from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";
import { attendPastEvents, sendReminders } from "../apps/api/src/modules/planner/index.ts";
import { notify } from "../apps/api/src/modules/notifications/index.ts";

/* Integration: the business planner (events, status graph, photos from the
   library, quota, time zone, visibility) and in-app notices. Needs a
   migrated, disposable TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness() {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-planner-"));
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
    const email = "pl-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Planner", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "pl-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Planner" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    const base = "/sites/" + site + "/planner/events";
    return { cookie, site, base };
  }
  return { app, db, pool, env, request, artist };
}

test("planner events: create, edit with versions, status graph, photos and tenant isolation", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const create = await h.request(
      "POST",
      a.base,
      { name: "Feira Plana", city: "São Paulo", startsOn: "2099-03-10", endsOn: "2099-03-12", boothPrice: 18000, tags: ["zine"] },
      a.cookie,
    );
    assert.equal(create.statusCode, 201, create.body);
    const e = create.json() as PlannerEvent;
    assert.equal(e.status, "interest");
    assert.equal(e.version, 1);
    assert.equal(e.boothPrice, 18000);
    assert.equal(e.past, false);
    assert.deepEqual(e.tags, ["zine"]);
    const url = a.base + "/" + e.id;

    // Validation: date order and integer cents.
    assert.equal((await h.request("POST", a.base, { name: "x", startsOn: "2099-03-10", endsOn: "2099-03-01" }, a.cookie)).json().error, "invalid_dates");
    assert.equal((await h.request("POST", a.base, { name: "x", boothPrice: 10.5 }, a.cookie)).statusCode, 400);

    // Optimistic concurrency.
    const edit = await h.request("PATCH", url, { version: 1, organizer: "Coletivo", applicationCloses: "2099-02-01" }, a.cookie);
    assert.equal(edit.statusCode, 200, edit.body);
    assert.equal(edit.json().version, 2);
    assert.equal(edit.json().city, "São Paulo", "patch keeps other fields");
    assert.equal((await h.request("PATCH", url, { version: 1, city: "Recife" }, a.cookie)).json().error, "conflict");
    assert.equal((await h.request("PATCH", url, { version: 2, endsOn: "2099-03-01" }, a.cookie)).json().error, "invalid_dates");

    // Status graph: skipping steps is refused; the booth fee blocks approved → confirmed.
    const move = (status: string, version: number) => h.request("POST", url + "/status", { status, version }, a.cookie);
    assert.equal((await move("approved", 2)).json().error, "invalid_transition");
    let v = 2;
    for (const status of ["applied", "awaiting_result", "approved"]) {
      const r = await move(status, v);
      assert.equal(r.statusCode, 200, r.body);
      v = r.json().version;
    }
    const approved = (await h.request("GET", url, undefined, a.cookie)).json() as { event: PlannerEvent; history: { from: string; to: string }[] };
    assert.equal(approved.event.paymentStatus, "pending");
    assert.deepEqual(approved.history.map((x) => x.to), ["approved", "awaiting_result", "applied", "interest"]);
    assert.equal((await move("confirmed", v)).json().error, "invalid_transition");
    const paid = await move("paid", v);
    assert.equal(paid.json().paymentStatus, "paid");
    assert.equal(paid.json().paidAmount, 18000);
    assert.ok(paid.json().paidOn);
    v = paid.json().version;
    assert.equal((await move("confirmed", v - 1)).json().error, "conflict");

    // Library photos: only this site's works.
    const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: "teal" } }).png().toBuffer();
    const init = await h.request("POST", `/sites/${a.site}/uploads`, { bytes: png.length }, a.cookie);
    const upload = `/sites/${a.site}/uploads/${init.json().id}`;
    await h.request("PUT", upload, png, a.cookie, { "content-type": "application/octet-stream" });
    const done = await h.request("POST", upload + "/finish", { title: "Booth" }, a.cookie);
    assert.equal(done.statusCode, 200, done.body);
    const art = done.json().artId as string;
    const site = (await h.request("GET", "/sites/" + a.site, undefined, a.cookie)).json() as { version: number; draft: Draft };
    assert.ok(site.draft.artworks.some((w) => w.id === art));
    const photos = await h.request("PUT", url + "/photos", { artIds: [art] }, a.cookie);
    assert.equal(photos.statusCode, 200, photos.body);
    assert.deepEqual(photos.json().photos, [art]);
    // Saving the draft rewrites every artwork row; the photo must survive it.
    const fresh = (await h.request("GET", "/sites/" + a.site, undefined, a.cookie)).json() as { version: number; draft: Draft };
    fresh.draft.artworks[0].title = "Booth, renamed";
    const saved = await h.request("PUT", "/sites/" + a.site, { version: fresh.version, draft: fresh.draft }, a.cookie);
    assert.equal(saved.statusCode, 200, saved.body);
    assert.deepEqual((await h.request("GET", url, undefined, a.cookie)).json().event.photos, [art]);
    assert.equal((await h.request("PUT", url + "/photos", { artIds: [crypto.randomUUID()] }, a.cookie)).json().error, "invalid_artwork");

    // Another tenant sees nothing and cannot touch the event or reuse the work.
    assert.equal((await h.request("GET", url.replace(a.site, b.site), undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("GET", url, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("PATCH", url, { version: v, name: "Mine" }, b.cookie)).statusCode, 404);
    const theirs = (await h.request("POST", b.base, { name: "Theirs" }, b.cookie)).json() as PlannerEvent;
    assert.equal((await h.request("PUT", b.base + "/" + theirs.id + "/photos", { artIds: [art] }, b.cookie)).json().error, "invalid_artwork");
    assert.equal((await h.request("GET", b.base, undefined, b.cookie)).json().events.length, 1);

    // Mutations keep the origin check.
    const cross = await h.app.inject({ method: "POST", url: a.base, headers: { cookie: a.cookie, origin: "https://evil.example" }, payload: { name: "x" } });
    assert.equal(cross.statusCode, 403);

    // Filters and sorting.
    await h.request("POST", a.base, { name: "Bienal do Zine", city: "Recife", startsOn: "2099-01-05", tags: ["Bienal"] }, a.cookie);
    await h.request("POST", a.base, { name: "Old fair", startsOn: "2001-01-05", status: "attended" }, a.cookie);
    const list = async (q: string) => ((await h.request("GET", a.base + q, undefined, a.cookie)).json() as { events: PlannerEvent[] }).events.map((x) => x.name);
    assert.deepEqual(await list(""), ["Old fair", "Bienal do Zine", "Feira Plana"]);
    assert.deepEqual(await list("?scope=past"), ["Old fair"]);
    assert.deepEqual(await list("?scope=upcoming&sort=name&dir=desc"), ["Feira Plana", "Bienal do Zine"]);
    assert.deepEqual(await list("?q=recife"), ["Bienal do Zine"]);
    assert.deepEqual(await list("?q=%25"), []);
    assert.deepEqual(await list("?tag=bienal"), ["Bienal do Zine"]);
    assert.deepEqual(await list("?status=paid,attended"), ["Old fair", "Feira Plana"]);
    assert.deepEqual(await list("?from=2099-02-01&to=2099-12-31"), ["Feira Plana"]);
    assert.equal((await h.request("GET", a.base + "?status=nope", undefined, a.cookie)).statusCode, 400);

    // Table size, hours, application link and contact round-trip; hours are validated.
    const nani = await h.request(
      "POST",
      a.base,
      {
        name: "NANI",
        startsOn: "2099-06-14",
        startTime: "10:00",
        endTime: "18:00",
        boothSize: "1,40x0,6",
        applicationUrl: "https://forms.example/nani",
        contact: "@nani.feira",
        applicationFee: 15000,
        status: "applied",
      },
      a.cookie,
    );
    assert.equal(nani.statusCode, 201, nani.body);
    const n = nani.json() as PlannerEvent;
    assert.deepEqual(
      { startTime: n.startTime, endTime: n.endTime, boothSize: n.boothSize, applicationUrl: n.applicationUrl, contact: n.contact },
      { startTime: "10:00", endTime: "18:00", boothSize: "1,40x0,6", applicationUrl: "https://forms.example/nani", contact: "@nani.feira" },
    );
    assert.equal((await h.request("PATCH", a.base + "/" + n.id, { version: 1, endTime: "09:00" }, a.cookie)).json().error, "invalid_times");
    assert.equal((await h.request("POST", a.base, { name: "x", startTime: "10:00" }, a.cookie)).json().error, "invalid_times");
    // "Awaiting result" can be skipped.
    const direct = await h.request("POST", a.base + "/" + n.id + "/status", { status: "approved", version: 1 }, a.cookie);
    assert.equal(direct.statusCode, 200, direct.body);
    // "Didn't apply" closes an open call and frees its quota slot; it can be reopened.
    const haru = (await h.request("POST", a.base, { name: "Haru Matsuri", startsOn: "2099-09-12", status: "open_call" }, a.cookie)).json() as PlannerEvent;
    const active = async () => ((await h.request("GET", a.base, undefined, a.cookie)).json() as { quota: { active: number } }).quota.active;
    const before = await active();
    assert.equal((await h.request("POST", a.base + "/" + haru.id + "/status", { status: "skipped", version: 1 }, a.cookie)).json().status, "skipped");
    assert.equal(await active(), before - 1);
    assert.equal((await h.request("POST", a.base + "/" + haru.id + "/status", { status: "applied", version: 2 }, a.cookie)).json().error, "invalid_transition");
    assert.equal((await h.request("POST", a.base + "/" + haru.id + "/status", { status: "interest", version: 2 }, a.cookie)).statusCode, 200);
    for (const id of [n.id, haru.id]) await h.request("DELETE", a.base + "/" + id, undefined, a.cookie);

    // The LGPD export carries the events with photos and history.
    const exp = (await h.request("GET", "/me/export", undefined, a.cookie)).json() as {
      sites: { business: { timeZone: string; events: { name: string; photos: string[]; history: { to: string }[] }[] } }[];
    };
    const exported = exp.sites[0].business.events.find((x) => x.name === "Feira Plana")!;
    assert.deepEqual(exported.photos, [art]);
    assert.equal(exported.history.at(-1)!.to, "paid");
    assert.equal(exp.sites[0].business.timeZone, "America/Sao_Paulo");

    // Deleting removes the event and its photos.
    assert.equal((await h.request("DELETE", url, undefined, a.cookie)).statusCode, 200);
    assert.equal((await h.request("GET", url, undefined, a.cookie)).statusCode, 404);
    const left = await h.db.execute(sql`select 1 from planner_event_photos where event_id=${e.id}`);
    assert.equal(left.rows.length, 0);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("planner quota counts only active events and never blocks editing after a downgrade", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const ids: string[] = [];
    for (let i = 0; i < 15; i++) {
      const r = await h.request("POST", a.base, { name: "Fair " + i, startsOn: "2099-0" + ((i % 9) + 1) + "-01" }, a.cookie);
      assert.equal(r.statusCode, 201, r.body);
      ids.push(r.json().id);
    }
    // Past, canceled, rejected and attended events do not count.
    assert.equal((await h.request("POST", a.base, { name: "Last year", startsOn: "2001-05-01" }, a.cookie)).statusCode, 201);
    assert.equal((await h.request("POST", a.base, { name: "Done", status: "attended" }, a.cookie)).statusCode, 201);
    const blocked = await h.request("POST", a.base, { name: "One more", startsOn: "2099-10-01" }, a.cookie);
    assert.equal(blocked.statusCode, 409);
    assert.equal(blocked.json().error, "event_limit");
    const listed = (await h.request("GET", a.base, undefined, a.cookie)).json() as { quota: { active: number; limit: number } };
    assert.deepEqual(listed.quota, { active: 15, limit: 15 });

    // Canceling frees a slot; reopening it while full is blocked.
    const cancel = await h.request("POST", a.base + "/" + ids[0] + "/status", { status: "canceled", version: 1 }, a.cookie);
    assert.equal(cancel.statusCode, 200, cancel.body);
    assert.equal((await h.request("POST", a.base, { name: "Replacement", startsOn: "2099-10-01" }, a.cookie)).statusCode, 201);
    const reopen = await h.request("POST", a.base + "/" + ids[0] + "/status", { status: "interest", version: 2 }, a.cookie);
    assert.equal(reopen.json().error, "event_limit");
    // Moving a past event into the future also needs room.
    const past = (await h.request("GET", a.base + "?scope=past", undefined, a.cookie)).json().events[0] as PlannerEvent;
    assert.equal((await h.request("PATCH", a.base + "/" + past.id, { version: past.version, startsOn: "2099-11-01" }, a.cookie)).json().error, "event_limit");
    // Editing an active event while at the limit still works (downgrade tolerance).
    const edit = await h.request("PATCH", a.base + "/" + ids[1], { version: 1, notes: "still editable" }, a.cookie);
    assert.equal(edit.statusCode, 200, edit.body);

    // Paid plans raise the limit.
    const paid = await h.artist("studio");
    for (let i = 0; i < 17; i++) assert.equal((await h.request("POST", paid.base, { name: "S" + i }, paid.cookie)).statusCode, 201);
    assert.equal(((await h.request("GET", paid.base, undefined, paid.cookie)).json() as { quota: { limit: null } }).quota.limit, null);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("business settings, the attended job and in-app notices", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const biz = "/sites/" + a.site + "/business";
    const s0 = (await h.request("GET", biz, undefined, a.cookie)).json();
    assert.equal(s0.timeZone, "America/Sao_Paulo");
    assert.equal(s0.timeZoneSet, false);
    assert.deepEqual(s0.visibility, { events: false, past_events: false, metrics: false, stock: false });
    // The browser fills the zone once; the artist's later choice wins.
    assert.equal((await h.request("PUT", biz + "/time-zone", { timeZone: "Europe/Lisbon", auto: true }, a.cookie)).json().timeZone, "Europe/Lisbon");
    assert.equal((await h.request("PUT", biz + "/time-zone", { timeZone: "Asia/Tokyo", auto: true }, a.cookie)).json().timeZone, "Europe/Lisbon");
    assert.equal((await h.request("PUT", biz + "/time-zone", { timeZone: "America/Manaus" }, a.cookie)).json().timeZone, "America/Manaus");
    assert.equal((await h.request("PUT", biz + "/time-zone", { timeZone: "Mars/Base" }, a.cookie)).json().error, "invalid_time_zone");
    assert.equal((await h.request("PUT", "/sites/" + a.site + "/business/time-zone", { timeZone: "UTC" }, b.cookie)).statusCode, 404);
    const vis = await h.request("PUT", biz + "/visibility", { past_events: true }, a.cookie);
    assert.equal(vis.json().visibility.past_events, true);
    assert.equal(vis.json().visibility.events, false);
    assert.equal((await h.request("PUT", biz + "/visibility", { secrets: true }, a.cookie)).statusCode, 400);

    // A confirmed event becomes attended after its last day in the site's zone.
    const yesterday = localDate(new Date(Date.now() - 2 * 86_400_000), "America/Manaus");
    const done = (await h.request("POST", a.base, { name: "Over", startsOn: yesterday, status: "confirmed" }, a.cookie)).json() as PlannerEvent;
    const soon = (await h.request("POST", a.base, { name: "Later", startsOn: "2099-01-01", status: "confirmed" }, a.cookie)).json() as PlannerEvent;
    assert.ok((await attendPastEvents(h.db)) >= 1);
    const after = (await h.request("GET", a.base + "/" + done.id, undefined, a.cookie)).json() as { event: PlannerEvent; history: { to: string; actor: string }[] };
    assert.equal(after.event.status, "attended");
    assert.equal(after.event.version, 2);
    assert.deepEqual(after.history[0], { ...after.history[0], to: "attended", actor: "system" });
    assert.equal((await h.request("GET", a.base + "/" + soon.id, undefined, a.cookie)).json().event.status, "confirmed");

    // Notices: idempotent, per tenant, mark as read.
    const key = "test:" + a.site;
    const id = await notify(h.db, { site: a.site, key, kind: "test", titleKey: "notice_test", params: { name: "Over" } });
    assert.ok(id);
    assert.equal(await notify(h.db, { site: a.site, key, kind: "test", titleKey: "notice_test" }), null);
    const inbox = (await h.request("GET", "/sites/" + a.site + "/notices", undefined, a.cookie)).json();
    assert.equal(inbox.unread, 1);
    assert.deepEqual(inbox.notices[0].params, { name: "Over" });
    assert.equal((await h.request("GET", "/sites/" + a.site + "/notices", undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("POST", "/sites/" + b.site + "/notices/" + id + "/read", {}, b.cookie)).statusCode, 404);
    assert.equal((await h.request("POST", "/sites/" + a.site + "/notices/" + id + "/read", {}, a.cookie)).statusCode, 200);
    assert.equal((await h.request("GET", "/sites/" + a.site + "/notices", undefined, a.cookie)).json().unread, 0);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

const dayFrom = (days: number, zone = "America/Sao_Paulo") => localDate(new Date(Date.now() + days * 86_400_000), zone);

test("reminders: defaults per plan, saved rules, and a minute job that notifies once", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const p = await h.artist("artist");
    const rem = (s: string) => "/sites/" + s + "/planner/reminders";
    const free = (await h.request("GET", rem(a.site), undefined, a.cookie)).json();
    assert.deepEqual([free.custom, free.limit, free.email, free.rules.length], [false, 4, false, 4]);
    assert.ok(free.rules.every((r: { channel: string }) => r.channel === "app"));
    const paid = (await h.request("GET", rem(p.site), undefined, p.cookie)).json();
    assert.deepEqual([paid.limit, paid.email, paid.rules[0].channel], [10, true, "email"]);
    const rule = (kind: string, offsetDays: number, channel = "app", enabled = true) => ({ kind, offsetDays, channel, enabled });
    assert.equal((await h.request("PUT", rem(a.site), { rules: [rule("event_soon", 1, "email")] }, a.cookie)).json().error, "plan_required");
    const five = [1, 2, 3, 4, 5].map((n) => rule("event_soon", n));
    assert.equal((await h.request("PUT", rem(a.site), { rules: five }, a.cookie)).json().error, "reminder_limit");
    assert.equal((await h.request("PUT", rem(a.site), { rules: [rule("event_soon", 1), rule("event_soon", 1)] }, a.cookie)).statusCode, 400);
    assert.equal((await h.request("GET", rem(a.site), undefined, p.cookie)).statusCode, 404);

    // Events whose reminder day has passed but whose date has not.
    const add = async (who: typeof a, body: object) => (await h.request("POST", who.base, body, who.cookie)).json() as PlannerEvent;
    const call = await add(a, { name: "Edital", status: "open_call", applicationCloses: dayFrom(1) });
    const fair = await add(a, { name: "Hoje", status: "confirmed", startsOn: dayFrom(0) });
    const over = await add(a, { name: "Passou", status: "confirmed", startsOn: dayFrom(-2) });
    // Creating straight into "approved" with a fee leaves the payment pending, as moving there would.
    const owed = await add(p, { name: "Pagar", status: "approved", boothPrice: 10000, paymentDue: dayFrom(1) });
    assert.equal(owed.paymentStatus, "pending");
    const settled = await add(p, { name: "Quitado", status: "confirmed", startsOn: "2099-02-01", boothPrice: 8000 });
    assert.deepEqual([settled.paymentStatus, settled.paidAmount, settled.paidOn], ["paid", 8000, dayFrom(0)]);
    const told = await add(p, { name: "Explícito", status: "paid", startsOn: "2099-02-02", boothPrice: 8000, paymentStatus: "pending" });
    assert.equal(told.paymentStatus, "pending");
    for (const e of [settled, told]) await h.request("DELETE", p.base + "/" + e.id, undefined, p.cookie);
    const notices = async (who: typeof a) =>
      (await h.request("GET", "/sites/" + who.site + "/notices", undefined, who.cookie)).json() as {
        unread: number;
        notices: { kind: string; titleKey: string; params: { event: string; days: number }; link: string }[];
      };
    await sendReminders(h.db, h.env);
    await sendReminders(h.db, h.env);
    const inbox = await notices(a);
    const got = (event: string) => inbox.notices.filter((n) => n.params.event === event).map((n) => [n.titleKey, n.params.days]);
    assert.deepEqual(got(call.id), [["application_closing", 1]]);
    assert.deepEqual(got(fair.id), [["event_soon", 0]]);
    assert.deepEqual(got(over.id), [["log_sales", 2]]);
    assert.equal(inbox.notices.find((n) => n.params.event === call.id)?.link, "/studio?tab=events&event=" + call.id);
    // The free plan never queues email; the paid one does, once.
    const mails = async (event: string) =>
      (await h.db.execute(sql`select recipient,subject from mail_outbox where dedupe_key like ${"rem:" + event + ":%"}`)).rows;
    assert.equal((await mails(call.id)).length, 0);
    const paidMail = await mails(owed.id);
    assert.equal(paidMail.length, 1);
    assert.match(String(paidMail[0].subject), /^Pagamento de Pagar vence amanhã$/);
    assert.deepEqual((await notices(p)).notices.map((n) => n.titleKey), ["payment_due"]);

    // Moving the date re-arms the reminder; reading clears the count.
    await h.request("PATCH", a.base + "/" + call.id, { version: 1, applicationCloses: dayFrom(2) }, a.cookie);
    await sendReminders(h.db, h.env);
    assert.equal((await notices(a)).notices.filter((n) => n.params.event === call.id).length, 2);
    assert.equal((await h.request("POST", "/sites/" + a.site + "/notices/read", {}, a.cookie)).statusCode, 200);
    assert.equal((await notices(a)).unread, 0);

    // Rules off: nothing new.
    const off = (await h.request("PUT", rem(a.site), { rules: [] }, a.cookie)).json();
    assert.equal(off.custom, true);
    assert.ok(off.rules.every((r: { enabled: boolean }) => !r.enabled));
    const quiet = await add(a, { name: "Quieto", status: "interest", applicationCloses: dayFrom(1) });
    await sendReminders(h.db, h.env);
    assert.equal((await notices(a)).notices.filter((n) => n.params.event === quiet.id).length, 0);
    // Reset brings the defaults back.
    assert.equal((await h.request("DELETE", rem(a.site), undefined, a.cookie)).json().custom, false);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("iCal: event download and feeds with revocable addresses", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const b = await h.artist();
    const p = await h.artist("artist");
    const add = async (who: typeof a, body: object) => (await h.request("POST", who.base, body, who.cookie)).json() as PlannerEvent;
    const plana = await add(a, { name: "Feira Plana", startsOn: "2099-06-13", endsOn: "2099-06-14", status: "confirmed", city: "São Paulo" });
    const undated = await add(a, { name: "Sem data" });
    const file = await h.request("GET", a.base + "/" + plana.id + "/ics", undefined, a.cookie);
    assert.equal(file.statusCode, 200);
    assert.match(String(file.headers["content-type"]), /^text\/calendar/);
    assert.match(String(file.headers["content-disposition"]), /^attachment; filename="Feira-Plana.ics"/);
    assert.match(file.body, /SUMMARY:Feira Plana\r\n/);
    assert.equal((await h.request("GET", a.base + "/" + undated.id + "/ics", undefined, a.cookie)).json().error, "event_undated");
    assert.equal((await h.request("GET", a.base + "/" + plana.id + "/ics", undefined, b.cookie)).statusCode, 404);

    const feeds = (s: string) => "/sites/" + s + "/planner/feeds";
    const path = (url: string | null) => url!.replace(origin + "/api", "");
    const made = await h.request("POST", feeds(a.site), { name: "Minhas feiras", scope: "private" }, a.cookie);
    assert.equal(made.statusCode, 201, made.body);
    const feed = made.json() as CalendarFeed;
    assert.match(String(feed.url), /^http:\/\/localhost:3000\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
    assert.equal((await h.request("POST", feeds(a.site), { name: "Outro", scope: "private" }, a.cookie)).json().error, "feed_limit");
    const served = await h.app.inject({ method: "GET", url: path(feed.url) });
    assert.equal(served.statusCode, 200);
    assert.match(served.body, /X-WR-CALNAME:Minhas feiras/);
    assert.match(served.body, /SUMMARY:Feira Plana/);
    // The list shows the same address again and records use.
    const listed = (await h.request("GET", feeds(a.site), undefined, a.cookie)).json();
    assert.equal(listed.feeds[0].url, feed.url);
    assert.ok(listed.feeds[0].lastUsedAt);
    assert.deepEqual([listed.used, listed.limit, listed.publicAllowed], [1, 1, false]);
    assert.equal((await h.request("DELETE", feeds(a.site) + "/" + feed.id, undefined, b.cookie)).statusCode, 404);
    // Renewing kills the old address; revoking kills the feed.
    const renewed = (await h.request("POST", feeds(a.site) + "/" + feed.id + "/renew", {}, a.cookie)).json() as CalendarFeed;
    assert.equal((await h.app.inject({ method: "GET", url: path(feed.url) })).statusCode, 404);
    assert.equal((await h.app.inject({ method: "GET", url: path(renewed.url) })).statusCode, 200);
    assert.notEqual(renewed.url, feed.url);
    assert.equal((await h.request("GET", feeds(a.site), undefined, a.cookie)).json().feeds[0].url, renewed.url);
    // A feed made under another server secret shows no address until renewed.
    await h.db.execute(sql`update calendar_feeds set token_digest=${"stale-" + renewed.id} where id=${renewed.id}`);
    assert.equal((await h.request("GET", feeds(a.site), undefined, a.cookie)).json().feeds[0].url, null);
    await h.db.execute(sql`update calendar_feeds set token_digest=encode(sha256(convert_to(${path(renewed.url).slice(10, 53)},${"UTF8"})),${"hex"}) where id=${renewed.id}`);
    assert.equal((await h.request("DELETE", feeds(a.site) + "/" + renewed.id, undefined, a.cookie)).statusCode, 200);
    assert.equal((await h.app.inject({ method: "GET", url: path(renewed.url) })).statusCode, 404);
    assert.equal((await h.app.inject({ method: "GET", url: "/calendar/not-a-token.ics" })).statusCode, 404);

    // Public feeds: paid plans only, events marked public that the artist is going to,
    // and only while the events module is public.
    assert.equal((await h.request("POST", feeds(a.site), { name: "Agenda", scope: "public" }, a.cookie)).json().error, "plan_required");
    await add(p, { name: "Vou", startsOn: "2099-03-01", status: "confirmed", visibility: "public" });
    await add(p, { name: "Segredo", startsOn: "2099-03-02", status: "confirmed" });
    await add(p, { name: "Talvez", startsOn: "2099-03-03", status: "interest", visibility: "public" });
    const pub = (await h.request("POST", feeds(p.site), { name: "Agenda", scope: "public", filter: { statuses: ["interest"] } }, p.cookie)).json() as CalendarFeed;
    assert.deepEqual(pub.filter, {});
    assert.equal((await h.app.inject({ method: "GET", url: path(pub.url) })).statusCode, 404);
    await h.request("PUT", "/sites/" + p.site + "/business/visibility", { events: true }, p.cookie);
    const agenda = (await h.app.inject({ method: "GET", url: path(pub.url) })).body;
    assert.match(agenda, /SUMMARY:Vou/);
    assert.ok(!agenda.includes("Segredo") && !agenda.includes("Talvez"));
    // A restricted account serves nothing.
    await h.db.execute(sql`update users set restricted_at=now() where id=(select owner_id from sites where id=${p.site})`);
    assert.equal((await h.app.inject({ method: "GET", url: path(pub.url) })).statusCode, 404);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});
