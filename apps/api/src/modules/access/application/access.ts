import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { artworkScopes, draftSchema, visibleWith, type ProtectedKind, type Scope } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { open, seal } from "../../../platform/crypto.ts";
import { GRANT_DAYS, GRANT_PURPOSE, grantCookie, grantOpens, lockedSets, type Grant, type ProtectionState } from "../domain/grants.ts";

/* Reads protection state and grants. Every public read and every image
   request of a site with protected items goes through here. */

export async function protectionOf(db: Database | Tx, site: string) {
  return rows<ProtectionState>(
    db,
    sql`select kind,item_id as id,version from protected_items where site_id=${site}`,
  );
}

/** The items a set of grant tokens opens, after re-checking versions and links. */
export async function openedBy(db: Database | Tx, env: Config, site: string, items: ProtectionState[], tokens: string[]) {
  const grants = tokens.slice(0, 40).map((t) => open<Grant>(env.INTERNAL_TOKEN, GRANT_PURPOSE, t));
  const links = [...new Set(grants.flatMap((g) => (g?.l ? [g.l] : [])))];
  const revoked = new Set(
    links.length
      ? (
          await rows<{ id: string }>(
            db,
            sql`select id from share_links where site_id=${site} and revoked_at is not null
              and id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(links)}::jsonb))`,
          )
        ).map((r) => r.id)
      : [],
  );
  const now = Math.floor(Date.now() / 1000);
  return new Set(grants.filter((g) => grantOpens(g, site, now, items, revoked)).map((g) => g!.k + ":" + g!.i));
}

/** Locked pages and galleries for a visitor, plus every protected item. */
export async function lockedFor(db: Database | Tx, env: Config, site: string, home: string, tokens: string[]) {
  const items = await protectionOf(db, site);
  if (!items.length) return { pages: [], galleries: [], protected: [] as ProtectionState[] };
  return { ...lockedSets(items, await openedBy(db, env, site, items, tokens), home), protected: items };
}

export function issueGrant(env: Config, g: Omit<Grant, "e">) {
  const value = seal(env.INTERNAL_TOKEN, GRANT_PURPOSE, { ...g, e: Math.floor(Date.now() / 1000) + GRANT_DAYS * 86400 });
  return { grant: value, cookie: grantCookie(g.i), maxAge: GRANT_DAYS * 86400 };
}

// Publication snapshots are immutable per revision ID, so their artwork
// scopes can be cached safely in-process.
const scopeCache = new Map<string, Map<string, Set<Scope>>>();
async function assetScopes(db: Database, site: string, revision: string) {
  const hit = scopeCache.get(revision);
  if (hit) return hit;
  const row = await first<{ snapshot: unknown }>(
    db,
    sql`select snapshot from revisions where site_id=${site} and id=${revision}`,
  );
  const result = new Map<string, Set<Scope>>();
  if (row) {
    const d = draftSchema.parse(row.snapshot);
    const byArt = artworkScopes(d);
    for (const a of d.artworks) {
      const scopes = byArt.get(a.id) ?? new Set<Scope>();
      const merged = result.get(a.assetId) ?? new Set<Scope>();
      // An asset with no scope at all is open; mark it explicitly.
      if (!scopes.size) merged.add("page:*" as Scope);
      for (const s of scopes) merged.add(s);
      result.set(a.assetId, merged);
    }
  }
  if (scopeCache.size >= 200) scopeCache.delete(scopeCache.keys().next().value!);
  scopeCache.set(revision, result);
  return result;
}

/** Whether a public asset of the active publication may be served to a
    visitor holding `tokens`. Assets shown only inside locked items are not. */
export async function assetOpen(db: Database, env: Config, site: string, asset: string, tokens: string[]) {
  const items = await protectionOf(db, site);
  if (!items.length) return { open: true, restricted: false };
  const s = await first<{ revision: string; home: string }>(
    db,
    sql`select published_id as revision,home from sites where id=${site}`,
  );
  if (!s?.revision) return { open: false, restricted: true };
  const locked = lockedSets(items, await openedBy(db, env, site, items, tokens), s.home);
  const lockedScopes = new Set<Scope>([
    ...locked.pages.map((id) => `page:${id}` as Scope),
    ...locked.galleries.map((id) => `gallery:${id}` as Scope),
  ]);
  const scopes = (await assetScopes(db, site, s.revision)).get(asset);
  const anonymous = new Set<Scope>(
    items.filter((i) => !(i.kind === "page" && i.id === s.home)).map((i) => `${i.kind}:${i.id}` as Scope),
  );
  return {
    open: visibleWith(scopes, lockedScopes),
    // Served only because of a grant: never cache publicly.
    restricted: !visibleWith(scopes, anonymous),
  };
}

export const isProtected = async (db: Database | Tx, site: string, kind: ProtectedKind, id: string) =>
  Boolean(await first(db, sql`select 1 from protected_items where site_id=${site} and kind=${kind} and item_id=${id}`));
