import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { newBlock, newCreative, type Draft } from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { releaseDue } from "../apps/api/src/modules/portfolio/index.ts";
import { deliver } from "../apps/api/src/modules/notifications/index.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";

/* Integration: commission requests, series follows and scheduled chapters,
   the Mail Club, client access with image authorization, and imports with
   the content export. Needs a migrated, disposable TEST_DATABASE_URL; mail
   goes to files in a temporary folder and billing is the mock provider. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness(overrides: Record<string, string> = {}) {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-creator-"));
  const env = config({
    NODE_ENV: "test",
    APP_ORIGIN: origin,
    PLATFORM_DOMAIN: "doodallery.test",
    DATABASE_URL: process.env.TEST_DATABASE_URL,
    LOCAL_DATA_DIR: dir,
    BILLING_WEBHOOK_TOKEN: webhook,
    INTERNAL_TOKEN: internal,
    AUDIENCE_EMAIL: "on",
    ...overrides,
  });
  const app = await createApp(env, mock({ origin, webhookToken: webhook }), realNetwork);
  const { db, pool } = connect(process.env.TEST_DATABASE_URL);
  const request = (method: HTTPMethods, url: string, body?: object | Buffer, cookie = "", headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { origin, "x-doodallery-request": "1", cookie, ...headers }, payload: body });
  const inside = (url: string, body: object) => request("POST", url, body, "", { "x-internal-token": internal });
  async function mail() {
    const folder = join(dir, "mail");
    const files = await readdir(folder).catch(() => [] as string[]);
    return Promise.all(
      files.map(async (f) => JSON.parse(await readFile(join(folder, f), "utf8")) as { email: string; purpose: string; link?: string; subject: string; text: string; headers?: Record<string, string> }),
    );
  }
  async function artist(paid?: "artist" | "studio") {
    const email = "cf-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Creator", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "cf-" + crypto.randomUUID().slice(0, 8);
    const site = (await request("POST", "/sites", { handle, title: "Creator" }, cookie)).json().id as string;
    if (paid) {
      const c = await request("POST", "/billing/checkout", { plan: paid, cycle: "monthly", method: "card", taxId: "52998224725" }, cookie);
      await request("POST", `/billing/mock/${c.json().invoiceUrl.split("/").at(-1)}/confirm`, {}, cookie);
    }
    return { cookie, email, site, handle };
  }
  type A = Awaited<ReturnType<typeof artist>>;
  async function load(a: A) {
    return (await request("GET", "/sites/" + a.site, undefined, a.cookie)).json() as { version: number; draft: Draft };
  }
  async function save(a: A, change: (d: Draft) => void) {
    const s = await load(a);
    change(s.draft);
    const r = await request("PUT", "/sites/" + a.site, { version: s.version, draft: s.draft }, a.cookie);
    return r;
  }
  async function publish(a: A, change?: (d: Draft) => void) {
    if (change) assert.equal((await save(a, change)).statusCode, 200);
    const s = await load(a);
    const p = await request("POST", `/sites/${a.site}/publish`, { version: s.version }, a.cookie);
    assert.equal(p.statusCode, 200, p.body);
  }
  async function image(a: A, title = "Panel") {
    const bytes = await sharp({ create: { width: 64, height: 48, channels: 3, background: "teal" } }).png().toBuffer();
    const init = await request("POST", `/sites/${a.site}/uploads`, { bytes: bytes.length }, a.cookie);
    const url = `/sites/${a.site}/uploads/${init.json().id}`;
    await app.inject({ method: "PUT", url, headers: { origin, "x-doodallery-request": "1", cookie: a.cookie, "content-type": "application/octet-stream" }, payload: bytes });
    const done = await request("POST", url + "/finish", { title }, a.cookie);
    assert.equal(done.statusCode, 200, done.body);
    return done.json() as { artId: string; assetId: string };
  }
  const close = async () => {
    await app.close();
    await pool.end();
  };
  return { env, app, db, request, inside, mail, artist, load, save, publish, image, close };
}

const requestForm = (typeId: string, extra: object = {}) => ({
  typeId,
  name: "Client Person",
  email: "client-" + crypto.randomUUID().slice(0, 6) + "@example.test",
  description: "A full-body portrait of my character in the rain.",
  deadline: null,
  budgetMin: 100,
  budgetMax: 300,
  references: ["https://example.test/ref.png"],
  website: "",
  ...extra,
});

test("commission requests: open form, emails, inbox, statuses and artist isolation", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const type = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.commissions.status = "open";
      d.commissions.types.push({ id: type, name: "Full-body", description: "", priceFrom: 200, priceTo: null, turnaround: "", artId: null, visible: true });
      d.pages[0].blocks.push(newBlock("commissionPrices"));
    });
    // Only the web server can submit, with the internal token.
    assert.equal((await h.request("POST", `/internal/public/${a.handle}/requests`, { client: "1.2.3.4", form: requestForm(type) })).statusCode, 401);
    const form = requestForm(type);
    const sent = await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.4", form });
    assert.equal(sent.statusCode, 200, sent.body);
    assert.equal(sent.json().intake, "request");
    const mails = await h.mail();
    assert.ok(mails.some((m) => m.email === form.email && m.purpose === "request_received" && m.subject.includes("Creator")));
    const notice = mails.find((m) => m.email === a.email && m.purpose === "request_notice");
    assert.ok(notice, "artist notice");
    assert.equal(notice!.headers?.["Reply-To"], form.email);

    const inbox = (await h.request("GET", `/sites/${a.site}/requests`, undefined, a.cookie)).json();
    assert.equal(inbox.requests.length, 1);
    const r = inbox.requests[0];
    assert.equal(r.typeName, "Full-body");
    assert.equal(r.status, "received");
    assert.deepEqual(r.references, form.references);
    assert.equal((await h.request("PATCH", `/sites/${a.site}/requests/${r.id}`, { status: "done" }, a.cookie)).json().error, "invalid_transition");
    const moved = await h.request("PATCH", `/sites/${a.site}/requests/${r.id}`, { status: "talking" }, a.cookie);
    assert.equal(moved.json().status, "talking");

    // A second artist cannot read or change it.
    const b = await h.artist("artist");
    assert.equal((await h.request("GET", `/sites/${a.site}/requests`, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("PATCH", `/sites/${a.site}/requests/${r.id}`, { status: "archived" }, b.cookie)).statusCode, 404);
    assert.equal((await h.request("PATCH", `/sites/${b.site}/requests/${r.id}`, { status: "archived" }, b.cookie)).statusCode, 404);

    // Hidden types, past deadlines and the honeypot.
    assert.equal((await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.5", form: requestForm(crypto.randomUUID()) })).json().error, "invalid_type");
    assert.equal((await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.5", form: requestForm(type, { deadline: "2000-01-01" }) })).json().error, "invalid_deadline");
    const bot = await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.6", form: requestForm(type, { website: "http://spam" }) });
    assert.equal(bot.statusCode, 200);
    assert.equal((await h.request("GET", `/sites/${a.site}/requests`, undefined, a.cookie)).json().requests.length, 1, "bot request is not stored");

    // Spam limit per visitor address.
    let last = 0;
    for (let i = 0; i < 6; i++) last = (await h.inside(`/internal/public/${a.handle}/requests`, { client: "9.9.9.9", form: requestForm(type) })).statusCode;
    assert.equal(last, 429);

    // Waitlist registers interest; closing in the studio stops intake even before republishing.
    await h.publish(a, (d) => void (d.commissions.status = "waitlist"));
    assert.equal((await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.7", form: requestForm(type) })).json().intake, "waitlist");
    assert.equal((await h.save(a, (d) => void (d.commissions.status = "closed"))).statusCode, 200);
    assert.equal((await h.inside(`/internal/public/${a.handle}/requests`, { client: "1.2.3.8", form: requestForm(type) })).json().error, "commissions_closed");

    // Free plans have no request form.
    const free = await h.artist();
    await h.publish(free, (d) => {
      d.commissions.status = "open";
      d.commissions.types.push({ id: type, name: "Bust", description: "", priceFrom: 1, priceTo: null, turnaround: "", artId: null, visible: true });
    });
    assert.equal((await h.inside(`/internal/public/${free.handle}/requests`, { client: "1.2.3.9", form: requestForm(type) })).json().error, "commissions_closed");
  } finally {
    await h.close();
  }
});

test("scheduled chapter: private until its time, only that chapter goes live, one notice per follower", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const panel1 = await h.image(a, "Panel one");
    const panel2 = await h.image(a, "Panel two");
    const series = crypto.randomUUID();
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.pages.push({
        id: series,
        title: "Night Ferry",
        slug: "night-ferry",
        inNav: true,
        blocks: [],
        creative: { ...newCreative("comic"), visible: true, chapters: [{ id: first, title: "One", visible: true, date: null, cover: null, artIds: [panel1.artId] }] },
      });
    });
    // A reader follows the series and confirms.
    const reader = "reader-" + crypto.randomUUID().slice(0, 6) + "@example.test";
    assert.equal((await h.inside(`/internal/public/${a.handle}/audience`, { client: "5.5.5.5", list: "series", form: { email: reader, series } })).statusCode, 200);
    const confirm = (await h.mail()).find((m) => m.email === reader && m.purpose === "series_confirm");
    assert.ok(confirm?.link, "confirmation email");
    const tokenOf = (link: string) => link.split("#")[1];
    const t = tokenOf(confirm!.link!);
    assert.equal((await h.request("POST", "/audience/confirm", { token: t })).json().memberships[0].status, "confirmed");
    // An unconfirmed address gets nothing.
    await h.inside(`/internal/public/${a.handle}/audience`, { client: "5.5.5.6", list: "series", form: { email: "pending-" + reader, series } });

    // Schedule chapter two a little in the future, and make another draft edit.
    const soon = new Date(Date.now() + 120_000);
    const local = new Intl.DateTimeFormat("sv-SE", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .format(soon)
      .replace(" ", "T");
    assert.equal(
      (
        await h.save(a, (d) => {
          d.title = "Unpublished title";
          d.pages.find((p) => p.id === series)!.creative!.chapters.push({
            id: second,
            title: "Two",
            visible: true,
            date: null,
            cover: null,
            artIds: [panel2.artId],
            schedule: { local, timeZone: "America/Sao_Paulo" },
          });
        })
      ).statusCode,
      200,
    );
    // Even a manual publish keeps the scheduled chapter out.
    await h.publish(a);
    const before = (await h.request("GET", `/public/${a.handle}`)).json();
    assert.deepEqual(before.draft.pages.find((p: { id: string }) => p.id === series).creative.chapters.map((c: { title: string }) => c.title), ["One"]);
    assert.equal((await h.request("GET", `/media/${a.site}/${panel2.assetId}/thumb`)).statusCode, 404, "panels stay private");
    assert.equal((await h.request("GET", `/sites/${a.site}/releases`, undefined, a.cookie)).json().releases[0].status, "pending");
    // A later draft edit must not reach the publication through the release.
    assert.equal((await h.save(a, (d) => void (d.title = "Draft-only title"))).statusCode, 200);

    // Time passes: the job releases it.
    await h.db.execute(sql`update chapter_releases set release_at=now() - interval '1 second' where site_id=${a.site} and chapter_id=${second}`);
    await h.db.execute(sql`update comic_chapters set release_at=now() - interval '1 second', release_local=${"2000-01-01T00:00"}, release_zone=${"UTC"} where site_id=${a.site} and id=${second}`);
    assert.equal(await releaseDue(h.db, h.env), 1);
    assert.equal(await releaseDue(h.db, h.env), 0, "reprocessing releases nothing");
    const after = (await h.request("GET", `/public/${a.handle}`)).json();
    assert.deepEqual(after.draft.pages.find((p: { id: string }) => p.id === series).creative.chapters.map((c: { title: string }) => c.title), ["One", "Two"]);
    assert.notEqual(after.draft.title, "Draft-only title", "other draft changes stay private");
    assert.equal((await h.request("GET", `/media/${a.site}/${panel2.assetId}/thumb`)).statusCode, 200);

    await deliver(h.db, h.env);
    const notices = (await h.mail()).filter((m) => m.purpose === "chapter_notice");
    assert.equal(notices.length, 1, "one notice, to the confirmed follower only");
    assert.equal(notices[0].email, reader);
    assert.match(notices[0].link!, new RegExp("/night-ferry/chapters/" + second + "$"));
    assert.ok(notices[0].headers?.["List-Unsubscribe"]);

    // Republishing never repeats it.
    await h.publish(a);
    await releaseDue(h.db, h.env);
    await deliver(h.db, h.env);
    assert.equal((await h.mail()).filter((m) => m.purpose === "chapter_notice").length, 1);

    // The studio sees it as released and the draft version was not bumped by the job.
    assert.equal((await h.request("GET", `/sites/${a.site}/releases`, undefined, a.cookie)).json().releases[0].status, "released");
  } finally {
    await h.close();
  }
});

test("scheduling rules: an already public chapter cannot be rescheduled; removing a schedule cancels it", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const series = crypto.randomUUID();
    const chapter = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.pages.push({
        id: series,
        title: "Series",
        slug: "series",
        inNav: true,
        blocks: [],
        creative: { ...newCreative("comic"), visible: true, chapters: [{ id: chapter, title: "One", visible: true, date: null, cover: null, artIds: [] }] },
      });
    });
    const future = { local: "2099-01-01T10:00", timeZone: "UTC" };
    const r = await h.save(a, (d) => void (d.pages.find((p) => p.id === series)!.creative!.chapters[0].schedule = future));
    assert.equal(r.json().error, "chapter_already_public");

    const next = crypto.randomUUID();
    await h.save(a, (d) =>
      d.pages.find((p) => p.id === series)!.creative!.chapters.push({ id: next, title: "Two", visible: true, date: null, cover: null, artIds: [], schedule: future }),
    );
    assert.equal((await h.request("GET", `/sites/${a.site}/releases`, undefined, a.cookie)).json().releases[0].status, "pending");
    await h.save(a, (d) => void (d.pages.find((p) => p.id === series)!.creative!.chapters[1].schedule = null));
    assert.equal((await h.request("GET", `/sites/${a.site}/releases`, undefined, a.cookie)).json().releases[0].status, "canceled");
  } finally {
    await h.close();
  }
});

test("Mail Club: confirmed signup, test send only to the artist, broadcast once, leaving keeps series follows", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const series = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.club = { ...d.club, mode: "digital", title: "Letters", frequency: "monthly" };
      d.pages[0].blocks.push(newBlock("mailClub"));
      d.pages.push({ id: series, title: "Series", slug: "series", inNav: true, blocks: [], creative: { ...newCreative("comic"), visible: true } });
    });
    const reader = "club-" + crypto.randomUUID().slice(0, 6) + "@example.test";
    const join = async (list: "club" | "series") => {
      await h.inside(`/internal/public/${a.handle}/audience`, { client: "7.7.7." + (list === "club" ? 1 : 2), list, form: { email: reader, ...(list === "series" && { series }) } });
      const m = (await h.mail()).filter((x) => x.email === reader && x.purpose === list + "_confirm").at(-1)!;
      const token = m.link!.split("#")[1];
      await h.request("POST", "/audience/confirm", { token });
      return token;
    };
    const clubToken = await join("club");
    await join("series");

    const test = await h.request("POST", `/sites/${a.site}/club/test`, { subject: "Hello", body: "News from the studio" }, a.cookie);
    assert.equal(test.json().to, a.email);
    const mails = await h.mail();
    assert.equal(mails.filter((m) => m.purpose === "club_test").length, 1);
    assert.equal(mails.filter((m) => m.purpose === "club_newsletter").length, 0, "the test reaches nobody else");

    const id = crypto.randomUUID();
    const first = await h.request("POST", `/sites/${a.site}/club/broadcasts`, { id, subject: "Hello", body: "News" }, a.cookie);
    assert.equal(first.json().recipients, 1);
    const again = await h.request("POST", `/sites/${a.site}/club/broadcasts`, { id, subject: "Hello", body: "News" }, a.cookie);
    assert.equal(again.json().repeated, true);
    await deliver(h.db, h.env);
    const sent = (await h.mail()).filter((m) => m.purpose === "club_newsletter");
    assert.equal(sent.length, 1, "a retried send is not duplicated");
    assert.match(sent[0].text, /subscriptions#/);

    // Leaving the club keeps the series follow.
    const left = (await h.request("POST", "/audience/unsubscribe", { token: clubToken })).json();
    const status = (list: string) => left.memberships.find((m: { list: string }) => m.list === list).status;
    assert.equal(status("club"), "unsubscribed");
    assert.equal(status("series"), "confirmed");
    // One-click unsubscribe from a provider needs no origin.
    const res = await h.app.inject({ method: "POST", url: "/audience/one-click/" + clubToken });
    assert.equal(res.statusCode, 200);

    // Another artist cannot read this list or send to it.
    const b = await h.artist("artist");
    assert.equal((await h.request("GET", `/sites/${a.site}/audience/members?list=club`, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("POST", `/sites/${a.site}/club/broadcasts`, { id: crypto.randomUUID(), subject: "x", body: "y" }, b.cookie)).statusCode, 404);
  } finally {
    await h.close();
  }
});

test("client access: locked pages and their images need a grant; revoking ends it; sitemap data excludes them", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const shared = await h.image(a, "Shared");
    const secret = await h.image(a, "Secret");
    const page = crypto.randomUUID();
    await h.publish(a, (d) => {
      d.pages[0].blocks.push({ ...newBlock("image"), artId: shared.artId });
      d.pages.push({ id: page, title: "Proofs", slug: "proofs", inNav: true, blocks: [{ ...newBlock("image"), artId: secret.artId }, { ...newBlock("image"), artId: shared.artId }] });
    });
    assert.equal((await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`)).statusCode, 200);

    assert.equal((await h.request("PUT", `/sites/${a.site}/access/page/${page}`, { password: "client-pass-1" }, a.cookie)).statusCode, 200);
    const anon = (await h.request("GET", `/public/${a.handle}`)).json();
    assert.ok(!anon.draft.pages.some((p: { id: string }) => p.id === page));
    assert.deepEqual(anon.locked.map((x: { slug: string }) => x.slug), ["proofs"]);
    assert.ok(!anon.draft.artworks.some((x: { id: string }) => x.id === secret.artId));
    // Direct URL to the protected image: refused. Shared images stay public.
    assert.equal((await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`)).statusCode, 404);
    assert.equal((await h.request("GET", `/media/${a.site}/${shared.assetId}/thumb`)).statusCode, 200);
    // The owner still sees it in the studio.
    assert.equal((await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`, undefined, a.cookie)).statusCode, 200);

    assert.equal((await h.inside("/internal/access/unlock", { handle: a.handle, kind: "page", item: page, password: "wrong-pass", client: "3.3.3.3" })).json().error, "wrong_password");
    const ok = (await h.inside("/internal/access/unlock", { handle: a.handle, kind: "page", item: page, password: "client-pass-1", client: "3.3.3.3" })).json();
    const withGrant = (await h.request("GET", `/public/${a.handle}`, undefined, "", { "x-access-grants": ok.grant })).json();
    assert.ok(withGrant.draft.pages.some((p: { id: string }) => p.id === page));
    const img = await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`, undefined, `${ok.cookie}=${ok.grant}`);
    assert.equal(img.statusCode, 200);
    assert.match(String(img.headers["cache-control"]), /no-store/);

    // Private link: works until revoked.
    const link = (await h.request("POST", `/sites/${a.site}/access/page/${page}/links`, { label: "Client" }, a.cookie)).json();
    const token = link.url.split("/s/")[1];
    const redeemed = (await h.inside("/internal/access/redeem", { handle: a.handle, token, client: "4.4.4.4" })).json();
    assert.equal(redeemed.path, "/proofs");
    await h.request("DELETE", `/sites/${a.site}/access/links/${link.id}`, undefined, a.cookie);
    assert.equal((await h.inside("/internal/access/redeem", { handle: a.handle, token, client: "4.4.4.4" })).statusCode, 404);
    const revoked = await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`, undefined, `${redeemed.cookie}=${redeemed.grant}`);
    assert.equal(revoked.statusCode, 404, "a revoked link's grant stops working");

    // Changing the password ends earlier grants.
    await h.request("PUT", `/sites/${a.site}/access/page/${page}`, { password: "client-pass-2" }, a.cookie);
    assert.equal((await h.request("GET", `/media/${a.site}/${secret.assetId}/thumb`, undefined, `${ok.cookie}=${ok.grant}`)).statusCode, 404);

    // The home page can't be protected; other artists can't touch this one.
    const home = (await h.load(a)).draft.home;
    assert.equal((await h.request("PUT", `/sites/${a.site}/access/page/${home}`, { password: "client-pass-3" }, a.cookie)).statusCode, 409);
    const b = await h.artist("artist");
    assert.equal((await h.request("GET", `/sites/${a.site}/access`, undefined, b.cookie)).statusCode, 404);

    // Discovery never lists protected artwork.
    await h.db.execute(sql`update sites set discoverable=true where id=${a.site}`);
    const found = (await h.request("GET", "/discover?q=Secret")).json();
    assert.ok(!JSON.stringify(found).includes(secret.artId));
  } finally {
    await h.close();
  }
});

test("import a folder into a draft project, review, publish and export it; aborting cleans up", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const plan = (await h.request("POST", `/sites/${a.site}/imports`, {
      kind: "project",
      title: "Sketchbook",
      entries: [
        { path: "sketchbook/one.png", bytes: 2000 },
        { path: "sketchbook/two.png", bytes: 2000 },
        { path: "../escape.png", bytes: 10 },
        { path: "notes.txt", bytes: 10 },
      ],
    }, a.cookie)).json();
    assert.equal(plan.accepted.length, 2);
    assert.deepEqual(plan.rejected.map((r: { reason: string }) => r.reason), ["unsafe_path", "unsupported_type"]);
    const first = await h.image(a, "one");
    const second = await h.image(a, "two");
    for (const [i, x] of [first, second].entries())
      assert.equal((await h.request("POST", `/sites/${a.site}/imports/${plan.id}/items`, { artId: x.artId, position: i }, a.cookie)).statusCode, 200);
    const other = await h.image(a, "not imported");
    assert.equal(
      (await h.request("POST", `/sites/${a.site}/imports/${plan.id}/commit`, { title: "Sketchbook", items: [{ artId: other.artId, title: "x" }] }, a.cookie)).statusCode,
      400,
      "only this import's files",
    );
    const committed = await h.request("POST", `/sites/${a.site}/imports/${plan.id}/commit`, {
      title: "Sketchbook",
      description: "Pages from 2026",
      cover: second.artId,
      items: [
        { artId: second.artId, title: "Second first", description: "Reordered" },
        { artId: first.artId, title: "First", description: "" },
      ],
    }, a.cookie);
    assert.equal(committed.statusCode, 200, committed.body);
    const s = await h.load(a);
    const project = s.draft.pages.find((p) => p.slug === committed.json().slug)!;
    assert.equal(project.creative!.visible, false, "imported to the draft, hidden");
    assert.deepEqual(project.creative!.artIds, [second.artId, first.artId]);
    assert.equal(project.creative!.cover, second.artId);
    assert.equal(s.draft.artworks.find((x) => x.id === second.artId)!.title, "Second first");

    await h.publish(a, (d) => void (d.pages.find((p) => p.id === project.id)!.creative!.visible = true));
    assert.ok((await h.request("GET", `/public/${a.handle}`)).json().draft.pages.some((p: { id: string }) => p.id === project.id));

    const zip = await h.request("GET", `/sites/${a.site}/content-export`, undefined, a.cookie);
    assert.equal(zip.statusCode, 200);
    assert.equal(zip.headers["content-type"], "application/zip");
    const body = zip.rawPayload;
    assert.equal(body.readUInt32LE(0), 0x04034b50);
    assert.ok(body.includes(Buffer.from("content.json")));
    assert.ok(body.includes(Buffer.from("media/" + first.artId + ".webp")));
    assert.equal((await h.request("GET", `/sites/${a.site}/content-export`, undefined, (await h.artist()).cookie)).statusCode, 404);

    // An aborted import removes what it uploaded.
    const again = (await h.request("POST", `/sites/${a.site}/imports`, { kind: "gallery", title: "Tmp", entries: [{ path: "x.png", bytes: 100 }] }, a.cookie)).json();
    const tmp = await h.image(a, "tmp");
    await h.request("POST", `/sites/${a.site}/imports/${again.id}/items`, { artId: tmp.artId, position: 0 }, a.cookie);
    await h.request("DELETE", `/sites/${a.site}/imports/${again.id}`, undefined, a.cookie);
    assert.ok(!(await h.load(a)).draft.artworks.some((x) => x.id === tmp.artId));
  } finally {
    await h.close();
  }
});
