import { STORE_MAX_LINES, STORE_MAX_QUANTITY, type CartLine } from "@doodallery/shared";

/* The cart lives in the browser (localStorage), one per portfolio address.
   It keeps titles and prices only to show them; the server prices every
   quote and order again from the live store. */

export type CartItem = CartLine & { title: string; unitCents: number; currency: string };

const EVENT = "doodallery-cart";
const keyOf = (base: string) => "doodallery-cart:" + (base || "/");

export function readCart(base: string): CartItem[] {
  try {
    const raw = JSON.parse(localStorage.getItem(keyOf(base)) ?? "[]");
    return Array.isArray(raw) ? (raw as CartItem[]).filter((i) => i && typeof i.pageId === "string" && i.quantity > 0) : [];
  } catch {
    return [];
  }
}

export function writeCart(base: string, items: CartItem[]) {
  localStorage.setItem(keyOf(base), JSON.stringify(items.slice(0, STORE_MAX_LINES)));
  dispatchEvent(new Event(EVENT));
}

export function addToCart(base: string, item: CartItem) {
  const items = readCart(base);
  const same = items.find((i) => i.pageId === item.pageId && i.variantId === item.variantId);
  if (same) same.quantity = Math.min(STORE_MAX_QUANTITY, same.quantity + item.quantity);
  else items.push(item);
  writeCart(base, items);
}

export function onCartChange(fn: () => void) {
  addEventListener(EVENT, fn);
  addEventListener("storage", fn);
  return () => {
    removeEventListener(EVENT, fn);
    removeEventListener("storage", fn);
  };
}

export const formatMoney = (lang: string, cents: number, currency: string) =>
  new Intl.NumberFormat(lang === "en" ? "en-US" : "pt-BR", { style: "currency", currency }).format(cents / 100);
