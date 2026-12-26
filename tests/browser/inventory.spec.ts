import { expect, test } from "@playwright/test";

/* Phase 4 (docs/BUSINESS-TOOLS-PLAN.md §11): create a stock item with a
   variant, move stock with a reason, send a fair kit from the event, sell
   from it on the phone, check the kit back in, and see low stock on the
   dashboard and in the notices. */

test.use({ timezoneId: "America/Sao_Paulo" });

test("stock: item, variants, movements, fair kit, sale with product and low-stock notice", async ({ page }) => {
  const origin = process.env.APP_ORIGIN || "http://localhost:3000";
  const headers = { origin, "x-doodallery-request": "1" };
  const handle = "stock-" + crypto.randomUUID().slice(0, 8);
  const http = page.request;
  expect(
    (
      await http.post("/api/auth/register", {
        headers,
        data: { email: handle + "@example.test", password: "test-stock-password", displayName: "Stock artist", accept: true },
      })
    ).status(),
  ).toBe(201);
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Stock studio", language: "en" } })).json();
  const site = await (await http.get("/api/sites/" + id)).json();
  expect((await http.put("/api/sites/" + id, { headers, data: { version: site.version, draft: { ...site.draft, step: 7 } } })).ok()).toBeTruthy();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
  const items = async () => (await (await http.get("/api/sites/" + id + "/inventory/items")).json()).items as { id: string; stock: number; away: number; variants: { id: string; options: { size?: string }; stock: number }[] }[];

  // 1. Create an item with 8 at home and a warning at 3.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio");
  await page.getByRole("navigation", { name: "Artist studio" }).getByRole("button", { name: "Stock", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Stock" })).toBeVisible();
  await expect(page.getByText("No items yet")).toBeVisible();
  await page.getByRole("button", { name: "New item" }).first().click();
  const create = page.getByRole("form", { name: "New item" });
  await create.getByLabel("Name").fill("Moth print");
  await create.getByLabel("Units at home").fill("8");
  await create.getByLabel("Price").fill("40,00");
  await create.getByLabel("Unit cost").fill("9,50");
  await create.getByLabel("Warn at (optional)").fill("3");
  await create.getByRole("button", { name: "Create item" }).click();
  const dialog = page.getByRole("dialog", { name: "Moth print" });
  await expect(dialog).toContainText("8 at home · 0 at fairs · 8 available");

  // 2. A second variant, then a loss with a reason; both show in the history.
  await dialog.getByRole("button", { name: "Add variant" }).click();
  const variant = dialog.getByRole("form", { name: "New variant" });
  await variant.getByLabel("Size").fill("A3");
  await variant.getByLabel("Units at home").fill("2");
  await variant.getByRole("button", { name: "Save variant" }).click();
  await expect(dialog.getByRole("region", { name: "Variants" }).getByRole("row")).toHaveCount(3);
  const move = dialog.getByRole("region", { name: "Move stock" });
  await move.getByLabel("Variant").selectOption({ label: "Standard" });
  await move.getByLabel("Reason").selectOption("loss");
  await move.getByLabel("Quantity").fill("1");
  await move.getByLabel("Note").fill("Bent corner");
  await move.getByRole("button", { name: "Record" }).click();
  await expect(dialog.getByRole("region", { name: "History" })).toContainText("Bent corner");
  await expect(dialog).toContainText("9 at home");
  // Recording more than is at home is refused with a message.
  await move.getByLabel("Quantity").fill("50");
  await move.getByRole("button", { name: "Record" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Not enough units at home");
  await dialog.getByRole("button", { name: "Done" }).click();
  const row = page.getByRole("region", { name: "Items" }).getByRole("row", { name: /Moth print/ });
  await expect(row).toContainText("In stock");
  const item = (await items())[0];
  const standard = item.variants.find((v) => !v.options.size)!;

  // 3. A fair today: send 5 of the standard print from the event dialog.
  const fair = await (await http.post("/api/sites/" + id + "/planner/events", { headers, data: { name: "Zine Fest", startsOn: today, status: "confirmed" } })).json();
  await page.goto("/studio?tab=events&event=" + fair.id);
  const kit = page.getByRole("dialog", { name: "Zine Fest" }).getByRole("region", { name: "Fair kit" });
  await expect(kit).toContainText("Nothing sent to this fair yet.");
  await kit.getByRole("button", { name: "Send items" }).click();
  await kit.getByLabel("Units of Moth print", { exact: true }).fill("5");
  await kit.getByRole("button", { name: "Send to fair" }).click();
  await expect(kit.getByRole("row", { name: /Moth print/ })).toContainText("5");
  await expect.poll(async () => (await items())[0].away).toBe(5);

  // 4. On the phone at the fair: two sales of the print, no stock moves yet.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/studio?tab=quick&event=" + fair.id);
  const quick = page.getByRole("form", { name: "Quick entry" });
  await quick.getByLabel("Product (optional)").selectOption({ label: "Moth print · 5 at fairs" });
  await expect(quick.getByLabel("Amount")).toHaveValue("40.00");
  await quick.getByRole("button", { name: "One more" }).click();
  await quick.getByLabel("Amount").fill("80");
  await quick.getByRole("button", { name: "Record sale" }).click();
  await expect(quick.getByRole("status")).toHaveText("Recorded: Sale R$80.00");
  await expect(page.getByRole("region", { name: "Today" })).toContainText("Moth print · 2 pcs");
  // 8 − 1 lost − 5 sent = 2 at home; the fair sales wait for the check-in.
  expect((await items())[0].variants.find((v) => v.id === standard.id)!.stock).toBe(2);

  // 5. Check the kit in: "sold" comes suggested from those sales.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=events&event=" + fair.id);
  await kit.getByRole("button", { name: "Check kit in" }).click();
  await expect(kit.getByLabel("Sold · Moth print")).toHaveValue("2");
  await expect(kit.getByLabel("Back · Moth print")).toHaveValue("3");
  await kit.getByLabel("Back · Moth print").fill("2");
  await expect(kit).toContainText("must add up to 5");
  await kit.getByLabel("Lost · Moth print").fill("1");
  await kit.getByRole("button", { name: "Confirm check-in" }).click();
  await expect(kit.getByRole("row", { name: /Moth print/ })).toContainText("0");
  // 2 at home + 2 back = 4; still above the warning at 3.
  await expect.poll(async () => (await items())[0].variants.find((v) => v.id === standard.id)!.stock).toBe(4);

  // 6. A recount down to 3 crosses the warning: notice and dashboard.
  await page.goto("/studio?tab=inventory&item=" + item.id);
  const again = page.getByRole("dialog", { name: "Moth print" });
  const recount = again.getByRole("region", { name: "Move stock" });
  await recount.getByLabel("Variant").selectOption({ label: "Standard" });
  await recount.getByLabel("Reason").selectOption("adjustment");
  await recount.getByLabel("Counted at home").fill("3");
  await recount.getByRole("button", { name: "Record" }).click();
  await expect(again.getByRole("region", { name: "History" })).toContainText("Count adjustment");
  await again.getByRole("button", { name: "Done" }).click();
  await expect(row).toContainText("Low stock");

  await page.goto("/studio?tab=business");
  const low = page.getByRole("region", { name: "Low stock" });
  await expect(low).toContainText("Moth print");
  await expect(low).toContainText("3 left");
  await expect(page.getByRole("heading", { name: "Products by revenue" }).locator("..")).toContainText("R$80.00 · 2 pcs");

  await page.goto("/studio?tab=overview");
  const notices = page.getByRole("region", { name: /Notices/ });
  await notices.getByRole("button", { name: "Moth print is running low: 3 left" }).click();
  await expect(page).toHaveURL(new RegExp("tab=inventory&item=" + item.id));
  await expect(page.getByRole("dialog", { name: "Moth print" })).toBeVisible();
});
