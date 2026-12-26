import { mappingProblem, normalize, type ImportTarget, type ImportMapping, type ImportSource, type ItemRecord, type Plan } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Import rules: what a plan allows, the order rows arrive in, and how
   imported rows become items with variants. */

/** Unconfirmed imports a site may keep open at once. */
export const OPEN_IMPORTS = 5;

export function assertImportPlan(
  input: { target: ImportTarget; source: ImportSource; mapping: ImportMapping; rowsTotal: number },
  plan: Pick<Plan, "features" | "quotas">,
  open: number,
) {
  // CSV on every plan; XLSX and Notion exports on the paid ones.
  assert(input.source === "csv" || plan.features.spreadsheets === "all", 403, "plan_required");
  assert(input.rowsTotal <= plan.quotas.importRows, 409, "import_too_large");
  assert(!mappingProblem(input.target, input.mapping), 400, "invalid_mapping");
  assert(open < OPEN_IMPORTS, 429, "too_many_imports");
}

/** Rows come in order, without gaps or repeats, up to the planned total. */
export function assertStageable(
  imp: { status: string; expired: boolean; rowsReceived: number; rowsTotal: number },
  rows: { rowNo: number }[],
) {
  assert(imp.status !== "confirmed", 409, "already_confirmed");
  assert(!imp.expired && imp.status !== "expired", 410, "import_expired");
  assert(rows.every((r, i) => r.rowNo === imp.rowsReceived + 1 + i), 409, "row_order");
  assert(imp.rowsReceived + rows.length <= imp.rowsTotal, 400, "too_many_rows");
}

/** Rows with the same item name become one item with one variant per row,
    in file order. The item takes the first non-empty warning mark and notes. */
export function groupItems(records: ItemRecord[]) {
  const groups = new Map<string, { name: string; lowStockAt: number | null; notes: string; variants: ItemRecord[] }>();
  for (const r of records) {
    const key = normalize(r.name);
    const g = groups.get(key) ?? { name: r.name, lowStockAt: null, notes: "", variants: [] };
    g.lowStockAt ??= r.lowStockAt;
    g.notes ||= r.notes;
    g.variants.push(r);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({
    name: g.name,
    lowStockAt: g.lowStockAt,
    notes: g.notes,
    variants: g.variants.map((v) => ({ options: v.options, sku: v.sku, priceCents: v.priceCents, costCents: v.costCents, stock: v.stock })),
  }));
}
