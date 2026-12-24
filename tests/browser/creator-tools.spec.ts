import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { Draft } from "@doodallery/shared";

/* Main journeys for commission requests, series follows, the Mail Club and
   client access. Visitors use a phone-sized viewport. Mail is read from the
   local file adapter; billing is the mock provider. */

const origin = process.env.APP_ORIGIN || "http://localhost:3000";
const headers = { origin, "x-doodallery-request": "1" };
const phone = { width: 390, height: 844 };

async function letters() {
  const folder = join(process.env.LOCAL_DATA_DIR!, "mail");
  return Promise.all(
    (await readdir(folder)).map(async (f) => JSON.parse(await readFile(join(folder, f), "utf8")) as { email: string; purpose: string; link?: string; subject: string }),
  );
}

/** A verified artist on the Artist plan with one published site. */
async function artist(http: APIRequestContext) {
  const handle = "ct-" + crypto.randomUUID().slice(0, 8);
  const email = handle + "@example.test";
  expect((await http.post("/api/auth/register", { headers, data: { email, password: "test-creator-password", displayName: "Creator", accept: true } })).status()).toBe(201);
  const token = (await letters()).find((m) => m.email === email && m.purpose === "verify")!.link!.split("#")[1];
  expect((await http.post("/api/auth/verify", { headers, data: { token } })).ok()).toBeTruthy();
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Creator studio", language: "en" } })).json();
  const checkout = await (await http.post("/api/billing/checkout", { headers, data: { plan: "artist", cycle: "monthly", method: "card", taxId: "52998224725" } })).json();
  await http.post(`/api/billing/mock/${checkout.invoiceUrl.split("/").at(-1)}/confirm`, { headers, data: {} });
  const publish = async (change: (d: Draft) => void) => {
    const s = await (await http.get("/api/sites/" + id)).json();
    change(s.draft);
    const saved = await http.put("/api/sites/" + id, { headers, data: { version: s.version, draft: s.draft } });
    expect(saved.ok(), await saved.text()).toBeTruthy();
    expect((await http.post(`/api/sites/${id}/publish`, { headers, data: { version: (await saved.json()).version } })).ok()).toBeTruthy();
    return s.draft as Draft;
  };
  return { id, handle, email, publish };
}

async function visitor(page: Page) {
  const context = await page.context().browser()!.newContext({ viewport: phone, locale: "en-US", baseURL: origin });
  return context.newPage();
}

test("a visitor requests a commission from a card on a phone and the artist manages it", async ({ page }) => {
  const a = await artist(page.request);
  const type = crypto.randomUUID();
  await a.publish((d) => {
    d.commissions.status = "open";
    d.commissions.contacts.push({ kind: "email", label: "", value: a.email });
    d.commissions.types.push({ id: type, name: "Full-body", description: "Character in a scene", priceFrom: 200, priceTo: 350, turnaround: "", artId: null, visible: true });
    d.pages[0].blocks.push({ ...d.pages[0].blocks[0], id: crypto.randomUUID(), type: "commissionPrices", visible: true, heading: "", text: "" });
  });
  const v = await visitor(page);
  await v.goto("/site/" + a.handle);
  await v.getByRole("link", { name: /Request · Full-body/ }).click();
  const form = v.locator("form#request");
  await expect(form.getByLabel("Commission type")).toHaveValue(type);
  await expect(form.getByLabel("Name")).toBeFocused();
  const client = "client-" + crypto.randomUUID().slice(0, 6) + "@example.test";
  await form.getByLabel("Name").fill("Phone Client");
  await form.getByLabel("Email").fill(client);
  await form.getByLabel("Describe your idea").fill("My character holding an umbrella at night.");
  await form.getByLabel("Minimum").fill("200");
  await form.getByLabel("Reference links (optional, up to 5)").fill("https://example.test/ref.png");
  await form.getByRole("button", { name: "Send request" }).click();
  await expect(v.getByRole("status")).toContainText("Request sent");
  // Other channels stay available next to the form.
  await expect(v.getByText("Prefer another channel?")).toBeVisible();
  await expect.poll(async () => (await letters()).some((m) => m.email === client && m.purpose === "request_received")).toBeTruthy();
  await expect.poll(async () => (await letters()).some((m) => m.email === a.email && m.purpose === "request_notice")).toBeTruthy();

  await page.goto("/studio?tab=requests");
  const item = page.getByTestId("request").filter({ hasText: "Phone Client" });
  await expect(item).toContainText("Full-body");
  await item.getByRole("button", { name: /Phone Client/ }).click();
  await item.getByRole("button", { name: "Talking" }).click();
  await expect(item).toContainText("Talking");

  // Closing commissions disables the form but keeps the contacts.
  await a.publish((d) => void (d.commissions.status = "closed"));
  await v.goto("/site/" + a.handle);
  await expect(v.getByText("Commissions closed").first()).toBeVisible();
  // Playwright treats only form controls as disabled, not the fieldset itself.
  await expect(v.locator("form#request fieldset")).toHaveAttribute("disabled", "");
  await expect(v.locator("form#request").getByRole("textbox", { name: "Name" })).toBeDisabled();
  await expect(v.getByRole("link", { name: /Email/ }).first()).toBeVisible();
  await v.context().close();
});

test("a phone reader follows a series, confirms by email and can leave the Mail Club separately", async ({ page }) => {
  const a = await artist(page.request);
  const series = crypto.randomUUID();
  await a.publish((d) => {
    d.club = { ...d.club, mode: "digital", title: "Studio letters", frequency: "Monthly", description: "Sketches and news." };
    d.pages[0].blocks.push({ ...d.pages[0].blocks[0], id: crypto.randomUUID(), type: "mailClub", visible: true, heading: "", text: "" });
    d.pages.push({
      id: series,
      title: "Night Ferry",
      slug: "night-ferry",
      inNav: true,
      blocks: [],
      creative: { kind: "comic", visible: true, featured: false, description: "", status: "", tags: [], fields: [], cover: null, artIds: [], related: [], chapters: [], link: "", follow: true },
    });
  });
  const reader = "reader-" + crypto.randomUUID().slice(0, 6) + "@example.test";
  const v = await visitor(page);
  await v.goto("/site/" + a.handle + "/night-ferry");
  await v.locator("form#follow").getByLabel("Email").fill(reader);
  await v.getByRole("button", { name: "Follow by email" }).click();
  await expect(v.getByRole("status")).toContainText("Almost there");
  await v.goto("/site/" + a.handle);
  await expect(v.getByText("Studio letters")).toBeVisible();
  await v.locator("form#club").getByLabel("Email").fill(reader);
  await v.getByRole("button", { name: "Join the Mail Club" }).click();
  await expect(v.getByRole("status")).toContainText("Almost there");

  for (const purpose of ["series_confirm", "club_confirm"]) {
    let link = "";
    await expect.poll(async () => (link = (await letters()).find((m) => m.email === reader && m.purpose === purpose)?.link ?? "")).not.toBe("");
    // Links differ only by #token: leave the page so the next one reloads.
    await v.goto("about:blank");
    await v.goto(link);
    await v.getByRole("button", { name: "Confirm" }).click();
    await expect(v.getByRole("button", { name: "Confirm" })).toHaveCount(0);
  }
  // The page lists every membership of this email on the site.
  await expect(v.getByTestId("membership").filter({ hasText: "Night Ferry" })).toContainText("Subscribed");
  await v.getByTestId("membership").filter({ hasText: "Mail Club" }).getByRole("button", { name: "Leave the Mail Club" }).click();
  await expect(v.getByTestId("membership").filter({ hasText: "Mail Club" })).toContainText("Not subscribed");
  await expect(v.getByTestId("membership").filter({ hasText: "Night Ferry" })).toContainText("Subscribed");

  // The studio can test a newsletter without sending it to the list.
  await page.goto("/studio?tab=audience");
  await page.getByLabel("Subject").fill("Hello readers");
  await page.getByLabel("Message (plain text)").fill("New sketches are up.");
  await page.getByRole("button", { name: "Preview" }).click();
  await expect(page.getByTestId("newsletter-preview")).toContainText("Leave the Mail Club");
  await page.getByRole("button", { name: "Send test to me" }).click();
  // The studio save indicator is also a status region; match the notice itself.
  await expect(page.getByRole("status").filter({ hasText: "Test sent only to" })).toContainText("Test sent only to " + a.email);
  expect((await letters()).filter((m) => m.purpose === "club_newsletter" && m.email === reader)).toHaveLength(0);
  await v.context().close();
});

test("a protected page asks for its password on a phone and its images need the same access", async ({ page }) => {
  const a = await artist(page.request);
  const http = page.request;
  const data = await readFile("tests/fixtures/placeholder.webp");
  const up = await (await http.post(`/api/sites/${a.id}/uploads`, { headers, data: { bytes: data.length } })).json();
  await http.put(`/api/sites/${a.id}/uploads/${up.id}`, { headers: { ...headers, "content-type": "application/octet-stream" }, data });
  const art = await (await http.post(`/api/sites/${a.id}/uploads/${up.id}/finish`, { headers, data: { title: "Proof" } })).json();
  const proofs = crypto.randomUUID();
  await a.publish((d) =>
    d.pages.push({
      id: proofs,
      title: "Client proofs",
      slug: "proofs",
      inNav: true,
      blocks: [{ ...d.pages[0].blocks[0], id: crypto.randomUUID(), type: "image", visible: true, artId: art.artId, heading: "", text: "" }],
    }),
  );
  expect((await http.put(`/api/sites/${a.id}/access/page/${proofs}`, { headers, data: { password: "client-secret-1" } })).ok()).toBeTruthy();

  const v = await visitor(page);
  const image = `/api/media/${a.id}/${art.assetId}/thumb`;
  expect((await v.request.get(image)).status()).toBe(404);
  await v.goto("/site/" + a.handle + "/proofs");
  await expect(v.getByRole("heading", { name: "Client proofs" })).toBeVisible();
  await v.getByLabel("Password").fill("not-the-password");
  await v.getByRole("button", { name: "Open", exact: true }).click();
  // Next.js adds its own route announcer with role=alert.
  await expect(v.getByRole("alert").filter({ hasText: "didn't work" })).toBeVisible();
  await v.getByLabel("Password").fill("client-secret-1");
  await v.getByRole("button", { name: "Open", exact: true }).click();
  await expect(v.locator("img").first()).toBeVisible();
  expect((await v.request.get(image)).status()).toBe(200);
  // Protected pages are not indexed.
  await expect(v.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await v.context().close();
});
