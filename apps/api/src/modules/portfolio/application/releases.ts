import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import {
  draftSchema,
  publishable,
  releaseAt,
  releaseDecision,
  type Draft,
  type PlanId,
  type ReleaseStatus,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planSql } from "../../entitlements/index.ts";
import { prune } from "../../media/index.ts";
import { announceChapters } from "../../audience/index.ts";
import { readDraft } from "../infrastructure/draft-repository.ts";

/* Scheduled chapters. The draft keeps the author's local time and zone; a
   row in chapter_releases tracks each pending release. At the release time
   the job adds only that chapter (and the images it needs) to the active
   publication, so other draft changes stay private, then announces it. */

const chaptersOf = (d: Draft) =>
  d.pages.flatMap((p) => (p.creative?.kind === "comic" ? p.creative.chapters.map((h) => ({ page: p.id, chapter: h })) : []));

/** Called from every draft save, inside the site-locked transaction. */
export async function syncReleases(tx: Tx, s: Site, draft: Draft, now = new Date()) {
  const published = s.published_id
    ? await first<{ snapshot: unknown }>(tx, sql`select snapshot from revisions where site_id=${s.id} and id=${s.published_id}`)
    : null;
  const live = new Set(published ? chaptersOf(draftSchema.parse(published.snapshot)).map((c) => c.chapter.id) : []);
  const future = chaptersOf(draft).flatMap(({ page, chapter }) => {
    const at = releaseAt(chapter);
    return at && at > now ? [{ page, chapter: chapter.id, at: at.toISOString() }] : [];
  });
  // A public chapter cannot be scheduled again: withdrawing it silently
  // would surprise readers. Unpublish it explicitly first.
  assert(!future.some((f) => live.has(f.chapter)), 409, "chapter_already_public");
  const list = JSON.stringify(future);
  await tx.execute(sql`insert into chapter_releases(site_id,page_id,chapter_id,release_at)
    select ${s.id},(x->>'page')::uuid,(x->>'chapter')::uuid,(x->>'at')::timestamptz from jsonb_array_elements(${list}::jsonb) x
    on conflict (site_id,page_id,chapter_id) do update set release_at=excluded.release_at,status='pending',reason=null,updated_at=now()
    where chapter_releases.release_at<>excluded.release_at or chapter_releases.status<>'pending'`);
  // Pending releases whose schedule was removed, or whose chapter was deleted.
  await tx.execute(sql`update chapter_releases r set status='canceled',updated_at=now()
    where r.site_id=${s.id} and r.status='pending' and r.release_at > ${now.toISOString()}::timestamptz
      and not exists (select 1 from jsonb_array_elements(${list}::jsonb) x
        where (x->>'page')::uuid=r.page_id and (x->>'chapter')::uuid=r.chapter_id)`);
}

/** Marks pending releases contained in a new publication as released. */
export async function markReleased(tx: Tx, site: string, snapshot: Draft) {
  const live = chaptersOf(snapshot).map((c) => c.chapter.id);
  if (!live.length) return;
  await tx.execute(sql`update chapter_releases set status='released',released_at=now(),reason=null,updated_at=now()
    where site_id=${site} and status in ('pending','blocked')
      and chapter_id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(live)}::jsonb))`);
}

/** The active snapshot plus one chapter from the draft, in draft order. */
export function spliceChapter(snapshot: Draft, draft: Draft, page: string, chapter: string): Draft {
  const next = structuredClone(snapshot);
  const target = next.pages.find((p) => p.id === page)!.creative!;
  const source = draft.pages.find((p) => p.id === page)!.creative!;
  const added = structuredClone(source.chapters.find((h) => h.id === chapter)!);
  const present = new Map(target.chapters.map((h) => [h.id, h]));
  present.set(added.id, added);
  // Draft order first; chapters only in the snapshot keep their place at the end.
  const ordered = source.chapters.flatMap((h) => (present.has(h.id) ? [present.get(h.id)!] : []));
  const rest = target.chapters.filter((h) => !source.chapters.some((d) => d.id === h.id));
  target.chapters = [...ordered, ...rest];
  const have = new Set(next.artworks.map((a) => a.id));
  for (const id of [added.cover, ...added.artIds])
    if (id && !have.has(id)) {
      const art = draft.artworks.find((a) => a.id === id);
      if (art) {
        next.artworks.push(structuredClone(art));
        have.add(id);
      }
    }
  return next;
}

type Due = { site: string; page: string; chapter: string; at: string };

/** Releases every due chapter. Safe to run concurrently and repeatedly:
    each release re-checks its row under the site lock. */
export async function releaseDue(db: Database, env: Config) {
  let done = 0;
  for (let round = 0; round < 20; round++) {
    const due = await rows<Due>(
      db,
      sql`select site_id as site,page_id as page,chapter_id as chapter,release_at as at from chapter_releases
        where status='pending' and release_at<=now() order by release_at limit 50`,
    );
    for (const d of due) {
      try {
        if (await releaseOne(db, env, d)) done++;
      } catch {
        // Left pending; retried on the next tick.
      }
    }
    if (due.length < 50) break;
  }
  return done;
}

async function releaseOne(db: Database, env: Config, due: Due) {
  return db.transaction(async (tx) => {
    // Site first, then the release row: the same order as draft saves.
    const s = await first<Site & { restricted: boolean; plan: PlanId }>(
      tx,
      sql`select s.*,u.restricted_at is not null as restricted,${planSql(sql`s.owner_id`)} as plan
        from sites s join users u on u.id=s.owner_id where s.id=${due.site} for update of s`,
    );
    if (!s) return false;
    const row = await first<{ at: string }>(
      tx,
      sql`select release_at as at from chapter_releases where site_id=${due.site} and page_id=${due.page}
        and chapter_id=${due.chapter} and status='pending' and release_at<=now() for update`,
    );
    if (!row) return false;
    const draft = await readDraft(tx, s);
    const series = draft.pages.find((p) => p.id === due.page);
    const chapter = series?.creative?.chapters.find((h) => h.id === due.chapter);
    const active = s.published_id
      ? await first<{ snapshot: unknown }>(tx, sql`select snapshot from revisions where site_id=${s.id} and id=${s.published_id}`)
      : null;
    const snapshot = active ? draftSchema.parse(active.snapshot) : null;
    const live = snapshot?.pages.find((p) => p.id === due.page);
    const scheduled = chapter && releaseAt(chapter);
    const decision = releaseDecision({
      siteHasPublication: Boolean(snapshot),
      ownerRestricted: s.restricted,
      seriesInPublication: live?.creative?.kind === "comic" && live.creative.visible,
      seriesVisibleInDraft: Boolean(series?.creative?.visible),
      chapterInDraft: Boolean(chapter),
      // The schedule the row was created for must still be the draft's.
      chapterIncluded: Boolean(chapter?.visible && scheduled && scheduled.getTime() <= Date.now() + 1000),
      chapterAlreadyPublic: Boolean(live?.creative?.chapters.some((h) => h.id === due.chapter)),
    });
    const mark = (status: ReleaseStatus, reason: string | null = null) =>
      tx.execute(sql`update chapter_releases set status=${status},reason=${reason},updated_at=now(),
        released_at=${status === "released" ? sql`now()` : sql`null`}
        where site_id=${due.site} and page_id=${due.page} and chapter_id=${due.chapter}`);
    if (decision.action !== "release") {
      await mark(
        decision.action === "cancel" ? "canceled" : decision.action === "already" ? "released" : "blocked",
        decision.action === "block" ? decision.reason : null,
      );
      return false;
    }
    const at = new Date(Math.max(Date.now(), new Date(row.at).getTime() + 1));
    const next = publishable(spliceChapter(snapshot!, draft, due.page, due.chapter), s.plan, at);
    const rev = await first<{ id: string }>(
      tx,
      sql`insert into revisions(site_id,snapshot) values(${s.id},${JSON.stringify(next)}::jsonb) returning id`,
    );
    await tx.execute(
      sql`insert into revision_assets select ${s.id}::uuid,${rev!.id}::uuid,value::uuid from jsonb_array_elements_text(${JSON.stringify(next.artworks.map((a) => a.assetId))}::jsonb)`,
    );
    // The draft version is unchanged: an open editor keeps saving normally.
    await tx.execute(sql`update sites set published_id=${rev!.id} where id=${s.id}`);
    await tx.execute(sql`delete from revisions where site_id=${s.id} and id<>${rev!.id}`);
    await prune(tx, s.id);
    await mark("released");
    await announceChapters(tx, env, s.id, next);
    return true;
  });
}

/** Schedule state for the studio. */
export async function listReleases(db: Database, user: string, site: string) {
  return db.transaction(async (tx) => {
    await owned(tx, site, user);
    return rows<{ page: string; chapter: string; releaseAt: string; status: ReleaseStatus; reason: string | null; releasedAt: string | null }>(
      tx,
      sql`select page_id as page,chapter_id as chapter,release_at as "releaseAt",status,reason,released_at as "releasedAt"
        from chapter_releases where site_id=${site} order by release_at desc limit 300`,
    );
  });
}
