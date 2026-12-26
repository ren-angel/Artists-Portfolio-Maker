import { movementKindNames, variantLabel, type InventoryItem, type InventoryVariant, type MovementKind, type StockBadge } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";

/* Stock labels and the list shapes shared by the stock screen, the fair kit
   and the product pickers in the ledger. Money helpers come from the planner. */
export { centsInput, formatCents, formatDay, parseCents } from "../planner/model";

export type ItemList = { items: InventoryItem[]; quota: { used: number; limit: number }; variantLimit: number };
export type ProductPage = { id: string; title: string };

export const kindLabel = (l: Lang, k: MovementKind) => movementKindNames[k][l === "en" ? 0 : 1];

export const badgeLabel = (l: Lang, b: StockBadge) =>
  ({
    untracked: ["Not tracked", "Sem controle"],
    available: ["In stock", "Em estoque"],
    low: ["Low stock", "Estoque baixo"],
    sold_out: ["Sold out", "Esgotado"],
  })[b][l === "en" ? 0 : 1];

export const badgeTone: Record<StockBadge, string> = {
  untracked: "bg-ink/[0.06] text-ink/60",
  available: "bg-mint/50 text-ink/75",
  low: "bg-butter/70 text-ink/80",
  sold_out: "bg-coral/25 text-[#8a2f25]",
};

/** "Print A4 (M · Cotton)" or just the item name for its default variant. */
export const productLabel = (item: Pick<InventoryItem, "name">, v: Pick<InventoryVariant, "options">) => {
  const label = variantLabel(v.options);
  return label ? item.name + " (" + label + ")" : item.name;
};

/** Live variants of live items, as options for a product picker. */
export function productOptions(items: InventoryItem[]) {
  return items
    .filter((i) => !i.archived)
    .flatMap((i) =>
      i.variants
        .filter((v) => !v.archived)
        .map((v) => ({ id: v.id, label: productLabel(i, v), price: v.priceCents, tracked: v.tracked, available: v.available, away: v.away })),
    );
}
