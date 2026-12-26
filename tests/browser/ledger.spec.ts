import { expect, test } from "@playwright/test";
import sharp from "sharp";

/* E2E 1 (docs/BUSINESS-TOOLS-PLAN.md §11, phase 3): create an event, apply,
   pay, attend, record the booth as an expense and sales from the phone,
   then see it all on the dashboard and in Sales and metrics. */

test.use({ timezoneId: "America/Sao_Paulo" });

test("ledger: event → apply → pay → attend → sales → dashboard", async ({ page }) => {
  const origin = process.env.APP_ORIGIN || "http://localhost:3000";
  const headers = { origin, "x-doodallery-request": "1" };
  const handle = "ledger-" + crypto.randomUUID().slice(0, 8);
  const http = page.request;
  expect(
    (
      await http.post("/api/auth/register", {
        headers,
        data: { email: handle + "@example.test", password: "test-ledger-password", displayName: "Ledger artist", accept: true },
      })
    ).status(),
  ).toBe(201);
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Ledger studio", language: "en" } })).json();
  const site = await (await http.get("/api/sites/" + id)).json();
  expect((await http.put("/api/sites/" + id, { headers, data: { version: site.version, draft: { ...site.draft, step: 7 } } })).ok()).toBeTruthy();
  const events = "/api/sites/" + id + "/planner/events";
  const find = async () => ((await (await http.get(events + "?scope=all")).json()).events as { id: string; name: string; status: string; paymentStatus: string }[]).find((e) => e.name === "Book Fair");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  // 1. Create the event with a booth price.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=events");
  await page.getByRole("button", { name: "New event" }).first().click();
  await page.getByLabel("Name").fill("Book Fair");
  await page.getByLabel("Starts").fill(today);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Book Fair" });
  await dialog.getByLabel("Booth price").fill("150,00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();

  // 2. Apply, get approved, pay, confirm and attend — through the sheet's status menu.
  const status = page.getByRole("combobox", { name: "Status of Book Fair" });
  for (const next of ["applied", "approved", "paid", "confirmed", "attended"]) {
    await status.selectOption(next);
    await expect.poll(async () => (await find())?.status).toBe(next);
  }
  const event = (await find())!;
  expect(event.paymentStatus).toBe("paid");

  // 3. The event's result: nothing sold yet; record the booth as an expense once.
  await page.goto("/studio?tab=events&event=" + event.id);
  const result = page.getByRole("dialog", { name: "Book Fair" }).getByRole("region", { name: "Result" });
  await expect(result).toContainText("Booth R$150.00");
  await result.getByRole("button", { name: "Record booth as expense" }).click();
  await expect(result.getByText("Recorded as expense")).toBeVisible();
  await expect(result).toContainText("-R$150.00");

  // 4. Quick entry on the phone, with the fair preselected from the event.
  await page.setViewportSize({ width: 390, height: 844 });
  await result.getByRole("button", { name: "Record sales for this event" }).click();
  await expect(page).toHaveURL(/tab=quick&event=/);
  const quick = page.getByRole("form", { name: "Quick entry" });
  await expect(quick.getByLabel("I'm at")).toHaveValue(event.id);
  await quick.getByLabel("Amount").fill("45,00");
  await quick.getByRole("button", { name: "One more" }).click();
  await quick.getByRole("button", { name: "One more" }).click();
  await quick.getByLabel("What (optional)").fill("Zines");
  await quick.getByRole("button", { name: "Record sale" }).click();
  await expect(quick.getByRole("status")).toHaveText("Recorded: Sale R$45.00");
  await quick.getByLabel("Amount").fill("20");
  await quick.getByRole("button", { name: "Record sale" }).click();
  await quick.getByRole("radio", { name: "Fee" }).click();
  await quick.getByLabel("Amount").fill("2,10");
  await quick.getByRole("button", { name: "Record fee" }).click();
  const todayList = page.getByRole("region", { name: "Today" });
  await expect(todayList.getByRole("listitem")).toHaveCount(4);
  await expect(todayList).toContainText("revenue R$65.00");
  // A mistake is undone in one tap.
  await todayList.getByRole("button", { name: "Undo R$2.10" }).click();
  await expect(todayList.getByRole("listitem")).toHaveCount(3);
  // The fair is remembered for the next visit.
  await page.goto("/studio?tab=quick");
  await expect(page.getByRole("form", { name: "Quick entry" }).getByLabel("I'm at")).toHaveValue(event.id);

  // 5. The dashboard shows it.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=business");
  await expect(page.getByRole("heading", { level: 1, name: "Dashboard" })).toBeVisible();
  await expect(page.getByText("Revenue", { exact: true }).first().locator("..")).toContainText("R$65.00");
  await expect(page.getByText("Profit", { exact: true }).first().locator("..")).toContainText("-R$85.00");
  await expect(page.getByText("Average sale", { exact: true }).locator("..")).toContainText("R$32.50");
  const ranking = page.getByRole("heading", { name: "Events by profit" }).locator("..");
  await expect(ranking).toContainText("Book Fair");
  await expect(ranking).toContainText("-R$85.00");
  await expect(page.getByRole("heading", { name: "Costs by category" }).locator("..")).toContainText("Booth");
  // The free plan offers no comparison.
  await expect(page.getByRole("combobox", { name: "Compare with" })).toBeDisabled();
  await page.getByRole("button", { name: "Show as table" }).click();
  await expect(page.getByRole("table")).toContainText("R$65.00");

  // 6. Sales and metrics: the entries, an edit, and a private screenshot.
  await page.goto("/studio?tab=ledger");
  const entries = page.getByRole("region", { name: "Entries" });
  await expect(entries.getByRole("row")).toHaveCount(4);
  await page.getByRole("combobox", { name: "Filter by type" }).selectOption("expense");
  await expect(entries.getByRole("row")).toHaveCount(2);
  await page.getByRole("combobox", { name: "Filter by type" }).selectOption("");
  await entries.getByRole("button", { name: "Edit entry of R$20.00" }).click();
  const form = page.getByRole("form", { name: "Edit entry" });
  await form.getByLabel("Amount").fill("25,00");
  await form.getByRole("button", { name: "Save entry" }).click();
  await expect(form).toBeHidden();
  await expect(entries).toContainText("R$25.00");
  await expect(entries).toContainText("Profit -R$80.00");

  const png = await sharp({ create: { width: 60, height: 40, channels: 3, background: "#8ad" } }).png().toBuffer();
  await page.getByLabel("Screenshot file").setInputFiles({ name: "insights.png", mimeType: "image/png", buffer: png });
  const details = page.getByRole("form", { name: "Screenshot details" });
  await details.getByLabel("Platform").fill("Instagram");
  await details.getByRole("button", { name: "Add figure" }).click();
  await details.getByLabel("Figure name").fill("Followers");
  await details.getByLabel("Figure value").fill("1,200");
  await details.getByRole("button", { name: "Save details" }).click();
  await expect(details).toBeHidden();
  const shots = page.getByRole("region", { name: "Metric screenshots" });
  await expect(shots).toContainText("Followers: 1,200");
  await expect(shots).toContainText("1 of 20");
  const img = shots.getByRole("img").first();
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(60);
  // Another account cannot open it.
  const file = (await img.getAttribute("src"))!;
  const stranger = await page.context().browser()!.newContext({ baseURL: origin });
  expect((await stranger.request.get(file)).status()).toBe(401);
  await stranger.close();
});
