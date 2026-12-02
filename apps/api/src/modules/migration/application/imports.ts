import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { planImport, type ImportEntry } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { owned } from "../../tenancy/index.ts";
import { entitlement } from "../../entitlements/index.ts";
import { prune, usage } from "../../media/index.ts";
import { addImported, type ImportedItem } from "../../portfolio/index.ts";

/* Folder and ZIP imports. The studio unpacks the archive locally, the API
   plans which entries fit the plan, each accepted file goes through the
   normal upload pipeline and is recorded here, and committing creates a
   hidden draft gallery or project. Aborted or expired imports remove the
   artworks they created, so a failed import leaves nothing behind. */

export function importService(db: Database, env: Config) {
  return {
    async start(user: string, site: string, input: { kind: "gallery" | "project"; title: string; entries: ImportEntry[] }) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const { limits } = await entitlement(tx, env, user);
        const used = await usage(tx, s.id);
        const plan = planImport(input.entries, {
          maxFileBytes: limits.upload,
          remainingArtworks: Math.max(0, limits.artworks - used.art),
          remainingBytes: Math.max(0, limits.storage - used.bytes),
        });
        if (!plan.accepted.length) return { id: null, ...plan };
        const row = await first<{ id: string }>(
          tx,
          sql`insert into imports(site_id,kind,title,planned) values(${s.id},${input.kind},${input.title},${plan.accepted.length}) returning id`,
        );
        return { id: row!.id, ...plan };
      });
    },

    /** Records an artwork created by the upload pipeline for this import. */
    async record(user: string, site: string, id: string, artId: string, position: number) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const imp = await first<{ planned: number; n: number }>(
          tx,
          sql`select planned,(select count(*)::int from import_items i where (i.site_id,i.import_id)=(m.site_id,m.id)) n
            from imports m where site_id=${site} and id=${id} and status='open' and expires_at>now() for update`,
        );
        assert(imp, 409, "import_expired");
        assert(imp.n < imp.planned, 409, "art_limit");
        assert(await first(tx, sql`select 1 from artworks where site_id=${site} and id=${artId}`), 404, "art_missing");
        // An artwork may belong to one import only.
        assert(
          !(await first(tx, sql`select 1 from import_items where site_id=${site} and art_id=${artId}`)),
          409,
          "already_exists",
        );
        await tx.execute(
          sql`insert into import_items(site_id,import_id,art_id,position) values(${site},${id},${artId},${position})`,
        );
        return { ok: true };
      });
    },

    async commit(
      user: string,
      site: string,
      id: string,
      input: { title: string; description: string; cover: string | null; items: ImportedItem[] },
    ) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const imp = await first<{ kind: "gallery" | "project" }>(
          tx,
          sql`select kind from imports where site_id=${site} and id=${id} and status='open' and expires_at>now() for update`,
        );
        assert(imp, 409, "import_expired");
        const recorded = new Set(
          (await rows<{ art: string }>(tx, sql`select art_id as art from import_items where site_id=${site} and import_id=${id}`)).map(
            (r) => r.art,
          ),
        );
        // Only this import's artworks, each once, in the order the artist chose.
        assert(input.items.length > 0, 400, "invalid_input");
        assert(new Set(input.items.map((i) => i.artId)).size === input.items.length, 400, "invalid_input");
        assert(input.items.every((i) => recorded.has(i.artId)), 400, "invalid_input");
        const result = await addImported(tx, env, user, s, { kind: imp.kind, ...input });
        // Files the artist dropped from the preview are removed.
        const dropped = [...recorded].filter((a) => !input.items.some((i) => i.artId === a));
        if (dropped.length) await removeArtworks(tx, site, dropped);
        await tx.execute(sql`update imports set status='committed' where site_id=${site} and id=${id}`);
        return { ...result, kind: imp.kind, version: (await first<{ version: number }>(tx, sql`select version from sites where id=${site}`))!.version };
      });
    },

    async abort(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const imp = await first(tx, sql`select 1 from imports where site_id=${site} and id=${id} and status='open' for update`);
        if (!imp) return { ok: true };
        const arts = await rows<{ art: string }>(tx, sql`select art_id as art from import_items where site_id=${site} and import_id=${id}`);
        await removeArtworks(tx, site, arts.map((a) => a.art));
        await tx.execute(sql`update imports set status='aborted' where site_id=${site} and id=${id}`);
        return { ok: true };
      });
    },
  };
}

/** Removes artworks that are not used anywhere else yet. Imported artworks
    only ever live in the draft, so deleting them and pruning their assets
    restores the previous storage use. */
async function removeArtworks(tx: Tx, site: string, ids: string[]) {
  if (!ids.length) return;
  const list = sql`(select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))`;
  // Keep any artwork the artist already placed somewhere in the draft.
  await tx.execute(sql`delete from artworks a where a.site_id=${site} and a.id in ${list}
    and not exists (select 1 from memberships m where m.site_id=a.site_id and m.art_id=a.id)
    and not exists (select 1 from creative_artworks c where c.site_id=a.site_id and c.art_id=a.id)
    and not exists (select 1 from comic_pages c where c.site_id=a.site_id and c.art_id=a.id)
    and not exists (select 1 from creative_pages c where c.site_id=a.site_id and c.cover=a.id)
    and not exists (select 1 from comic_chapters c where c.site_id=a.site_id and c.cover=a.id)
    and not exists (select 1 from galleries g where g.site_id=a.site_id and g.cover=a.id)
    and not exists (select 1 from pages p where p.site_id=a.site_id and p.blocks::text like '%' || a.id::text || '%')
    and not exists (select 1 from sites s where s.id=a.site_id and s.settings::text like '%' || a.id::text || '%')`);
  await prune(tx, site);
  await tx.execute(sql`update sites set version=version+1 where id=${site}`);
}

/** Maintenance: aborts imports left open past their deadline. */
export async function expireImports(db: Database) {
  const stale = await rows<{ site: string; id: string }>(
    db,
    sql`select site_id as site,id from imports where status='open' and expires_at<now() limit 100`,
  );
  for (const i of stale)
    await db.transaction(async (tx) => {
      await tx.execute(sql`select id from sites where id=${i.site} for update`);
      const arts = await rows<{ art: string }>(tx, sql`select art_id as art from import_items where site_id=${i.site} and import_id=${i.id}`);
      await removeArtworks(tx, i.site, arts.map((a) => a.art));
      await tx.execute(sql`update imports set status='aborted' where site_id=${i.site} and id=${i.id} and status='open'`);
    });
  // Finished imports have no further use after a week.
  await db.execute(sql`delete from imports where status<>'open' and created_at < now() - interval '7 days'`);
  return stale.length;
}
