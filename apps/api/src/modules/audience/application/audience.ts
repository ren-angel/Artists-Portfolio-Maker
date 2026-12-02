import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import {
  draftSchema,
  newsletterText,
  plans,
  signupSchema,
  signupTransition,
  type AudienceList,
  type Broadcast,
  type Draft,
  type MembershipStatus,
  type PlanId,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { keyed, token as newToken } from "../../../platform/crypto.ts";
import { clientDigest, portfolioOrigin, throttle } from "../../../platform/throttle.ts";
import { owned } from "../../tenancy/index.ts";
import { planSql } from "../../entitlements/index.ts";
import { deliver, enqueue, enqueueSelect } from "../../notifications/index.ts";
import { isProtected } from "../../access/index.ts";
import { UNSUBSCRIBE, chapterMessage, confirmMessage } from "../domain/messages.ts";

/* Series followers and Mail Club members. Every membership is confirmed by
   email (double opt-in) and can be ended with the token sent in each email.
   Tokens travel in URL fragments, so they never reach access logs, except
   the RFC 8058 one-click address that mail providers post to. */

const manage = (env: Config, token: string) => env.APP_ORIGIN + "/subscriptions#" + token;
const oneClick = (env: Config) => env.APP_ORIGIN + "/api/audience/one-click/";

/** Headers and per-recipient replacements for list mail, built in SQL. */
const listColumns = (env: Config, body: string) => sql`
  replace(${body}::text, ${UNSUBSCRIBE}::text, ${env.APP_ORIGIN + "/subscriptions#"}::text || m.token) as body,
  jsonb_build_object(
    'List-Unsubscribe', '<' || ${oneClick(env)}::text || m.token || '>',
    'List-Unsubscribe-Post', 'List-Unsubscribe=One-Click',
    'x-link', ${env.APP_ORIGIN + "/subscriptions#"}::text || m.token) as headers`;

type Published = { id: string; handle: string; owner: string; plan: PlanId; snapshot: unknown };

async function publishedSite(tx: Tx, handle: string) {
  return first<Published>(
    tx,
    sql`select s.id,s.handle,u.email as owner,${planSql(sql`s.owner_id`)} as plan,r.snapshot
      from sites s join users u on u.id=s.owner_id join revisions r on (r.site_id,r.id)=(s.id,s.published_id)
      where s.handle=${handle} and u.restricted_at is null for update of s`,
  );
}

/** A comic page readers may follow in this publication, or undefined. */
export function followable(d: Draft, page: string) {
  const p = d.pages.find((x) => x.id === page);
  return p?.creative?.kind === "comic" && p.creative.visible && p.creative.follow !== false ? p : undefined;
}

export function audienceService(db: Database, env: Config) {
  return {
    /** Starts (or re-sends) a confirmation. Always answers the same way for
        new, pending and confirmed addresses, so the form reveals nothing. */
    async signup(handle: string, list: AudienceList, body: unknown, client: string) {
      assert(env.AUDIENCE_EMAIL === "on", 404, "audience_disabled");
      const honeypot = (body as { website?: unknown } | null)?.website;
      if (typeof honeypot === "string" && honeypot.length) return { ok: true };
      const f = signupSchema.parse(body);
      assert(list === "club" ? !f.series : Boolean(f.series), 400, "invalid_input");
      await throttle(db, "audience:" + handle, clientDigest(env, client), 6, 60);
      await throttle(db, "audience-email:" + handle, keyed(env.INTERNAL_TOKEN, "email", f.email), 4, 24 * 60);
      const ids = await db.transaction(async (tx) => {
        const s = await publishedSite(tx, handle);
        assert(s, 404, "not_found");
        const d = draftSchema.parse(s.snapshot);
        const plan = plans[s.plan];
        let series: string | undefined;
        if (list === "club") {
          assert(plan.features.mailClub && d.club.mode === "digital", 404, "not_found");
        } else {
          const page = followable(d, f.series!);
          assert(page && !(await isProtected(tx, s.id, "page", page.id)), 404, "not_found");
          series = page.title;
        }
        const page = list === "series" ? f.series! : null;
        const current = await first<{ id: string; status: MembershipStatus; token: string; minutes: number | null }>(
          tx,
          sql`select id,status,token,(extract(epoch from now()-mailed_at)/60)::float8 as minutes from audience_members
            where site_id=${s.id} and list=${list} and page_id is not distinct from ${page}::uuid and email=${f.email} for update`,
        );
        if (!current || current.status === "unsubscribed") {
          const active = await first<{ n: number }>(
            tx,
            sql`select count(*)::int n from audience_members where site_id=${s.id} and status<>'unsubscribed'`,
          );
          assert(active!.n < plan.quotas.subscribers, 409, "audience_limit");
        }
        // Rejoining after leaving issues a new token, so it always needs a
        // new confirmation email (the per-email throttle bounds repeats).
        const next =
          current?.status === "unsubscribed"
            ? { status: "pending" as const, mail: true }
            : signupTransition(current?.status ?? null, current?.minutes ?? null);
        let member = current;
        if (!current) {
          member = await first(
            tx,
            sql`insert into audience_members(site_id,list,page_id,email,token) values(${s.id},${list},${page},${f.email},${newToken()})
              returning id,status,token,null::float8 as minutes`,
          );
        } else if (current.status === "unsubscribed") {
          // A fresh token: links from earlier emails stop working.
          member = await first(
            tx,
            sql`update audience_members set status='pending',token=${newToken()},confirmed_at=null,updated_at=now()
              where site_id=${s.id} and id=${current.id} returning id,status,token,null::float8 as minutes`,
          );
        }
        if (!next.mail) return [];
        await tx.execute(sql`update audience_members set mailed_at=now() where site_id=${s.id} and id=${member!.id}`);
        const m = confirmMessage({
          list,
          artist: d.title,
          series,
          link: manage(env, member!.token),
          platform: env.PLATFORM_NAME,
          en: d.language === "en",
        });
        const id = await enqueue(tx, {
          site: s.id,
          key: `audience-confirm:${member!.id}:${Date.now()}`,
          kind: list === "club" ? "club_confirm" : "series_confirm",
          to: f.email,
          ...m,
        });
        return id ? [id] : [];
      });
      if (ids.length) await deliver(db, env, ids).catch(() => 0);
      return { ok: true };
    },

    /** What a membership token manages, plus the same reader's other lists
        on that portfolio so each can be ended separately. */
    async lookup(token: string) {
      const m = await first<{ site: string; email: string }>(
        db,
        sql`select site_id as site,email from audience_members where token=${token}`,
      );
      assert(m, 404, "not_found");
      const s = await first<{ handle: string; snapshot: unknown }>(
        db,
        sql`select s.handle,r.snapshot from sites s left join revisions r on (r.site_id,r.id)=(s.id,s.published_id) where s.id=${m.site}`,
      );
      const d = s?.snapshot ? draftSchema.parse(s.snapshot) : null;
      const all = await rows<{ id: string; list: AudienceList; page: string | null; status: MembershipStatus; token: string }>(
        db,
        sql`select id,list,page_id as page,status,token from audience_members where site_id=${m.site} and email=${m.email}
          order by list,created_at`,
      );
      return {
        artist: d?.title ?? s?.handle ?? "",
        url: s ? portfolioOrigin(env, s.handle) : null,
        en: d?.language === "en",
        memberships: all.map((x) => ({
          id: x.id,
          list: x.list,
          series: x.page ? (d?.pages.find((p) => p.id === x.page)?.title ?? null) : null,
          status: x.status,
          current: x.token === token,
        })),
      };
    },

    async confirm(token: string) {
      const r = await rows(
        db,
        sql`update audience_members set status='confirmed',confirmed_at=now(),updated_at=now()
          where token=${token} and status='pending' returning id`,
      );
      if (!r.length) assert(await first(db, sql`select 1 from audience_members where token=${token}`), 404, "not_found");
      return this.lookup(token);
    },

    /** Ends the token's membership, or one of the same reader's memberships
        on that portfolio (`id`). Other lists are untouched. */
    async unsubscribe(token: string, id?: string) {
      const m = await first<{ site: string; email: string; id: string }>(
        db,
        sql`select site_id as site,email,id from audience_members where token=${token}`,
      );
      assert(m, 404, "not_found");
      await db.execute(
        sql`update audience_members set status='unsubscribed',updated_at=now()
          where site_id=${m.site} and email=${m.email} and id=${id ?? m.id}`,
      );
      return this.lookup(token);
    },

    /** RFC 8058 one-click: ends only this membership. */
    async oneClick(token: string) {
      await db.execute(
        sql`update audience_members set status='unsubscribed',updated_at=now() where token=${token} and status<>'unsubscribed'`,
      );
      return { ok: true };
    },

    async overview(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[(await first<{ plan: PlanId }>(tx, sql`select ${planSql(user)} as plan`))!.plan];
        const lists = await rows<{ list: AudienceList; page: string | null; status: MembershipStatus; n: number }>(
          tx,
          sql`select list,page_id as page,status,count(*)::int n from audience_members where site_id=${s.id}
            group by list,page_id,status`,
        );
        const sent = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from club_broadcasts where site_id=${s.id} and created_at > now() - interval '30 days'`,
        );
        const broadcasts = await rows<{ id: string; subject: string; recipients: number; createdAt: string }>(
          tx,
          sql`select id,subject,recipients,created_at as "createdAt" from club_broadcasts where site_id=${s.id}
            order by created_at desc limit 20`,
        );
        return {
          enabled: env.AUDIENCE_EMAIL === "on",
          mailClub: plan.features.mailClub,
          quotas: { subscribers: plan.quotas.subscribers, broadcastsPerMonth: plan.quotas.broadcastsPerMonth },
          broadcastsThisMonth: sent!.n,
          lists,
          broadcasts,
        };
      });
    },

    async members(user: string, site: string, list: AudienceList, page?: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        return rows<{ email: string; status: MembershipStatus; createdAt: string; confirmedAt: string | null }>(
          tx,
          sql`select email,status,created_at as "createdAt",confirmed_at as "confirmedAt" from audience_members
            where site_id=${site} and list=${list} ${page ? sql`and page_id=${page}` : sql``} and status<>'unsubscribed'
            order by created_at desc limit 1000`,
        );
      });
    },

    /** Sends the newsletter only to the artist's own account address. */
    async test(user: string, email: string, site: string, b: Omit<Broadcast, "id">) {
      const id = await db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[(await first<{ plan: PlanId }>(tx, sql`select ${planSql(user)} as plan`))!.plan];
        assert(plan.features.mailClub, 403, "plan_required");
        const en = s.language === "en";
        return enqueue(tx, {
          site: s.id,
          key: `club-test:${s.id}:${newToken()}`,
          kind: "club_test",
          to: email,
          subject: (en ? "[Test] " : "[Teste] ") + b.subject,
          text: newsletterText(b.body, s.title, en ? "(unsubscribe link)" : "(link para sair)", en),
        });
      });
      await deliver(db, env, id ? [id] : []);
      return { ok: true, to: email };
    },

    /** Queues one newsletter for every confirmed Mail Club member. The
        client-supplied ID makes a retried send a no-op. */
    async broadcast(user: string, site: string, b: Broadcast) {
      assert(env.AUDIENCE_EMAIL === "on", 409, "audience_disabled");
      const result = await db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[(await first<{ plan: PlanId }>(tx, sql`select ${planSql(user)} as plan`))!.plan];
        assert(plan.features.mailClub, 403, "plan_required");
        const existing = await first<{ recipients: number }>(
          tx,
          sql`select recipients from club_broadcasts where site_id=${s.id} and id=${b.id}`,
        );
        if (existing) return { recipients: existing.recipients, repeated: true };
        const sent = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from club_broadcasts where site_id=${s.id} and created_at > now() - interval '30 days'`,
        );
        assert(sent!.n < plan.quotas.broadcastsPerMonth, 409, "broadcast_limit");
        const members = sql`from audience_members m where m.site_id=${s.id} and m.list='club' and m.status='confirmed'`;
        const count = (await first<{ n: number }>(tx, sql`select count(*)::int n ${members}`))!.n;
        assert(count > 0, 409, "empty_list");
        await tx.execute(
          sql`insert into club_broadcasts(site_id,id,subject,body,recipients) values(${s.id},${b.id},${b.subject},${b.body},${count})`,
        );
        const en = s.language === "en";
        await enqueueSelect(
          tx,
          s.id,
          sql`select ${"club:" + b.id + ":"}::text || m.id as dedupe_key,'club_newsletter'::text as kind,m.email as recipient,
            ${b.subject}::text as subject,${listColumns(env, newsletterText(b.body, s.title, UNSUBSCRIBE, en))} ${members}`,
        );
        return { recipients: count, repeated: false };
      });
      // Large lists keep sending in the scheduler; the first batch goes now.
      void deliver(db, env).catch(() => 0);
      return result;
    },
  };
}

/** Records chapters of the active publication as announced and queues one
    notice per confirmed follower for chapters that are new. Runs in the
    publishing transaction, after the snapshot pointer moved, so mail is
    only delivered once the chapter is public. Repeated calls queue nothing. */
export async function announceChapters(tx: Tx, env: Config, site: string, snapshot: Draft) {
  const chapters = snapshot.pages.flatMap((p) =>
    p.creative?.kind === "comic" ? p.creative.chapters.map((h) => ({ page: p, chapter: h })) : [],
  );
  if (!chapters.length) return 0;
  const fresh = await rows<{ page: string; chapter: string }>(
    tx,
    sql`insert into chapter_notices(site_id,page_id,chapter_id)
      select ${site}::uuid,(x->>'page')::uuid,(x->>'chapter')::uuid
      from jsonb_array_elements(${JSON.stringify(chapters.map((c) => ({ page: c.page.id, chapter: c.chapter.id })))}::jsonb) x
      on conflict do nothing returning page_id as page,chapter_id as chapter`,
  );
  if (!fresh.length || env.AUDIENCE_EMAIL !== "on") return 0;
  const s = await first<{ handle: string; restricted: boolean }>(
    tx,
    sql`select s.handle,u.restricted_at is not null as restricted from sites s join users u on u.id=s.owner_id where s.id=${site}`,
  );
  if (!s || s.restricted) return 0;
  const origin = portfolioOrigin(env, s.handle);
  let queued = 0;
  for (const n of fresh) {
    const found = chapters.find((c) => c.page.id === n.page && c.chapter.id === n.chapter)!;
    const p = followable(snapshot, n.page);
    if (!p || (await isProtected(tx, site, "page", p.id))) continue;
    const url = origin + "/" + p.slug + "/chapters/" + n.chapter;
    const m = chapterMessage({ artist: snapshot.title, series: p.title, chapter: found.chapter.title, url, en: snapshot.language === "en" });
    const count = await enqueueSelect(
      tx,
      site,
      sql`select ${"chapter:" + n.chapter + ":"}::text || m.id as dedupe_key,'chapter_notice'::text as kind,m.email as recipient,
        ${m.subject}::text as subject,
        replace(${m.text}::text, ${UNSUBSCRIBE}::text, ${env.APP_ORIGIN + "/subscriptions#"}::text || m.token) as body,
        jsonb_build_object('List-Unsubscribe', '<' || ${oneClick(env)}::text || m.token || '>',
          'List-Unsubscribe-Post', 'List-Unsubscribe=One-Click', 'x-link', ${url}::text) as headers
        from audience_members m where m.site_id=${site} and m.list='series' and m.page_id=${n.page} and m.status='confirmed'`,
    );
    await tx.execute(
      sql`update chapter_notices set recipients=${count} where site_id=${site} and page_id=${n.page} and chapter_id=${n.chapter}`,
    );
    queued += count;
  }
  return queued;
}
