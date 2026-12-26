import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { HTTPMethods } from "fastify";
import { connect, sql } from "@doodallery/db";
import { readFileSync } from "node:fs";
import {
  importMapping,
  mapRow,
  parseCsv,
  suggestMapping,
  toTable,
  type ImportRow,
  type InventoryItem,
  type LedgerEntry,
  type LedgerImport,
  type PlannerEvent,
} from "@doodallery/shared";
import { createApp } from "../apps/api/src/app.ts";
import { config } from "../apps/api/src/platform/config.ts";
import { mock } from "../apps/api/src/modules/billing/infrastructure/mock.ts";
import { realNetwork } from "../apps/api/src/modules/domains/index.ts";

/* Integration: spreadsheet imports (plan → stage → preview → confirm) for
   entries, events and stock, saved mappings, and CSV/XLSX exports.
   Needs a migrated, disposable TEST_DATABASE_URL. */

const origin = "http://localhost:3000";
const internal = "test-internal-token-0123456789";
const webhook = "test-webhook-token-0123456789abcdef0123";

async function harness() {
  assert(process.env.TEST_DATABASE_URL, "Provide a migrated TEST_DATABASE_URL");
  const dir = await mkdtemp(join(tmpdir(), "doodallery-sheets-"));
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
    const email = "sh-" + crypto.randomUUID().slice(0, 8) + "@example.test";
    const r = await request("POST", "/auth/register", { email, password: "a-long-test-password", displayName: "Planner", accept: true });
    assert.equal(r.statusCode, 201, r.body);
    const cookie = r.cookies[0].name + "=" + r.cookies[0].value;
    await db.execute(sql`update users set verified=true where email=${email}`);
    const handle = "sh-" + crypto.randomUUID().slice(0, 8);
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

type H = Awaited<ReturnType<typeof harness>>;
type A = Awaited<ReturnType<H["artist"]>>;

/** Plans, stages in batches and returns the staged import. */
async function stage(h: H, a: A, target: string, headers: string[], body: string[][], columns: Record<string, string>, extra: object = {}, batch = 500) {
  const mapping = importMapping.parse({ columns, ...extra });
  const plan = await h.request("POST", a.base + "/imports", { target, source: "csv", fileName: "file.csv", mapping, rowsTotal: body.length }, a.cookie);
  assert.equal(plan.statusCode, 201, plan.body);
  const id = (plan.json() as LedgerImport).id;
  for (let i = 0; i < body.length; i += batch) {
    const rows = body.slice(i, i + batch).map((r, j) => ({ rowNo: i + j + 1, data: mapRow(mapping.columns, headers, r) }));
    const r = await h.request("POST", a.base + "/imports/" + id + "/rows", { rows }, a.cookie);
    assert.equal(r.statusCode, 200, r.body);
  }
  return id;
}
const preview = async (h: H, a: A, id: string, outcome = "") =>
  (await h.request("GET", a.base + "/imports/" + id + (outcome ? "?outcome=" + outcome : ""), undefined, a.cookie)).json() as { import: LedgerImport; rows: ImportRow[] };

test("the example Notion events sheet imports with the artist's choices, warnings and no duplicates", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const { headers, rows } = toTable(parseCsv(readFileSync("docs/Exemplo de planilha de eventos.csv", "utf8")));
    // "Valor da Inscrição" is ambiguous: the artist says it is the booth price.
    const columns = { ...suggestMapping("events", headers), boothPrice: "Valor da Inscrição" };
    assert.equal(Object.values(columns).includes("Caixa de seleção."), false);
    const id = await stage(h, a, "events", headers, rows, columns, {}, 5);
    let p = await preview(h, a, id);
    assert.deepEqual([p.import.status, p.import.rowsReceived, p.import.rowsOk, p.import.rowsDup, p.import.rowsError, p.import.rowsWarned], ["staged", 17, 17, 0, 0, 2]);
    const warned = (await preview(h, a, id, "warned")).rows.map((r) => [r.data.name, r.warnings]);
    assert.deepEqual(warned, [["Anime Friends", ["contact"]], ["Gema Fair", ["boothSize"]]]);
    const done = await h.request("POST", a.base + "/imports/" + id + "/confirm", {}, a.cookie);
    assert.equal(done.statusCode, 200, done.body);
    assert.deepEqual([done.json().status, done.json().rowsImported], ["confirmed", 17]);
    const events = (await h.request("GET", "/sites/" + a.site + "/planner/events?scope=all", undefined, a.cookie)).json().events as PlannerEvent[];
    const bunka = events.find((e) => e.name === "Bunka matsuri")!;
    assert.deepEqual([bunka.status, bunka.paymentStatus, bunka.startsOn, bunka.endsOn, bunka.applicationOpens, bunka.applicationCloses], ["paid", "paid", "2026-08-29", "2026-08-30", "2026-03-27", "2026-04-30"]);
    const nani = events.find((e) => e.name === "NANI")!;
    assert.deepEqual([nani.startTime, nani.endTime, nani.boothPrice, nani.notes.slice(0, 20)], ["10:00", "18:00", 15000, "Feira de Arte e Prod"]);
    assert.equal(events.find((e) => e.name === "Anime Friends")!.contact, "");
    // Confirming twice or importing the same file again adds nothing.
    assert.equal((await h.request("POST", a.base + "/imports/" + id + "/confirm", {}, a.cookie)).json().error, "already_confirmed");
    const again = await stage(h, a, "events", headers, rows, columns);
    p = await preview(h, a, again);
    assert.deepEqual([p.import.rowsOk, p.import.rowsDup], [0, 17]);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("entries: BR money and dates, negative amounts, numbered duplicates, event names, plan limits and order", async () => {
  const h = await harness();
  try {
    const a = await h.artist();
    const fair = (await h.request("POST", "/sites/" + a.site + "/planner/events", { name: "Feira Plana" }, a.cookie)).json() as PlannerEvent;
    const headers = ["Data", "Valor", "Descrição", "Evento", "Tipo"];
    const body = [
      ["05/03/2026", "R$ 1.234,56", "Prints", "feira plana", ""],
      ["05/03/2026", "40,00", "Sticker", "", "venda"],
      ["05/03/2026", "40,00", "Sticker", "", "venda"],
      ["06/03/2026", "-25,90", "Papel", "", ""],
      ["31/02/2026", "10", "Bad date", "", ""],
      ["07/03/2026", "abc", "Bad amount", "", ""],
      ["08/03/2026", "15", "Unknown", "Other fair", "venda"],
    ];
    const columns = suggestMapping("entries", headers);
    assert.deepEqual(columns, { occurredOn: "Data", amount: "Valor", kind: "Tipo", event: "Evento", description: "Descrição" });
    const id = await stage(h, a, "entries", headers, body, columns, {}, 3);
    const p = await preview(h, a, id, "error");
    assert.deepEqual(p.rows.map((r) => [r.rowNo, r.error]), [[5, "invalid_date:occurredOn"], [6, "invalid_amount:amount"]]);
    const done = (await h.request("POST", a.base + "/imports/" + id + "/confirm", {}, a.cookie)).json() as LedgerImport;
    assert.equal(done.rowsImported, 5);
    const entries = (await h.request("GET", a.base + "/entries?from=2026-03-01&to=2026-03-31", undefined, a.cookie)).json().entries as LedgerEntry[];
    const by = (d: string) => entries.find((e) => e.description.startsWith(d))!;
    assert.deepEqual([by("Prints").amount, by("Prints").eventId, by("Prints").channel, by("Prints").source], [123456, fair.id, "event", "import"]);
    assert.deepEqual([by("Papel").kind, by("Papel").amount], ["expense", 2590]);
    assert.equal(entries.filter((e) => e.description === "Sticker").length, 2);
    // A fair name with no match stays in the description.
    assert.equal(by("Unknown").description, "Unknown · Other fair");
    // Re-importing skips every row, including both equal stickers.
    const again = await stage(h, a, "entries", headers, body, columns);
    assert.deepEqual([(await preview(h, a, again)).import.rowsOk, (await preview(h, a, again)).import.rowsDup], [0, 5]);
    // Imports do not use the monthly quota of typed-in entries.
    assert.equal((await h.request("GET", a.base + "/entries", undefined, a.cookie)).json().quota.used, 0);

    // Free: CSV only, 500 rows; rows in order; incomplete imports wait.
    const mapping = importMapping.parse({ columns });
    const plan = (o: object) => h.request("POST", a.base + "/imports", { target: "entries", source: "csv", mapping, rowsTotal: 2, ...o }, a.cookie);
    assert.equal((await plan({ source: "xlsx" })).json().error, "plan_required");
    assert.equal((await plan({ rowsTotal: 501 })).json().error, "import_too_large");
    assert.equal((await plan({ mapping: { ...mapping, columns: { amount: "Valor" } } })).json().error, "invalid_mapping");
    const open = (await plan({})).json() as LedgerImport;
    const send = (rowNo: number) => h.request("POST", a.base + "/imports/" + open.id + "/rows", { rows: [{ rowNo, data: { occurredOn: "01/03/2026", amount: "1" } }] }, a.cookie);
    assert.equal((await send(2)).json().error, "row_order");
    assert.equal((await send(1)).statusCode, 200);
    assert.equal((await h.request("POST", a.base + "/imports/" + open.id + "/confirm", {}, a.cookie)).json().error, "import_incomplete");
    assert.equal((await h.request("POST", a.base + "/imports/" + open.id + "/rows", { rows: [{ rowNo: 2, data: { price: "1" } }] }, a.cookie)).json().error, "invalid_input");
    // Expired imports cannot be confirmed, and maintenance drops their rows.
    await h.db.execute(sql`update ledger_imports set expires_at=now()-interval '1 minute' where id=${open.id}`);
    assert.equal((await send(2)).json().error, "import_expired");
    const { expireLedgerImports } = await import("../apps/api/src/modules/ledger/index.ts");
    await expireLedgerImports(h.db);
    assert.equal((await preview(h, a, open.id)).import.status, "expired");
    assert.equal((await preview(h, a, open.id)).rows.length, 0);
    // Saved mappings are a paid feature; another tenant sees nothing.
    assert.equal((await h.request("POST", a.base + "/mappings", { name: "Bank", target: "entries", mapping }, a.cookie)).json().error, "plan_required");
    const b = await h.artist();
    assert.equal((await h.request("GET", "/sites/" + b.site + "/ledger/imports/" + id, undefined, b.cookie)).statusCode, 404);
    assert.equal((await h.request("GET", a.base + "/imports/" + id, undefined, b.cookie)).statusCode, 404);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("stock rows become items with variants; exports in CSV for everyone and XLSX on paid plans", async () => {
  const h = await harness();
  try {
    const a = await h.artist("artist");
    const headers = ["Produto", "Tamanho", "Preço", "Custo", "Estoque", "SKU"];
    const body = [
      ["Moth print", "A4", "40,00", "9,50", "12", "MOTH-A4"],
      ["Moth print", "A3", "70,00", "", "3", "MOTH-A3"],
      ["Moth print", "A4", "40,00", "", "1", ""],
      ["Zine", "", "15", "", "x", ""],
    ];
    const columns = suggestMapping("items", headers);
    assert.deepEqual(columns, { name: "Produto", sku: "SKU", size: "Tamanho", price: "Preço", cost: "Custo", stock: "Estoque" });
    const id = await stage(h, a, "items", headers, body, columns);
    const p = await preview(h, a, id);
    assert.deepEqual(p.rows.map((r) => [r.outcome, r.warnings]), [["ok", []], ["ok", []], ["dup", []], ["ok", ["stock"]]]);
    await h.request("POST", a.base + "/imports/" + id + "/confirm", {}, a.cookie);
    const items = (await h.request("GET", "/sites/" + a.site + "/inventory/items", undefined, a.cookie)).json().items as InventoryItem[];
    const moth = items.find((i) => i.name === "Moth print")!;
    assert.deepEqual(moth.variants.map((v) => [v.options.size, v.sku, v.priceCents, v.costCents, v.stock]), [["A4", "MOTH-A4", 4000, 950, 12], ["A3", "MOTH-A3", 7000, null, 3]]);
    assert.equal(items.find((i) => i.name === "Zine")!.stock, 0);
    // An item already in stock is skipped next time.
    const again = await stage(h, a, "items", headers, body.slice(0, 1), columns);
    assert.equal((await preview(h, a, again)).import.rowsDup, 1);
    // Saved mappings (paid), replaced by name.
    const mapping = importMapping.parse({ columns });
    assert.equal((await h.request("POST", a.base + "/mappings", { name: "My stock", target: "items", mapping }, a.cookie)).statusCode, 201);
    await h.request("POST", a.base + "/mappings", { name: "My stock", target: "items", mapping: { ...mapping, columns: { name: "Produto" } } }, a.cookie);
    const saved = (await h.request("GET", a.base + "/mappings", undefined, a.cookie)).json();
    assert.deepEqual([saved.mappings.length, saved.mappings[0].mapping.columns, saved.limit], [1, { name: "Produto" }, 10]);

    // Exports: Portuguese CSV uses ; and a decimal comma, and imports again.
    const csv = await h.request("GET", a.base + "/export?dataset=items&format=csv&lang=pt", undefined, a.cookie);
    assert.equal(csv.statusCode, 200);
    assert.match(String(csv.headers["content-disposition"]), /attachment; filename="doodallery-items-\d{4}-\d{2}-\d{2}\.csv"/);
    assert.equal(csv.headers["cache-control"], "private, no-store");
    const table = toTable(parseCsv(csv.body));
    assert.deepEqual(table.headers.slice(0, 8), ["Item", "SKU", "Tamanho", "Material", "Cor", "Preço", "Custo unitário", "Unidades em casa"]);
    assert.deepEqual(table.rows[0].slice(0, 8), ["Moth print", "MOTH-A4", "A4", "", "", "40,00", "9,50", "12"]);
    assert.deepEqual(suggestMapping("items", table.headers), { name: "Item", sku: "SKU", size: "Tamanho", material: "Material", color: "Cor", price: "Preço", cost: "Custo unitário", stock: "Unidades em casa", lowStockAt: "Avisar com", notes: "Notas" });
    // A formula-looking text is neutralized.
    await h.request("POST", "/sites/" + a.site + "/inventory/items", { name: "=HYPERLINK(1)" }, a.cookie);
    const risky = (await h.request("GET", a.base + "/export?dataset=items", undefined, a.cookie)).body;
    assert.match(risky, /\n'=HYPERLINK\(1\)/);
    const xlsx = await h.request("GET", a.base + "/export?dataset=events&format=xlsx", undefined, a.cookie);
    assert.equal(xlsx.statusCode, 200);
    assert.equal(xlsx.rawPayload.subarray(0, 2).toString(), "PK");
    for (const dataset of ["entries", "movements"])
      assert.equal((await h.request("GET", a.base + "/export?dataset=" + dataset + "&format=xlsx&from=2026-01-01&to=2026-12-31", undefined, a.cookie)).statusCode, 200);
    const free = await h.artist();
    assert.equal((await h.request("GET", free.base + "/export?dataset=entries&format=xlsx", undefined, free.cookie)).json().error, "plan_required");
    assert.equal((await h.request("GET", free.base + "/export?dataset=entries", undefined, free.cookie)).statusCode, 200);
    // The LGPD export carries saved mappings and import history.
    const exp = (await h.request("GET", "/me/export", undefined, a.cookie)).json() as { sites: { business: { importMappings: unknown[]; imports: unknown[] } }[] };
    assert.deepEqual([exp.sites[0].business.importMappings.length, exp.sites[0].business.imports.length], [1, 2]);
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});

test("Studio reports: seasonality by calendar month and the report export", async () => {
  const h = await harness();
  try {
    const s = await h.artist("studio");
    const fair = (await h.request("POST", "/sites/" + s.site + "/planner/events", { name: "Feira Plana" }, s.cookie)).json() as PlannerEvent;
    const add = (occurredOn: string, kind: string, amount: number, extra: object = {}) =>
      h.request("POST", s.base + "/entries", { kind, occurredOn, amount, ...extra }, s.cookie);
    await add("2025-12-06", "sale", 50000, { eventId: fair.id });
    await add("2025-12-06", "expense", 10000, { eventId: fair.id, category: "Mesa" });
    await add("2026-12-05", "sale", 70000, { channel: "instagram" });
    await add("2026-06-10", "sale", 20000);
    const sum = (await h.request("GET", s.base + "/summary?from=2026-01-01&to=2026-12-25", undefined, s.cookie)).json();
    assert.equal(sum.reports, "full");
    assert.deepEqual(sum.seasonality.years, [2025, 2026]);
    assert.equal(sum.seasonality.bestMonth, 12);
    assert.deepEqual(sum.seasonality.cells.find((c: { year: number; month: number }) => c.year === 2025 && c.month === 12), { year: 2025, month: 12, revenue: 50000, profit: 40000 });
    const csv = await h.request("GET", s.base + "/export?dataset=report&from=2025-01-01&to=2026-12-31", undefined, s.cookie);
    assert.equal(csv.statusCode, 200, csv.body);
    const t = toTable(parseCsv(csv.body));
    assert.deepEqual(t.headers, ["Section", "Name", "Revenue", "Costs", "Profit", "Sales", "Pieces"]);
    assert.deepEqual(t.rows[0], ["Total", "2025-01-01 – 2026-12-31", "1400.00", "100.00", "1300.00", "3", "0"]);
    assert.deepEqual(t.rows.filter((r) => r[0] === "Month").map((r) => r[1]), ["2025-12", "2026-06", "2026-12"]);
    assert.deepEqual(t.rows.find((r) => r[0] === "Event")!.slice(1, 5), ["Feira Plana", "500.00", "100.00", "400.00"]);
    assert.deepEqual(t.rows.find((r) => r[0] === "Cost category")!.slice(1, 4), ["Mesa", "0.00", "100.00"]);
    assert.equal((await h.request("GET", s.base + "/export?dataset=report&format=xlsx", undefined, s.cookie)).statusCode, 200);
    // Artist compares periods but has no seasonality or report.
    const a = await h.artist("artist");
    assert.equal((await h.request("GET", a.base + "/summary?from=2026-01-01&to=2026-12-25", undefined, a.cookie)).json().seasonality, null);
    assert.equal((await h.request("GET", a.base + "/export?dataset=report", undefined, a.cookie)).json().error, "plan_required");
  } finally {
    await h.app.close();
    await h.pool.end();
  }
});
