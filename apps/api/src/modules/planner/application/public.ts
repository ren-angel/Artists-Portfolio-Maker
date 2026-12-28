import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { businessModules, localDate, PUBLIC_EVENT_LIMIT, type BusinessModule, type PublicEvent } from "@doodallery/shared";

/* Public reads of the planner for the portfolio's business sections. Only
   events the artist marked public are listed, and only with the fields a
   visitor needs: never fees, payment, contacts or notes. The counts behind
   the public numbers cover every event, because a count reveals no event. */

type Reader = Database | Tx;

const fields = sql`name,city,address,starts_on::text as "startsOn",ends_on::text as "endsOn",
  to_char(start_time,'HH24:MI') as "startTime",to_char(end_time,'HH24:MI') as "endTime"`;
/** Going and still ahead (attended events are over). */
const upcomingSql = (today: string) =>
  sql`status in ('approved','paid','confirmed') and starts_on is not null and coalesce(ends_on,starts_on) >= ${today}::date`;

/** Which business modules a site has made public. */
export async function publicModules(db: Reader, site: string) {
  const vis = await rows<{ module: BusinessModule; public: boolean }>(
    db,
    sql`select module,public from business_visibility where site_id=${site}`,
  );
  return Object.fromEntries(businessModules.map((m) => [m, vis.some((v) => v.module === m && v.public)])) as Record<
    BusinessModule,
    boolean
  >;
}

/** Public events the artist is going to, soonest first. */
export const publicUpcoming = (db: Reader, site: string, timeZone: string, now = new Date()) =>
  rows<PublicEvent>(
    db,
    sql`select ${fields} from planner_events where site_id=${site} and visibility='public'
      and ${upcomingSql(localDate(now, timeZone))} order by starts_on,start_time nulls first,name limit ${PUBLIC_EVENT_LIMIT}`,
  );

/** Public events the artist attended, most recent first. The address is
    left out: it only helps a visitor reach an event still to come. */
export const publicPast = (db: Reader, site: string) =>
  rows<PublicEvent>(
    db,
    sql`select name,city,'' as address,starts_on::text as "startsOn",ends_on::text as "endsOn",null as "startTime",null as "endTime"
      from planner_events where site_id=${site} and visibility='public' and status='attended'
      order by starts_on desc nulls last,name limit ${PUBLIC_EVENT_LIMIT}`,
  );

/** Counts for the public numbers: fairs attended, their cities, the first
    year of one, and events still ahead. */
export const publicEventFigures = (db: Reader, site: string, timeZone: string, now = new Date()) =>
  first<{ fairs: number; cities: number; firstYear: number | null; upcoming: number }>(
    db,
    sql`select count(*) filter (where status='attended')::int as fairs,
        count(distinct lower(trim(city))) filter (where status='attended' and trim(city)<>'')::int as cities,
        min(extract(year from starts_on)) filter (where status='attended')::int as "firstYear",
        count(*) filter (where ${upcomingSql(localDate(now, timeZone))})::int as upcoming
      from planner_events where site_id=${site}`,
  ).then((r) => r ?? { fairs: 0, cities: 0, firstYear: null, upcoming: 0 });
