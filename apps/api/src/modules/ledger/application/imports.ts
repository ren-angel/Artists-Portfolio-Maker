import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import {
  dedupKey,
  normalize,
  parseRow,
  plans,
  type EventRecord,
  type ImportMapping,
  type ImportOutcome,
  type ImportRow,
  type ImportTarget,
  type ItemRecord,
  type LedgerImport,
  type SavedMapping,
} from "@doodallery/shared";
import type { z } from "zod";
import type { importPlan, importRows, mappingCreate } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { owned, type Site } from "../../tenancy/index.ts";
import { planOf } from "../../entitlements/index.ts";
import { eventKeys, importEvents } from "../../planner/index.ts";
import { importItems, itemKeys, type ImportedItem } from "../../inventory/index.ts";
import { assertImportPlan, assertStageable, groupItems } from "../domain/imports.ts";

/* Spreadsheet imports: plan (target, source, mapping, row count) → stage
   the rows in batches (the server parses and validates each one with the
   same code the browser previewed with, and marks duplicates) → preview →
   confirm, which writes the valid rows in one transaction. Unconfirmed
   imports expire after two hours without activity. */

type ImportHead = LedgerImport & { mapping: ImportMapping };

const head = sql`i.id,i.target,i.source,i.file_name as "fileName",i.status,i.rows_total as "rowsTotal",
  (select count(*)::int from ledger_import_rows r where (r.site_id,r.import_id)=(i.site_id,i.id)) as "rowsReceived",
  i.rows_ok as "rowsOk",i.rows_dup as "rowsDup",i.rows_error as "rowsError",i.rows_imported as "rowsImported",
  (select count(*)::int from ledger_import_rows r where (r.site_id,r.import_id)=(i.site_id,i.id) and jsonb_array_length(r.warnings)>0) as "rowsWarned",
  i.expires_at as "expiresAt",i.created_at as "createdAt",i.confirmed_at as "confirmedAt",i.mapping`;

async function load(tx: Tx, site: string, id: string, lock = false) {
  if (lock) await tx.execute(sql`select 1 from ledger_imports where site_id=${site} and id=${id} for update`);
  const imp = await first<ImportHead & { expired: boolean }>(
    tx,
    sql`select ${head},(i.status in ('planned','staged') and i.expires_at<=now()) as expired from ledger_imports i where i.site_id=${site} and i.id=${id}`,
  );
  assert(imp, 404, "not_found");
  return imp;
}
const view = (imp: ImportHead & { expired: boolean }): LedgerImport => {
  const out: Partial<ImportHead & { expired: boolean }> = { ...imp, status: imp.expired ? "expired" : imp.status };
  delete out.mapping;
  delete out.expired;
  return out as LedgerImport;
};

async function plan(tx: Tx, s: Site) {
  return plans[await planOf(tx, s.owner_id)];
}

type Staged = { rowNo: number; data: Record<string, string>; parsed: unknown; hash: string | null; outcome: ImportOutcome; error: string | null; warnings: string[] };

/** Marks duplicates for one batch: against what is already saved and
    against earlier rows of the same import. Entries get a numbered key per
    identical row, so a re-import skips them but equal rows in one file stay. */
async function dedup(tx: Tx, site: string, id: string, target: ImportTarget, batch: Staged[]) {
  const ok = batch.filter((r) => r.outcome === "ok");
  if (!ok.length) return;
  const keys = [...new Set(ok.map((r) => r.hash!))];
  const earlier = await rows<{ hash: string; n: number }>(
    tx,
    target === "entries"
      ? sql`select split_part(hash,':',2) as hash,count(*)::int n from ledger_import_rows where site_id=${site} and import_id=${id}
          and split_part(hash,':',2) in (select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb)) group by 1`
      : sql`select hash,count(*)::int n from ledger_import_rows where site_id=${site} and import_id=${id} and outcome='ok'
          and hash in (select jsonb_array_elements_text(${JSON.stringify(keys)}::jsonb)) group by 1`,
  );
  const seen = new Map(earlier.map((r) => [r.hash, r.n]));
  if (target === "entries") {
    for (const r of ok) {
      const n = (seen.get(r.hash!) ?? 0) + 1;
      seen.set(r.hash!, n);
      r.hash = "import:" + r.hash + ":" + n;
    }
    const taken = await rows<{ k: string }>(
      tx,
      sql`select source_key k from ledger_entries where site_id=${site}
        and source_key in (select jsonb_array_elements_text(${JSON.stringify(ok.map((r) => r.hash))}::jsonb))`,
    );
    const set = new Set(taken.map((t) => t.k));
    for (const r of ok) if (set.has(r.hash!)) r.outcome = "dup";
    return;
  }
  // Events: same name and first day. Items: an item of the same name is
  // already in stock (variants are added from the item screen).
  const existing = new Set<string>();
  if (target === "events")
    for (const e of await eventKeys(tx, site)) existing.add(dedupKey("events", { name: e.name, startsOn: e.startsOn } as EventRecord));
  const items = target === "items" ? await itemKeys(tx, site) : null;
  const names = new Set(items?.names.map(normalize));
  const skus = new Set(items?.skus.map((s) => s.toLowerCase()));
  for (const r of ok) {
    const record = r.parsed as EventRecord | ItemRecord;
    if (seen.has(r.hash!) || existing.has(r.hash!) || (target === "items" && names.has(normalize(record.name)))) r.outcome = "dup";
    else seen.set(r.hash!, 1);
    if (target === "items" && (record as ItemRecord).sku && skus.has((record as ItemRecord).sku.toLowerCase())) r.warnings.push("sku");
  }
}

export function importService(db: Database) {
  return {
    async list(user: string, site: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const list = await rows<ImportHead & { expired: boolean }>(
          tx,
          sql`select ${head},(i.status in ('planned','staged') and i.expires_at<=now()) as expired from ledger_imports i
            where i.site_id=${site} order by i.created_at desc limit 20`,
        );
        return { imports: list.map(view) };
      });
    },

    async plan(user: string, site: string, input: z.infer<typeof importPlan>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const p = await plan(tx, s);
        const open = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from ledger_imports where site_id=${site} and status in ('planned','staged') and expires_at>now()`,
        );
        assertImportPlan(input, p, open!.n);
        const r = await first<{ id: string }>(
          tx,
          sql`insert into ledger_imports(site_id,target,source,file_name,mapping,rows_total)
            values(${site},${input.target},${input.source},${input.fileName},${JSON.stringify(input.mapping)}::jsonb,${input.rowsTotal}) returning id`,
        );
        return view(await load(tx, site, r!.id));
      });
    },

    /** One batch of rows, in order (the first row number continues where the
        last batch ended). */
    async stage(user: string, site: string, id: string, input: z.infer<typeof importRows>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const imp = await load(tx, site, id, true);
        assertStageable(imp, input.rows);
        const mapped = new Set(Object.keys(imp.mapping.columns));
        assert(input.rows.every((r) => Object.keys(r.data).every((k) => mapped.has(k))), 400, "invalid_input");
        const batch: Staged[] = input.rows.map(({ rowNo, data }) => {
          const res = parseRow(imp.target, imp.mapping, data);
          return res.ok
            ? { rowNo, data, parsed: res.record, hash: dedupKey(imp.target, res.record), outcome: "ok", error: null, warnings: res.warnings }
            : { rowNo, data, parsed: null, hash: null, outcome: "error", error: res.error, warnings: [] };
        });
        await dedup(tx, site, id, imp.target, batch);
        await tx.execute(sql`insert into ledger_import_rows(site_id,import_id,row_no,data,parsed,hash,outcome,error,warnings)
          select ${site},${id},r.row_no,r.data,r.parsed,r.hash,r.outcome,r.error,r.warnings
          from jsonb_to_recordset(${JSON.stringify(
            batch.map((b) => ({ row_no: b.rowNo, data: b.data, parsed: b.parsed, hash: b.hash, outcome: b.outcome, error: b.error, warnings: b.warnings })),
          )}::jsonb) as r(row_no int,data jsonb,parsed jsonb,hash text,outcome text,error text,warnings jsonb)`);
        const count = (o: ImportOutcome) => batch.filter((b) => b.outcome === o).length;
        await tx.execute(sql`update ledger_imports set status='staged',expires_at=now()+interval '2 hours',
          rows_ok=rows_ok+${count("ok")},rows_dup=rows_dup+${count("dup")},rows_error=rows_error+${count("error")}
          where site_id=${site} and id=${id}`);
        return view(await load(tx, site, id));
      });
    },

    /** The import and up to 100 of its rows, optionally of one outcome. */
    async get(user: string, site: string, id: string, f: { outcome?: ImportOutcome | "warned"; offset?: number }) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const imp = await load(tx, site, id);
        const where =
          f.outcome === "warned" ? sql`and jsonb_array_length(warnings)>0` : f.outcome ? sql`and outcome=${f.outcome}` : sql``;
        const list = await rows<ImportRow>(
          tx,
          sql`select row_no as "rowNo",data,outcome,error,warnings from ledger_import_rows
            where site_id=${site} and import_id=${id} ${where} order by row_no limit 100 offset ${f.offset ?? 0}`,
        );
        return { import: view(imp), mapping: imp.mapping, rows: list };
      });
    },

    async confirm(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const imp = await load(tx, site, id, true);
        assert(imp.status !== "confirmed", 409, "already_confirmed");
        assert(!imp.expired && imp.status === "staged", 410, "import_expired");
        assert(imp.rowsReceived === imp.rowsTotal, 409, "import_incomplete");
        let imported = 0;
        if (imp.target === "entries") {
          // Event names are matched to planned events (latest first); a name
          // with no match is kept in the description instead.
          const done = await rows<{ k: string }>(
            tx,
            sql`insert into ledger_entries(site_id,kind,occurred_on,amount,quantity,channel,event_id,description,category,source,source_key,import_id)
              select ${site},r.kind,r."occurredOn"::date,r.amount,r.quantity,r.channel,ev.id,
                left(case when r.event<>'' and ev.id is null then concat_ws(' · ',nullif(r.description,''),r.event) else r.description end,300),
                r.category,'import',x.hash,${id}
              from ledger_import_rows x
              cross join lateral jsonb_to_record(x.parsed) as r(kind text,"occurredOn" text,amount int,quantity int,channel text,
                event text,description text,category text)
              left join lateral (select e.id from planner_events e where e.site_id=${site} and r.event<>''
                and lower(e.name)=lower(r.event) order by e.starts_on desc nulls last limit 1) ev on true
              where x.site_id=${site} and x.import_id=${id} and x.outcome='ok'
              order by x.row_no
              on conflict (site_id,source_key) do nothing
              returning source_key as k`,
          );
          imported = done.length;
          await tx.execute(sql`update ledger_import_rows set outcome=case when hash in (select jsonb_array_elements_text(${JSON.stringify(
            done.map((d) => d.k),
          )}::jsonb)) then 'imported' else 'dup' end where site_id=${site} and import_id=${id} and outcome='ok'`);
        } else {
          const ok = await rows<{ rowNo: number; parsed: EventRecord | ItemRecord }>(
            tx,
            sql`select row_no as "rowNo",parsed from ledger_import_rows where site_id=${site} and import_id=${id} and outcome='ok' order by row_no`,
          );
          if (imp.target === "events") imported = await importEvents(tx, s, ok.map((r) => r.parsed));
          else {
            const groups: ImportedItem[] = groupItems(ok.map((r) => r.parsed as ItemRecord));
            await importItems(tx, s, groups);
            imported = ok.length;
          }
          await tx.execute(sql`update ledger_import_rows set outcome='imported' where site_id=${site} and import_id=${id} and outcome='ok'`);
        }
        await tx.execute(sql`update ledger_imports set status='confirmed',confirmed_at=now(),rows_imported=${imported}
          where site_id=${site} and id=${id}`);
        return view(await load(tx, site, id));
      });
    },

    async remove(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        await load(tx, site, id, true);
        await tx.execute(sql`delete from ledger_imports where site_id=${site} and id=${id}`);
        return { ok: true };
      });
    },

    async mappings(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const list = await rows<SavedMapping>(
          tx,
          sql`select id,name,target,mapping,created_at as "createdAt" from ledger_mappings where site_id=${site} order by target,lower(name)`,
        );
        const p = await plan(tx, s);
        // What this plan imports, so the browser can say so before uploading.
        return { mappings: list, limit: p.quotas.savedMappings, formats: p.features.spreadsheets, importRows: p.quotas.importRows };
      });
    },

    /** Saves (or replaces, by name and target) a column mapping. */
    async saveMapping(user: string, site: string, input: z.infer<typeof mappingCreate>) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const limit = (await plan(tx, s)).quotas.savedMappings;
        assert(limit > 0, 403, "plan_required");
        const n = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from ledger_mappings where site_id=${site} and not (target=${input.target} and name=${input.name})`,
        );
        assert(n!.n < limit, 409, "mapping_limit");
        const r = await first<SavedMapping>(
          tx,
          sql`insert into ledger_mappings(site_id,name,target,mapping) values(${site},${input.name},${input.target},${JSON.stringify(input.mapping)}::jsonb)
            on conflict (site_id,target,name) do update set mapping=excluded.mapping
            returning id,name,target,mapping,created_at as "createdAt"`,
        );
        return r!;
      });
    },

    async removeMapping(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const r = await first(tx, sql`delete from ledger_mappings where site_id=${site} and id=${id} returning id`);
        assert(r, 404, "not_found");
        return { ok: true };
      });
    },
  };
}

/** Hourly: imports left unconfirmed past their deadline lose their rows;
    confirmed ones keep only the counts after a day. */
export async function expireLedgerImports(db: Database) {
  await db.execute(sql`update ledger_imports set status='expired' where status in ('planned','staged') and expires_at<=now()`);
  await db.execute(sql`delete from ledger_import_rows r using ledger_imports i where (i.site_id,i.id)=(r.site_id,r.import_id)
    and (i.status='expired' or (i.status='confirmed' and i.confirmed_at<now()-interval '1 day'))`);
}
