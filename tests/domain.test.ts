import test from "node:test";
import assert from "node:assert/strict";
import {
  calendarFeedCreate,
  defaultReminderRules,
  emptyEventFields,
  ledgerEntryCreate,
  movementCreate,
  movementKinds,
  variantLabel,
  variantOptions,
  eventMoves,
  eventStatuses,
  eventTransitions,
  initialDraft,
  limitedPages,
  productPages,
  localDate,
  newCreative,
  plannerEventCreate,
  plannerEventPatch,
  plans,
  reminderRules,
  reminderText,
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
  creationEffects,
  isActive,
  isPast,
  shouldAutoAttend,
  statusEffects,
} from "../apps/api/src/modules/planner/domain/status.ts";
import { assertReminderRules, dueReminders, reminderDay, reminderKey } from "../apps/api/src/modules/planner/domain/reminders.ts";
import { calendar, escapeText, foldLine, type IcalEvent } from "../apps/api/src/modules/planner/domain/ical.ts";
import {
  assertEditable,
  assertEntryQuota,
  assertPeriod,
  change,
  clampFrom,
  comparePeriod,
  historyStart,
  monthsBetween,
  totalsFrom,
  yearBefore,
} from "../apps/api/src/modules/ledger/domain/aggregates.ts";
import {
  applyMovement,
  assertItemQuota,
  assertKitLine,
  crossedLow,
  deltas,
  recount,
  stockBadge,
} from "../apps/api/src/modules/inventory/domain/movements.ts";

/* Pure domain rules extracted from route handlers. No database. */

const fails = (fn: () => unknown, code: string) =>
  assert.throws(fn, (e: unknown) => e instanceof Fault && e.code === code);

test("page quota excludes the home and product pages and never blocks an over-limit site from shrinking", () => {
  const base = initialDraft("Studio", "en");
  const page = (kind?: "product" | "comic") => ({
    id: crypto.randomUUID(),
    title: "P",
    slug: "p-" + crypto.randomUUID().slice(0, 8),
    inNav: false,
    blocks: [],
    ...(kind && { creative: newCreative(kind) }),
  });
  const withPages = (n: number, products = 0) => ({
    ...base,
    pages: [...base.pages, ...Array.from({ length: n }, () => page()), ...Array.from({ length: products }, () => page("product"))],
  });
  assert.equal(limitedPages(withPages(5, 3)), 5);
  assert.equal(productPages(withPages(5, 3)), 3);
  assertPageQuota(withPages(5), base, 5); // home + 5 additional
  fails(() => assertPageQuota(withPages(6), withPages(5), 5), "page_limit");
  assertPageQuota(withPages(5, 12), withPages(5), 5); // products never use the page limit
  assertPageQuota(withPages(4, 1), withPages(4), 5);
  fails(() => assertPageQuota(withPages(6, 1), withPages(5, 1), 5), "page_limit");
  assertPageQuota(withPages(8), withPages(8), 5); // downgraded site keeps its pages
  assertPageQuota(withPages(7), withPages(8), 5); // and may reduce them
  fails(() => assertPageQuota(withPages(9), withPages(8), 5), "page_limit");
  assertPageQuota({ ...withPages(5), pages: withPages(5).pages.map((p) => (p.id === base.home ? { ...p, creative: newCreative("comic") } : p)) }, base, 5);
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

test("reminders fire at 09:00 local on their day, once, and only while useful", () => {
  const rules = defaultReminderRules(false);
  const open = { ...emptyEventFields, status: "open_call" as const, applicationCloses: "2026-06-10" };
  assert.equal(reminderDay("application_closing", "2026-06-10", 3), "2026-06-07");
  assert.equal(reminderDay("log_sales", "2026-06-10", 1), "2026-06-11");
  assert.deepEqual(dueReminders(open, rules, "2026-06-07T08:59"), []);
  assert.deepEqual(dueReminders(open, rules, "2026-06-07T09:00"), [
    { kind: "application_closing", target: "2026-06-10", offsetDays: 3, channel: "app", days: 3 },
  ]);
  // Still due later (the job may run late) until the date passes.
  assert.equal(dueReminders(open, rules, "2026-06-10T22:00")[0]?.days, 0);
  assert.deepEqual(dueReminders(open, rules, "2026-06-11T09:00"), []);
  // Applying ends the deadline reminder; a pending payment starts its own.
  assert.deepEqual(dueReminders({ ...open, status: "applied" }, rules, "2026-06-08T10:00"), []);
  const owing = { ...emptyEventFields, status: "approved" as const, paymentStatus: "pending" as const, paymentDue: "2026-06-20" };
  assert.equal(dueReminders(owing, rules, "2026-06-18T09:00")[0]?.kind, "payment_due");
  assert.deepEqual(dueReminders({ ...owing, paymentStatus: "paid" }, rules, "2026-06-18T09:00"), []);
  // event_soon for going events only; log_sales after the last day, for two days.
  const fair = { ...emptyEventFields, status: "confirmed" as const, startsOn: "2026-07-04", endsOn: "2026-07-05" };
  assert.equal(dueReminders(fair, rules, "2026-07-03T09:00")[0]?.kind, "event_soon");
  assert.deepEqual(dueReminders({ ...fair, status: "applied" }, rules, "2026-07-03T09:00"), []);
  assert.deepEqual(dueReminders({ ...fair, status: "attended" }, rules, "2026-07-06T09:30").map((d) => [d.kind, d.days]), [["log_sales", 1]]);
  assert.deepEqual(dueReminders({ ...fair, status: "attended" }, rules, "2026-07-09T09:30"), []);
  // Disabled rules are skipped.
  assert.deepEqual(dueReminders(open, rules.map((r) => ({ ...r, enabled: false })), "2026-06-08T10:00"), []);
});

test("an event added late gets only the closest reminder, and date changes re-arm it", () => {
  const rules = [7, 3, 1].map((offsetDays) => ({ kind: "application_closing" as const, offsetDays, channel: "app" as const, enabled: true }));
  const open = { ...emptyEventFields, status: "interest" as const, applicationCloses: "2026-06-10" };
  assert.deepEqual(dueReminders(open, rules, "2026-06-08T12:00").map((d) => d.offsetDays), [3]);
  assert.deepEqual(dueReminders(open, rules, "2026-06-09T12:00").map((d) => d.offsetDays), [1]);
  const after = [1, 5].map((offsetDays) => ({ kind: "log_sales" as const, offsetDays, channel: "app" as const, enabled: true }));
  const done = { ...emptyEventFields, status: "attended" as const, startsOn: "2026-06-01" };
  assert.deepEqual(dueReminders(done, after, "2026-06-06T10:00").map((d) => d.offsetDays), [5]);
  assert.notEqual(reminderKey("e", "application_closing", "2026-06-10", 3), reminderKey("e", "application_closing", "2026-06-12", 3));
  assert.equal(reminderKey("e", "payment_due", "2026-06-10", 2), "rem:e:payment_due:2026-06-10:2");
});

test("reminder rules respect the plan and text reads naturally", () => {
  const free = { limit: plans.free.quotas.reminderRules, email: plans.free.features.emailReminders };
  assertReminderRules(defaultReminderRules(false), free);
  fails(() => assertReminderRules(defaultReminderRules(true), free), "plan_required");
  fails(() => assertReminderRules([...defaultReminderRules(false), { kind: "event_soon", offsetDays: 7, channel: "app", enabled: true }], free), "reminder_limit");
  assertReminderRules(defaultReminderRules(true), { limit: plans.artist.quotas.reminderRules, email: plans.artist.features.emailReminders });
  assert.ok(!reminderRules.safeParse([...defaultReminderRules(false), { kind: "payment_due", offsetDays: 2, channel: "email", enabled: true }]).success);
  assert.ok(!reminderRules.safeParse([{ kind: "event_soon", offsetDays: 61, channel: "app", enabled: true }]).success);
  assert.equal(reminderText("application_closing", { name: "NANI", days: 3 }, "pt-BR"), "Inscrições para NANI fecham em 3 dias");
  assert.equal(reminderText("event_soon", { name: "NANI", days: 1 }, "en"), "NANI starts tomorrow");
  assert.equal(reminderText("payment_due", { name: "NANI", days: 0 }, "pt-BR"), "Pagamento de NANI vence hoje");
  assert.equal(plans.studio.quotas.calendarFeeds, 10);
  assert.ok(!plans.free.features.publicCalendar);
});

const icalEvent = (over: Partial<IcalEvent> = {}): IcalEvent => ({
  id: "8f9c2f43-5b8f-4a4e-9a47-1f7a8c2a0b11",
  name: "Feira Plana",
  status: "confirmed",
  organizer: "Coletivo; Tinta, SP",
  city: "São Paulo",
  address: "",
  startsOn: "2026-06-13",
  endsOn: "2026-06-14",
  startTime: null,
  endTime: null,
  applicationCloses: null,
  applicationUrl: "",
  rulesUrl: "",
  contact: "@plana",
  boothSize: "1,40x0,6",
  version: 3,
  updatedAt: "2026-05-01T12:00:00.000Z",
  ...over,
});
const opts = { name: "Feiras", timeZone: "America/Sao_Paulo", lang: "pt-BR" as const, scope: "private" as const };

test("iCal uses whole days with an exclusive end, stable UIDs and escaped text", () => {
  const ics = calendar([icalEvent()], opts);
  assert.ok(ics.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(ics.endsWith("END:VCALENDAR\r\n"));
  assert.ok(!/[^\r]\n/.test(ics), "every line ends in CRLF");
  const unfolded = ics.replace(/\r\n /g, "");
  assert.match(unfolded, /\r\nUID:8f9c2f43-5b8f-4a4e-9a47-1f7a8c2a0b11@doodallery\r\n/);
  assert.match(unfolded, /\r\nDTSTART;VALUE=DATE:20260613\r\nDTEND;VALUE=DATE:20260615\r\n/);
  assert.match(unfolded, /\r\nSEQUENCE:3\r\n/);
  assert.match(unfolded, /\r\nDTSTAMP:20260501T120000Z\r\n/);
  assert.match(unfolded, /DESCRIPTION:Status: Confirmado\\nOrganização: Coletivo\\; Tinta\\, SP\\nMesa: 1\\,40x0\\,6\\nContato: @plana/);
  assert.match(unfolded, /\r\nSTATUS:CONFIRMED\r\n/);
  assert.equal(escapeText("a\\b;c,d\ne"), "a\\\\b\\;c\\,d\\ne");
  // Public feeds leave out status, contact and table.
  const pub = calendar([icalEvent()], { ...opts, scope: "public" }).replace(/\r\n /g, "");
  assert.match(pub, /DESCRIPTION:Organização: Coletivo\\; Tinta\\, SP\r\n/);
  assert.ok(!pub.includes("@plana"));
});

test("iCal hours become UTC instants that repeat daily, and deadlines are their own event", () => {
  const ics = calendar([icalEvent({ startTime: "10:00", endTime: "18:00" })], opts).replace(/\r\n /g, "");
  // São Paulo is UTC-3 all year.
  assert.match(ics, /\r\nDTSTART:20260613T130000Z\r\nDTEND:20260613T210000Z\r\nRRULE:FREQ=DAILY;COUNT=2\r\n/);
  const night = calendar([icalEvent({ startTime: "20:00", endTime: "02:00" })], opts).replace(/\r\n /g, "");
  assert.match(night, /\r\nDTSTART:20260613T230000Z\r\nDTEND:20260614T050000Z\r\n/);
  assert.ok(!night.includes("RRULE"), "one night from the 13th to the 14th");
  const call = calendar([icalEvent({ status: "open_call", applicationCloses: "2026-05-20", applicationUrl: "https://f.example/x" })], opts);
  assert.match(call, /UID:8f9c2f43-5b8f-4a4e-9a47-1f7a8c2a0b11-closes@doodallery/);
  assert.match(call.replace(/\r\n /g, ""), /DTSTART;VALUE=DATE:20260520\r\nDTEND;VALUE=DATE:20260521\r\nSUMMARY:Inscrições fecham: Feira Plana/);
  assert.match(call, /STATUS:TENTATIVE/);
  // Undated events are left out.
  assert.ok(!calendar([icalEvent({ startsOn: null, endsOn: null })], opts).includes("BEGIN:VEVENT"));
});

test("iCal folds long lines at 75 octets without splitting characters", () => {
  const line = "SUMMARY:" + "ação ".repeat(40);
  const folded = foldLine(line);
  for (const part of folded.split("\r\n")) assert.ok(Buffer.byteLength(part) <= 75, part);
  assert.equal(folded.replace(/\r\n /g, ""), line);
  assert.ok(!folded.includes("\uFFFD"));
  assert.equal(foldLine("SHORT:x"), "SHORT:x");
  assert.ok(!calendarFeedCreate.safeParse({ name: "", scope: "private" }).success);
  assert.deepEqual(calendarFeedCreate.parse({ name: "Feiras", scope: "public" }).filter, {});
});

test("creating an event in a later status applies the payment effects of the path", () => {
  const e = { ...emptyEventFields, boothPrice: 18050 };
  assert.deepEqual(creationEffects("approved", e, "2026-06-01", []), { paymentStatus: "pending" });
  assert.deepEqual(creationEffects("paid", e, "2026-06-01", []), { paymentStatus: "paid", paidOn: "2026-06-01", paidAmount: 18050 });
  assert.deepEqual(creationEffects("confirmed", e, "2026-06-01", []).paymentStatus, "paid");
  assert.deepEqual(creationEffects("attended", e, "2026-06-01", []).paymentStatus, "paid");
  // Without a fee, confirmed skipped "paid"; interest and applied owe nothing yet.
  assert.deepEqual(creationEffects("confirmed", { ...e, boothPrice: null }, "2026-06-01", []), {});
  assert.deepEqual(creationEffects("applied", e, "2026-06-01", []), {});
  // What the artist sent wins.
  assert.deepEqual(creationEffects("paid", e, "2026-06-01", ["paymentStatus", "paidOn"]), { paidAmount: 18050 });
});

test("ledger totals: revenue is sales minus refunds, cost is expenses plus fees", () => {
  const t = totalsFrom([
    { kind: "sale", amount: 30000, count: 4, pieces: 6 },
    { kind: "refund", amount: 2500, count: 1, pieces: 1 },
    { kind: "expense", amount: 18050, count: 1, pieces: 0 },
    { kind: "fee", amount: 1450, count: 3, pieces: 0 },
  ]);
  assert.deepEqual(t, {
    revenue: 27500,
    cost: 19500,
    profit: 8000,
    sales: 30000,
    refunds: 2500,
    expenses: 18050,
    fees: 1450,
    saleCount: 4,
    pieces: 5,
    ticket: 6875,
  });
  assert.equal(totalsFrom([]).ticket, null);
  assert.equal(totalsFrom([{ kind: "expense", amount: 500, count: 1, pieces: 0 }]).profit, -500);
});

test("ledger periods: comparison, history by plan and gap-free months", () => {
  assert.deepEqual(comparePeriod("2026-03-01", "2026-03-31", "previous"), { from: "2026-01-29", to: "2026-02-28" });
  assert.deepEqual(comparePeriod("2026-01-01", "2026-12-31", "year"), { from: "2025-01-01", to: "2025-12-31" });
  assert.equal(yearBefore("2028-02-29"), "2027-02-28");
  assert.equal(historyStart("2026-12-25", 12), "2026-01-01");
  assert.equal(historyStart("2026-12-25", null), null);
  assert.equal(clampFrom("2020-01-01", "2026-12-25", 12), "2026-01-01");
  assert.equal(clampFrom("2026-06-01", "2026-12-25", 12), "2026-06-01");
  assert.equal(clampFrom("2020-01-01", "2026-12-25", null), "2020-01-01");
  assert.deepEqual(monthsBetween("2026-11-15", "2027-02-01"), ["2026-11", "2026-12", "2027-01", "2027-02"]);
  assert.equal(change(150, 100), 0.5);
  assert.equal(change(-50, -100), 0.5);
  assert.equal(change(10, 0), null);
  assertPeriod("2026-01-01", "2026-01-01");
  fails(() => assertPeriod("2026-02-01", "2026-01-01"), "invalid_period");
  fails(() => assertPeriod("2000-01-01", "2026-01-01"), "invalid_period");
});

test("ledger rules: store entries are locked, quota counts the last 30 days, amounts are cents", () => {
  assertEditable("manual");
  assertEditable("import");
  fails(() => assertEditable("store"), "entry_locked");
  assertEntryQuota(149, plans.free.quotas.ledgerEntriesPerMonth);
  fails(() => assertEntryQuota(150, plans.free.quotas.ledgerEntriesPerMonth), "entry_limit");
  assert.equal(plans.artist.quotas.historyMonths, null);
  assert.equal(plans.free.features.reports, "basic");
  assert.ok(ledgerEntryCreate.safeParse({ kind: "sale", occurredOn: "2026-06-14", amount: 2500 }).success);
  assert.ok(!ledgerEntryCreate.safeParse({ kind: "sale", occurredOn: "2026-06-14", amount: 25.5 }).success);
  assert.ok(!ledgerEntryCreate.safeParse({ kind: "sale", occurredOn: "2026-06-14", amount: 0 }).success);
  assert.ok(!ledgerEntryCreate.safeParse({ kind: "gift", occurredOn: "2026-06-14", amount: 100 }).success);
});

test("stock movements: one fixed effect per kind, never below zero", () => {
  assert.deepEqual(deltas("receipt", 5), { stock: 5, reserved: 0, away: 0 });
  assert.deepEqual(deltas("to_event", 3), { stock: -3, reserved: 0, away: 3 });
  assert.deepEqual(deltas("from_event", 3), { stock: 3, reserved: 0, away: -3 });
  assert.deepEqual(deltas("store_sale", 1), { stock: -1, reserved: -1, away: 0 });
  assert.deepEqual(deltas("adjustment", -2), { stock: -2, reserved: 0, away: 0 });
  // Every kind is covered (the SQL check in 0020 mirrors this table).
  for (const k of movementKinds) assert.ok(deltas(k, 1));
  const home = { stock: 4, reserved: 1, away: 0 };
  assert.deepEqual(applyMovement(home, "to_event", 3), { stock: 1, reserved: 1, away: 3 });
  fails(() => applyMovement(home, "to_event", 4), "out_of_stock"); // would leave reserved > stock
  fails(() => applyMovement(home, "manual_sale", 5), "out_of_stock");
  fails(() => applyMovement(home, "from_event", 1), "out_of_stock"); // nothing away
  fails(() => applyMovement(home, "receipt", -1), "invalid_quantity");
  fails(() => applyMovement(home, "adjustment", 0), "invalid_quantity");
  assert.deepEqual(applyMovement(home, "adjustment", -3), { stock: 1, reserved: 1, away: 0 });
});

test("stock badges, the low-stock crossing, recounts and kit check-in", () => {
  assert.equal(stockBadge(0, 5), "sold_out");
  assert.equal(stockBadge(5, 5), "low");
  assert.equal(stockBadge(6, 5), "available");
  assert.equal(stockBadge(2, null), "available");
  assert.equal(stockBadge(0, null, false), "untracked");
  assert.ok(crossedLow(6, 5, 5));
  assert.ok(!crossedLow(5, 4, 5)); // already low: no second warning
  assert.ok(!crossedLow(9, 7, 5));
  assert.ok(!crossedLow(9, 0, null));
  assert.equal(recount(10, 7), -3);
  assert.equal(recount(10, 10), null);
  assertKitLine(10, { back: 6, sold: 3, lost: 1 });
  fails(() => assertKitLine(10, { back: 6, sold: 3, lost: 0 }), "kit_mismatch");
  fails(() => assertKitLine(0, { back: 0, sold: 0, lost: 0 }), "nothing_to_return");
  fails(() => assertItemQuota(plans.free.quotas.inventoryItems, plans.free.quotas.inventoryItems), "item_limit");
  assert.equal(plans.artist.quotas.variantsPerItem, 20);
});

test("stock input: variant labels, empty options dropped, recount needs a count", () => {
  assert.equal(variantLabel({ size: "A4", color: "Azul" }), "A4 · Azul");
  assert.equal(variantLabel({}), "");
  assert.deepEqual(variantOptions.parse({ size: " M ", material: "", color: "Preto" }), { size: "M", color: "Preto" });
  const v = "7f1c2a4e-1b2c-4d3e-8f90-123456789abc";
  assert.ok(movementCreate.safeParse({ kind: "adjustment", variantId: v, counted: 0 }).success);
  assert.ok(!movementCreate.safeParse({ kind: "adjustment", variantId: v, quantity: 2 }).success);
  assert.ok(!movementCreate.safeParse({ kind: "receipt", variantId: v, quantity: 0 }).success);
  assert.ok(!movementCreate.safeParse({ kind: "manual_sale", variantId: v, quantity: 1 }).success); // sales come from the ledger
});

test("public numbers: showcase rounding keeps exact figures on the server", async () => {
  const { showcaseRound } = await import("@doodallery/shared");
  // Below 100 the count is exact; above, two significant digits, rounded down.
  assert.deepEqual(showcaseRound(32), { value: 32, approx: false });
  assert.deepEqual(showcaseRound(99), { value: 99, approx: false });
  assert.deepEqual(showcaseRound(100), { value: 100, approx: false });
  assert.deepEqual(showcaseRound(156), { value: 150, approx: true });
  assert.deepEqual(showcaseRound(1234), { value: 1200, approx: true });
  assert.deepEqual(showcaseRound(98765), { value: 98000, approx: true });
  assert.deepEqual(showcaseRound(-3), { value: 0, approx: false });
  // Money: centavos in, whole units rounded, centavos out.
  assert.deepEqual(showcaseRound(1234567, true), { value: 1200000, approx: true });
  assert.deepEqual(showcaseRound(4530, true), { value: 4500, approx: true });
  assert.deepEqual(showcaseRound(9000, true), { value: 9000, approx: false });
});

test("public numbers: the plan decides how many, money, styles and labels", async () => {
  const { allowedMetrics, blockSchema, entitle, newBlock } = await import("@doodallery/shared");
  const list = [{ key: "revenue" as const }, { key: "fairs" as const, label: "feiras" }, { key: "pieces" as const }, { key: "since" as const }, { key: "cities" as const }];
  // Free: no money, at most three, no labels.
  assert.deepEqual(allowedMetrics(list, "basic"), [{ key: "fairs" }, { key: "pieces" }, { key: "since" }]);
  // Artist: money when picked, labels dropped. Studio keeps labels.
  assert.deepEqual(allowedMetrics(list, "more").map((m) => m.key), ["revenue", "fairs", "pieces", "since", "cities"]);
  assert.equal(allowedMetrics(list, "more")[1].label, undefined);
  assert.equal(allowedMetrics(list, "custom")[1].label, "feiras");
  // A new section starts with three non-money numbers.
  const b = newBlock("businessNumbers");
  assert.deepEqual(b.metrics, [{ key: "fairs" }, { key: "pieces" }, { key: "since" }]);
  // Duplicated metrics are refused by the contract.
  assert.equal(blockSchema.safeParse({ ...b, metrics: [{ key: "fairs" }, { key: "fairs" }] }).success, false);
  assert.equal(blockSchema.safeParse({ ...newBlock("upcomingEvents"), items: 25 }).success, false);
  // entitle() applies on every public read: a downgrade trims, never deletes the draft.
  const d = initialDraft("Shop");
  d.pages[0].blocks.push({ ...b, metrics: list, numberStyle: "large" });
  const free = entitle(d, plans.free.features).pages[0].blocks.at(-1)!;
  assert.deepEqual([free.metrics?.map((m) => m.key), free.numberStyle], [["fairs", "pieces", "since"], undefined]);
  const artist = entitle(d, plans.artist.features).pages[0].blocks.at(-1)!;
  assert.deepEqual([artist.metrics?.length, artist.numberStyle], [5, "large"]);
  assert.equal(d.pages[0].blocks.at(-1)!.metrics?.length, 5);
});

test("public cache: entries expire, the oldest goes first, a site can be dropped", async () => {
  const { TtlCache } = await import("../apps/api/src/platform/public-cache.ts");
  let now = 0;
  const c = new TtlCache<number>(2, 1000, () => now);
  c.set("a", 1);
  c.set("b", 2);
  assert.equal(c.get("a"), 1); // a is now the most recent
  c.set("c", 3);
  assert.deepEqual([c.get("a"), c.get("b"), c.get("c")], [1, undefined, 3]);
  now = 1000;
  assert.equal(c.get("a"), undefined);
  c.set("d", 4);
  c.delete("d");
  assert.equal(c.get("d"), undefined);
});

/* Store (phase 7): money is whole centavos and always adds up; order states
   move only the allowed way. */
test("store money: discounts, shipping, allocation and refunds add up", async () => {
  const { allocate, allocateRefund, discountFor, netLines, shippingFor } = await import("../apps/api/src/modules/commerce/domain/money.ts");
  assert.equal(discountFor(4500, { percentBps: 1000, amountCents: null }), 450);
  assert.equal(discountFor(999, { percentBps: 1250, amountCents: null }), 125, "12.5% of 9.99 rounds half up");
  assert.equal(discountFor(1000, { percentBps: null, amountCents: 5000 }), 1000, "never more than the subtotal");
  assert.equal(discountFor(1000, null), 0);

  const ship = { flat: 1500, byState: { RJ: 2000 }, pickup: false, pickupNote: "" };
  assert.deepEqual(shippingFor(ship, { method: "ship", state: "RJ" }, true), { cents: 2000 });
  assert.deepEqual(shippingFor(ship, { method: "ship", state: "SP" }, true), { cents: 1500 });
  assert.deepEqual(shippingFor(ship, { method: "pickup" }, true), { issue: "shipping_unavailable" });
  assert.deepEqual(shippingFor(ship, { method: "none" }, true), { issue: "shipping_required" });
  assert.deepEqual(shippingFor({ ...ship, flat: null }, { method: "ship", state: "SP" }, true), { issue: "shipping_unavailable" });
  assert.deepEqual(shippingFor(ship, { method: "none" }, false), { cents: 0 }, "digital only ships nothing");

  // Property: parts are whole, never negative and add up exactly.
  let seed = 7;
  const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  for (let k = 0; k < 500; k++) {
    const weights = Array.from({ length: 1 + rand(6) }, () => rand(10_000));
    const total = rand(100_000);
    const parts = allocate(total, weights);
    assert.equal(parts.reduce((a, b) => a + b, 0), total);
    assert.ok(parts.every((p) => Number.isInteger(p) && p >= 0));
    weights.forEach((w, i) => w === 0 && weights.some((x) => x > 0) && assert.equal(parts[i], 0));
  }
  assert.deepEqual(allocate(100, [1, 1, 1]), [34, 33, 33]);
  assert.deepEqual(netLines([3000, 1500], 450), [2700, 1350]);

  assert.deepEqual(allocateRefund(2000, [4050, 1500]), [1459, 541]);
  assert.equal(allocateRefund(6000, [4050, 1500]), null);
  assert.equal(allocateRefund(0, [100]), null);
  for (let k = 0; k < 300; k++) {
    const left = Array.from({ length: 1 + rand(5) }, () => rand(5000));
    const sum = left.reduce((a, b) => a + b, 0);
    if (!sum) continue;
    const amount = 1 + rand(sum);
    const parts = allocateRefund(amount, left)!;
    assert.equal(parts.reduce((a, b) => a + b, 0), amount);
    parts.forEach((p, i) => assert.ok(p >= 0 && p <= left[i]));
  }
});

test("store orders: payment and fulfillment transitions, status and quotas", async () => {
  const { assertCanConfirm, assertCanRefund, assertFulfillment, deliveredOnPayment } = await import("../apps/api/src/modules/commerce/domain/order.ts");
  const { assertStoreProductQuota } = await import("../apps/api/src/modules/portfolio/domain/rules.ts");
  const { orderStatus } = await import("@doodallery/shared");
  const code = (f: () => void) => {
    try {
      f();
      return "ok";
    } catch (e) {
      return (e as Error).message;
    }
  };
  assert.equal(code(() => assertCanConfirm("awaiting")), "ok");
  assert.equal(code(() => assertCanConfirm("expired")), "ok", "a late payment can still be confirmed");
  assert.equal(code(() => assertCanConfirm("paid")), "invalid_transition");
  assert.equal(code(() => assertCanConfirm("canceled")), "invalid_transition");
  assert.equal(code(() => assertCanRefund("paid", 100, 500, 400)), "ok");
  assert.equal(code(() => assertCanRefund("paid", 101, 500, 400)), "refund_too_large");
  assert.equal(code(() => assertCanRefund("awaiting", 1, 500, 0)), "invalid_transition");

  const paid = { payment: "paid" as const, fulfillment: "unfulfilled" as const, method: "ship" as const };
  assert.equal(code(() => assertFulfillment({ ...paid, payment: "awaiting" }, "shipped")), "payment_first");
  assert.equal(code(() => assertFulfillment(paid, "shipped")), "ok");
  assert.equal(code(() => assertFulfillment(paid, "picked_up")), "invalid_transition");
  assert.equal(code(() => assertFulfillment({ ...paid, fulfillment: "shipped" }, "preparing")), "invalid_transition");
  assert.equal(code(() => assertFulfillment({ ...paid, fulfillment: "delivered" }, "canceled")), "invalid_transition");
  assert.equal(code(() => assertFulfillment({ ...paid, payment: "awaiting" }, "canceled")), "ok");
  assert.equal(deliveredOnPayment([{ digital: true }], "none"), true);
  assert.equal(deliveredOnPayment([{ digital: true }, { digital: false }], "pickup"), false);

  assert.equal(orderStatus("awaiting", "unfulfilled"), "awaiting_payment");
  assert.equal(orderStatus("paid", "shipped"), "shipped");
  assert.equal(orderStatus("partially_refunded", "shipped"), "shipped");
  assert.equal(orderStatus("partially_refunded", "unfulfilled"), "partially_refunded");
  assert.equal(orderStatus("paid", "picked_up"), "delivered");
  assert.equal(orderStatus("refunded", "delivered"), "refunded");
  assert.equal(orderStatus("paid", "canceled"), "canceled");

  // Product pages (sold by order or only shown): new ones over the plan quota
  // are refused; a downgrade keeps what is there.
  const base = initialDraft("Shop", "en");
  const product = (n: number) => ({ id: crypto.randomUUID(), title: "P" + n, slug: "p" + n, inNav: false, blocks: [], creative: { ...newCreative("product"), sale: { price: 1, currency: "BRL", checkout: "", available: true, orders: n % 2 === 1 } } });
  const two = { ...base, pages: [...base.pages, product(1), product(2)] };
  assert.equal(code(() => assertStoreProductQuota(two, base, 2)), "ok");
  assert.equal(code(() => assertStoreProductQuota(two, base, 1)), "plan_limit");
  assert.equal(code(() => assertStoreProductQuota(two, two, 1)), "ok", "downgrade tolerance");
  assert.equal(code(() => assertStoreProductQuota({ ...two, pages: [...two.pages, product(3)] }, two, 1)), "plan_limit");
});

test("store texts (phase 8): buyer emails name the seller's role, the withdrawal right and the contact only when there is one", async () => {
  const { buyerPlaced, buyerShipped } = await import("../apps/api/src/modules/commerce/domain/messages.ts");
  const facts = { number: 7, artist: "Moth & Ink", totalCents: 4500, currency: "BRL", hours: 24, instructions: "", pixKey: "", terms: "https://app.test/legal/store-buyer" };
  for (const l of ["en", "pt"] as const) {
    const withContact = buyerPlaced(l, { ...facts, contact: "hello@moth.test" }).text;
    const without = buyerPlaced(l, { ...facts, contact: "" }).text;
    assert.match(withContact, /CDC, art\. 49/);
    assert.ok(withContact.includes("hello@moth.test") && withContact.includes(facts.terms));
    assert.ok(!/reply|responda/i.test(without), "no 'reply' without a contact: replies would reach the platform");
    assert.match(buyerShipped(l, { ...facts, tracking: "BR1", contact: "" }).text, /7/);
  }
  assert.ok(buyerPlaced("pt", { ...facts, contact: "" }).text.includes("O artista é o vendedor"));
});

test("store texts (phase 8): buyer and seller terms exist in both languages, marked for review", async () => {
  const { legal } = await import("../apps/web/features/legal/legal.ts");
  const { STORE_BUYER_TERMS, STORE_SELLER_TERMS } = await import("@doodallery/shared");
  for (const lang of ["en", "pt-BR"] as const) {
    const buyer = legal("store-buyer", lang, "Doodallery")!;
    const seller = legal("store-seller", lang, "Doodallery")!;
    assert.equal(buyer.version, STORE_BUYER_TERMS);
    assert.equal(seller.version, STORE_SELLER_TERMS);
    const all = (d: typeof buyer) => d.sections.map(([h, b]) => h + " " + b).join("\n");
    // Withdrawal, controller and processor, fiscal duty, no payment through the platform, refunds by the artist.
    assert.match(all(buyer), /art\. 49/);
    assert.match(all(buyer), lang === "en" ? /controller[\s\S]*processor/ : /controlador[\s\S]*operador/);
    assert.match(all(seller), lang === "en" ? /invoices/ : /nota fiscal/);
    assert.match(all(seller), lang === "en" ? /never receives, holds, checks or transfers money/ : /nunca recebe, guarda, confere ou transfere dinheiro/);
    assert.match(all(buyer), lang === "en" ? /cannot refund a payment we never received/ : /não podemos reembolsar um pagamento que nunca recebemos/);
    assert.match(all(buyer) + all(seller), /REVIEW|REVISÃO/);
  }
});
