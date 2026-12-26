import { sql, rows, type Database, type Tx } from "@doodallery/db";
import {
  defaultReminderRules,
  plans,
  reminderText,
  type ReminderKind,
  type ReminderRule,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { owned } from "../../tenancy/index.ts";
import { planOf, planSql } from "../../entitlements/index.ts";
import { enqueue, notify } from "../../notifications/index.ts";
import { assertReminderRules, LOG_SALES_GRACE_DAYS, REMINDER_HOUR, reminderKey } from "../domain/reminders.ts";

/* Reminder rules and the minute job that turns them into studio notices
   and, on paid plans, emails. Notices and emails are keyed by
   `reminderKey`, so the job may run any number of times, concurrently or
   late, and a reminder still arrives once. */

const kindOrder = sql`array_position(array['application_closing','payment_due','event_soon','log_sales']::text[], kind)`;

export function reminderService(db: Database) {
  const view = async (tx: Tx, site: string, owner: string) => {
    const plan = plans[await planOf(tx, owner)];
    const saved = await rows<ReminderRule>(
      tx,
      sql`select kind,offset_days as "offsetDays",channel,enabled from reminder_rules where site_id=${site}
        order by ${kindOrder}, offset_days`,
    );
    return {
      rules: saved.length ? saved : defaultReminderRules(plan.features.emailReminders),
      custom: saved.length > 0,
      limit: plan.quotas.reminderRules,
      email: plan.features.emailReminders,
    };
  };
  return {
    async get(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        return view(tx, site, s.owner_id);
      });
    },

    /** Replaces the rule list. An empty list turns every reminder off;
        `reset` goes back to the defaults. */
    async put(user: string, site: string, rules: ReminderRule[]) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[await planOf(tx, s.owner_id)];
        assertReminderRules(rules, { limit: plan.quotas.reminderRules, email: plan.features.emailReminders });
        await tx.execute(sql`delete from reminder_rules where site_id=${site}`);
        // An empty list is stored as one disabled rule, so "all off" is not
        // mistaken for "never configured" (which means the defaults).
        const stored = rules.length ? rules : [{ ...defaultReminderRules(false)[0], enabled: false }];
        for (const r of stored)
          await tx.execute(sql`insert into reminder_rules(site_id,kind,offset_days,channel,enabled)
            values(${site},${r.kind},${r.offsetDays},${r.channel},${r.enabled})`);
        return view(tx, site, s.owner_id);
      });
    },

    async reset(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        await tx.execute(sql`delete from reminder_rules where site_id=${site}`);
        return view(tx, site, s.owner_id);
      });
    },
  };
}

type Due = {
  site: string;
  event: string;
  name: string;
  kind: ReminderKind;
  target: string;
  offset: number;
  channel: "app" | "email";
  days: number;
  plan: string;
  language: "en" | "pt-BR";
  email: string | null;
};

/** SQL twin of `dueReminders` in domain/reminders.ts, for every site at
    once. Each site's wall clock comes from its zone, so 09:00 is local. */
const dueSql = (defaults: { kind: ReminderKind; offset_days: number }[]) => sql`
  with t as (
    select e.site_id,e.id,e.name,k.kind,k.target from planner_events e
    cross join lateral (values
      ('application_closing', case when e.status in ('interest','open_call') then e.application_closes end),
      ('payment_due', case when e.payment_status='pending'
        and e.status not in ('canceled','skipped','rejected','attended') then e.payment_due end),
      ('event_soon', case when e.status in ('approved','paid','confirmed') then e.starts_on end),
      ('log_sales', case when e.status in ('confirmed','attended') then coalesce(e.ends_on,e.starts_on) end)
    ) k(kind,target)
    -- Loose UTC window; the exact local rule is applied below.
    where k.target between current_date - ${LOG_SALES_GRACE_DAYS + 62}::int and current_date + 62
  ), s as (
    select s.id,s.language,s.owner_id,(now() at time zone s.time_zone) as local_now,${planSql(sql`s.owner_id`)} as plan
    from sites s where s.id in (select site_id from t)
  ), r as (
    select x.site_id,x.kind,x.offset_days,x.channel from reminder_rules x
    where x.enabled and x.site_id in (select id from s)
    union all
    select s.id,d.kind,d.offset_days,case when s.plan='free' then 'app' else 'email' end from s
    cross join jsonb_to_recordset(${JSON.stringify(defaults)}::jsonb) as d(kind text,offset_days int)
    where not exists (select 1 from reminder_rules x where x.site_id=s.id)
  ), c as (
    select t.site_id,t.id,t.name,t.kind,t.target,r.offset_days,r.channel,s.plan,s.language,s.owner_id,s.local_now,
      case when t.kind='log_sales' then t.target + r.offset_days else t.target - r.offset_days end as day
    from t join s on s.id=t.site_id join r on r.site_id=t.site_id and r.kind=t.kind
  ), due as (
    select * from c where c.day + ${REMINDER_HOUR}::time <= c.local_now
      and c.local_now::date <= case when c.kind='log_sales' then c.day + ${LOG_SALES_GRACE_DAYS}::int else c.target end
  )
  select d.site_id as site,d.id as event,d.name,d.kind,d.target::text as target,d.offset_days as "offset",d.channel,
    case when d.kind='log_sales' then d.local_now::date - d.target else d.target - d.local_now::date end as days,
    d.plan,d.language,(select u.email from users u where u.id=d.owner_id and u.verified) as email
  from due d
  where not exists (select 1 from due o where o.id=d.id and o.kind=d.kind
      and case when d.kind='log_sales' then o.offset_days > d.offset_days else o.offset_days < d.offset_days end)
    and not exists (select 1 from app_notices n
      where n.dedupe_key='rem:'||d.id||':'||d.kind||':'||d.target||':'||d.offset_days)
  order by d.site_id limit 500`;

/** One pass of the reminder job. Returns how many notices it added. */
export async function sendReminders(db: Database, env: Config) {
  const defaults = defaultReminderRules(false).map((r) => ({ kind: r.kind, offset_days: r.offsetDays }));
  const due = await rows<Due>(db, dueSql(defaults));
  let added = 0;
  for (const d of due) {
    const key = reminderKey(d.event, d.kind, d.target, d.offset);
    const link = "/studio?tab=events&event=" + d.event;
    await db.transaction(async (tx) => {
      const id = await notify(tx, {
        site: d.site,
        key,
        kind: "reminder",
        titleKey: d.kind,
        params: { event: d.event, name: d.name, date: d.target, days: d.days },
        link,
      });
      if (!id) return;
      added++;
      // Same event, same key plus ":mail": a retry never sends it twice.
      if (d.channel === "email" && d.plan !== "free" && d.email) {
        const en = d.language === "en";
        const title = reminderText(d.kind, { name: d.name, days: d.days }, d.language);
        await enqueue(tx, {
          site: d.site,
          key: key + ":mail",
          kind: "planner_reminder",
          to: d.email,
          subject: title,
          text:
            title +
            "\n\n" +
            (en ? "Date: " : "Data: ") +
            (en ? d.target : d.target.split("-").reverse().join("/")) +
            "\n" +
            (en
              ? "You get this reminder because of your rules in Business → Events. Change them in the studio."
              : "Você recebe este lembrete pelas suas regras em Negócio → Eventos. Mude-as no estúdio."),
          link: env.APP_ORIGIN + link,
        });
      }
    });
  }
  return added;
}

