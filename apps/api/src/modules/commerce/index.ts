/* Store (phase 7): settings, coupons, manual orders with stock holds, the
   artist's payment confirmation, shipping, refunds recorded by the artist
   and the buyer's order page. The platform never takes the money. The
   ledger is reached only through the SaleRecorder port given at the
   composition root; commerce imports neither ledger nor billing. */
export { commerceRoutes } from "./presentation/commerce.routes.ts";
export { assertNoOpenOrders, expireOrders, pruneOrders, type SaleRecorder } from "./application/orders.ts";
