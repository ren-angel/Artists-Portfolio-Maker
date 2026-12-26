import test from "node:test";
import assert from "node:assert/strict";
import {
  csvCell,
  dedupKey,
  fnv64,
  importMapping,
  parseCount,
  parseCsv,
  parseDay,
  parseLink,
  parseMoney,
  parseRange,
  parseRow,
  suggestValue,
  toCsv,
  toTable,
  type EntryRecord,
} from "@doodallery/shared";
import { xlsx } from "../apps/api/src/platform/xlsx.ts";
import { readXlsx } from "../apps/web/features/spreadsheets/read-file.ts";
import { assertImportPlan, assertStageable, groupItems } from "../apps/api/src/modules/ledger/domain/imports.ts";
import { plans } from "@doodallery/shared";

/* Unit: the spreadsheet reader shared by the browser and the API, the XLSX
   writer read back by the browser reader, and the import rules. */

test("CSV: delimiters, BOM, quotes, line breaks, blank rows and headers", () => {
  assert.deepEqual(parseCsv('\uFEFFa;b\r\n"x;1";"say ""hi"""\n\n'), [["a", "b"], ["x;1", 'say "hi"']]);
  assert.deepEqual(parseCsv("a,b\n1,\"two\nlines\""), [["a", "b"], ["1", "two\nlines"]]);
  assert.deepEqual(parseCsv("a\tb\n1\t2"), [["a", "b"], ["1", "2"]]);
  assert.deepEqual(toTable([["Name", "", "name"], ["x", "y", "z", "extra"]]), {
    headers: ["Name", "Column 2", "name (2)", "Column 4"],
    rows: [["x", "y", "z", "extra"]],
  });
  // Exports neutralize formulas in text and quote what needs it.
  assert.equal(csvCell("=SUM(A1)"), "'=SUM(A1)");
  assert.equal(csvCell(-5), "-5");
  assert.equal(csvCell("a;b", ";"), '"a;b"');
  assert.deepEqual(parseCsv(toCsv([["x", 'he said "no"', 3]], ";")), [["x", 'he said "no"', "3"]]);
});

test("numbers: Brazilian and international money, counts", () => {
  const cases: [string, number | null | undefined][] = [
    ["R$ 1.234,56", 123456], ["1,234.56", 123456], ["450", 45000], ["1.600", 160000], ["12.5", 1250], ["1,5", 150],
    ["(12,00)", -1200], ["-R$ 3,00", -300], ["", null], ["abc", undefined], ["0,7x0,8", undefined], ["1.23.4", undefined],
  ];
  for (const [s, cents] of cases) assert.equal(parseMoney(s), cents, s);
  assert.deepEqual(["3", "1.200", "4 pcs", "2,0", "", "x", "1,5"].map(parseCount), [3, 1200, 4, 2, null, undefined, undefined]);
});

test("dates: day/month order, ISO, Excel serials, Notion and English names, ranges with hours", () => {
  assert.equal(parseDay("05/03/2026"), "2026-03-05");
  assert.equal(parseDay("05/03/2026", "mdy"), "2026-05-03");
  assert.equal(parseDay("5-3-26"), "2026-03-05");
  assert.equal(parseDay("2026-03-05T10:00:00Z"), "2026-03-05");
  assert.equal(parseDay("46086"), "2026-03-05");
  assert.equal(parseDay("29 de agosto de 2026"), "2026-08-29");
  assert.equal(parseDay("Aug 29, 2026"), "2026-08-29");
  assert.equal(parseDay("31/02/2026"), undefined);
  assert.equal(parseDay("soon"), undefined);
  assert.equal(parseDay(" "), null);
  assert.deepEqual(parseRange("14 de junho de 2026 10:00 (BRT) → 18:00"), { start: "2026-06-14", end: null, startTime: "10:00", endTime: "18:00" });
  assert.deepEqual(parseRange("29 de agosto de 2026 → 30 de agosto de 2026"), { start: "2026-08-29", end: "2026-08-30", startTime: null, endTime: null });
  assert.deepEqual(parseRange("June 14, 2026 9:00 AM (GMT-3) → 6:30 PM"), { start: "2026-06-14", end: null, startTime: "09:00", endTime: "18:30" });
  assert.deepEqual(parseRange("10/07/2026 - 12/07/2026"), { start: "2026-07-10", end: "2026-07-12", startTime: null, endTime: null });
  assert.equal(parseRange("12/07/2026 - 10/07/2026"), undefined);
  assert.equal(parseLink("docs.google.com/forms/x"), "https://docs.google.com/forms/x");
  assert.equal(parseLink("1600"), undefined);
});

test("rows: enum words, defaults, warnings for misplaced cells and dedup keys", () => {
  assert.equal(suggestValue("status", "Aceita e pago"), "paid");
  assert.equal(suggestValue("status", "Aceita"), "approved");
  assert.equal(suggestValue("status", "Não Aplicado"), "skipped");
  assert.equal(suggestValue("status", "Inscrição aceita e paga"), "paid");
  assert.equal(suggestValue("status", "Não selecionado"), "rejected");
  assert.equal(suggestValue("kind", "Despesa"), "expense");
  assert.equal(suggestValue("channel", "Shopee"), "external_store");
  assert.equal(suggestValue("status", "???"), null);
  const m = importMapping.parse({ columns: { name: "N", status: "S", contact: "C", boothSize: "T" }, values: { status: { talvez: "interest" } } });
  const r = parseRow("events", m, { name: "Fair", status: "Talvez", contact: "1600", boothSize: "Hotel" });
  assert.ok(r.ok);
  assert.deepEqual([(r.record as { status: string }).status, (r.record as { contact: string }).contact, r.warnings], ["interest", "", ["contact", "boothSize"]]);
  const e = importMapping.parse({ columns: { occurredOn: "D", amount: "V" }, negativeIsExpense: false });
  assert.deepEqual(parseRow("entries", e, { occurredOn: "01/01/2026", amount: "-3" }), { ok: false, error: "invalid_amount:amount" });
  const sale = parseRow("entries", e, { occurredOn: "01/01/2026", amount: "3" });
  assert.ok(sale.ok);
  assert.equal((sale.record as EntryRecord).kind, "sale");
  assert.equal(dedupKey("entries", sale.record), dedupKey("entries", { ...sale.record }));
  assert.equal(fnv64(""), "cbf29ce484222325");
});

test("XLSX: what the API writes, the browser reads back (strings, numbers, money, dates)", async () => {
  const bytes = xlsx("Stock <&>", [["Item", "Price", "Day", "Qty"], ["Moth & co", { money: 4050 }, { day: "2026-03-05" }, 3], ["=X", null, null, 1.5]]);
  const rows = await readXlsx(new Blob([new Uint8Array(bytes)]));
  assert.deepEqual(rows, [["Item", "Price", "Day", "Qty"], ["Moth & co", "40,5", "46086", "3"], ["=X", "", "", "1,5"]]);
  assert.equal(parseMoney(rows[1][1]), 4050);
  assert.equal(parseDay(rows[1][2]), "2026-03-05");
});

test("import rules: plan formats and sizes, row order, items grouped by name", () => {
  const mapping = importMapping.parse({ columns: { occurredOn: "D", amount: "V" } });
  const ok = { target: "entries" as const, source: "csv" as const, mapping, rowsTotal: 500 };
  assertImportPlan(ok, plans.free, 0);
  assert.throws(() => assertImportPlan({ ...ok, source: "xlsx" }, plans.free, 0), /plan_required/);
  assert.throws(() => assertImportPlan({ ...ok, rowsTotal: 501 }, plans.free, 0), /import_too_large/);
  assertImportPlan({ ...ok, source: "notion", rowsTotal: 5000 }, plans.artist, 0);
  assert.throws(() => assertImportPlan(ok, plans.free, 5), /too_many_imports/);
  const imp = { status: "staged", expired: false, rowsReceived: 2, rowsTotal: 4 };
  assertStageable(imp, [{ rowNo: 3 }, { rowNo: 4 }]);
  assert.throws(() => assertStageable(imp, [{ rowNo: 4 }]), /row_order/);
  assert.throws(() => assertStageable(imp, [{ rowNo: 3 }, { rowNo: 4 }, { rowNo: 5 }]), /too_many_rows/);
  assert.throws(() => assertStageable({ ...imp, expired: true }, [{ rowNo: 3 }]), /import_expired/);
  const v = (name: string, size: string) => ({ name, sku: "", options: { size }, priceCents: null, costCents: null, stock: 1, lowStockAt: null, notes: "" });
  assert.deepEqual(groupItems([v("Print", "A4"), v("Zine", ""), v("print", "A3")]).map((g) => [g.name, g.variants.length]), [["Print", 2], ["Zine", 1]]);
});
