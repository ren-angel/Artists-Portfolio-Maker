import { expect, test } from "@playwright/test";

/* Business → Events (phase 2): the minute job turns a deadline into a
   notice on the Overview that opens the event, the reminder rules save,
   a calendar feed serves the event, and an event downloads as .ics. Needs
   the API's in-process scheduler (SCHEDULER_INTERVAL_SECONDS > 0). */

test.use({ timezoneId: "America/Sao_Paulo" });

test("planner reminders, calendar feeds and .ics", async ({ page }) => {
  test.setTimeout(150_000);
  const origin = process.env.APP_ORIGIN || "http://localhost:3000";
  const headers = { origin, "x-doodallery-request": "1" };
  const handle = "remind-" + crypto.randomUUID().slice(0, 8);
  const http = page.request;
  expect(
    (
      await http.post("/api/auth/register", {
        headers,
        data: { email: handle + "@example.test", password: "test-planner-password", displayName: "Reminder artist", accept: true },
      })
    ).status(),
  ).toBe(201);
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Reminder studio", language: "en" } })).json();
  const site = await (await http.get("/api/sites/" + id)).json();
  expect((await http.put("/api/sites/" + id, { headers, data: { version: site.version, draft: { ...site.draft, step: 7 } } })).ok()).toBeTruthy();
  await http.put("/api/sites/" + id + "/business/time-zone", { headers, data: { timeZone: "America/Sao_Paulo" } });

  // Applications close tomorrow: the default 3-day reminder is already due.
  const tomorrow = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + 86_400_000));
  const fair = await (
    await http.post("/api/sites/" + id + "/planner/events", {
      headers,
      data: { name: "Haru Matsuri", status: "open_call", applicationCloses: tomorrow, startsOn: "2099-09-12" },
    })
  ).json();
  await expect
    .poll(async () => (await (await http.get("/api/sites/" + id + "/notices")).json()).unread, { timeout: 100_000, intervals: [3000] })
    .toBe(1);

  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=overview");
  const notices = page.getByRole("region", { name: /Notices/ });
  await expect(notices.getByText("Applications for Haru Matsuri close tomorrow")).toBeVisible();
  await notices.getByRole("button", { name: /Applications for Haru Matsuri close tomorrow/ }).click();
  await expect(page).toHaveURL(new RegExp("tab=events&event=" + fair.id));
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Haru Matsuri" })).toBeVisible();
  expect((await (await http.get("/api/sites/" + id + "/notices")).json()).unread).toBe(0);

  // The event downloads as .ics from the dialog.
  const href = await dialog.getByRole("link", { name: "Add to calendar (.ics)" }).getAttribute("href");
  const file = await http.get(href!);
  expect(file.headers()["content-type"]).toMatch(/^text\/calendar/);
  expect(await file.text()).toContain("SUMMARY:Applications close: Haru Matsuri");
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(page).toHaveURL(/\?tab=events$/);

  // Reminder rules: defaults, change one, save.
  await page.getByRole("tab", { name: "Reminders and calendar" }).click();
  const rules = page.getByRole("region", { name: "Reminders" });
  await expect(rules.getByText("These are the defaults.")).toBeVisible();
  await expect(rules.getByText("4 of 4 rules")).toBeVisible();
  await expect(rules.getByRole("button", { name: "Add rule" })).toBeDisabled();
  await expect(rules.getByLabel("Delivery").first()).toBeDisabled();
  await rules.getByLabel("Days").first().fill("5");
  await rules.getByRole("button", { name: "Save reminders" }).click();
  await expect(rules.getByText("Saved")).toBeVisible();
  const saved = await (await http.get("/api/sites/" + id + "/planner/reminders")).json();
  expect([saved.custom, saved.rules[0].kind, saved.rules[0].offsetDays]).toEqual([true, "application_closing", 5]);

  // A private feed: its address serves the events and can be shown again.
  const feeds = page.getByRole("region", { name: "Calendar subscriptions" });
  await feeds.getByRole("button", { name: "Create feed" }).click();
  const address = await feeds.getByLabel("Feed address").inputValue();
  expect(address).toMatch(/\/api\/calendar\/[A-Za-z0-9_-]{43}\.ics$/);
  await expect(feeds.getByRole("link", { name: "Add to Google Calendar" })).toHaveAttribute("href", /calendar\.google\.com.*webcal/);
  const feed = await (await page.context().request.get(address)).text();
  expect(feed).toContain("X-WR-CALNAME:My events");
  expect(feed).toContain("SUMMARY:Haru Matsuri");
  await feeds.getByRole("button", { name: "Hide address" }).click();
  await expect(feeds.getByLabel("Feed address")).toHaveCount(0);
  await feeds.getByRole("button", { name: "Show address" }).click();
  await expect(feeds.getByLabel("Feed address")).toHaveValue(address);
  await expect(feeds.getByText("1 of 1 feeds")).toBeVisible();
  await expect(feeds.getByText("You're using all your feeds.")).toBeVisible();
  // Deleting it kills the address.
  await feeds.getByRole("button", { name: "Delete My events" }).click();
  await expect(feeds.getByText("0 of 1 feeds")).toBeVisible();
  expect((await page.context().request.get(address)).status()).toBe(404);
});
