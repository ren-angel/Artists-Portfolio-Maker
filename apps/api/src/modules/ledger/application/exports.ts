import { sql, rows, type Database } from "@doodallery/db";
import {
  eventStatusNames,
  importFields,
  ledgerChannelNames,
  ledgerKindNames,
  localDate,
  movementKindNames,
  plans,
  toCsv,
  variantLabel,
  type EventStatus,
  type ExportDataset,
  type ExportFormat,
  type LedgerChannel,
  type LedgerKind,
  type MovementKind,
} from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";
import { xlsx, type XlsxCell } from "../../../platform/xlsx.ts";
import { owned } from "../../tenancy/index.ts";
import { planOf } from "../../entitlements/index.ts";
import { eventsForExport } from "../../planner/index.ts";
import { itemsForExport, movementsForExport } from "../../inventory/index.ts";
import { grouped } from "./entries.ts";

/* Spreadsheet exports of entries, events, stock and movements. CSV works on
   every plan and at any volume (also after a downgrade); XLSX is a paid
   format. Headers use the import field names, so an exported file maps
   itself when imported again. Portuguese CSV uses `;` and a decimal comma,
   which is what a Brazilian Excel expects. */

type Lang = "en" | "pt";
type Cell = XlsxCell;
const money = (cents: number | null): Cell => (cents === null ? null : { money: cents });
const day = (d: string | null): Cell => (d ? { day: d } : null);

/** The header of an importable field in the requested language. */
const field = (target: "entries" | "events" | "items", key: string, l: number) =>
  importFields[target].find((f) => f.key === key)!.names[l];

export type ExportFile = { name: string; type: string; body: Buffer | string };

export function exportService(db: Database) {
  return {
    async export(user: string, site: string, q: { dataset: ExportDataset; format: ExportFormat; from?: string; to?: string; lang: Lang }) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[await planOf(tx, s.owner_id)];
        assert(q.format === "csv" || plan.features.spreadsheets === "all", 403, "plan_required");
        assert(q.dataset !== "report" || plan.features.reports === "full", 403, "plan_required");
        const l = q.lang === "pt" ? 1 : 0;
        const tr = (en: string, pt: string) => (l ? pt : en);
        const yes = (b: boolean) => (b ? tr("Yes", "Sim") : tr("No", "Não"));
        const from = q.from ?? "1900-01-01";
        const to = q.to ?? "2200-12-31";
        assert(from <= to, 400, "invalid_period");
        let table: Cell[][];
        let sheet: string;

        if (q.dataset === "entries") {
          sheet = tr("Entries", "Lançamentos");
          const list = await rows<{ occurredOn: string; kind: LedgerKind; amount: number; quantity: number | null; channel: LedgerChannel;
            event: string | null; product: string | null; options: Record<string, string> | null; description: string; category: string; source: string }>(
            tx,
            sql`select l.occurred_on::text "occurredOn",l.kind,l.amount,l.quantity,l.channel,e.name event,i.name product,v.options,
                l.description,l.category,l.source
              from ledger_entries l left join planner_events e on (e.site_id,e.id)=(l.site_id,l.event_id)
              left join inventory_items i on (i.site_id,i.id)=(l.site_id,l.item_id)
              left join inventory_variants v on (v.site_id,v.id)=(l.site_id,l.variant_id)
              where l.site_id=${site} and l.occurred_on between ${from}::date and ${to}::date order by l.occurred_on,l.created_at`,
          );
          const sources: Record<string, [string, string]> = { manual: ["Typed in", "Digitado"], import: ["Imported", "Importado"], store: ["Store", "Loja"] };
          table = [
            [...["occurredOn", "kind", "amount", "quantity", "channel", "event"].map((k) => field("entries", k, l)), tr("Product", "Produto"),
              field("entries", "description", l), field("entries", "category", l), tr("Source", "Origem")],
            ...list.map((e) => [
              day(e.occurredOn),
              ledgerKindNames[e.kind][l],
              money(e.amount),
              e.quantity,
              ledgerChannelNames[e.channel][l],
              e.event,
              e.product ? e.product + (e.options && variantLabel(e.options) ? " (" + variantLabel(e.options) + ")" : "") : null,
              e.description,
              e.category,
              sources[e.source]?.[l] ?? e.source,
            ]),
          ];
        } else if (q.dataset === "events") {
          sheet = tr("Events", "Eventos");
          const payment: Record<string, [string, string]> = { none: ["None", "Nenhum"], pending: ["Pending", "Pendente"], paid: ["Paid", "Pago"] };
          const list = (await eventsForExport(tx, s)).filter((e) => (!q.from && !q.to) || (e.startsOn !== null && e.startsOn >= from && e.startsOn <= to));
          table = [
            [
              field("events", "name", l), field("events", "status", l), tr("First day", "Primeiro dia"), field("events", "endsOn", l),
              tr("Opens at", "Abre às"), tr("Closes at", "Fecha às"), field("events", "city", l), field("events", "address", l),
              field("events", "organizer", l), field("events", "boothSize", l), tr("Applications open", "Inscrições abrem"),
              field("events", "applicationCloses", l), field("events", "applicationFee", l), field("events", "boothPrice", l),
              tr("Payment", "Pagamento"), tr("Amount paid", "Valor pago"), tr("Paid on", "Pago em"), tr("Payment due", "Vencimento"),
              field("events", "applicationUrl", l), field("events", "rulesUrl", l), field("events", "contact", l), field("events", "tags", l),
              field("events", "notes", l), tr("How it went", "Como foi"),
            ],
            ...list.map((e) => [
              e.name, eventStatusNames[e.status as EventStatus][l], day(e.startsOn), day(e.endsOn), e.startTime, e.endTime, e.city, e.address,
              e.organizer, e.boothSize, day(e.applicationOpens), day(e.applicationCloses), money(e.applicationFee), money(e.boothPrice),
              payment[e.paymentStatus][l], money(e.paidAmount), day(e.paidOn), day(e.paymentDue), e.applicationUrl, e.rulesUrl, e.contact,
              e.tags.join(", "), e.notes, e.resultNotes,
            ]),
          ];
        } else if (q.dataset === "items") {
          sheet = tr("Stock", "Estoque");
          const list = await itemsForExport(tx, site);
          table = [
            [
              ...["name", "sku", "size", "material", "color", "price", "cost", "stock"].map((k) => field("items", k, l)),
              tr("At fairs", "Em feiras"), tr("Reserved", "Reservado"), tr("Counting stock", "Contando estoque"),
              field("items", "lowStockAt", l), tr("Archived", "Arquivado"), field("items", "notes", l),
            ],
            ...list.map((v) => [
              v.item, v.sku || v.itemSku, v.options.size ?? null, v.options.material ?? null, v.options.color ?? null, money(v.priceCents),
              money(v.costCents), v.tracked ? v.stock : null, v.tracked ? v.away : null, v.tracked ? v.reserved : null, yes(v.tracked),
              v.lowStockAt, yes(v.archived), v.notes,
            ]),
          ];
        } else if (q.dataset === "report") {
          // Studio report: one sheet, a row per total, month, event, channel,
          // product and cost category in the period.
          sheet = tr("Report", "Relatório");
          const where = sql`l.site_id=${site} and l.occurred_on between ${from}::date and ${to}::date`;
          const line = (section: string, name: string | null, t: { revenue: number; cost: number; profit: number; saleCount: number; pieces: number }): Cell[] => [
            section, name, money(t.revenue), money(t.cost), money(t.profit), t.saleCount, t.pieces,
          ];
          const all = await grouped(tx, sql`'all'`, where);
          const months = (await grouped(tx, sql`to_char(l.occurred_on,'YYYY-MM')`, where)).sort((a, b) => (a.key! < b.key! ? -1 : 1));
          const events = (await grouped(tx, sql`l.event_id::text || '|' || e.name`, sql`${where} and l.event_id is not null`)).sort((a, b) => b.totals.profit - a.totals.profit);
          const channels = (await grouped(tx, sql`l.channel`, where)).sort((a, b) => b.totals.revenue - a.totals.revenue);
          const products = (await grouped(tx, sql`l.item_id::text || '|' || i.name`, sql`${where} and l.item_id is not null`)).sort((a, b) => b.totals.revenue - a.totals.revenue);
          const categories = (await grouped(tx, sql`l.category`, sql`${where} and l.kind in ('expense','fee')`)).sort((a, b) => b.totals.cost - a.totals.cost);
          const empty = { revenue: 0, cost: 0, profit: 0, saleCount: 0, pieces: 0 };
          table = [
            [tr("Section", "Seção"), tr("Name", "Nome"), tr("Revenue", "Receita"), tr("Costs", "Custos"), tr("Profit", "Lucro"), tr("Sales", "Vendas"), tr("Pieces", "Peças")],
            line(tr("Total", "Total"), from === "1900-01-01" ? null : from + " – " + to, all[0]?.totals ?? empty),
            ...months.map((m) => line(tr("Month", "Mês"), m.key, m.totals)),
            ...events.map((e) => line(tr("Event", "Evento"), e.key!.split("|").slice(1).join("|"), e.totals)),
            ...channels.map((c) => line(tr("Channel", "Canal"), ledgerChannelNames[c.key as LedgerChannel][l], c.totals)),
            ...products.map((p) => line(tr("Product", "Produto"), p.key!.split("|").slice(1).join("|"), p.totals)),
            ...categories.map((c) => line(tr("Cost category", "Categoria de custo"), c.key || tr("No category", "Sem categoria"), c.totals)),
          ];
        } else {
          sheet = tr("Movements", "Movimentações");
          const list = await movementsForExport(tx, site, s.time_zone, from, to);
          const actors: Record<string, [string, string]> = { user: ["You", "Você"], system: ["Automatic", "Automático"] };
          table = [
            [tr("Date", "Data"), field("items", "name", l), tr("Variant", "Variante"), tr("Reason", "Motivo"), field("entries", "quantity", l),
              tr("Change at home", "Mudança em casa"), tr("Change at fairs", "Mudança em feiras"), tr("Event", "Evento"), tr("Note", "Nota"),
              tr("By", "Por")],
            ...list.map((m) => [
              day(m.day), m.item, variantLabel(m.options) || null, movementKindNames[m.kind as MovementKind][l], m.quantity, m.dStock,
              m.dAway, m.event, m.note, actors[m.actor]?.[l] ?? m.actor,
            ]),
          ];
        }

        const name = "doodallery-" + q.dataset + "-" + localDate(new Date(), s.time_zone);
        if (q.format === "xlsx")
          return { name: name + ".xlsx", type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", body: xlsx(sheet, table) };
        const delimiter = l ? ";" : ",";
        const flat = table.map((r) =>
          r.map((c) =>
            c === null || typeof c === "string" || typeof c === "number"
              ? c
              : "money" in c
                ? (l ? (c.money / 100).toFixed(2).replace(".", ",") : (c.money / 100).toFixed(2))
                : c.day,
          ),
        );
        return { name: name + ".csv", type: "text/csv; charset=utf-8", body: toCsv(flat, delimiter) } satisfies ExportFile;
      });
    },
  };
}
