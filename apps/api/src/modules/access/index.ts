/* Client Access: password and private-link protection of pages and
   galleries, signed access grants and the authorization of protected
   images. Protection applies to the active publication immediately. */
export { accessRoutes } from "./presentation/access.routes.ts";
export { lockedFor, assetOpen, isProtected, protectionOf } from "./application/access.ts";
export { isGrantCookie, grantCookie, grantOpens, lockedSets, GRANT_DAYS } from "./domain/grants.ts";
