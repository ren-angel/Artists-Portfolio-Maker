import { z } from "zod";

/* Inventory: items (a print, a zine, a sticker pack) with variants (size,
   material, color), stock that only changes through movements, and fair
   kits sent to an event and checked back in. Stock is units at home;
   "away" is units out in a kit; "reserved" is held for store orders. */

export const movementKinds = [
  "receipt",
  "manual_sale",
  "store_sale",
  "reserve",
  "release",
  "to_event",
  "from_event",
  "adjustment",
  "loss",
  "return",
] as const;
export type MovementKind = (typeof movementKinds)[number];
/** Kinds the artist records by hand on the stock screen. Sales come from the
    ledger, kits from the kit screen and reservations from the store. */
export const manualMovementKinds = ["receipt", "adjustment", "loss", "return"] as const;
export type ManualMovementKind = (typeof manualMovementKinds)[number];

export const movementKindNames: Record<MovementKind, [string, string]> = {
  receipt: ["Stock in", "Entrada"],
  manual_sale: ["Sale", "Venda"],
  store_sale: ["Store sale", "Venda na loja"],
  reserve: ["Reserved", "Reservado"],
  release: ["Released", "Liberado"],
  to_event: ["Sent to fair", "Foi para a feira"],
  from_event: ["Back from fair", "Voltou da feira"],
  adjustment: ["Count adjustment", "Ajuste de contagem"],
  loss: ["Loss or damage", "Perda ou avaria"],
  return: ["Returned", "Devolvido"],
};

export const stockVisibilities = ["hidden", "badge", "exact"] as const;
export type StockVisibility = (typeof stockVisibilities)[number];

const text = (max: number) => z.string().trim().max(max);
const money = z.int().min(0).max(100_000_000).nullable();
export const variantOptions = z
  .object({ size: text(40), material: text(40), color: text(40) })
  .partial()
  .transform((o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v)) as { size?: string; material?: string; color?: string });
export type VariantOptions = z.infer<typeof variantOptions>;

export const variantFields = z.object({
  options: variantOptions,
  sku: text(60),
  costCents: money,
  priceCents: money,
  tracked: z.boolean(),
});
export const variantCreate = variantFields.partial().extend({
  /** Units already at home; recorded as a "stock in" movement. */
  initialStock: z.int().min(0).max(100_000).optional(),
});
export const variantPatch = variantFields.partial().extend({
  version: z.int().positive(),
  archived: z.boolean().optional(),
  position: z.int().min(0).max(1000).optional(),
});

export const itemFields = z.object({
  name: z.string().trim().min(1).max(120),
  sku: text(60),
  pageId: z.uuid().nullable(),
  artId: z.uuid().nullable(),
  lowStockAt: z.int().min(0).max(100_000).nullable(),
  stockVisibility: z.enum(stockVisibilities),
  notes: text(1000),
});
export const itemCreate = itemFields.partial().extend({
  name: itemFields.shape.name,
  /** At least the default variant is created; more can be given here. */
  variants: z.array(variantCreate).max(100).optional(),
});
export const itemPatch = itemFields.partial().extend({ version: z.int().positive(), archived: z.boolean().optional() });

export const movementCreate = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["receipt", "loss", "return"]),
    variantId: z.uuid(),
    quantity: z.int().min(1).max(100_000),
    note: text(300).optional(),
  }),
  /** A recount: the real number at home; the difference is recorded. */
  z.object({ kind: z.literal("adjustment"), variantId: z.uuid(), counted: z.int().min(0).max(100_000), note: text(300).optional() }),
]);

export const kitSend = z.object({
  lines: z.array(z.object({ variantId: z.uuid(), quantity: z.int().min(1).max(100_000) })).min(1).max(200),
});
/** Checking a kit back in: for each line, what came back, what sold and what
    was lost must add up to what is still out. */
export const kitReturn = z.object({
  lines: z
    .array(
      z.object({
        variantId: z.uuid(),
        back: z.int().min(0).max(100_000),
        sold: z.int().min(0).max(100_000),
        lost: z.int().min(0).max(100_000),
      }),
    )
    .min(1)
    .max(200),
});

export type InventoryVariant = z.infer<typeof variantFields> & {
  id: string;
  itemId: string;
  position: number;
  archived: boolean;
  version: number;
  stock: number;
  reserved: number;
  away: number;
  /** stock − reserved: what can still be sold online. */
  available: number;
};
export type InventoryItem = z.infer<typeof itemFields> & {
  id: string;
  archived: boolean;
  version: number;
  createdAt: string;
  variants: InventoryVariant[];
  /** Sums over the tracked variants that are not archived. */
  stock: number;
  away: number;
  available: number;
  badge: StockBadge;
};
export type StockBadge = "untracked" | "available" | "low" | "sold_out";
export type InventoryMovement = {
  id: string;
  variantId: string;
  itemId: string;
  itemName: string;
  variantLabel: string;
  kind: MovementKind;
  quantity: number;
  dStock: number;
  dAway: number;
  eventId: string | null;
  eventName: string | null;
  ledgerEntryId: string | null;
  note: string;
  actor: "user" | "system";
  createdAt: string;
};
export type KitLine = {
  variantId: string;
  itemId: string;
  itemName: string;
  variantLabel: string;
  sent: number;
  back: number;
  sold: number;
  lost: number;
  /** Still out at the fair. */
  away: number;
  /** At home now, what could still be sent. */
  stock: number;
};

/** "M · Cotton · Blue", or "" for the default variant. */
export const variantLabel = (o: VariantOptions | Record<string, string>) =>
  [o.size, o.material, o.color].filter(Boolean).join(" · ");
