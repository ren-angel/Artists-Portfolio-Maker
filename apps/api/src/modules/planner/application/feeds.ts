import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import {
  feedDefaultStatuses,
  goingStatuses,
  plans,
  type CalendarFeed,
  type CalendarFeedFilter,
  type FeedScope,
  type PlannerEvent,
  type PlanId,
} from "@doodallery/shared";
import type { z } from "zod";
import type { calendarFeedCreate } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { digest, keyed } from "../../../platform/crypto.ts";
import { assert } from "../../../platform/errors.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planOf, planSql } from "../../entitlements/index.ts";
import { calendar } from "../domain/ical.ts";
import { columns, today } from "./events.ts";

/* iCal: one event as a download, and feeds a calendar app subscribes to.
   A feed address carries a token derived from the feed ID with the
   deployment secret (INTERNAL_TOKEN), so the studio can show it again while
   the database keeps only its digest: a leaked table reveals no address.
   Rotating INTERNAL_TOKEN changes every address; feeds whose stored digest
   no longer matches show no address until renewed. Revoking a feed kills
   its address. Public feeds show only events marked public that the artist
   is going to, and only while the plan allows public feeds and the events
   module is public. */

type FeedRow = {
  id: string;
  name: string;
  scope: FeedScope;
  filter: CalendarFeedFilter;
  createdAt: string;
  lastUsedAt: string | null;
  tokenDigest: string;
};
const feedColumns = sql`id,name,scope,filter,created_at as "createdAt",last_used_at as "lastUsedAt",token_digest as "tokenDigest"`;

/** The feed's secret, 43 base64url characters like a random token. */
export const feedToken = (env: Config, id: string) => keyed(env.INTERNAL_TOKEN, "calendar-feed", id);
export const feedUrl = (env: Config, value: string) => env.APP_ORIGIN + "/api/calendar/" + value + ".ics";

/** The studio view of a feed, with its address when it can be rebuilt. */
function feedView(env: Config, { tokenDigest, ...row }: FeedRow): CalendarFeed {
  const value = feedToken(env, row.id);
  return { ...row, url: digest(value) === tokenDigest ? feedUrl(env, value) : null };
}

/** The events a feed shows, newest last; past events stay for a year. */
async function feedEvents(tx: Tx | Database, s: Pick<Site, "id" | "time_zone">, scope: FeedScope, filter: CalendarFeedFilter) {
  const day = today(s as Site);
  const statuses = scope === "public" ? [...goingStatuses] : (filter.statuses ?? feedDefaultStatuses);
  return rows<PlannerEvent>(
    tx,
    sql`select ${columns(day)} from planner_events e where e.site_id=${s.id}
      and e.status in (select jsonb_array_elements_text(${JSON.stringify(statuses)}::jsonb))
      and (e.starts_on is not null or e.application_closes is not null)
      and coalesce(e.ends_on,e.starts_on,e.application_closes) >= ${day}::date - 365
      ${scope === "public" ? sql`and e.visibility='public'` : sql``}
      ${filter.tag ? sql`and lower(${filter.tag}) in (select lower(t) from unnest(e.tags) t)` : sql``}
      order by e.starts_on nulls last, e.created_at limit 500`,
  );
}

async function insertFeed(tx: Tx, env: Config, site: string, f: { name: string; scope: FeedScope; filter: CalendarFeedFilter }) {
  const id = crypto.randomUUID();
  const row = await first<FeedRow>(
    tx,
    sql`insert into calendar_feeds(site_id,id,name,scope,filter,token_digest)
      values(${site},${id},${f.name},${f.scope},${JSON.stringify(f.filter)}::jsonb,${digest(feedToken(env, id))}) returning ${feedColumns}`,
  );
  return feedView(env, row!);
}

export function feedService(db: Database, env: Config) {
  const quota = async (tx: Tx, s: Site) => {
    const plan = plans[await planOf(tx, s.owner_id)];
    const used = await first<{ n: number }>(
      tx,
      sql`select count(*)::int n from calendar_feeds where site_id=${s.id} and revoked_at is null`,
    );
    return { used: used!.n, limit: plan.quotas.calendarFeeds, publicAllowed: plan.features.publicCalendar };
  };
  const active = (tx: Tx, site: string, id: string) =>
    first<FeedRow>(tx, sql`select ${feedColumns} from calendar_feeds where site_id=${site} and id=${id} and revoked_at is null`);

  return {
    async list(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const feeds = await rows<FeedRow>(
          tx,
          sql`select ${feedColumns} from calendar_feeds where site_id=${site} and revoked_at is null order by created_at`,
        );
        const events = await first<{ public: boolean }>(
          tx,
          sql`select public from business_visibility where site_id=${site} and module='events'`,
        );
        return { feeds: feeds.map((f) => feedView(env, f)), ...(await quota(tx, s)), eventsPublic: events?.public ?? false };
      });
    },

    async create(user: string, site: string, input: z.infer<typeof calendarFeedCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const q = await quota(tx, s);
        assert(q.used < q.limit, 409, "feed_limit");
        assert(input.scope === "private" || q.publicAllowed, 403, "plan_required");
        return insertFeed(tx, env, site, input.scope === "public" ? { ...input, filter: { tag: input.filter.tag } } : input);
      });
    },

    /** A new address for the same feed; the old one stops working. */
    async renew(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const feed = await active(tx, site, id);
        assert(feed, 404, "not_found");
        await tx.execute(sql`update calendar_feeds set revoked_at=now() where site_id=${site} and id=${id}`);
        return insertFeed(tx, env, site, feed);
      });
    },

    async revoke(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const r = await rows(
          tx,
          sql`update calendar_feeds set revoked_at=now() where site_id=${site} and id=${id} and revoked_at is null returning id`,
        );
        assert(r.length, 404, "not_found");
      });
    },

    /** One event as an .ics download from the studio. */
    async eventIcs(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const e = await first<PlannerEvent>(
          tx,
          sql`select ${columns(today(s))} from planner_events e where e.site_id=${site} and e.id=${id}`,
        );
        assert(e, 404, "not_found");
        assert(e.startsOn || e.applicationCloses, 409, "event_undated");
        return {
          name: e.name,
          body: calendar([e], { name: e.name, timeZone: s.time_zone, lang: s.language, scope: "private" }),
        };
      });
    },
  };
}

/** The calendar behind a feed address, or null when the address is unknown,
    revoked, or no longer allowed to show anything. */
export async function readFeed(db: Database, value: string) {
  const feed = await first<{
    id: string;
    site_id: string;
    name: string;
    scope: FeedScope;
    filter: CalendarFeedFilter;
    time_zone: string;
    language: "en" | "pt-BR";
    plan: PlanId;
    events_public: boolean;
    stale: boolean;
  }>(
    db,
    sql`select f.id,f.site_id,f.name,f.scope,f.filter,s.time_zone,s.language,${planSql(sql`s.owner_id`)} as plan,
        coalesce((select v.public from business_visibility v where v.site_id=s.id and v.module='events'),false) as events_public,
        (f.last_used_at is null or f.last_used_at < now() - interval '1 hour') as stale
      from calendar_feeds f join sites s on s.id=f.site_id join users u on u.id=s.owner_id
      where f.token_digest=${digest(value)} and f.revoked_at is null and u.restricted_at is null`,
  );
  if (!feed) return null;
  if (feed.scope === "public" && !(plans[feed.plan].features.publicCalendar && feed.events_public)) return null;
  // Calendar apps poll often; record use at most hourly.
  if (feed.stale) await db.execute(sql`update calendar_feeds set last_used_at=now() where id=${feed.id}`);
  const events = await feedEvents(db, { id: feed.site_id, time_zone: feed.time_zone }, feed.scope, feed.filter);
  return calendar(events, { name: feed.name, timeZone: feed.time_zone, lang: feed.language, scope: feed.scope });
}
