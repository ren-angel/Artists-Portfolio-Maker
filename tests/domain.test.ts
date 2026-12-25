import test from "node:test";
import assert from "node:assert/strict";
import {
  emptyEventFields,
  eventMoves,
  eventStatuses,
  eventTransitions,
  initialDraft,
  localDate,
  newCreative,
  plannerEventCreate,
  plannerEventPatch,
  plans,
  validTimeZone,
  type Draft,
  type EventStatus,
} from "@doodallery/shared";
import { Fault } from "../apps/api/src/platform/errors.ts";
import { classify } from "../apps/api/src/platform/http.ts";
import {
  assertArtworkAssets,
  assertCanPublish,
  assertPageQuota,
  changedPages,
  trimToChapter,
} from "../apps/api/src/modules/portfolio/domain/rules.ts";
import { assertCanReserve, assertFitsAfterProcessing, objectKey } from "../apps/api/src/modules/media/domain/quota.ts";
import { evaluateDns, normalizeHost } from "../apps/api/src/modules/domains/domain/hostname.ts";
import { countedPath, isAutomated, referrerCategory, reportWindow } from "../apps/api/src/modules/analytics/domain/traffic.ts";
import { sessionCookie } from "../apps/api/src/modules/identity/domain/credentials.ts";
import {
  assertActiveQuota,
  assertEventDates,
  assertEventHours,
  assertTransition,
  becomesActive,
  isActive,
  isPast,
  shouldAutoAttend,
  statusEffects,
} from "../apps/api/src/modules/planner/domain/status.ts";

/* Pure domain rules extracted from route handlers. No database. */

const fails = (fn: () => unknown, code: string) =>
  assert.throws(fn, (e: unknown) => e instanceof Fault && e.code === code);

test("page quota excludes the home page and never blocks an over-limit site from shrinking", () => {
  assertPageQuota(6, 1, 5); // home + 5 additional
  fails(() => assertPageQuota(7, 6, 5), "page_limit");
  assertPageQuota(9, 9, 5); // downgraded site keeps its pages
  assertPageQuota(8, 9, 5); // and may reduce them
  fails(() => assertPageQuota(10, 9, 5), "page_limit");
});

test("publication requires a verified, unrestricted account", () => {
  assertCanPublish({ verified: true, restricted: false });
  fails(() => assertCanPublish({ verified: false, restricted: false }), "verify_email");
  fails(() => assertCanPublish({ verified: true, restricted: true }), "account_restricted");
});

test("artworks must keep the asset recorded by the server", () => {
  const d = initialDraft("Studio", "en");
  const id = crypto.randomUUID(), asset = crypto.randomUUID();
  d.artworks.push({ id, assetId: asset, title: "A", description: "", alt: "", featured: false, width: 10, height: 10, details: {} } as Draft["artworks"][number]);
  assertArtworkAssets(d, new Map([[id, asset]]));
  fails(() => assertArtworkAssets(d, new Map([[id, crypto.randomUUID()]])), "invalid_asset");
  fails(() => assertArtworkAssets(d, new Map()), "invalid_asset");
});

test("page history records only changed existing pages", () => {
  const before = initialDraft("Studio", "en");
  const after = structuredClone(before);
  assert.equal(changedPages(before, after).length, 0);
  after.pages[0].title = "Renamed";
  assert.deepEqual(changedPages(before, after).map((p) => p.title), [before.pages[0].title]);
});

test("public chapter views keep panels only for the requested chapter", () => {
  const d = initialDraft("Studio", "en");
  const art = [crypto.randomUUID(), crypto.randomUUID()];
  const creative = newCreative("comic");
  const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
  creative.chapters = [
    { id: a, title: "One", visible: true, date: null, cover: null, artIds: [art[0]] },
    { id: b, title: "Two", visible: true, date: null, cover: null, artIds: [art[1]] },
  ];
  d.pages.push({ id: crypto.randomUUID(), slug: "night", title: "Night", inNav: true, blocks: [], creative });
  const view = trimToChapter(structuredClone(d), "night", b);
  const chapters = view.pages.at(-1)!.creative!.chapters;
  assert.deepEqual(chapters[0].artIds, []);
  assert.equal(chapters[0].cover, art[0]);
  assert.deepEqual(chapters[1].artIds, [art[1]]);
  const index = trimToChapter(structuredClone(d), undefined, "index");
  assert.ok(index.pages.at(-1)!.creative!.chapters.every((c) => !c.artIds.length && c.cover));
});

test("upload reservations respect size, restriction, artwork and storage limits", () => {
  const limits = { artworks: 2, storage: 1000, upload: 500 };
  assertCanReserve({ bytes: 400, replacement: false, restricted: false }, { art: 1, bytes: 500 }, limits);
  fails(() => assertCanReserve({ bytes: 501, replacement: false, restricted: false }, { art: 0, bytes: 0 }, limits), "upload_size");
  fails(() => assertCanReserve({ bytes: 10, replacement: false, restricted: true }, { art: 0, bytes: 0 }, limits), "account_restricted");
  fails(() => assertCanReserve({ bytes: 10, replacement: false, restricted: false }, { art: 2, bytes: 0 }, limits), "art_limit");
  assertCanReserve({ bytes: 10, replacement: true, restricted: false }, { art: 2, bytes: 0 }, limits);
  fails(() => assertCanReserve({ bytes: 400, replacement: true, restricted: false }, { art: 0, bytes: 700 }, limits), "storage_limit");
  assertFitsAfterProcessing({ art: 1, bytes: 900 }, 400, 450, 1000);
  fails(() => assertFitsAfterProcessing({ art: 1, bytes: 900 }, 400, 600, 1000), "storage_limit");
  assert.equal(objectKey("s", "a", "thumb"), "s/a/thumb.webp");
  assert.equal(objectKey("s", "u", "staging"), "s/u/staging");
});

test("domain DNS evaluation needs the TXT proof and a matching CNAME or A record", () => {
  const claim = { token: "abc" };
  const target = { cname: "sites.example.com.", ip: "203.0.113.7" };
  const proof = ["doodallery-verify=abc"];
  assert.deepEqual(evaluateDns({ txt: [], cname: ["sites.example.com"], a: [] }, claim, target), { owned: false, dnsOk: true, error: "txt_missing" });
  assert.deepEqual(evaluateDns({ txt: proof, cname: ["other.example.net"], a: [] }, claim, target), { owned: true, dnsOk: false, error: "dns_not_pointing" });
  assert.equal(evaluateDns({ txt: proof, cname: ["SITES.example.com."], a: [] }, claim, target).dnsOk, true);
  assert.equal(evaluateDns({ txt: proof, cname: [], a: ["203.0.113.7"] }, claim, target).error, "tls_pending");
  assert.equal(evaluateDns({ txt: proof, cname: [], a: ["203.0.113.7"] }, claim, {}).dnsOk, false);
  const platform = { PLATFORM_DOMAIN: "doodallery.app", APP_ORIGIN: "https://app.doodallery.app" };
  assert.equal(normalizeHost("https://Art.Example.org/path", platform), "art.example.org");
  for (const bad of ["doodallery.app", "x.doodallery.app", "10.0.0.1", "printer.local", "localhost", "a..b.com"])
    fails(() => normalizeHost(bad, platform), "invalid_domain");
});

test("analytics ignores automated traffic and stores only coarse facts", () => {
  assert.equal(isAutomated(""), true);
  assert.equal(isAutomated("Mozilla/5.0 (compatible; Googlebot/2.1)"), true);
  assert.equal(isAutomated("Mozilla/5.0 (X11; Linux x86_64) Firefox/140.0"), false);
  assert.equal(countedPath("/works/abc/?utm=1#x"), "/works/abc");
  assert.equal(countedPath("///"), "/");
  assert.equal(referrerCategory("www.instagram.com", ["doodallery.app"]), "social");
  assert.equal(referrerCategory("luna.doodallery.app", ["doodallery.app"]), "internal");
  assert.deepEqual(reportWindow(false, 365), { max: 30, days: 30 });
  assert.deepEqual(reportWindow(true, 90), { max: 365, days: 90 });
});

test("session cookies are host-only and secure in production", () => {
  const prod = sessionCookie(true), dev = sessionCookie(false);
  assert.equal(prod.name, "__Host-session");
  assert.deepEqual(prod.options, { httpOnly: true, secure: true, sameSite: "lax", path: "/" });
  assert.equal(dev.options.secure, false);
  assert.equal(prod.maxAge, 14 * 86400);
});

test("errors map to stable public codes without internals", () => {
  assert.deepEqual(classify(new Fault(409, "conflict")), { status: 409, code: "conflict" });
  assert.deepEqual(classify(Object.assign(new Error("dup key value"), { code: "23505" })), { status: 409, code: "already_exists" });
  assert.deepEqual(classify(new Error("connection refused at 10.0.0.5")), { status: 500, code: "request_failed" });
  assert.deepEqual(classify(Object.assign(new Error("x"), { statusCode: 429 })), { status: 429, code: "rate_limit" });
});

/* Planner (business tools, phase 1). */

const undated = { startsOn: null, endsOn: null };

test("event status graph follows the application path and allows cancel from anything but attended", () => {
  const free = { boothPrice: null };
  assert.deepEqual(eventMoves("interest", free), ["open_call", "applied", "skipped", "canceled"]);
  // "Awaiting result" is optional: applied can go straight to the answer.
  assert.deepEqual(eventMoves("applied", free), ["awaiting_result", "approved", "rejected", "canceled"]);
  fails(() => assertTransition("awaiting_result", "skipped", free), "invalid_transition");
  assert.deepEqual(eventMoves("awaiting_result", free), ["approved", "rejected", "canceled"]);
  assert.deepEqual(eventMoves("paid", free), ["confirmed", "canceled"]);
  assert.deepEqual(eventMoves("confirmed", free), ["attended", "canceled"]);
  assert.deepEqual(eventMoves("attended", free), []);
  for (const s of eventStatuses)
    if (!["attended", "canceled", "skipped"].includes(s)) assert.ok(eventMoves(s, free).includes("canceled"), s + " → canceled");
  // Every target is a known status and no status lists itself.
  for (const [from, targets] of Object.entries(eventTransitions))
    for (const to of targets) assert.ok(eventStatuses.includes(to) && to !== from);
  // A canceled event can be reopened; going backwards otherwise is not offered.
  assert.deepEqual(eventMoves("canceled", free), ["interest"]);
  assert.deepEqual(eventMoves("skipped", free), ["interest"]);
  fails(() => assertTransition("applied", "interest", free), "invalid_transition");
  fails(() => assertTransition("approved", "approved", free), "invalid_transition");
  fails(() => assertTransition("attended", "canceled", free), "invalid_transition");
  fails(() => assertTransition("open_call", "approved", free), "invalid_transition");
});

test("approved → confirmed skips payment only when there is no booth fee", () => {
  assertTransition("approved", "confirmed", { boothPrice: null });
  assertTransition("approved", "confirmed", { boothPrice: 0 });
  fails(() => assertTransition("approved", "confirmed", { boothPrice: 15000 }), "invalid_transition");
  assert.deepEqual(eventMoves("approved", { boothPrice: 15000 }), ["paid", "canceled"]);
  assertTransition("interest", "applied", { boothPrice: 15000 });
});

test("status changes fill in payment facts without overwriting the artist's entries", () => {
  const e = { paymentStatus: "none" as const, paidAmount: null, paidOn: null, boothPrice: 12000 };
  assert.deepEqual(statusEffects("paid", e, "2026-03-02"), { paymentStatus: "paid", paidOn: "2026-03-02", paidAmount: 12000 });
  assert.deepEqual(statusEffects("paid", { ...e, paidAmount: 10000, paidOn: "2026-02-20" }, "2026-03-02"), {
    paymentStatus: "paid",
    paidOn: "2026-02-20",
    paidAmount: 10000,
  });
  assert.deepEqual(statusEffects("approved", e, "2026-03-02"), { paymentStatus: "pending" });
  assert.deepEqual(statusEffects("approved", { ...e, boothPrice: 0 }, "2026-03-02"), {});
  assert.deepEqual(statusEffects("applied", e, "2026-03-02"), {});
});

test("an event is past after its last day in the site's time zone", () => {
  assert.equal(isPast({ startsOn: "2026-05-01", endsOn: "2026-05-03" }, "2026-05-03"), false);
  assert.equal(isPast({ startsOn: "2026-05-01", endsOn: "2026-05-03" }, "2026-05-04"), true);
  assert.equal(isPast({ startsOn: "2026-05-01", endsOn: null }, "2026-05-02"), true);
  assert.equal(isPast(undated, "2099-01-01"), false);
  // 02:30 UTC on 4 May is still 3 May in São Paulo (UTC−3) but 4 May in Lisbon.
  const now = new Date("2026-05-04T02:30:00Z");
  assert.equal(localDate(now, "America/Sao_Paulo"), "2026-05-03");
  assert.equal(localDate(now, "Europe/Lisbon"), "2026-05-04");
  const fair = { startsOn: "2026-05-01", endsOn: "2026-05-03" };
  assert.equal(isPast(fair, localDate(now, "America/Sao_Paulo")), false);
  assert.equal(isPast(fair, localDate(now, "Europe/Lisbon")), true);
  assert.ok(validTimeZone("America/Sao_Paulo"));
  assert.ok(!validTimeZone("Mars/Olympus") && !validTimeZone(""));
});

test("only open, upcoming events use the active-event quota", () => {
  const today = "2026-06-10";
  const upcoming = { status: "applied" as EventStatus, startsOn: "2026-07-01", endsOn: "2026-07-02" };
  assert.ok(isActive(upcoming, today));
  assert.ok(isActive({ ...upcoming, ...undated }, today));
  for (const status of ["canceled", "skipped", "rejected", "attended"] as const) assert.ok(!isActive({ ...upcoming, status }, today));
  assert.ok(!isActive({ ...upcoming, startsOn: "2026-06-01", endsOn: "2026-06-09" }, today));
  // Reopening or moving dates forward needs room; editing an active one does not.
  assert.ok(becomesActive({ ...upcoming, status: "canceled" }, { ...upcoming, status: "interest" }, today));
  assert.ok(becomesActive({ ...upcoming, startsOn: "2026-01-01", endsOn: null }, upcoming, today));
  assert.ok(!becomesActive(upcoming, { ...upcoming, endsOn: "2026-07-05" }, today));
  assertActiveQuota(14, 15);
  fails(() => assertActiveQuota(15, 15), "event_limit");
  fails(() => assertActiveQuota(40, 15), "event_limit"); // downgraded: no new ones
  assertActiveQuota(1_000_000, null);
  assert.equal(plans.free.quotas.activeEvents, 15);
  assert.equal(plans.artist.quotas.activeEvents, 150);
  assert.equal(plans.studio.quotas.activeEvents, null);
});

test("event dates and the application window must be in order", () => {
  const ok = { ...undated, applicationOpens: null, applicationCloses: null };
  assertEventDates(ok);
  assertEventDates({ ...ok, startsOn: "2026-05-01", endsOn: "2026-05-01" });
  fails(() => assertEventDates({ ...ok, startsOn: "2026-05-02", endsOn: "2026-05-01" }), "invalid_dates");
  fails(() => assertEventDates({ ...ok, endsOn: "2026-05-01" }), "invalid_dates");
  fails(() => assertEventDates({ ...ok, applicationOpens: "2026-03-10", applicationCloses: "2026-03-01" }), "invalid_dates");
});

test("the daily job only attends confirmed events that are over", () => {
  const fair = { startsOn: "2026-05-01", endsOn: "2026-05-03" };
  assert.ok(shouldAutoAttend({ ...fair, status: "confirmed" }, "2026-05-04"));
  assert.ok(!shouldAutoAttend({ ...fair, status: "confirmed" }, "2026-05-03"));
  assert.ok(!shouldAutoAttend({ ...fair, status: "paid" }, "2026-05-10"));
  assert.ok(!shouldAutoAttend({ ...undated, status: "confirmed" }, "2026-05-10"));
});

test("event input keeps money in integer cents, safe links and unique tags", () => {
  const e = plannerEventCreate.parse({ name: "  Feira  ", boothPrice: 15000, tags: ["Zine", "zine", "Print"] });
  assert.equal(e.name, "Feira");
  assert.equal(e.status, "interest");
  assert.deepEqual(e.tags, ["zine", "Print"]);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", boothPrice: 150.5 }).success);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", boothPrice: -1 }).success);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", rulesUrl: "javascript:alert(1)" }).success);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", startsOn: "03/05/2026" }).success);
  assert.ok(!plannerEventPatch.safeParse({ city: "Recife" }).success, "patch needs a version");
  assert.deepEqual(Object.keys(plannerEventPatch.parse({ version: 2, city: "Recife" })), ["city", "version"]);
  assert.equal(emptyEventFields.visibility, "private");
});

test("event hours are optional, need a date and stay in order on one-day events", () => {
  const day = { startsOn: "2026-06-14", endsOn: null };
  assertEventHours({ ...day, startTime: null, endTime: null });
  assertEventHours({ ...day, startTime: "10:00", endTime: "18:00" });
  assertEventHours({ ...day, startTime: "10:00", endTime: null });
  fails(() => assertEventHours({ ...day, startTime: "18:00", endTime: "10:00" }), "invalid_times");
  fails(() => assertEventHours({ ...day, startTime: "10:00", endTime: "10:00" }), "invalid_times");
  fails(() => assertEventHours({ ...day, startTime: null, endTime: "18:00" }), "invalid_times");
  fails(() => assertEventHours({ startsOn: null, endsOn: null, startTime: "10:00", endTime: null }), "invalid_times");
  // A night event spanning two days may close earlier on the clock.
  assertEventHours({ startsOn: "2026-06-14", endsOn: "2026-06-15", startTime: "20:00", endTime: "02:00" });
  assert.ok(!plannerEventCreate.safeParse({ name: "x", startTime: "25:00" }).success);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", startTime: "10:00:00" }).success);
  assert.ok(!plannerEventCreate.safeParse({ name: "x", applicationUrl: "javascript:alert(1)" }).success);
  const e = plannerEventCreate.parse({ name: "x", boothSize: " 1,40x0,6 ", contact: "@feira" });
  assert.equal(e.boothSize, "1,40x0,6");
  assert.ok(!plannerEventCreate.safeParse({ name: "x", boothSize: "x".repeat(61) }).success);
});
