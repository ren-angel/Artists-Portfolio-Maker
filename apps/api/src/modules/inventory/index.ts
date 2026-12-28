/* Inventory: items and variants, stock that only changes through movements
   (balances kept by a database trigger), fair kits and low-stock notices.
   Reads planner events; the ledger links sales to it, never the reverse. */
export { inventoryRoutes } from "./presentation/inventory.routes.ts";
export { recordSaleStock, reverseSaleStock, variantFacts, type VariantFacts } from "./application/stock.ts";
export { importItems, itemKeys, itemsForExport, movementsForExport, type ImportedItem } from "./application/items.ts";
export { publicItemCount, publicStock } from "./application/public.ts";
export {
  holdForOrder,
  releaseHeld,
  restockFromOrder,
  sellAgain,
  sellHeld,
  storeVariants,
  type StoreLine,
  type StoreVariantRow,
} from "./application/orders.ts";
