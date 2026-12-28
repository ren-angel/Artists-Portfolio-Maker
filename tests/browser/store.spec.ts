import { expect, test } from "@playwright/test";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { newCreative, type Draft } from "@doodallery/shared";

/* Phase 7 (docs/BUSINESS-TOOLS-PLAN.md §6.1, E2E 2): the artist turns on
   manual orders in Shop, a buyer on a phone adds a stocked product to the
   cart and places an order (the unit is held), the artist confirms the
   payment in Business → Orders, the stock goes down, the sale is in the
   ledger and the public stock badge follows. Phase 8: turning on manual
   orders asks for a buyer contact and the seller terms; checkout and the
   order page show who sells, the right of withdrawal and the buyer terms.
   Set SHOTS=<folder> to keep screenshots. */

test.use({ timezoneId: "America/Sao_Paulo" });
test.setTimeout(180_000);

const origin = process.env.APP_ORIGIN || "http://localhost:3000";
const headers = { origin, "x-doodallery-request": "1" };
const shot = (name: string) => (process.env.SHOTS ? { path: join(process.env.SHOTS, name + ".png"), fullPage: true } : undefined);

async function letters() {
  const folder = join(process.env.LOCAL_DATA_DIR!, "mail");
  return Promise.all((await readdir(folder)).map(async (f) => JSON.parse(await readFile(join(folder, f), "utf8")) as { email: string; purpose: string; link?: string }));
}

test("store: manual order from the cart, confirmed in the studio, stock and ledger follow", async ({ page }) => {
  const http = page.request;
  const handle = "shop-" + crypto.randomUUID().slice(0, 8);
  const email = handle + "@example.test";
  expect((await http.post("/api/auth/register", { headers, data: { email, password: "test-store-password", displayName: "Moth artist", accept: true } })).status()).toBe(201);
  const token = (await letters()).find((m) => m.email === email && m.purpose === "verify")!.link!.split("#")[1];
  expect((await http.post("/api/auth/verify", { headers, data: { token } })).ok()).toBeTruthy();
  const { id } = await (await http.post("/api/sites", { headers, data: { handle, title: "Moth & Ink", language: "en" } })).json();
  const base = "/api/sites/" + id;

  // A physical product sold through the store, two units in stock with an exact badge.
  const product = crypto.randomUUID();
  const s = await (await http.get(base)).json();
  const draft = s.draft as Draft;
  draft.step = 7;
  draft.pages.push({
    id: product,
    title: "Moth print",
    slug: "moth-print",
    inNav: true,
    blocks: [],
    creative: { ...newCreative("product"), visible: true, sale: { price: 30, currency: "BRL", checkout: "", available: true, format: "physical", orders: true } },
  });
  const saved = await http.put(base, { headers, data: { version: s.version, draft } });
  expect(saved.ok()).toBeTruthy();
  const item = await (await http.post(base + "/inventory/items", { headers, data: { name: "Moth print", pageId: product, lowStockAt: 3, stockVisibility: "exact", variants: [{ initialStock: 2, priceCents: 4500 }] } })).json();
  const variant = item.variants[0].id as string;
  expect((await http.put(base + "/business/visibility", { headers, data: { stock: true } })).ok()).toBeTruthy();
  expect((await http.post(base + "/publish", { headers, data: { version: (await saved.json()).version } })).ok()).toBeTruthy();

  // 1. Shop: manual orders with a Pix key and free pickup.
  await page.setViewportSize({ width: 1360, height: 900 });
  await page.goto("/studio?tab=shop");
  const store = page.getByRole("region", { name: "Orders and payment" });
  await store.getByText("Manual orders on my site").click();
  await store.getByLabel("Pix key shown to buyers").fill("pix@moth.test");
  await store.getByLabel("Payment instructions").fill("Send the receipt on WhatsApp.");
  await store.getByLabel("Free pickup").check();
  await store.getByLabel("Where and when to pick up").fill("Feira Plana, booth 12");
  // Without a contact and the seller terms, manual orders are refused.
  const terms = store.getByRole("region", { name: "Seller terms" });
  await expect(terms).toContainText("You are the seller");
  await expect(terms.getByRole("link", { name: "Read the seller terms" })).toHaveAttribute("href", "/legal/store-seller");
  await store.getByRole("button", { name: "Save store settings" }).click();
  await expect(store.getByRole("alert")).toHaveText("Accept the seller terms to take manual orders.");
  await terms.getByLabel(/I have read and accept the seller terms/).check();
  await store.getByRole("button", { name: "Save store settings" }).click();
  await expect(store.getByRole("alert")).toHaveText("Add a contact email for buyers to take manual orders.");
  await store.getByLabel("Contact email for buyers").fill("hello@moth.test");
  await store.getByLabel("Seller details (optional)").fill("Moth & Ink · São Paulo");
  await page.screenshot(shot("1-store-settings"));
  await store.getByRole("button", { name: "Save store settings" }).click();
  await expect(store.getByRole("status")).toHaveText("Saved");
  await expect(terms).toHaveCount(0);
  await expect(store.getByText(/Seller terms accepted on .* · version 2026-12-draft/)).toBeVisible();

  // 2. A buyer on a phone: product page, cart, checkout.
  const buyer = await (await page.context().browser()!.newContext({ viewport: { width: 390, height: 844 }, locale: "en-US", baseURL: origin, timezoneId: "America/Sao_Paulo" })).newPage();
  await buyer.goto("/site/" + handle + "/moth-print");
  await expect(buyer.locator("[data-stock]")).toHaveText("Last 2 units");
  await expect(buyer.getByRole("heading", { name: "Moth print" }).locator("..")).toContainText("R$45.00");
  await buyer.getByRole("button", { name: "Add to cart" }).click();
  await expect(buyer.getByRole("link", { name: "Cart (1)" })).toBeVisible();
  await buyer.getByRole("link", { name: "Added · View cart" }).click();
  await expect(buyer).toHaveURL(/\/go\/cart/);
  await expect(buyer.getByRole("heading", { name: "Cart" })).toBeVisible();
  await buyer.getByLabel("Pick up").check();
  await buyer.getByLabel("Name").fill("Bia Buyer");
  await buyer.getByLabel("Email").fill("bia-" + handle + "@example.test");
  const before = buyer.getByRole("region", { name: "Before you order" });
  await expect(before).toContainText("Moth & Ink is the seller");
  await expect(before).toContainText("withdraw within 7 days");
  await expect(before).toContainText("hello@moth.test");
  await expect(before).toContainText("Moth & Ink · São Paulo");
  await expect(buyer.getByRole("link", { name: "buyer terms" })).toHaveAttribute("href", origin + "/legal/store-buyer");
  await buyer.getByLabel(/I accept the buyer terms/).check();
  await expect(buyer.getByText("Total").last().locator("..")).toContainText("R$45.00");
  await buyer.screenshot(shot("2-checkout-phone"));
  await buyer.getByRole("button", { name: "Place order" }).click();
  await expect(buyer).toHaveURL(/\/go\/orders\/[0-9a-f-]{36}\/[A-Za-z0-9_-]{43}$/);
  await expect(buyer.getByText("Awaiting payment")).toBeVisible();
  await expect(buyer.getByRole("region", { name: "How to pay" })).toContainText("pix@moth.test");
  await expect(buyer.getByText("Feira Plana, booth 12").first()).toBeVisible();
  const rights = buyer.getByRole("region", { name: "Seller and your rights" });
  await expect(rights).toContainText("withdraw within 7 days");
  await expect(rights.getByRole("link", { name: "hello@moth.test" })).toHaveAttribute("href", "mailto:hello@moth.test");
  await buyer.screenshot(shot("3-order-phone"));
  const orderUrl = buyer.url();
  // The unit is held: the cart is empty and the badge shows one left.
  const balance = async () => (await (await http.get(base + "/inventory/items/" + item.id)).json()).variants[0] as { stock: number; reserved: number };
  expect(await balance()).toMatchObject({ stock: 2, reserved: 1 });
  // The public badge is cached for up to 30 s; checkout always reads live stock.
  const badge = async (text: string) =>
    expect(async () => {
      await buyer.goto("/site/" + handle + "/moth-print");
      await expect(buyer.locator("[data-stock]")).toHaveText(text, { timeout: 1000 });
    }).toPass({ timeout: 45_000, intervals: [3000] });
  await badge("Last unit");
  await expect(buyer.getByRole("spinbutton", { name: "Quantity" })).toHaveAttribute("max", "1");

  // 3. Business → Orders: the artist confirms the payment.
  await page.goto("/studio");
  await page.getByRole("navigation", { name: "Artist studio" }).getByRole("button", { name: "Orders", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Orders" })).toBeVisible();
  await page.getByRole("button", { name: "#1" }).click();
  const dialog = page.getByRole("dialog", { name: "Order #1" });
  await expect(dialog).toContainText("Bia Buyer");
  await expect(dialog).toContainText("Feira Plana, booth 12");
  await expect(dialog).toContainText("Accepted the buyer terms · 2026-12-draft");
  await dialog.getByRole("button", { name: "Confirm payment" }).click();
  await expect(dialog.locator("[data-status]")).toHaveAttribute("data-status", "paid");
  await expect(dialog.getByRole("button", { name: "Picked up" })).toBeVisible();
  await page.screenshot(shot("4-orders"));

  // Stock down, sale in the ledger, public badge and order page follow.
  expect(await balance()).toMatchObject({ stock: 1, reserved: 0 });
  const entries = (await (await http.get(base + "/ledger/entries")).json()).entries as { amount: number; source: string; variantId: string | null }[];
  expect(entries.filter((e) => e.source === "store").map((e) => [e.amount, e.variantId])).toEqual([[4500, variant]]);
  await badge("Last unit");
  await buyer.goto(orderUrl);
  await expect(buyer.getByText("Paid", { exact: true })).toBeVisible();
  await expect(buyer.getByRole("region", { name: "How to pay" })).toHaveCount(0);

  // 4. Pickup closes the order.
  await dialog.getByRole("button", { name: "Picked up" }).click();
  await expect(dialog.locator("[data-status]")).toHaveAttribute("data-status", "delivered");

  // 5. The buyer terms open on the platform, marked as a draft.
  await buyer.goto(origin + "/legal/store-buyer");
  await expect(buyer.getByRole("heading", { level: 1, name: "Buying from an artist's store" })).toBeVisible();
  await expect(buyer.getByRole("note")).toContainText("DRAFT pending review");
  await expect(buyer.getByRole("heading", { name: "Right of withdrawal (7 days)" })).toBeVisible();
  await buyer.screenshot(shot("5-buyer-terms"));
  await buyer.context().close();
});
