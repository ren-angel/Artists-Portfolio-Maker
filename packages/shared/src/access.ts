import type { Draft } from "./index.ts";
import { cleanPageReferences } from "./index.ts";

/* Client access: an artist can protect a page or a gallery with a password
   or revocable private links. Protected items, and artwork that appears
   only inside them, are removed from what anonymous visitors, the sitemap,
   search and social previews receive. Pure functions shared by the API
   (snapshot filtering and image authorization) and the web app. */

export type ProtectedKind = "page" | "gallery";
export type Scope = `${ProtectedKind}:${string}`;
export type LockedItem = { kind: ProtectedKind; id: string; slug: string; title: string };

/** For each artwork in a snapshot, the pages and galleries that show it.
    Content is attributed to the item that owns it: a gallery block on a page
    attributes its artwork to the gallery, and cards that preview another
    page attribute the cover to that page. */
export function artworkScopes(d: Draft) {
  const scopes = new Map<string, Set<Scope>>();
  const add = (art: string | null | undefined, scope: Scope) => {
    if (!art) return;
    if (!scopes.has(art)) scopes.set(art, new Set());
    scopes.get(art)!.add(scope);
  };
  for (const g of d.galleries) {
    for (const a of g.artIds) add(a, `gallery:${g.id}`);
    add(g.cover, `gallery:${g.id}`);
  }
  const featured = d.artworks.filter((a) => a.featured).map((a) => a.id);
  for (const p of d.pages) {
    const own: Scope = `page:${p.id}`;
    const c = p.creative;
    if (c) {
      add(c.cover, own);
      c.artIds.forEach((a) => add(a, own));
      for (const h of c.chapters) {
        add(h.cover, own);
        h.artIds.forEach((a) => add(a, own));
      }
    }
    for (const b of p.blocks) {
      add(b.artId, own);
      add(b.bgArtId, own);
      if (b.type === "featured") featured.forEach((a) => add(a, own));
      if (b.type === "commissionPrices") for (const t of d.commissions.types) add(t.artId, own);
      if (b.type === "mailClub") add(d.club.artId, own);
    }
  }
  return scopes;
}

/** Whether an artwork with these scopes is visible when `locked` scopes are
    unavailable. Artwork shown by at least one open item stays public. */
export const visibleWith = (scopes: Set<Scope> | undefined, locked: Set<Scope>) =>
  !scopes || scopes.size === 0 || [...scopes].some((s) => !locked.has(s));

/** The snapshot an anonymous visitor (or a client holding some grants)
    receives. Locked pages and galleries disappear from navigation, blocks,
    cards and the artwork list, and are reported so the web app can render a
    password screen at their address. The home page is never protected. */
export function restrictDraft(snapshot: Draft, locked: { pages: string[]; galleries: string[] }) {
  const lockedScopes = new Set<Scope>([
    ...locked.pages.filter((id) => id !== snapshot.home).map((id) => `page:${id}` as Scope),
    ...locked.galleries.map((id) => `gallery:${id}` as Scope),
  ]);
  if (!lockedScopes.size) return { draft: snapshot, locked: [] as LockedItem[] };
  const d = structuredClone(snapshot);
  const scopes = artworkScopes(d);
  const items: LockedItem[] = [];
  const pageIds = new Set(locked.pages.filter((id) => id !== d.home));
  const galleryIds = new Set(locked.galleries);
  for (const p of d.pages)
    if (pageIds.has(p.id)) items.push({ kind: "page", id: p.id, slug: p.slug, title: p.title });
  for (const g of d.galleries)
    if (galleryIds.has(g.id)) items.push({ kind: "gallery", id: g.id, slug: g.slug, title: g.title });
  d.pages = d.pages.filter((p) => !pageIds.has(p.id));
  d.galleries = d.galleries.filter((g) => !galleryIds.has(g.id));
  for (const p of d.pages) {
    // A block pointing at a locked page would otherwise fall back to all pages.
    p.blocks = p.blocks.filter((b) => !(b.pageId && pageIds.has(b.pageId)) && !(b.galleryId && galleryIds.has(b.galleryId)));
    if (p.creative) p.creative.related = p.creative.related.filter((id) => !pageIds.has(id));
  }
  d.artworks = d.artworks.filter((a) => visibleWith(scopes.get(a.id), lockedScopes));
  cleanPageReferences(d);
  return { draft: d, locked: items };
}

/** Protection is a per-item setting; these are the slugs that address it. */
export function lockedRoute(locked: LockedItem[], path: string[]) {
  if (path.length === 2 && path[0] === "galleries")
    return locked.find((i) => i.kind === "gallery" && i.slug === path[1]);
  if (path.length === 1 || (path.length === 3 && path[1] === "chapters"))
    return locked.find((i) => i.kind === "page" && i.slug === path[0]);
  return undefined;
}

/** Share passwords: 8 to 128 characters. */
export const sharePassword = { min: 8, max: 128 } as const;
