import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/* Phase 5 (docs/BUSINESS-TOOLS-PLAN.md §11): import the example Notion
   events sheet, choosing what the ambiguous fee column means, review the
   rows the server flagged, confirm, export the events again as CSV, and
   import stock rows as items with variants. */

test.use({ timezoneId: "America/Sao_Paulo" });

test("spreadsheets: Notion events import with review, CSV export and stock import", async ({ page }) => {
  const origin = process.env.APP_ORIGIN || "http://localhost:3000";
  const headers = { origin, "x-doodallery-request": "1" };
  const handle = "sheet-" + crypto.randomUUID().slice(0, 8);
  const http = page.request;
  expect(
    (
      await http.post("/api/auth/register", {
        headers,
        data: { email: handle + "@example.test", password: "test-sheet-password", displayName: "Sheet artist", accept: true },
      })
    ).status(),
  ).toBe(201);
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Sheet studio", language: "en" } })).json();
  const site = await (await http.get("/api/sites/" + id)).json();
  expect((await http.put("/api/sites/" + id, { headers, data: { version: site.version, draft: { ...site.draft, step: 7 } } })).ok()).toBeTruthy();

  // 1. Events → Import → the Notion CSV.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=events");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Import events" });
  await dialog.getByLabel("Spreadsheet file").setInputFiles({
    name: "Feiras.csv",
    mimeType: "text/csv",
    buffer: readFileSync("docs/Exemplo de planilha de eventos.csv"),
  });

  // 2. Columns: suggestions are filled in; the fee column is the artist's call.
  await expect(dialog.getByLabel("Column for Name")).toHaveValue("Name");
  await expect(dialog.getByLabel("Column for Event dates")).toHaveValue("Dia do Evento");
  await expect(dialog.getByLabel("Column for Application fee")).toHaveValue("");
  await expect(dialog).toContainText("Not imported: Caixa de seleção., Valor da Inscrição");
  await dialog.getByLabel("Column for Booth price").selectOption("Valor da Inscrição");
  await expect(dialog.getByRole("region", { name: "Values of Status" }).getByLabel("Aceita e pago")).toHaveValue("paid");
  await expect(dialog.getByRole("region", { name: "Preview" }).getByRole("status")).toHaveText("17 ready · 2 with a cell left out");
  await dialog.getByRole("button", { name: "Check 17 rows" }).click();

  // 3. Review: what the server found.
  await expect(dialog.getByText("To import").locator("..")).toContainText("17");
  await dialog.getByRole("button", { name: "Cells left out" }).click();
  const rows = dialog.getByRole("list", { name: "Rows" });
  await expect(rows).toContainText("Anime Friends");
  await expect(rows).toContainText("left out: Contact");
  await expect(rows).toContainText("left out: Table size");
  await dialog.getByRole("button", { name: "Import 17 rows" }).click();
  await expect(dialog.getByRole("status")).toContainText("Imported 17 rows.");
  await dialog.getByRole("button", { name: "Done" }).click();

  // The sheet shows them (all of them, past included).
  await page.getByLabel("Which events").selectOption("all");
  await expect(page.getByLabel("Status of Bunka matsuri")).toHaveValue("paid");
  const events = (await (await http.get("/api/sites/" + id + "/planner/events?scope=all")).json()).events as { name: string; boothPrice: number | null }[];
  expect(events).toHaveLength(17);
  expect(events.find((e) => e.name === "FJTAON")!.boothPrice).toBe(45000);

  // 4. Export the events as CSV.
  await page.getByRole("button", { name: "Export", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Export a spreadsheet" }).getByLabel("Excel (.xlsx)")).toBeDisabled();
  const download = page.waitForEvent("download");
  await page.getByRole("dialog", { name: "Export a spreadsheet" }).getByRole("link", { name: "Download" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^doodallery-events-\d{4}-\d{2}-\d{2}\.csv$/);
  const csv = readFileSync(await file.path(), "utf8");
  expect(csv).toContain("Bunka matsuri");
  expect(csv.split("\n")[0]).toContain("Booth price");

  // 5. Stock rows become one item with two variants.
  await page.goto("/studio?tab=inventory");
  await page.getByRole("button", { name: "Import", exact: true }).click();
  const stock = page.getByRole("dialog", { name: "Import stock" });
  await stock.getByLabel("Spreadsheet file").setInputFiles({
    name: "estoque.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Produto;Tamanho;Preço;Estoque\nMoth print;A4;40,00;12\nMoth print;A3;70,00;3\n"),
  });
  await expect(stock.getByLabel("Column for Item")).toHaveValue("Produto");
  await stock.getByRole("button", { name: "Check 2 rows" }).click();
  await stock.getByRole("button", { name: "Import 2 rows" }).click();
  await stock.getByRole("button", { name: "Done" }).click();
  const row = page.getByRole("region", { name: "Items" }).getByRole("row", { name: /Moth print/ });
  await expect(row).toContainText("15");
  await expect(row).toContainText("R$40.00 – R$70.00");
});
