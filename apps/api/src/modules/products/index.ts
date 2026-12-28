/* Digital Products: seller-hosted checkout links on product pages and
   private wallpaper files delivered through expiring grants. SaaS billing
   credentials are never used for artist sales. Other contexts issue grants
   through the application functions exported here. */
export { productRoutes } from "./presentation/products.routes.ts";
export {
  issueManualGrant,
  issueOrderGrant,
  liveProduct,
  pagesWithFiles,
  resolveDownload,
  revokeOrderGrants,
  type GrantedFile,
} from "./application/grants.ts";
