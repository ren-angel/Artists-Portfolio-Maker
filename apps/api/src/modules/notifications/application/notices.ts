import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { assert } from "../../../platform/errors.ts";

/* In-app notices. Like the mail outbox, a notice is added in the same
   transaction as the change that causes it, keyed by a unique dedupe key,
   so retries and re-running a job never add it twice. The web app turns
   `titleKey` and `params` into text in the studio language. */

export type Notice = {
  site: string;
  /** Stable identity, e.g. "rem:<event>:payment_due:<date>:<offset>". */
  key: string;
  kind: string;
  titleKey: string;
  params?: Record<string, string | number>;
  /** A studio path such as "/studio?tab=events&event=<id>". */
  link?: string;
};

export type NoticeView = {
  id: string;
  kind: string;
  titleKey: string;
  params: Record<string, string | number>;
  link: string;
  createdAt: string;
  readAt: string | null;
};

/** Adds one notice. Returns its ID, or null when the key already exists. */
export async function notify(tx: Tx | Database, n: Notice) {
  const r = await rows<{ id: string }>(
    tx,
    sql`insert into app_notices(site_id,dedupe_key,kind,title_key,params,link)
      values(${n.site},${n.key},${n.kind},${n.titleKey},${JSON.stringify(n.params ?? {})}::jsonb,${n.link ?? ""})
      on conflict (dedupe_key) do nothing returning id`,
  );
  return r[0]?.id ?? null;
}

/** Recent notices that were not dismissed, newest first, and the unread count. */
export async function listNotices(tx: Tx, site: string, limit = 30) {
  const notices = await rows<NoticeView>(
    tx,
    sql`select id,kind,title_key as "titleKey",params,link,created_at as "createdAt",read_at as "readAt"
      from app_notices where site_id=${site} and dismissed_at is null order by created_at desc limit ${limit}`,
  );
  const unread = await first<{ n: number }>(
    tx,
    sql`select count(*)::int n from app_notices where site_id=${site} and dismissed_at is null and read_at is null`,
  );
  return { notices, unread: unread!.n };
}

export async function readNotice(tx: Tx, site: string, id: string) {
  const r = await rows(
    tx,
    sql`update app_notices set read_at=coalesce(read_at,now()) where site_id=${site} and id=${id} returning id`,
  );
  assert(r.length, 404, "not_found");
}

export async function readAllNotices(tx: Tx, site: string) {
  await tx.execute(sql`update app_notices set read_at=now() where site_id=${site} and read_at is null and dismissed_at is null`);
}

/** Retention: notices are deleted 180 days after they were added. */
export async function pruneNotices(db: Database) {
  await db.execute(sql`delete from app_notices where created_at < now() - interval '180 days'`);
}
