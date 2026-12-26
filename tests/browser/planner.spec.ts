import { expect, test } from "@playwright/test";

/* Business → Events (phase 1): create an event, edit it inline in the
   sheet, move it on the Kanban (valid targets only), see it on the
   calendar, record a past fair, and the time zone filled from the browser. */

test.use({ timezoneId: "America/Recife" });

test("planner events: sheet, board, calendar and past fairs", async ({ page }) => {
  const origin = process.env.APP_ORIGIN || "http://localhost:3000";
  const headers = { origin, "x-doodallery-request": "1" };
  const handle = "planner-" + crypto.randomUUID().slice(0, 8);
  const http = page.request;
  expect(
    (
      await http.post("/api/auth/register", {
        headers,
        data: { email: handle + "@example.test", password: "test-planner-password", displayName: "Planner artist", accept: true },
      })
    ).status(),
  ).toBe(201);
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Planner studio", language: "en" } })).json();
  const site = await (await http.get("/api/sites/" + id)).json();
  expect((await http.put("/api/sites/" + id, { headers, data: { version: site.version, draft: { ...site.draft, step: 7 } } })).ok()).toBeTruthy();
  const events = "/api/sites/" + id + "/planner/events";
  const find = async (name: string) =>
    ((await (await http.get(events)).json()).events as { name: string; status: string; city: string; boothPrice: number | null }[]).find((e) => e.name === name);

  // A day in the middle of next month keeps the event upcoming and visible after one "next month" click.
  const now = new Date();
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 15)).toISOString().slice(0, 10);

  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio");
  const nav = page.getByRole("navigation", { name: "Artist studio" });
  await nav.getByRole("button", { name: "Events", exact: true }).click();
  await expect(page).toHaveURL(/tab=events/);
  await expect(page.getByRole("heading", { level: 1, name: "Events and open calls" })).toBeVisible();
  await expect(page.getByText("No events yet")).toBeVisible();
  await expect(page.getByText("0 of 15 active")).toBeVisible();

  // The browser's zone was saved on the first studio visit.
  await expect.poll(async () => (await (await http.get("/api/sites/" + id + "/business")).json()).timeZone).toBe("America/Recife");

  // Create, then fill fees in the detail dialog.
  await page.getByRole("button", { name: "New event" }).first().click();
  await page.getByLabel("Name").fill("Zine Fest");
  await page.getByLabel("Starts").fill(next);
  await page.getByRole("button", { name: "Add", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Zine Fest" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Booth price").fill("180,50");
  await dialog.getByLabel("Organizer").fill("Coletivo Tinta");
  await dialog.getByLabel("Table size").fill("1,40x0,6");
  await dialog.getByLabel("Opens at (optional)").fill("10:00");
  await dialog.getByLabel("Closes at (optional)").fill("18:00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await find("Zine Fest"))?.boothPrice).toBe(18050);
  const saved = (await find("Zine Fest")) as unknown as { boothSize: string; startTime: string; endTime: string };
  expect([saved.boothSize, saved.startTime, saved.endTime]).toEqual(["1,40x0,6", "10:00", "18:00"]);
  await expect(page.getByText("1 of 15 active")).toBeVisible();

  // Inline edit in the sheet saves on blur.
  const city = page.getByRole("textbox", { name: "City" }).first();
  await city.fill("Olinda");
  await city.press("Enter");
  await expect.poll(async () => (await find("Zine Fest"))?.city).toBe("Olinda");
  // The status menu offers only valid moves.
  const status = page.getByRole("combobox", { name: "Status of Zine Fest" });
  await expect(status.locator("option")).toHaveText(["Interested", "→ Open call", "→ Applied", "→ Didn't apply", "→ Canceled"]);

  // Board: dropping on an invalid column does nothing; a valid one moves it.
  await page.getByRole("tab", { name: "Board" }).click();
  const card = page.getByRole("listitem").filter({ hasText: "Zine Fest" }).first();
  await card.dragTo(page.getByRole("region", { name: "Confirmed" }));
  await page.waitForTimeout(500);
  expect((await find("Zine Fest"))?.status).toBe("interest");
  await card.dragTo(page.getByRole("region", { name: "Applied" }));
  await expect.poll(async () => (await find("Zine Fest"))?.status).toBe("applied");
  await expect(page.getByRole("region", { name: "Applied" }).getByText("Zine Fest")).toBeVisible();
  // Keyboard alternative on the card.
  await page.getByRole("combobox", { name: "Move Zine Fest" }).selectOption("awaiting_result");
  await expect.poll(async () => (await find("Zine Fest"))?.status).toBe("awaiting_result");

  // Calendar shows the event on its month.
  await page.getByRole("tab", { name: "Calendar", exact: true }).click();
  await page.getByRole("button", { name: "Next month" }).click();
  await expect(page.getByRole("button", { name: "Zine Fest" })).toBeVisible();
  await page.getByRole("tab", { name: "List" }).click();
  await expect(page.getByText("Olinda")).toBeVisible();

  // A past fair appears in the record of past fairs.
  expect((await http.post(events, { headers, data: { name: "Spring Market", startsOn: "2024-04-06", endsOn: "2024-04-07", status: "attended", resultNotes: "Small prints sold best." } })).status()).toBe(201);
  await page.reload();
  await page.getByRole("tab", { name: "Past fairs" }).click();
  await expect(page.getByRole("heading", { name: "Spring Market" })).toBeVisible();
  await expect(page.getByText("Small prints sold best.")).toBeVisible();
  await expect(page.getByText("1 of 15 active")).toBeVisible();
});
