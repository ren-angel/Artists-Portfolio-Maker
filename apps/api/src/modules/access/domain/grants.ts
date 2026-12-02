import type { ProtectedKind } from "@doodallery/shared";

/* Access grants for protected pages and galleries. A grant is a signed,
   expiring statement "this browser may see item I of site S at protection
   version V (through link L)". It is stored only in the visitor's cookie;
   the server re-checks the version and link on every use, so changing the
   password, removing protection or revoking the link ends it at once. */

export type Grant = { s: string; k: ProtectedKind; i: string; v: number; l: string | null; e: number };
export const GRANT_DAYS = 7;
export const GRANT_PURPOSE = "access-grant-v1";

/** One cookie per item keeps each grant independently replaceable. */
export const grantCookie = (item: string) => "dga_" + item.replace(/-/g, "").slice(0, 16);
export const isGrantCookie = (name: string) => /^dga_[0-9a-f]{16}$/.test(name);

export type ProtectionState = { kind: ProtectedKind; id: string; version: number };

/** Whether a decoded grant still opens an item. */
export function grantOpens(
  g: Grant | null,
  site: string,
  nowSeconds: number,
  items: ProtectionState[],
  revokedLinks: Set<string>,
) {
  if (!g || g.s !== site || g.e <= nowSeconds) return false;
  const item = items.find((i) => i.kind === g.k && i.id === g.i);
  if (!item || item.version !== g.v) return false;
  return !(g.l && revokedLinks.has(g.l));
}

/** Pages and galleries that stay locked for a visitor holding `opened`. */
export function lockedSets(items: ProtectionState[], opened: Set<string>, home: string) {
  const locked = items.filter((i) => !opened.has(i.kind + ":" + i.id) && !(i.kind === "page" && i.id === home));
  return {
    pages: locked.filter((i) => i.kind === "page").map((i) => i.id),
    galleries: locked.filter((i) => i.kind === "gallery").map((i) => i.id),
  };
}
