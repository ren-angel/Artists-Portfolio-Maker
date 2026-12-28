import test from "node:test";
import assert from "node:assert/strict";
import {
  addCycle,
  draftSchema,
  derive,
  entitle,
  initialDraft,
  newBlock,
  plans,
  priceBook,
  publishable,
  validTaxId,
  type PaymentRecord,
} from "@doodallery/shared";

const day = 86_400_000;
const now = new Date("2026-11-13T12:00:00Z");
const facts = (o: Partial<Parameters<typeof derive>[0]> = {}) => ({
  status: "pending" as const,
  createdAt: new Date(now.getTime() - day),
  cancelRequested: false,
  providerEnded: false,
  ...o,
});
const paid = (offsetDays: number): PaymentRecord => ({ status: "confirmed", periodEnd: new Date(now.getTime() + offsetDays * day) });

test("subscription state is derived from confirmed payments, independent of event order", () => {
  assert.equal(derive(facts(), [], now).status, "pending");
  assert.equal(derive(facts({ createdAt: new Date(now.getTime() - 8 * day) }), [], now).status, "expired");
  assert.equal(derive(facts(), [{ status: "pending", periodEnd: null }], now).status, "pending");
  const active = derive(facts(), [paid(20)], now);
  assert.equal(active.status, "active");
  assert.equal(derive(facts({createdAt: new Date(now.getTime()+day)}), [paid(31)], now).status, "pending");
  // Same facts in any order give the same answer.
  const a = derive(facts(), [paid(-10), paid(20), { status: "overdue", periodEnd: null }], now);
  const b = derive(facts(), [{ status: "overdue", periodEnd: null }, paid(20), paid(-10)], now);
  assert.deepEqual(a, b);
  assert.equal(derive(facts(), [paid(-2)], now).status, "past_due");
  assert.equal(derive(facts(), [paid(-2)], now).graceUntil!.getTime(), now.getTime() + 5 * day);
  assert.equal(derive(facts(), [paid(-8)], now).status, "expired");
  // Refunds remove coverage.
  assert.equal(derive(facts(), [{ status: "refunded", periodEnd: null }], now).status, "pending");
  assert.equal(derive(facts({ cancelRequested: true }), [paid(5)], now).status, "canceling");
  assert.equal(derive(facts({ cancelRequested: true }), [paid(-1)], now).status, "canceled");
  assert.equal(derive(facts({ providerEnded: true }), [paid(5)], now).status, "canceling");
  // Terminal states never reopen from stale data.
  assert.equal(derive(facts({ status: "canceled" }), [paid(30)], now).status, "canceled");
});

test("cycles, tax IDs and price overrides", () => {
  assert.equal(addCycle(new Date("2026-01-31T00:00:00Z"), "yearly").toISOString().slice(0, 10), "2027-01-31");
  assert.equal(addCycle(new Date("2026-11-13T00:00:00Z"), "monthly").toISOString().slice(0, 10), "2026-12-13");
  assert.equal(addCycle(new Date("2026-01-31T00:00:00Z"), "monthly").toISOString().slice(0, 10), "2026-02-28");
  assert.equal(addCycle(new Date("2024-02-29T00:00:00Z"), "yearly").toISOString().slice(0, 10), "2025-02-28");
  assert(validTaxId("529.982.247-25"));
  assert(validTaxId("11.222.333/0001-81"));
  assert(!validTaxId("111.111.111-11"));
  assert(!validTaxId("529.982.247-24"));
  const book = priceBook(JSON.stringify({ studio: { yearly: { amount: 19900, currency: "USD" } } }));
  assert.deepEqual(book.studio.yearly, { amount: 19900, currency: "USD" });
  assert.equal(book.artist.monthly.amount, 1290);
  assert.throws(() => priceBook(JSON.stringify({ artist: { monthly: 12.9 } })));
});

test("entitlements filter published output without touching the draft", () => {
  const d = initialDraft("Studio", "en");
  d.theme.radius = "round";
  d.theme.grid = "masonry";
  d.theme.font = "storybook";
  d.pages[0].blocks.push(newBlock("commissionPrices"), newBlock("contactLinks"));
  const free = entitle(d, plans.free.features);
  assert.equal(free.theme.radius, "template");
  assert.equal(free.theme.font, "template");
  assert(!free.pages[0].blocks.some((b) => b.type === "commissionPrices"));
  assert(free.pages[0].blocks.some((b) => b.type === "contactLinks"));
  assert.equal(d.theme.radius, "round", "original draft untouched");
  const artist = publishable(d, "artist");
  assert.equal(artist.theme.radius, "round");
  assert.equal(artist.theme.grid, "template");
  assert.equal(publishable(d, "studio").theme.grid, "masonry");
});

test("Studio can edit and publish a gallery at its advertised artwork limit", () => {
  const draft = initialDraft("Archive", "en");
  draft.artworks = Array.from({ length: plans.studio.limits.artworks }, (_, i) => ({
    id: crypto.randomUUID(), assetId: crypto.randomUUID(), title: "Study " + i,
    alt: "", description: "", featured: false,
  }));
  draft.galleries = [{ id: crypto.randomUUID(), slug: "archive", title: "Archive", visible: true,
    cover: null, description: "", artIds: draft.artworks.map(a => a.id) }];
  assert.ok(draftSchema.safeParse(draft).success);
  assert.equal(publishable(draft, "studio").artworks.length, plans.studio.limits.artworks);
});

/* Phase 9 (docs/BUSINESS-TOOLS-PLAN.md §8): the ladder only grows, and the
   pricing comparison shows every quota and feature the API enforces. */

const tiers: Record<string, readonly string[]> = {
  reports: ["basic", "compare", "full"],
  appearance: ["basic", "more", "advanced"],
  analytics: ["basic", "advanced"],
  spreadsheets: ["csv", "all"],
  publicNumbers: ["basic", "more", "custom"],
};
const ladder = [plans.free, plans.artist, plans.studio];

test("plan ladder: a higher plan never has a smaller quota or a missing feature", () => {
  const rank = (v: number | null) => (v === null ? Infinity : v);
  for (const [low, high] of [[ladder[0], ladder[1]], [ladder[1], ladder[2]]]) {
    for (const k of Object.keys(low.limits) as (keyof typeof low.limits)[])
      assert.ok(high.limits[k] >= low.limits[k], `${high.id}.limits.${k} below ${low.id}`);
    for (const k of Object.keys(low.quotas) as (keyof typeof low.quotas)[])
      assert.ok(rank(high.quotas[k]) >= rank(low.quotas[k]), `${high.id}.quotas.${k} below ${low.id}`);
    for (const k of Object.keys(low.features) as (keyof typeof low.features)[]) {
      const [a, b] = [low.features[k], high.features[k]];
      if (typeof a === "boolean") assert.ok(!a || b, `${high.id} loses ${k}`);
      else assert.ok(tiers[k].indexOf(b as string) >= tiers[k].indexOf(a as string) && tiers[k].includes(a), `${high.id}.${k} below ${low.id}`);
    }
  }
  // The decisions of §8 that the pricing page states in words.
  assert.deepEqual(ladder.map((p) => p.quotas.storeProducts), [10, 100, 1000]);
  assert.deepEqual(ladder.map((p) => p.quotas.coupons), [0, 10, 100]);
  assert.deepEqual(ladder.map((p) => p.quotas.activeEvents), [15, 150, null]);
  assert.ok(ladder.every((p) => p.quotas.digitalFiles > 0), "digital files on every plan (C6)");
});

test("pricing comparison shows every quota and feature, and only offers store orders where they exist", async () => {
  const { compareGroups, featureRows } = await import("../apps/web/features/billing/plan-text.ts");
  const { CompareTable } = await import("../apps/web/features/billing/CompareTable.tsx");
  const { createElement } = await import("react");
  const { renderToStaticMarkup } = await import("react-dom/server");
  type CP = Parameters<typeof featureRows>[1];
  const catalog = (storeOrders = true) => ({
    live: false,
    provider: "mock",
    storeOrders,
    plans: ladder.map((p) => ({ id: p.id, limits: p.limits, features: p.features, quotas: p.quotas, prices: null })) as CP[],
  });
  const cells = (c: ReturnType<typeof catalog>) =>
    JSON.stringify(compareGroups("en", c).flatMap((g) => g.rows.map(([label, get]) => [label, c.plans.map((p) => get(p))])));
  const base = catalog();
  const before = cells(base);
  // Changing any one quota or feature of a plan changes what the table says.
  for (const k of Object.keys(plans.free.quotas) as (keyof CP["quotas"])[]) {
    const c = catalog();
    c.plans[1] = { ...c.plans[1], quotas: { ...c.plans[1].quotas, [k]: c.plans[1].quotas[k] === null ? 4321 : (c.plans[1].quotas[k] ?? 0) + 4321 } };
    assert.notEqual(cells(c), before, `quota ${k} is not in the comparison`);
  }
  // A feature tied to a quota (private links, newsletters) shows on the plans
  // that have the quota, so the change must show on at least one plan.
  for (const k of Object.keys(plans.free.features) as (keyof CP["features"])[]) {
    const shows = [0, 1, 2].some((i) => {
      const c = catalog();
      const v = c.plans[i].features[k];
      const other = typeof v === "boolean" ? !v : tiers[k].find((t) => t !== v);
      c.plans[i] = { ...c.plans[i], features: { ...c.plans[i].features, [k]: other } };
      return cells(c) !== before;
    });
    assert.ok(shows, `feature ${k} is not in the comparison`);
  }
  // Unlimited, not included and the four groups.
  assert.deepEqual(compareGroups("en", base).map((g) => g.id), ["portfolio", "audience", "business", "store"]);
  const html = renderToStaticMarkup(createElement(CompareTable, { l: "en", catalog: base }));
  assert.ok(html.includes("Unlimited") && html.includes("Not included") && html.includes("Fee per sale") && html.includes("Coupons"));
  // Without STORE_ORDERS, no orders, coupons or unbranded checkout are offered.
  const off = renderToStaticMarkup(createElement(CompareTable, { l: "pt-BR", catalog: catalog(false) }));
  assert.ok(!off.includes("Cupons") && !off.includes("Pedidos no seu site") && off.includes("Taxa por venda"));
  assert.ok(!featureRows("en", catalog(false).plans[1], catalog(false)).some(([t]) => t.includes("no fee per sale")));
  // The home page shows the portfolio group and links to the full table.
  const home = renderToStaticMarkup(createElement(CompareTable, { l: "en", catalog: base, full: false }));
  assert.ok(home.includes("/pricing#plan-comparison") && !home.includes("Stock items") && home.includes("Custom domain"));
});
