import { sql, first, rows, type Database, type SQL, type Tx } from "@doodallery/db";
import {
  localDate,
  plans,
  type LedgerChannel,
  type LedgerEntry,
  type LedgerKind,
  type ReportCompare,
} from "@doodallery/shared";
import type { z } from "zod";
import type { ledgerEntryCreate, ledgerEntryPatch } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planOf } from "../../entitlements/index.ts";
import { plannerEventFacts } from "../../planner/index.ts";
import { recordSaleStock, reverseSaleStock, variantFacts } from "../../inventory/index.ts";
import {
  seasonality,
  assertEditable,
  assertEntryQuota,
  assertPeriod,
  clampFrom,
  comparePeriod,
  historyStart,
  monthsBetween,
  totalsFrom,
  type KindSum,
} from "../domain/aggregates.ts";

/* Ledger use cases. Every call starts with `owned`, which authorizes the
   caller and locks the site row, so the monthly quota check and the insert
   that follows cannot race. */

const columns = sql`l.id,l.kind,l.occurred_on::text as "occurredOn",l.amount,l.currency,l.quantity,l.channel,
  l.event_id as "eventId",e.name as "eventName",l.variant_id as "variantId",l.item_id as "itemId",
  case when i.id is null then null else i.name || coalesce(' (' || nullif(concat_ws(' · ', nullif(v.options->>'size',''),
    nullif(v.options->>'material',''), nullif(v.options->>'color','')),'') || ')', '') end as "productName",l.description,l.category,l.source,l.source_key as "sourceKey",
  l.version,l.created_at as "createdAt"`;
const from = sql`ledger_entries l left join planner_events e on (e.site_id,e.id)=(l.site_id,l.event_id)
  left join inventory_items i on (i.site_id,i.id)=(l.site_id,l.item_id)
  left join inventory_variants v on (v.site_id,v.id)=(l.site_id,l.variant_id)`;

/** Sales that name a variant move stock (inventory decides how). */
const movesStock = (e: { kind: LedgerKind; variantId?: string | null }) => e.kind === "sale" && !!e.variantId;

export type EntryFilter = {
  from?: string;
  to?: string;
  kind?: LedgerKind;
  channel?: LedgerChannel;
  event?: string;
  q?: string;
};

const today = (s: Site) => localDate(new Date(), s.time_zone);

async function quota(tx: Tx, s: Site) {
  const plan = plans[await planOf(tx, s.owner_id)];
  const r = await first<{ n: number }>(
    tx,
    sql`select count(*)::int n from ledger_entries where site_id=${s.id} and source='manual'
      and created_at > now() - interval '30 days'`,
  );
  return { used: r!.n, limit: plan.quotas.ledgerEntriesPerMonth };
}

async function assertEvent(tx: Tx, site: string, event: string | null | undefined) {
  if (event) assert(await plannerEventFacts(tx, site, event), 400, "invalid_event");
}

const load = async (tx: Tx, site: string, id: string, lock = false) => {
  const e = await first<LedgerEntry>(
    tx,
    sql`select ${columns} from ${from} where l.site_id=${site} and l.id=${id} ${lock ? sql`for update of l` : sql``}`,
  );
  assert(e, 404, "not_found");
  return e;
};

/** Sums per kind for the rows matching `where` (on alias l). */
const sums = (tx: Tx, where: SQL) =>
  rows<KindSum>(
    tx,
    sql`select l.kind,sum(l.amount)::float8 as amount,count(*)::int as count,coalesce(sum(l.quantity),0)::int as pieces
      from ledger_entries l where ${where} and l.voided_at is null group by l.kind`,
  );

/** Sums per kind for each value of `key`, turned into totals. */
export async function grouped(tx: Tx, key: SQL, where: SQL) {
  const r = await rows<KindSum & { key: string | null }>(
    tx,
    sql`select ${key} as key,l.kind,sum(l.amount)::float8 as amount,count(*)::int as count,coalesce(sum(l.quantity),0)::int as pieces
      from ${from} where ${where} and l.voided_at is null group by 1,l.kind`,
  );
  const keys = [...new Set(r.map((x) => x.key))];
  return keys.map((k) => ({ key: k, totals: totalsFrom(r.filter((x) => x.key === k)) }));
}

export function ledgerService(db: Database) {
  return {
    async list(user: string, site: string, f: EntryFilter = {}) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const q = f.q?.trim().replace(/[\\%_]/g, (c) => "\\" + c);
        const where = [
          sql`l.site_id=${site}`,
          f.from ? sql`l.occurred_on >= ${f.from}::date` : null,
          f.to ? sql`l.occurred_on <= ${f.to}::date` : null,
          f.kind ? sql`l.kind=${f.kind}` : null,
          f.channel ? sql`l.channel=${f.channel}` : null,
          f.event ? sql`l.event_id=${f.event}` : null,
          q ? sql`(l.description ilike ${"%" + q + "%"} or l.category ilike ${"%" + q + "%"})` : null,
        ].filter((c): c is SQL => c !== null);
        const all = sql.join(where, sql` and `);
        const entries = await rows<LedgerEntry>(
          tx,
          sql`select ${columns} from ${from} where ${all} order by l.occurred_on desc, l.created_at desc limit 500`,
        );
        return { entries, totals: totalsFrom(await sums(tx, all)), today: today(s), quota: await quota(tx, s) };
      });
    },

    async create(user: string, site: string, input: z.infer<typeof ledgerEntryCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const q = await quota(tx, s);
        assertEntryQuota(q.used, q.limit);
        await assertEvent(tx, site, input.eventId);
        const product = input.variantId ? await variantFacts(tx, site, input.variantId) : null;
        assert(!input.variantId || product, 400, "invalid_variant");
        // A sale of a product counts at least one piece.
        const quantity = input.quantity ?? (product && input.kind === "sale" ? 1 : null);
        const row = await first<{ id: string }>(
          tx,
          sql`insert into ledger_entries(site_id,kind,occurred_on,amount,quantity,channel,event_id,item_id,variant_id,description,category)
            values(${site},${input.kind},${input.occurredOn},${input.amount},${quantity},
              ${input.channel ?? (input.eventId ? "event" : "other")},${input.eventId ?? null},${product?.itemId ?? null},${product?.id ?? null},
              ${input.description ?? ""},${input.category ?? ""}) returning id`,
        );
        if (movesStock(input))
          await recordSaleStock(tx, site, { variantId: input.variantId!, quantity: quantity ?? 1, eventId: input.eventId ?? null, entryId: row!.id });
        return load(tx, site, row!.id);
      });
    },

    async update(user: string, site: string, id: string, patch: z.infer<typeof ledgerEntryPatch>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const e = await load(tx, site, id, true);
        assertEditable(e.source);
        assert(e.version === patch.version, 409, "conflict");
        const fields: Omit<typeof patch, "version"> & { version?: number } = { ...patch };
        delete fields.version;
        const n = { ...e, ...fields };
        if (fields.eventId !== undefined) await assertEvent(tx, site, fields.eventId);
        const product = n.variantId ? await variantFacts(tx, site, n.variantId) : null;
        assert(!n.variantId || product, 400, "invalid_variant");
        if (product && n.kind === "sale" && n.quantity === null) n.quantity = 1;
        // A change to what was sold, how many or where undoes the old stock
        // movement and records the new one.
        const stockChanged = n.kind !== e.kind || n.variantId !== e.variantId || n.quantity !== e.quantity || n.eventId !== e.eventId;
        if (stockChanged && movesStock(e)) await reverseSaleStock(tx, site, id, "entry edited");
        await tx.execute(sql`update ledger_entries set kind=${n.kind},occurred_on=${n.occurredOn},amount=${n.amount},
          quantity=${n.quantity},channel=${n.channel},event_id=${n.eventId},item_id=${product?.itemId ?? null},variant_id=${product?.id ?? null},
          description=${n.description},category=${n.category},version=version+1,updated_at=now() where site_id=${site} and id=${id}`);
        if (stockChanged && movesStock(n))
          await recordSaleStock(tx, site, { variantId: n.variantId!, quantity: n.quantity ?? 1, eventId: n.eventId, entryId: id });
        return load(tx, site, id);
      });
    },

    async remove(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const e = await load(tx, site, id, true);
        assertEditable(e.source);
        if (movesStock(e)) await reverseSaleStock(tx, site, id, "entry deleted");
        await tx.execute(sql`delete from ledger_entries where site_id=${site} and id=${id}`);
        return { ok: true };
      });
    },

    /** Dashboard figures for [from, to], clamped to the plan's history, with
        an optional comparison period on plans that have it. */
    async summary(user: string, site: string, period: { from: string; to: string; compare?: ReportCompare }) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[await planOf(tx, s.owner_id)];
        const day = today(s);
        const start = clampFrom(period.from, day, plan.quotas.historyMonths);
        const end = period.to;
        assertPeriod(start, end);
        const within = (a: string, b: string) => sql`l.site_id=${site} and l.occurred_on between ${a}::date and ${b}::date`;
        const current = within(start, end);
        const series = await rows<KindSum & { month: string }>(
          tx,
          sql`select to_char(l.occurred_on,'YYYY-MM') as month,l.kind,sum(l.amount)::float8 as amount,count(*)::int as count,
              coalesce(sum(l.quantity),0)::int as pieces
            from ledger_entries l where ${current} and l.voided_at is null group by 1,l.kind`,
        );
        const compare = period.compare && plan.features.reports !== "basic" ? period.compare : undefined;
        const other = compare ? comparePeriod(start, end, compare) : null;
        const events = await grouped(tx, sql`l.event_id::text`, sql`${current} and l.event_id is not null`);
        const names = await rows<{ id: string; name: string }>(
          tx,
          sql`select id::text as id,name from planner_events where site_id=${site} and id in
            (select event_id from ledger_entries where site_id=${site} and event_id is not null
              and occurred_on between ${start}::date and ${end}::date)`,
        );
        // Products by revenue. Margin (revenue minus pieces times the
        // variant cost) is for plans with comparisons and only when every
        // variant sold has a cost.
        const products = await rows<{ id: string; name: string; revenue: number; pieces: number; cogs: number; missing: boolean }>(
          tx,
          sql`select i.id,i.name,
              sum(case when l.kind='sale' then l.amount when l.kind='refund' then -l.amount else 0 end)::float8 as revenue,
              coalesce(sum(l.quantity) filter (where l.kind='sale'),0)::int as pieces,
              coalesce(sum(l.quantity*v.cost_cents) filter (where l.kind='sale'),0)::float8 as cogs,
              coalesce(bool_or(v.cost_cents is null) filter (where l.kind='sale'),false) as missing
            from ledger_entries l join inventory_items i on (i.site_id,i.id)=(l.site_id,l.item_id)
            left join inventory_variants v on (v.site_id,v.id)=(l.site_id,l.variant_id)
            where ${current} and l.voided_at is null group by i.id,i.name order by 3 desc limit 10`,
        );
        const categories = await rows<{ category: string; amount: number }>(
          tx,
          sql`select l.category,sum(l.amount)::float8 as amount from ledger_entries l
            where ${current} and l.voided_at is null and l.kind in ('expense','fee') group by 1 order by 2 desc limit 8`,
        );
        // Seasonality (Studio): each calendar month of the last five years,
        // over the whole history the plan keeps, whatever the period.
        const seasons =
          plan.features.reports === "full"
            ? await rows<KindSum & { year: number; month: number }>(
                tx,
                sql`select extract(year from l.occurred_on)::int as year,extract(month from l.occurred_on)::int as month,l.kind,
                    sum(l.amount)::float8 as amount,count(*)::int as count,coalesce(sum(l.quantity),0)::int as pieces
                  from ledger_entries l where l.site_id=${site} and l.voided_at is null
                    and l.occurred_on between make_date(extract(year from ${day}::date)::int-4,1,1) and ${day}::date
                  group by 1,2,l.kind`,
              )
            : null;
        return {
          from: start,
          to: end,
          today: day,
          seasonality: seasons && seasonality(seasons),
          historyStart: historyStart(day, plan.quotas.historyMonths),
          reports: plan.features.reports,
          totals: totalsFrom(await sums(tx, current)),
          compare: other && { ...other, kind: compare, totals: totalsFrom(await sums(tx, within(other.from, other.to))) },
          months: monthsBetween(start, end).map((month) => ({ month, totals: totalsFrom(series.filter((x) => x.month === month)) })),
          events: events
            .map((e) => ({ id: e.key!, name: names.find((n) => n.id === e.key)?.name ?? "", totals: e.totals }))
            .sort((a, b) => b.totals.profit - a.totals.profit)
            .slice(0, 10),
          channels: (await grouped(tx, sql`l.channel`, current))
            .map((c) => ({ channel: c.key as LedgerChannel, totals: c.totals }))
            .sort((a, b) => b.totals.revenue - a.totals.revenue),
          categories,
          products: products.map((p) => ({
            id: p.id,
            name: p.name,
            revenue: p.revenue,
            pieces: p.pieces,
            margin: plan.features.reports !== "basic" && !p.missing ? p.revenue - p.cogs : null,
          })),
        };
      });
    },

    /** An event's result: what was recorded for it, and the planner's fees
        that can be recorded as expenses with one click. */
    async eventResult(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const event = await plannerEventFacts(tx, site, id);
        assert(event, 404, "not_found");
        const where = sql`l.site_id=${site} and l.event_id=${id}`;
        const entries = await rows<LedgerEntry>(
          tx,
          sql`select ${columns} from ${from} where ${where} order by l.occurred_on desc, l.created_at desc limit 200`,
        );
        const recorded = await rows<{ source_key: string }>(
          tx,
          sql`select source_key from ledger_entries where site_id=${site} and source_key in (${"planner:" + id + ":booth"},${"planner:" + id + ":application"})`,
        );
        return {
          totals: totalsFrom(await sums(tx, where)),
          entries,
          costs: {
            booth: { amount: event.paidAmount ?? event.boothPrice, recorded: recorded.some((r) => r.source_key.endsWith(":booth")) },
            application: { amount: event.applicationFee, recorded: recorded.some((r) => r.source_key.endsWith(":application")) },
          },
        };
      });
    },

    /** Records the booth price or application fee of an event as an expense,
        once (the source key is unique). The entry stays editable. */
    async recordEventCost(user: string, site: string, id: string, cost: "booth" | "application") {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const event = await plannerEventFacts(tx, site, id);
        assert(event, 404, "not_found");
        const amount = cost === "booth" ? (event.paidAmount ?? event.boothPrice) : event.applicationFee;
        assert(amount !== null && amount > 0, 409, "nothing_to_record");
        const q = await quota(tx, s);
        assertEntryQuota(q.used, q.limit);
        const en = s.language === "en";
        const category = cost === "booth" ? (en ? "Booth" : "Estande") : en ? "Application fee" : "Inscrição";
        const row = await first<{ id: string }>(
          tx,
          sql`insert into ledger_entries(site_id,kind,occurred_on,amount,channel,event_id,description,category,source_key)
            values(${site},'expense',${(cost === "booth" && event.paidOn) || today(s)},${amount},'event',${id},
              ${event.name},${category},${"planner:" + id + ":" + cost})
            on conflict (site_id,source_key) do nothing returning id`,
        );
        assert(row, 409, "already_recorded");
        return load(tx, site, row.id);
      });
    },
  };
}

