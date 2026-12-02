import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, crc32 } from "node:zlib";
import {
  awaitingRelease,
  canMoveRequest,
  commissionRequestSchema,
  draftSchema,
  entitle,
  initialDraft,
  intakeMode,
  lockedRoute,
  newBlock,
  newCreative,
  newsletterText,
  planImport,
  plans,
  priceBook,
  publishable,
  releaseDecision,
  restrictDraft,
  safeArchivePath,
  showsPlatformCredit,
  signupTransition,
  validDeadline,
  zonedInstant,
  type Draft,
} from "@doodallery/shared";
import { clientMessage, artistMessage } from "../apps/api/src/modules/commissions/index.ts";
import { nextAttemptDelay, OUTBOX_MAX_ATTEMPTS } from "../apps/api/src/modules/notifications/index.ts";
import { grantOpens, lockedSets, grantCookie, isGrantCookie } from "../apps/api/src/modules/access/index.ts";
import { ZipWriter, contentDocument } from "../apps/api/src/modules/migration/index.ts";
import { importSlug } from "../apps/api/src/modules/portfolio/index.ts";
import { spliceChapter } from "../apps/api/src/modules/portfolio/application/releases.ts";
import { open, seal, hashSharePassword, verifySharePassword } from "../apps/api/src/platform/crypto.ts";
import { listZip, readEntry } from "../apps/web/features/migration/zip-reader.ts";

/* Pure rules behind commission requests, chapter scheduling, the Mail Club,
   client access and imports. No database or network. */

const uuid = () => crypto.randomUUID();
const art = (id = uuid()) => ({ id, assetId: uuid(), title: "Art " + id.slice(0, 4), description: "", alt: "", featured: false });

function comicDraft() {
  const d = initialDraft("Ink Harbor");
  const arts = [art(), art(), art(), art()];
  d.artworks.push(...arts);
  const series = uuid();
  d.pages.push({
    id: series,
    title: "Night Ferry",
    slug: "night-ferry",
    inNav: true,
    blocks: [],
    creative: {
      ...newCreative("comic"),
      visible: true,
      chapters: [
        { id: uuid(), title: "One", visible: true, date: null, cover: null, artIds: [arts[0].id] },
        {
          id: uuid(),
          title: "Two",
          visible: true,
          date: null,
          cover: null,
          artIds: [arts[1].id],
          schedule: { local: "2030-01-10T09:00", timeZone: "America/Sao_Paulo" },
        },
      ],
    },
  });
  return { d: draftSchema.parse(d), series, arts };
}

test("commission request statuses follow the allowed transitions", () => {
  assert.ok(canMoveRequest("received", "talking"));
  assert.ok(canMoveRequest("accepted", "done"));
  assert.ok(canMoveRequest("archived", "received"));
  assert.ok(canMoveRequest("done", "done"));
  assert.ok(!canMoveRequest("received", "done"));
  assert.ok(!canMoveRequest("declined", "done"));
});

test("intake follows the most restrictive of the published and draft status", () => {
  assert.equal(intakeMode("open", "open"), "request");
  assert.equal(intakeMode("open", "waitlist"), "waitlist");
  assert.equal(intakeMode("waitlist", "open"), "waitlist");
  assert.equal(intakeMode("open", "closed"), null);
  assert.equal(intakeMode("closed", "open"), null);
});

test("request fields are validated: honeypot, budget order, references and deadline", () => {
  const base = { typeId: uuid(), name: "Ana", email: "Ana@Example.test", description: "A portrait of my cat, please." };
  const ok = commissionRequestSchema.parse({ ...base, references: ["https://example.test/ref"] });
  assert.equal(ok.email, "ana@example.test");
  assert.equal(ok.deadline, null);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, website: "spam" }).success);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, budgetMin: 300, budgetMax: 100 }).success);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, references: ["javascript:alert(1)"] }).success);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, references: ["https://u:p@example.test"] }).success);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, references: Array(6).fill("https://example.test") }).success);
  assert.ok(!commissionRequestSchema.safeParse({ ...base, description: "short" }).success);
  const now = new Date("2027-05-10T12:00:00Z");
  assert.ok(validDeadline(null, now));
  assert.ok(validDeadline("2027-05-10", now));
  assert.ok(!validDeadline("2027-05-09", now));
});

test("request emails keep visitor text out of headers", () => {
  const r = commissionRequestSchema.parse({
    typeId: uuid(),
    name: "Ana\r\nBcc: evil@example.test",
    email: "ana@example.test",
    description: "Line one\nLine two of the idea",
    budgetMin: 100,
    budgetMax: null,
  });
  const c = clientMessage({ r, type: "Bust", currency: "BRL", artist: "Luna\nX", platform: "Doodallery", waitlist: false, en: false });
  assert.ok(!/[\r\n]/.test(c.subject));
  assert.match(c.text, /Luna X recebeu seu pedido/);
  const a = artistMessage({ r, type: "Bust", currency: "BRL", waitlist: true, studio: "http://localhost:3000/studio?tab=requests", en: true });
  assert.ok(!/[\r\n]/.test(a.subject));
  assert.match(a.subject, /^Waitlist: Bust/);
  assert.match(a.text, /from R\$/);
});

test("schedules use the author's wall clock and time zone, including DST edges", () => {
  const at = (local: string, timeZone: string) => zonedInstant({ local, timeZone }).toISOString();
  assert.equal(at("2027-01-10T09:00", "America/Sao_Paulo"), "2027-01-10T12:00:00.000Z");
  assert.equal(at("2027-06-01T00:00", "Asia/Tokyo"), "2027-05-31T15:00:00.000Z");
  // Skipped local time moves forward by the gap; repeated time takes the first.
  assert.equal(at("2027-03-14T02:30", "America/New_York"), "2027-03-14T07:30:00.000Z");
  assert.equal(at("2027-11-07T01:30", "America/New_York"), "2027-11-07T05:30:00.000Z");
  const h = { schedule: { local: "2027-01-10T09:00", timeZone: "America/Sao_Paulo" } };
  assert.ok(awaitingRelease(h, new Date("2027-01-10T11:59:59Z")));
  assert.ok(!awaitingRelease(h, new Date("2027-01-10T12:00:00Z")));
  assert.ok(!awaitingRelease({ schedule: null }, new Date()));
});

test("a scheduled chapter stays out of every publication until its time", () => {
  const { d } = comicDraft();
  const before = publishable(d, "artist", new Date("2030-01-10T11:00:00Z"));
  const after = publishable(d, "artist", new Date("2030-01-10T12:00:01Z"));
  const titles = (x: Draft) => x.pages.find((p) => p.slug === "night-ferry")!.creative!.chapters.map((h) => h.title);
  assert.deepEqual(titles(before), ["One"]);
  assert.deepEqual(titles(after), ["One", "Two"]);
  // Its panels are not published early either.
  const panel = d.pages.find((p) => p.slug === "night-ferry")!.creative!.chapters[1].artIds[0];
  assert.ok(!before.artworks.some((a) => a.id === panel));
});

test("the release job adds only the due chapter to the active snapshot", () => {
  const { d, series } = comicDraft();
  const active = publishable(d, "artist", new Date("2030-01-01T00:00:00Z"));
  const draft = structuredClone(d);
  draft.title = "Renamed in the draft";
  draft.pages.find((p) => p.id === series)!.creative!.description = "Unpublished edit";
  const chapter = draft.pages.find((p) => p.id === series)!.creative!.chapters[1].id;
  const next = spliceChapter(active, draft, series, chapter);
  assert.equal(next.title, "Ink Harbor", "other draft changes stay private");
  assert.equal(next.pages.find((p) => p.id === series)!.creative!.description, "");
  assert.deepEqual(next.pages.find((p) => p.id === series)!.creative!.chapters.map((h) => h.title), ["One", "Two"]);
  assert.ok(next.artworks.some((a) => a.id === draft.pages.find((p) => p.id === series)!.creative!.chapters[1].artIds[0]));
});

test("release decisions cancel, skip, block or release in a fixed order", () => {
  const facts = {
    siteHasPublication: true,
    ownerRestricted: false,
    seriesInPublication: true,
    seriesVisibleInDraft: true,
    chapterInDraft: true,
    chapterIncluded: true,
    chapterAlreadyPublic: false,
  };
  assert.deepEqual(releaseDecision(facts), { action: "release" });
  assert.deepEqual(releaseDecision({ ...facts, chapterInDraft: false }), { action: "cancel" });
  assert.deepEqual(releaseDecision({ ...facts, chapterIncluded: false }), { action: "cancel" });
  assert.deepEqual(releaseDecision({ ...facts, chapterAlreadyPublic: true }), { action: "already" });
  assert.deepEqual(releaseDecision({ ...facts, ownerRestricted: true }), { action: "block", reason: "account_restricted" });
  assert.deepEqual(releaseDecision({ ...facts, siteHasPublication: false }), { action: "block", reason: "site_unpublished" });
  assert.deepEqual(releaseDecision({ ...facts, seriesInPublication: false }), { action: "block", reason: "series_not_published" });
  assert.deepEqual(releaseDecision({ ...facts, seriesVisibleInDraft: false }), { action: "block", reason: "series_hidden" });
});

test("signups never reveal membership and resend confirmations at most every 10 minutes", () => {
  assert.deepEqual(signupTransition(null, null), { status: "pending", mail: true });
  assert.deepEqual(signupTransition("pending", 3), { status: "pending", mail: false });
  assert.deepEqual(signupTransition("pending", 12), { status: "pending", mail: true });
  assert.deepEqual(signupTransition("unsubscribed", 1), { status: "pending", mail: false });
  assert.deepEqual(signupTransition("confirmed", null), { status: "confirmed", mail: false });
  assert.match(newsletterText("Hello", "Luna", "{{u}}", true), /Leave the Mail Club \(other preferences are kept\): \{\{u\}\}$/);
});

test("Free keeps the platform credit and loses the Mail Club; paid plans may hide the credit", () => {
  const d = initialDraft("Luna");
  d.theme.hideBranding = true;
  d.club = { ...d.club, mode: "digital", title: "Letters" };
  d.pages[0].blocks.push(newBlock("mailClub"));
  const free = entitle(d, plans.free.features);
  assert.ok(showsPlatformCredit(free.theme));
  assert.equal(free.club.mode, "off");
  assert.ok(!free.pages[0].blocks.some((b) => b.type === "mailClub"));
  const paid = entitle(d, plans.artist.features);
  assert.ok(!showsPlatformCredit(paid.theme));
  assert.equal(paid.club.mode, "digital");
  // Prices are unchanged by these features.
  const prices = priceBook();
  assert.deepEqual(
    [prices.artist.monthly.amount, prices.artist.yearly.amount, prices.studio.monthly.amount, prices.studio.yearly.amount],
    [1290, 12900, 2490, 24900],
  );
});

test("locked pages and galleries disappear with their images, but shared images stay", () => {
  const d = initialDraft("Luna");
  const [a, b, c] = [art(), art(), art()];
  d.artworks.push(a, b, c);
  const client = uuid();
  const gallery = uuid();
  d.pages.push({ id: client, title: "Client proofs", slug: "proofs", inNav: true, blocks: [{ ...newBlock("image"), artId: a.id }, { ...newBlock("image"), artId: c.id }] });
  d.galleries.push({ id: gallery, title: "Private", slug: "private", description: "", visible: true, cover: b.id, artIds: [b.id] });
  d.pages[0].blocks.push({ ...newBlock("image"), artId: c.id });
  d.pages[0].blocks.push({ ...newBlock("galleryGrid"), galleryId: gallery });
  const snapshot = draftSchema.parse(d);
  const { draft, locked } = restrictDraft(snapshot, { pages: [client, snapshot.home], galleries: [gallery] });
  assert.deepEqual(locked.map((x) => x.slug).sort(), ["private", "proofs"]);
  assert.ok(!draft.pages.some((p) => p.id === client));
  assert.ok(draft.pages.some((p) => p.id === snapshot.home), "the home page is never locked");
  assert.ok(!draft.galleries.length);
  assert.ok(!draft.pages[0].blocks.some((x) => x.galleryId === gallery), "blocks pointing at a locked item go too");
  assert.deepEqual(draft.artworks.map((x) => x.id), [c.id], "only art also shown on open pages stays");
  assert.equal(lockedRoute(locked, ["proofs"])?.id, client);
  assert.equal(lockedRoute(locked, ["galleries", "private"])?.id, gallery);
  assert.equal(lockedRoute(locked, ["works", a.id]), undefined);
  // Nothing locked: the snapshot is returned as is.
  assert.equal(restrictDraft(snapshot, { pages: [], galleries: [] }).draft, snapshot);
});

test("access grants end with a new password, a revoked link or expiry", () => {
  const site = uuid();
  const item = uuid();
  const items = [{ kind: "page" as const, id: item, version: 2 }];
  const g = { s: site, k: "page" as const, i: item, v: 2, l: null, e: 2000 };
  assert.ok(grantOpens(g, site, 1000, items, new Set()));
  assert.ok(!grantOpens(g, site, 2000, items, new Set()), "expired");
  assert.ok(!grantOpens({ ...g, v: 1 }, site, 1000, items, new Set()), "password changed");
  assert.ok(!grantOpens(g, uuid(), 1000, items, new Set()), "other site");
  assert.ok(!grantOpens({ ...g, l: "link" }, site, 1000, items, new Set(["link"])), "revoked link");
  assert.deepEqual(lockedSets(items, new Set(), uuid()).pages, [item]);
  assert.deepEqual(lockedSets(items, new Set(["page:" + item]), uuid()).pages, []);
  assert.deepEqual(lockedSets(items, new Set(), item).pages, [], "home never locked");
  assert.ok(isGrantCookie(grantCookie(item)));
  const sealed = seal("secret-secret-secret-secret", "p", g);
  assert.deepEqual(open("secret-secret-secret-secret", "p", sealed), g);
  assert.equal(open("secret-secret-secret-secret", "other", sealed), null);
  assert.equal(open("secret-secret-secret-secret", "p", sealed.slice(0, -2) + "xx"), null);
});

test("share passwords verify only the right password", async () => {
  const hash = await hashSharePassword("correct horse");
  assert.ok(await verifySharePassword("correct horse", hash));
  assert.ok(!(await verifySharePassword("wrong horse", hash)));
  assert.ok(!(await verifySharePassword("anything", null)));
});

test("mail retries back off exponentially up to six hours", () => {
  assert.equal(nextAttemptDelay(1), 60);
  assert.equal(nextAttemptDelay(2), 120);
  assert.equal(nextAttemptDelay(20), 6 * 3600);
  assert.ok(OUTBOX_MAX_ATTEMPTS >= 5);
});

test("imports refuse unsafe paths, bombs and anything over the plan's room", () => {
  assert.equal(safeArchivePath("art/./a.png"), "art/a.png");
  assert.equal(safeArchivePath("art\\b.png"), "art/b.png");
  for (const bad of ["../x.png", "/etc/x.png", "C:/x.png", "a/../../x.png", "a\u0000.png", "a/b/c/d/e/f/g/h/i.png"])
    assert.equal(safeArchivePath(bad), null, bad);
  const plan = planImport(
    [
      { path: "../evil.png", bytes: 10 },
      { path: "__MACOSX/._a.png", bytes: 10 },
      { path: "notes.txt", bytes: 10 },
      { path: "a.png", bytes: 0 },
      { path: "big.jpg", bytes: 999 },
      { path: "bomb.png", bytes: 500, compressed: 1 },
      { path: "One_Two.png", bytes: 100 },
      { path: "one_two.PNG", bytes: 100 },
      { path: "c.webp", bytes: 100 },
      { path: "d.jpg", bytes: 100 },
    ],
    { maxFileBytes: 900, remainingArtworks: 2, remainingBytes: 10_000 },
  );
  assert.deepEqual(
    plan.rejected.map((r) => r.reason),
    ["unsafe_path", "ignored", "unsupported_type", "empty", "too_large", "compression_ratio", "duplicate", "art_limit"],
  );
  assert.deepEqual(plan.accepted.map((a) => a.title), ["One Two", "c"]);
  const storage = planImport([{ path: "a.png", bytes: 600 }, { path: "b.png", bytes: 600 }], { maxFileBytes: 900, remainingArtworks: 9, remainingBytes: 1000 });
  assert.deepEqual(storage.rejected.map((r) => r.reason), ["storage_limit"]);
});

test("imported items get a unique slug", () => {
  assert.equal(importSlug("Sketchbook 2024!", new Set()), "sketchbook-2024");
  assert.equal(importSlug("Ação & Cor", new Set(["acao-cor"])), "acao-cor-2");
  assert.equal(importSlug("***", new Set()), "import");
});

async function collect(parts: Buffer[][]) {
  return new Blob(parts.flat() as BlobPart[]);
}

test("content export ZIPs read back in the browser reader", async () => {
  const zip = new ZipWriter();
  const image = Buffer.from("RIFF....WEBPVP8 fake image bytes");
  const d = initialDraft("Luna");
  const doc = Buffer.from(JSON.stringify(contentDocument("luna", d, [])));
  const blob = await collect([zip.file("media/a.webp", image), zip.file("content.json", doc), [zip.finish()]]);
  const entries = await listZip(blob);
  assert.deepEqual(entries.map((e) => e.path), ["media/a.webp", "content.json"]);
  assert.deepEqual(Buffer.from(await (await readEntry(blob, entries[0])).arrayBuffer()), image);
  const content = JSON.parse(Buffer.from(await (await readEntry(blob, entries[1])).arrayBuffer()).toString());
  assert.equal(content.format, "doodallery-content/1");
  assert.equal(content.site.handle, "luna");
});

/** A one-entry deflated ZIP whose directory may lie about the size. */
function deflatedZip(name: string, data: Buffer, declared: number) {
  const packed = deflateRawSync(data);
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(declared, 22);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(declared, 24);
  central.writeUInt16LE(n.length, 28);
  const start = local.length + n.length + packed.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + n.length, 12);
  end.writeUInt32LE(start, 16);
  return new Blob([local, n, packed, central, n, end] as BlobPart[]);
}

test("the browser ZIP reader stops a lying archive at its declared size", async () => {
  const data = Buffer.alloc(200_000, 7);
  const honest = deflatedZip("a.png", data, data.length);
  const [e] = await listZip(honest);
  assert.equal((await readEntry(honest, e)).size, data.length);
  const bomb = deflatedZip("a.png", data, 1000);
  const [b] = await listZip(bomb);
  await assert.rejects(readEntry(bomb, b), /compression_ratio/);
  await assert.rejects(listZip(new Blob([Buffer.from("not a zip")])), /invalid_archive/);
});
