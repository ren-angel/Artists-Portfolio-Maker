import type { MovementKind, StockBadge } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Stock arithmetic, pure. A movement's kind fixes how it changes the three
   balances; the database checks the same table (0020) and keeps the balance
   with a trigger. Stock is units at home, away is units in a fair kit and
   reserved is held for store orders; available online is stock − reserved. */

export type Balance = { stock: number; reserved: number; away: number };
export type Deltas = Balance;

/** How a movement of `quantity` units changes each balance. Quantities are
    positive, except an adjustment, which carries its own sign. */
export function deltas(kind: MovementKind, quantity: number): Deltas {
  const q = quantity;
  switch (kind) {
    case "receipt":
    case "return":
    case "adjustment":
      return { stock: q, reserved: 0, away: 0 };
    case "manual_sale":
    case "loss":
      return { stock: -q, reserved: 0, away: 0 };
    case "store_sale":
      return { stock: -q, reserved: -q, away: 0 };
    case "reserve":
      return { stock: 0, reserved: q, away: 0 };
    case "release":
      return { stock: 0, reserved: -q, away: 0 };
    case "to_event":
      return { stock: -q, reserved: 0, away: q };
    case "from_event":
      return { stock: q, reserved: 0, away: -q };
  }
}

/** The balance after a movement, or 409 out_of_stock when any part would go
    negative or more would be reserved than is at home. */
export function applyMovement(b: Balance, kind: MovementKind, quantity: number): Balance {
  assert(quantity !== 0 && (kind === "adjustment" || quantity > 0), 400, "invalid_quantity");
  const d = deltas(kind, quantity);
  const next = { stock: b.stock + d.stock, reserved: b.reserved + d.reserved, away: b.away + d.away };
  assert(next.stock >= 0 && next.reserved >= 0 && next.away >= 0 && next.reserved <= next.stock, 409, "out_of_stock");
  return next;
}

export const available = (b: Balance) => b.stock - b.reserved;

/** The badge the studio (and later the public store) shows. */
export function stockBadge(avail: number, lowAt: number | null, tracked = true): StockBadge {
  if (!tracked) return "untracked";
  if (avail <= 0) return "sold_out";
  return lowAt !== null && avail <= lowAt ? "low" : "available";
}

/** True when a movement takes availability from above the low mark to at or
    below it: the moment to warn, once, instead of on every later sale. */
export function crossedLow(before: number, after: number, lowAt: number | null) {
  return lowAt !== null && before > lowAt && after <= lowAt;
}

/** A recount becomes an adjustment of the difference; null when nothing changes. */
export function recount(stock: number, counted: number) {
  const diff = counted - stock;
  return diff === 0 ? null : diff;
}

/** Checking a kit back in must account for every unit still out. */
export function assertKitLine(away: number, line: { back: number; sold: number; lost: number }) {
  assert(away > 0, 409, "nothing_to_return");
  assert(line.back + line.sold + line.lost === away, 400, "kit_mismatch");
}

export function assertItemQuota(used: number, limit: number) {
  assert(used < limit, 409, "item_limit");
}
export function assertVariantQuota(used: number, limit: number) {
  assert(used < limit, 409, "variant_limit");
}
