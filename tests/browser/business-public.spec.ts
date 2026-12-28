import { expect, test } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { newCreative, type Draft } from "@doodallery/shared";

/* Phase 6 (docs/BUSINESS-TOOLS-PLAN.md §7, §11): the artist opens parts of
   the business in Business → Public visibility, adds the sections in the
   editor (which previews live data), publishes, and a visitor on a phone
   sees upcoming fairs, the fair history, rounded numbers and a stock badge,
   and nothing private. Set SHOTS=<folder> to keep screenshots. */

test.use({ timezoneId: "America/Sao_Paulo" });

const origin = process.env.APP_ORIGIN || "http://localhost:3000";
const headers = { origin, "x-doodallery-request": "1" };
const shot = (name: string) => (process.env.SHOTS ? { path: join(process.env.SHOTS, name + ".png"), fullPage: true } : undefined);

async function letters() {
  const folder = join(process.env.LOCAL_DATA_DIR!, "mail");
  return Promise.all((await readdir(folder)).map(async (f) => JSON.parse(await readFile(join(folder, f), "utf8")) as { email: string; purpose: string; link?: string }));
}

test("public business: visibility panel, editor sections with live preview, public page", async ({ page }) => {
  const http = page.request;
  const handle = "pub-" + crypto.randomUUID().slice(0, 8);
  const email = handle + "@example.test";
  expect((await http.post("/api/auth/register", { headers, data: { email, password: "test-public-password", displayName: "Fair artist", accept: true } })).status()).toBe(201);
  const token = (await letters()).find((m) => m.email === email && m.purpose === "verify")!.link!.split("#")[1];
  expect((await http.post("/api/auth/verify", { headers, data: { token } })).ok()).toBeTruthy();
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Moth & Ink", language: "en" } })).json();
  const day = (offset: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date(Date.now() + offset * 86_400_000));

  // A product page, two fairs, sales and a stock item linked to the page.
  const product = crypto.randomUUID();
  const s = await (await http.get("/api/sites/" + id)).json();
  const draft = s.draft as Draft;
  draft.step = 7;
  draft.pages.push({ id: product, title: "Moth zine", slug: "moth-zine", inNav: true, blocks: [], creative: { ...newCreative("product"), visible: true } });
  expect((await http.put("/api/sites/" + id, { headers, data: { version: s.version, draft } })).ok()).toBeTruthy();
  const base = "/api/sites/" + id;
  for (const data of [
    { name: "Feira Plana", status: "approved", startsOn: day(20), endsOn: day(21), startTime: "10:00", endTime: "18:00", city: "São Paulo", address: "Rua Augusta, 1", notes: "Booth by the window", boothPrice: 25000 },
    { name: "CCXP", status: "attended", startsOn: day(-400), endsOn: day(-398), city: "São Paulo", visibility: "public" },
  ])
    expect((await http.post(base + "/planner/events", { headers, data })).status()).toBe(201);
  for (const quantity of [600, 634])
    await http.post(base + "/ledger/entries", { headers, data: { kind: "sale", occurredOn: day(-3), amount: 98_765, quantity, channel: "event" } });
  expect((await http.post(base + "/inventory/items", { headers, data: { name: "Moth zine", pageId: product, lowStockAt: 3, variants: [{ initialStock: 2 }] } })).status()).toBe(201);

  // 1. Business → Public visibility: switch modules on, pick the event and the badge.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio");
  await page.getByRole("navigation", { name: "Artist studio" }).getByRole("button", { name: "Public visibility", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Public visibility" })).toBeVisible();
  for (const name of ["Upcoming events", "Fair history", "Numbers", "Stock badges"]) {
    const sw = page.getByRole("switch", { name });
    await expect(sw).toHaveAttribute("aria-checked", "false");
    await sw.click();
    await expect(sw).toHaveAttribute("aria-checked", "true");
  }
  await expect(page.getByText("Your site has no section for this yet.").first()).toBeVisible();
  const plana = page.getByRole("checkbox", { name: /Feira Plana/ });
  await expect(plana).not.toBeChecked();
  await plana.check();
  await expect(plana).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /CCXP/ })).toBeChecked();
  await page.getByLabel("Badge for Moth zine").selectOption("exact");
  await expect(page.getByLabel("Badge for Moth zine")).toHaveValue("exact");
  // The numbers preview is already rounded.
  await expect(page.getByRole("region", { name: "Numbers" })).toContainText("+1,200 pieces sold");
  await page.screenshot(shot("1-visibility"));

  // 2. Editor: add the three sections; the canvas shows live data.
  await page.goto("/studio?tab=editor");
  const read = async () => (await (await http.get("/api/sites/" + id)).json()) as { version: number; draft: Draft };
  for (const name of [/^Upcoming events/, /^Fair history/, /^Numbers/]) await page.getByRole("button", { name }).click();
  await expect.poll(async () => (await read()).draft.pages[0].blocks.map((b) => b.type).filter((t) => ["upcomingEvents", "pastEvents", "businessNumbers"].includes(t))).toEqual(["upcomingEvents", "pastEvents", "businessNumbers"]);
  const canvas = page.locator("[data-block]");
  await expect(canvas.filter({ hasText: "Feira Plana" })).toHaveCount(1);
  await expect(canvas.filter({ hasText: "CCXP" })).toHaveCount(1);
  await expect(canvas.filter({ hasText: "+1,200" })).toHaveCount(1);
  // Free: three numbers and no money. The money box is locked, a fourth is disabled.
  await expect(page.getByRole("checkbox", { name: /in sales/ })).toBeDisabled();
  await expect(page.getByRole("checkbox", { name: /cities/ })).toBeDisabled();
  await page.getByRole("checkbox", { name: /selling since/ }).uncheck();
  await page.getByRole("checkbox", { name: /cities/ }).check();
  await expect.poll(async () => (await read()).draft.pages[0].blocks.at(-1)?.metrics?.map((m) => m.key)).toEqual(["fairs", "pieces", "cities"]);
  await page.screenshot(shot("2-editor"));

  // 3. Publish, then a visitor on a phone.
  const current = await read();
  expect((await http.post(base + "/publish", { headers, data: { version: current.version } })).ok()).toBeTruthy();
  const visitor = await (await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", baseURL: origin, timezoneId: "America/Sao_Paulo" })).newPage();
  await visitor.goto("/site/" + handle);
  const main = visitor.locator("main").first();
  await expect(main.getByRole("heading", { name: "Where to find me" })).toBeVisible();
  await expect(main).toContainText("Feira Plana");
  await expect(main).toContainText("Rua Augusta, 1 · São Paulo");
  await expect(main).toContainText("10:00–18:00");
  await expect(main.getByRole("heading", { name: "Fairs and events" })).toBeVisible();
  await expect(main).toContainText("CCXP");
  await expect(main).toContainText("+1,200");
  await expect(main).toContainText("pieces sold");
  await expect(main).toContainText("Figures reported by the artist.");
  for (const hidden of ["Booth by the window", "in sales", "selling since"]) await expect(main).not.toContainText(hidden);
  await visitor.screenshot(shot("3-public-phone"));
  await visitor.goto("/site/" + handle + "/moth-zine");
  await expect(visitor.locator("[data-stock]")).toHaveText("Last 2 units");
  await visitor.screenshot(shot("4-product-phone"));
  await visitor.context().close();
});
