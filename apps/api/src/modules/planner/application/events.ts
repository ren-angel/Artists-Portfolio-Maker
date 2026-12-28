import { sql, first, rows, type Database, type SQL, type Tx } from "@doodallery/db";
import {
  businessModules,
  EVENT_PHOTO_LIMIT,
  emptyEventFields,
  localDate,
  plannerEventCreate,
  plannerEventPatch,
  plans,
  validTimeZone,
  type BusinessModule,
  type EventStatus,
  type PlannerEvent,
  type PlannerEventFields,
} from "@doodallery/shared";
import type { z } from "zod";
import { assert } from "../../../platform/errors.ts";
import { publicBusinessCache } from "../../../platform/public-cache.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planOf } from "../../entitlements/index.ts";
import {
  assertActiveQuota,
  assertEventDates,
  assertEventHours,
  assertTransition,
  becomesActive,
  creationEffects,
  isActive,
  statusEffects,
} from "../domain/status.ts";

/* Planner use cases: the artist's events and open calls. Every call starts
   with `owned`, which authorizes the caller and locks the site row, so the
   active-event quota check and the write that follows cannot race. */

export const columns = (today: string) => sql`e.id,e.name,e.organizer,e.city,e.address,
  e.starts_on::text as "startsOn",e.ends_on::text as "endsOn",
  to_char(e.start_time,'HH24:MI') as "startTime",to_char(e.end_time,'HH24:MI') as "endTime",
  e.booth_size as "boothSize",e.application_url as "applicationUrl",e.contact,
  e.application_opens::text as "applicationOpens",e.application_closes::text as "applicationCloses",
  e.rules_url as "rulesUrl",e.rules_notes as "rulesNotes",e.currency,
  e.application_fee as "applicationFee",e.booth_price as "boothPrice",e.payment_status as "paymentStatus",
  e.paid_amount as "paidAmount",e.paid_on::text as "paidOn",e.payment_due::text as "paymentDue",
  e.status,e.result_notes as "resultNotes",e.notes,e.tags,e.visibility,e.catalog_id as "catalogId",
  e.version,e.created_at as "createdAt",e.updated_at as "updatedAt",
  coalesce(coalesce(e.ends_on,e.starts_on) < ${today}::date,false) as past,
  coalesce((select array_agg(p.art_id::text order by p.position) from planner_event_photos p
    join artworks a on (a.site_id,a.id)=(p.site_id,p.art_id)
    where (p.site_id,p.event_id)=(e.site_id,e.id)),'{}'::text[]) as photos`;

/** SQL twin of `isActive` in domain/status.ts. */
const activeSql = (today: string) =>
  sql`status not in ('canceled','skipped','rejected','attended')
    and (coalesce(ends_on,starts_on) is null or coalesce(ends_on,starts_on) >= ${today}::date)`;

export const today = (s: Site, now = new Date()) => localDate(now, s.time_zone);
/** Forgets the site's cached public business data once `work` commits. */
const dropping = async <T>(site: string, work: Promise<T>) => {
  const result = await work;
  publicBusinessCache.delete(site);
  return result;
};
const tagArray = (tags: string[]) => sql`array(select jsonb_array_elements_text(${JSON.stringify(tags)}::jsonb))`;

export const eventSorts = ["starts_on", "application_closes", "name", "updated_at"] as const;
export type EventFilter = {
  scope?: "upcoming" | "past" | "all";
  status?: EventStatus[];
  tag?: string;
  q?: string;
  from?: string;
  to?: string;
  sort?: (typeof eventSorts)[number];
  dir?: "asc" | "desc";
};
const sortSql: Record<(typeof eventSorts)[number], SQL> = {
  starts_on: sql`e.starts_on`,
  application_closes: sql`e.application_closes`,
  name: sql`lower(e.name)`,
  updated_at: sql`e.updated_at`,
};

async function quota(tx: Tx, s: Site, day: string, except?: string) {
  const plan = await planOf(tx, s.owner_id);
  const r = await first<{ n: number }>(
    tx,
    sql`select count(*)::int n from planner_events where site_id=${s.id} and ${activeSql(day)}
      ${except ? sql`and id<>${except}` : sql``}`,
  );
  return { active: r!.n, limit: plans[plan].quotas.activeEvents };
}

async function load(tx: Tx, site: string, id: string, day: string, lock = false) {
  const e = await first<PlannerEvent>(
    tx,
    sql`select ${columns(day)} from planner_events e where e.site_id=${site} and e.id=${id} ${lock ? sql`for update` : sql``}`,
  );
  assert(e, 404, "not_found");
  return e;
}

async function write(tx: Tx, site: string, id: string, e: PlannerEventFields & { status: EventStatus }) {
  await tx.execute(sql`update planner_events set
    name=${e.name},organizer=${e.organizer},city=${e.city},address=${e.address},
    starts_on=${e.startsOn},ends_on=${e.endsOn},start_time=${e.startTime}::time,end_time=${e.endTime}::time,
    application_opens=${e.applicationOpens},application_closes=${e.applicationCloses},
    booth_size=${e.boothSize},application_url=${e.applicationUrl},contact=${e.contact},
    rules_url=${e.rulesUrl},rules_notes=${e.rulesNotes},application_fee=${e.applicationFee},booth_price=${e.boothPrice},
    payment_status=${e.paymentStatus},paid_amount=${e.paidAmount},paid_on=${e.paidOn},payment_due=${e.paymentDue},
    status=${e.status},result_notes=${e.resultNotes},notes=${e.notes},tags=${tagArray(e.tags)},visibility=${e.visibility},
    version=version+1,updated_at=now()
    where site_id=${site} and id=${id}`);
}

const log = (tx: Tx, site: string, id: string, from: EventStatus | null, to: EventStatus, actor = "artist") =>
  tx.execute(sql`insert into planner_status_log(site_id,event_id,from_status,to_status,actor)
    values(${site},${id},${from},${to},${actor})`);

/** Inserts one event with the form rules (dates, hours, creation effects,
    active quota). `q` is the running quota, updated in place. */
async function insertEvent(tx: Tx, s: Site, day: string, input: z.infer<typeof plannerEventCreate>, q: { active: number; limit: number | null }) {
  const { status, ...fields } = input;
  const base = { ...emptyEventFields, ...fields, status };
  const e = { ...base, ...creationEffects(status, base, day, Object.keys(fields)) };
  assertEventDates(e);
  assertEventHours(e);
  if (isActive(e, day)) assertActiveQuota(q.active, q.limit);
  const site = s.id;
  const row = await first<{ id: string }>(
    tx,
    sql`insert into planner_events(site_id,name,organizer,city,address,starts_on,ends_on,start_time,end_time,
        application_opens,application_closes,rules_url,rules_notes,application_url,contact,booth_size,
        application_fee,booth_price,payment_status,paid_amount,paid_on,payment_due,status,result_notes,notes,tags,visibility)
      values(${site},${e.name},${e.organizer},${e.city},${e.address},${e.startsOn},${e.endsOn},${e.startTime}::time,
        ${e.endTime}::time,${e.applicationOpens},${e.applicationCloses},${e.rulesUrl},${e.rulesNotes},${e.applicationUrl},
        ${e.contact},${e.boothSize},${e.applicationFee},${e.boothPrice},${e.paymentStatus},
        ${e.paidAmount},${e.paidOn},${e.paymentDue},${status},${e.resultNotes},${e.notes},${tagArray(e.tags)},${e.visibility})
      returning id`,
  );
  await log(tx, s.id, row!.id, null, status);
  if (isActive(e, day)) q.active++;
  return row!.id;
}

/** Adds imported events in order, with the same rules as the form. The
    caller holds the site lock (`owned`). Returns how many were added. */
export async function importEvents(tx: Tx, s: Site, inputs: unknown[]) {
  const day = today(s);
  const q = await quota(tx, s, day);
  for (const input of inputs) await insertEvent(tx, s, day, plannerEventCreate.parse(input), q);
  return inputs.length;
}

/** Name and first day of every event, to skip ones already planned. */
export const eventKeys = (tx: Tx, site: string) =>
  rows<{ name: string; startsOn: string | null }>(tx, sql`select name,starts_on::text as "startsOn" from planner_events where site_id=${site}`);

/** Every event of a site, for spreadsheet exports. */
export const eventsForExport = (tx: Tx, s: Site) =>
  rows<PlannerEvent>(tx, sql`select ${columns(today(s))} from planner_events e where e.site_id=${s.id} order by e.starts_on nulls last,e.name`);

export function plannerService(db: Database) {
  return {
    async list(user: string, site: string, f: EventFilter = {}) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const day = today(s);
        const last = sql`coalesce(e.ends_on,e.starts_on)`;
        const q = f.q?.trim().replace(/[\\%_]/g, (c) => "\\" + c);
        const where = [
          sql`e.site_id=${site}`,
          f.scope === "past" ? sql`${last} < ${day}::date` : null,
          f.scope === "upcoming" ? sql`(${last} is null or ${last} >= ${day}::date)` : null,
          f.status?.length ? sql`e.status in (select jsonb_array_elements_text(${JSON.stringify(f.status)}::jsonb))` : null,
          f.tag ? sql`lower(${f.tag}) in (select lower(t) from unnest(e.tags) t)` : null,
          q ? sql`(e.name ilike ${"%" + q + "%"} or e.organizer ilike ${"%" + q + "%"} or e.city ilike ${"%" + q + "%"})` : null,
          f.from ? sql`(${last} is null or ${last} >= ${f.from}::date)` : null,
          f.to ? sql`(e.starts_on is null or e.starts_on <= ${f.to}::date)` : null,
        ].filter((c): c is SQL => c !== null);
        const order = sortSql[f.sort ?? "starts_on"];
        const dir = f.dir === "desc" ? sql`desc` : sql`asc`;
        const events = await rows<PlannerEvent>(
          tx,
          sql`select ${columns(day)} from planner_events e where ${sql.join(where, sql` and `)}
            order by ${order} ${dir} nulls last, e.created_at limit 500`,
        );
        const counts = await rows<{ status: EventStatus; n: number }>(
          tx,
          sql`select status,count(*)::int n from planner_events where site_id=${site} group by status`,
        );
        return {
          events,
          today: day,
          timeZone: s.time_zone,
          counts: Object.fromEntries(counts.map((c) => [c.status, c.n])),
          quota: await quota(tx, s, day),
        };
      });
    },

    async get(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const event = await load(tx, site, id, today(s));
        const history = await rows<{ from: EventStatus | null; to: EventStatus; actor: string; at: string }>(
          tx,
          sql`select from_status as "from",to_status as "to",actor,at from planner_status_log
            where site_id=${site} and event_id=${id} order by at desc, id desc limit 100`,
        );
        return { event, history };
      });
    },

    async create(user: string, site: string, input: z.infer<typeof plannerEventCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const day = today(s);
        const id = await insertEvent(tx, s, day, input, await quota(tx, s, day));
        return load(tx, site, id, day);
      });
    },

    async update(user: string, site: string, id: string, patch: z.infer<typeof plannerEventPatch>) {
      // Making an event private takes effect on the public site at once.
      return dropping(site, db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const day = today(s);
        const current = await load(tx, site, id, day, true);
        const { version, ...fields } = patch;
        assert(current.version === version, 409, "conflict");
        const next = { ...current, ...fields };
        assertEventDates(next);
        assertEventHours(next);
        if (becomesActive(current, next, day)) {
          const q = await quota(tx, s, day, id);
          assertActiveQuota(q.active, q.limit);
        }
        await write(tx, site, id, next);
        return load(tx, site, id, day);
      }));
    },

    async move(user: string, site: string, id: string, status: EventStatus, version: number) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const day = today(s);
        const current = await load(tx, site, id, day, true);
        assert(current.version === version, 409, "conflict");
        assertTransition(current.status, status, current);
        const next = { ...current, ...statusEffects(status, current, day), status };
        if (becomesActive(current, next, day)) {
          const q = await quota(tx, s, day, id);
          assertActiveQuota(q.active, q.limit);
        }
        await write(tx, site, id, next);
        await log(tx, site, id, current.status, status);
        return load(tx, site, id, day);
      });
    },

    async remove(user: string, site: string, id: string) {
      return dropping(site, db.transaction(async (tx) => {
        await owned(tx, site, user);
        const r = await rows(tx, sql`delete from planner_events where site_id=${site} and id=${id} returning id`);
        assert(r.length, 404, "not_found");
        return { ok: true };
      }));
    },

    /** Replaces the event's photos with works from the site's library. */
    async setPhotos(user: string, site: string, id: string, artIds: string[]) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        assert(artIds.length <= EVENT_PHOTO_LIMIT, 400, "photo_limit");
        assert(new Set(artIds).size === artIds.length, 400, "invalid_input");
        const day = today(s);
        await load(tx, site, id, day, true);
        await tx.execute(sql`delete from planner_event_photos where site_id=${site} and event_id=${id}`);
        const added = await rows(
          tx,
          sql`insert into planner_event_photos(site_id,event_id,art_id,position)
            select ${site}::uuid,${id}::uuid,a.id,t.ord::int from jsonb_array_elements_text(${JSON.stringify(artIds)}::jsonb)
              with ordinality as t(art,ord)
            join artworks a on a.site_id=${site} and a.id=t.art::uuid
            returning art_id`,
        );
        // Works from another site or removed from the library are rejected.
        assert(added.length === artIds.length, 400, "invalid_artwork");
        await tx.execute(sql`update planner_events set updated_at=now() where site_id=${site} and id=${id}`);
        return load(tx, site, id, day);
      });
    },

    async business(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        return settings(tx, s);
      });
    },

    /** `auto` is the studio filling in the browser's zone on first visit: it
        never overrides a zone that was already chosen. */
    async setTimeZone(user: string, site: string, timeZone: string, auto: boolean) {
      assert(validTimeZone(timeZone), 400, "invalid_time_zone");
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        if (!auto || !s.time_zone_set_at) {
          await tx.execute(sql`update sites set time_zone=${timeZone},time_zone_set_at=now() where id=${site}`);
          Object.assign(s, { time_zone: timeZone, time_zone_set_at: new Date() });
        }
        return settings(tx, s);
      });
    },

    async setVisibility(user: string, site: string, changes: Partial<Record<BusinessModule, boolean>>) {
      const result = await db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        for (const [module, value] of Object.entries(changes))
          await tx.execute(sql`insert into business_visibility(site_id,module,public) values(${site},${module},${value})
            on conflict(site_id,module) do update set public=excluded.public,updated_at=now()`);
        return settings(tx, s);
      });
      // Dropped after the commit, so the next public read sees the switch.
      publicBusinessCache.delete(site);
      return result;
    },
  };
}

async function settings(tx: Tx, s: Site) {
  const vis = await rows<{ module: BusinessModule; public: boolean }>(
    tx,
    sql`select module,public from business_visibility where site_id=${s.id}`,
  );
  return {
    timeZone: s.time_zone,
    timeZoneSet: Boolean(s.time_zone_set_at),
    today: today(s),
    visibility: Object.fromEntries(businessModules.map((m) => [m, vis.find((v) => v.module === m)?.public ?? false])) as Record<
      BusinessModule,
      boolean
    >,
  };
}

/** Daily rule, run from maintenance: a confirmed event whose last day is
    before today in its site's zone becomes attended. Mirrors
    `shouldAutoAttend`. Returns how many events moved. */
export async function attendPastEvents(db: Database) {
  const moved = await rows<{ id: string }>(
    db,
    sql`with due as (
        select e.site_id,e.id from planner_events e join sites s on s.id=e.site_id
        where e.status='confirmed' and coalesce(e.ends_on,e.starts_on) < (now() at time zone s.time_zone)::date
        limit 1000 for update of e skip locked
      ), moved as (
        update planner_events p set status='attended',version=p.version+1,updated_at=now()
        from due where (p.site_id,p.id)=(due.site_id,due.id) returning p.site_id,p.id
      )
      insert into planner_status_log(site_id,event_id,from_status,to_status,actor)
      select site_id,id,'confirmed','attended','system' from moved returning event_id as id`,
  );
  return moved.length;
}

export type PlannerEventFacts = {
  id: string;
  name: string;
  status: EventStatus;
  boothPrice: number | null;
  applicationFee: number | null;
  paidAmount: number | null;
  paidOn: string | null;
  paymentStatus: "none" | "pending" | "paid";
  startsOn: string | null;
};

/** What other modules (the ledger) may read about one event of a site. */
export const plannerEventFacts = (tx: Tx, site: string, id: string) =>
  first<PlannerEventFacts>(
    tx,
    sql`select id,name,status,booth_price as "boothPrice",application_fee as "applicationFee",paid_amount as "paidAmount",
      paid_on::text as "paidOn",payment_status as "paymentStatus",starts_on::text as "startsOn"
      from planner_events where site_id=${site} and id=${id}`,
  );
