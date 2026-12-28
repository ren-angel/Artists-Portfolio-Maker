import type { Shipping, ShippingChoice } from "@doodallery/shared";

/* Store money, pure and in integer minor units (§3). The server recomputes
   every total from live prices; the cart in the browser is never trusted. */

export type Coupon = { percentBps: number | null; amountCents: number | null };

/** A percent discount rounds half up; a fixed one never exceeds the subtotal. */
export function discountFor(subtotal: number, c: Coupon | null) {
  if (!c) return 0;
  if (c.percentBps !== null) return Math.min(subtotal, Math.floor((subtotal * c.percentBps + 5000) / 10000));
  return Math.min(subtotal, c.amountCents ?? 0);
}

/** Shipping for a choice, or the issue that blocks it. Orders with only
    digital items ship nothing and ignore the choice. */
export function shippingFor(s: Shipping, choice: ShippingChoice, physical: boolean): { cents: number } | { issue: string } {
  if (!physical) return { cents: 0 };
  if (choice.method === "none") return { issue: "shipping_required" };
  if (choice.method === "pickup") return s.pickup ? { cents: 0 } : { issue: "shipping_unavailable" };
  const fee = s.byState[choice.state] ?? s.flat;
  return fee === null || fee === undefined ? { issue: "shipping_unavailable" } : { cents: fee };
}

/** Splits `total` across `weights` in proportion, by largest remainder: the
    parts are whole and always add up to `total` exactly. Zero weights get
    nothing; with no weight at all everything goes to the first part. */
export function allocate(total: number, weights: number[]): number[] {
  if (!weights.length) return [];
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map((_, i) => (i === 0 ? total : 0));
  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, r: e - Math.floor(e) })).sort((a, b) => b.r - a.r || a.i - b.i);
  for (const o of order) {
    if (left <= 0) break;
    parts[o.i]++;
    left--;
  }
  return parts;
}

/** What each line really earned: its gross minus its share of the discount. */
export function netLines(gross: number[], discount: number) {
  const shares = allocate(discount, gross);
  return gross.map((g, i) => g - shares[i]);
}

/** How a refund splits over what is still refundable on each part (items
    net of discount, then shipping). Fails when it exceeds the remainder. */
export function allocateRefund(amount: number, refundable: number[]) {
  const left = refundable.reduce((a, b) => a + b, 0);
  if (amount <= 0 || amount > left) return null;
  const parts = allocate(amount, refundable);
  // Rounding can push one part above its remainder; move the excess along.
  let excess = 0;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] > refundable[i]) {
      excess += parts[i] - refundable[i];
      parts[i] = refundable[i];
    }
  }
  for (let i = 0; excess > 0 && i < parts.length; i++) {
    const room = refundable[i] - parts[i];
    const take = Math.min(room, excess);
    parts[i] += take;
    excess -= take;
  }
  return parts;
}
