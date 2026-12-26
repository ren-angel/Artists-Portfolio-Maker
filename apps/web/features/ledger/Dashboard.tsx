"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarClock, PackageX, Zap } from "lucide-react";
import type { LedgerTotals, PlannerEvent } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio, inkPill, PageHeader } from "../../shared/ui/studio-kit";
import { MonthChart } from "./MonthChart";
import { Seasonality } from "./Seasonality";
import { ExportMenu } from "../spreadsheets/ExportMenu";
import { browserToday, channelName, formatCents, formatDay, openStudio, type Summary } from "./model";

/* Business → Dashboard: revenue, costs, profit and average sale for a
   period, a monthly chart, rankings of events and channels, cost categories
   and the next planner deadlines. Paid plans compare with an earlier period. */

type Period = "month" | "quarter" | "year" | "twelve";
const PERIODS: { id: Period; name: [string, string] }[] = [
  { id: "month", name: ["This month", "Este mês"] },
  { id: "quarter", name: ["Last 3 months", "Últimos 3 meses"] },
  { id: "year", name: ["This year", "Este ano"] },
  { id: "twelve", name: ["Last 12 months", "Últimos 12 meses"] },
];

function range(period: Period, today: string) {
  const [y, m] = today.split("-").map(Number);
  const first = (yy: number, mm: number) => new Date(Date.UTC(yy, mm - 1, 1)).toISOString().slice(0, 10);
  const from =
    period === "month" ? first(y, m) : period === "quarter" ? first(y, m - 2) : period === "year" ? `${y}-01-01` : first(y, m - 11);
  return { from, to: today };
}

type Deadline = { id: string; name: string; day: string; what: [string, string] };
function deadlines(events: PlannerEvent[], today: string): Deadline[] {
  const out: Deadline[] = [];
  for (const e of events) {
    if (e.applicationCloses && (e.status === "interest" || e.status === "open_call"))
      out.push({ id: e.id, name: e.name, day: e.applicationCloses, what: ["Applications close", "Inscrições fecham"] });
    if (e.paymentDue && e.paymentStatus === "pending") out.push({ id: e.id, name: e.name, day: e.paymentDue, what: ["Payment due", "Pagamento vence"] });
    if (e.startsOn && ["approved", "paid", "confirmed"].includes(e.status)) out.push({ id: e.id, name: e.name, day: e.startsOn, what: ["Starts", "Começa"] });
  }
  return out.filter((d) => d.day >= today).sort((a, b) => a.day.localeCompare(b.day)).slice(0, 6);
}

function Tile({ l, label, value, now, before, invert, hint }: { l: Lang; label: string; value: string; now: number; before?: number; invert?: boolean; hint?: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const delta = before === undefined || before === 0 ? null : (now - before) / Math.abs(before);
  const good = delta !== null && (invert ? delta < 0 : delta > 0);
  return (
    <div className={cn(card, "p-4")}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/45">{label}</p>
      <p className="mt-1.5 font-display text-[22px] font-semibold tabular-nums tracking-tight">{value}</p>
      {delta !== null ? (
        <p className="mt-1 flex items-center gap-1 text-[11.5px] text-ink/65">
          {delta >= 0 ? <ArrowUpRight className="h-3.5 w-3.5" aria-hidden /> : <ArrowDownRight className="h-3.5 w-3.5" aria-hidden />}
          <span className={cn("tabular-nums", good ? "font-semibold" : "")}>
            {(delta >= 0 ? "+" : "") + Math.round(delta * 100) + "%"}
          </span>
          {hint}
        </p>
      ) : (
        before !== undefined && <p className="mt-1 text-[11.5px] text-ink/45">{tr("No earlier figure to compare", "Sem número anterior para comparar")}</p>
      )}
    </div>
  );
}

function Ranking({ title, rows, empty }: { title: string; rows: { key: string; label: string; value: string; share: number; onClick?: () => void }[]; empty: string }) {
  return (
    <section className={cn(card, "p-5")}>
      <h3 className="font-display text-[15px] font-semibold tracking-tight">{title}</h3>
      {rows.length ? (
        <ul className="mt-3 space-y-2.5">
          {rows.map((r) => (
            <li key={r.key}>
              <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                {r.onClick ? (
                  <button type="button" onClick={r.onClick} className="truncate text-left hover:underline">
                    {r.label}
                  </button>
                ) : (
                  <span className="truncate">{r.label}</span>
                )}
                <span className="shrink-0 tabular-nums text-ink/70">{r.value}</span>
              </div>
              <div className="mt-1 h-1.5 rounded-full bg-ink/[0.06]">
                <div className="h-full rounded-full bg-ink/40" style={{ width: Math.max(2, r.share * 100) + "%" }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-[12px] text-ink/50">{empty}</p>
      )}
    </section>
  );
}

export function Dashboard({ l, site, onQuick, onUpgrade }: { l: Lang; site: string; onQuick: () => void; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [period, setPeriod] = useState<Period>("twelve");
  const [compare, setCompare] = useState<"" | "previous" | "year">("");
  const [data, setData] = useState<Summary | null>(null);
  const [events, setEvents] = useState<{ events: PlannerEvent[]; today: string } | null>(null);
  const [low, setLow] = useState<{ itemId: string; variantId: string; name: string; label: string; available: number; away: number }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const today = data?.today ?? browserToday();
  const { from, to } = useMemo(() => range(period, today), [period, today]);

  useEffect(() => {
    const q = new URLSearchParams({ from, to, ...(compare && { compare }) });
    api<Summary>("/sites/" + site + "/ledger/summary?" + q).then(
      (s) => {
        setData(s);
        setError(null);
      },
      (e: Error) => setError(e.message),
    );
  }, [site, from, to, compare]);
  useEffect(() => {
    api<{ events: PlannerEvent[]; today: string }>("/sites/" + site + "/planner/events?scope=upcoming").then(setEvents, () => {});
    api<{ variants: typeof low }>("/sites/" + site + "/inventory/low").then((r) => setLow(r.variants), () => {});
  }, [site]);

  const t = data?.totals;
  const c = data?.compare?.totals;
  const hint = data?.compare ? (data.compare.kind === "year" ? tr(" vs a year before", " vs um ano antes") : tr(" vs previous period", " vs período anterior")) : undefined;
  const empty = t && t.sales === 0 && t.cost === 0 && t.refunds === 0;
  const maxEvent = Math.max(1, ...(data?.events ?? []).map((e) => Math.abs(e.totals.profit)));
  const maxChannel = Math.max(1, ...(data?.channels ?? []).map((x) => x.totals.revenue));
  const maxCategory = Math.max(1, ...(data?.categories ?? []).map((x) => x.amount));
  const maxProduct = Math.max(1, ...(data?.products ?? []).map((x) => x.revenue));
  const next = events ? deadlines(events.events, events.today) : [];

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={tr("Business", "Negócio")}
        title={tr("Dashboard", "Painel")}
        subtitle={tr(
          "What you sold and spent, from the entries in Sales and metrics. Values are what you recorded.",
          "O que você vendeu e gastou, a partir dos lançamentos em Vendas e métricas. Os valores são os que você registrou.",
        )}
        actions={
          <>
            {data?.reports === "full" && <ExportMenu l={l} site={site} datasets={["report", "entries"]} />}
            <button type="button" className={inkPill} onClick={onQuick}>
              <Zap className="h-3.5 w-3.5" /> {tr("Quick entry", "Lançamento rápido")}
            </button>
          </>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <select aria-label={tr("Period", "Período")} value={period} onChange={(e) => setPeriod(e.target.value as Period)} className="rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px]">
          {PERIODS.map((p) => (
            <option key={p.id} value={p.id}>
              {tr(...p.name)}
            </option>
          ))}
        </select>
        <select
          aria-label={tr("Compare with", "Comparar com")}
          value={compare}
          disabled={data?.reports === "basic"}
          onChange={(e) => setCompare(e.target.value as typeof compare)}
          className="rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px] disabled:opacity-60"
        >
          <option value="">{tr("No comparison", "Sem comparação")}</option>
          <option value="previous">{tr("Previous period", "Período anterior")}</option>
          <option value="year">{tr("Same period last year", "Mesmo período do ano passado")}</option>
        </select>
        {data?.reports === "basic" && (
          <span className="text-[11.5px] text-ink/55">
            {tr("Comparisons come with Artist and Studio.", "Comparações vêm com o Artist e o Studio.")}{" "}
            <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
              {tr("See plans", "Ver planos")}
            </button>
          </span>
        )}
        {data && (
          <span className="ml-auto text-[11.5px] text-ink/50">
            {formatDay(data.from, l)} – {formatDay(data.to, l)}
            {data.historyStart && data.from > from && tr(" · Free shows 12 months", " · o Grátis mostra 12 meses")}
          </span>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">{message(l, error)}</p>}
      {!data || !t ? (
        !error && <p className="text-[12.5px] text-ink/50">{tr("Loading…", "Carregando…")}</p>
      ) : (
        <>
          {empty && (
            <EmptyStudio
              tone="mint"
              title={tr("Nothing recorded in this period", "Nada lançado neste período")}
              body={tr("Record a sale or an expense and the dashboard fills in.", "Lance uma venda ou uma despesa e o painel se preenche.")}
            >
              <button type="button" className={inkPill} onClick={onQuick}>
                <Zap className="h-3.5 w-3.5" /> {tr("Quick entry", "Lançamento rápido")}
              </button>
            </EmptyStudio>
          )}
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile l={l} label={tr("Revenue", "Receita")} value={formatCents(t.revenue, l)} now={t.revenue} before={c?.revenue} hint={hint} />
            <Tile l={l} label={tr("Costs", "Custos")} value={formatCents(t.cost, l)} now={t.cost} before={c?.cost} invert hint={hint} />
            <Tile l={l} label={tr("Profit", "Lucro")} value={formatCents(t.profit, l)} now={t.profit} before={c?.profit} hint={hint} />
            <Tile
              l={l}
              label={tr("Average sale", "Ticket médio")}
              value={t.ticket === null ? "—" : formatCents(t.ticket, l)}
              now={t.ticket ?? 0}
              before={c ? (c.ticket ?? 0) : undefined}
              hint={hint}
            />
          </div>

          <section className={cn(card, "p-5")} aria-labelledby="months-title">
            <h3 id="months-title" className="mb-3 font-display text-[15px] font-semibold tracking-tight">
              {tr("Month by month", "Mês a mês")}
            </h3>
            <MonthChart l={l} months={data.months} />
          </section>

          <div className="grid gap-5 lg:grid-cols-3">
            <Ranking
              title={tr("Events by profit", "Eventos por lucro")}
              empty={tr("Link entries to an event to see its result.", "Vincule lançamentos a um evento para ver o resultado.")}
              rows={data.events.map((e) => ({
                key: e.id,
                label: e.name,
                value: formatCents(e.totals.profit, l),
                share: Math.abs(e.totals.profit) / maxEvent,
                onClick: () => openStudio("/studio?tab=events&event=" + e.id),
              }))}
            />
            <Ranking
              title={tr("Revenue by channel", "Receita por canal")}
              empty={tr("No sales in this period.", "Nenhuma venda neste período.")}
              rows={data.channels
                .filter((x) => x.totals.revenue > 0)
                .map((x) => ({ key: x.channel, label: channelName(l, x.channel), value: formatCents(x.totals.revenue, l), share: x.totals.revenue / maxChannel }))}
            />
            <Ranking
              title={tr("Costs by category", "Custos por categoria")}
              empty={tr("No costs in this period.", "Nenhum custo neste período.")}
              rows={data.categories.map((x) => ({
                key: x.category || "-",
                label: x.category || tr("No category", "Sem categoria"),
                value: formatCents(x.amount, l),
                share: x.amount / maxCategory,
              }))}
            />
          </div>

          {data.products.length > 0 && (
            <Ranking
              title={tr("Products by revenue", "Produtos por receita")}
              empty=""
              rows={data.products.map((p) => ({
                key: p.id,
                label: p.name,
                value:
                  formatCents(p.revenue, l) +
                  tr(` · ${p.pieces} pcs`, ` · ${p.pieces} pç`) +
                  (p.margin !== null ? tr(" · margin ", " · margem ") + formatCents(p.margin, l) : ""),
                share: Math.max(0, p.revenue) / maxProduct,
                onClick: () => openStudio("/studio?tab=inventory&item=" + p.id),
              }))}
            />
          )}

          <Totals l={l} t={t} />
        </>
      )}

      {data?.seasonality && <Seasonality l={l} data={data.seasonality} />}
      {data && data.reports !== "full" && (
        <p className="text-[11.5px] text-ink/55">
          {tr("Seasonality and the report export come with Studio.", "Sazonalidade e exportação de relatório vêm com o Studio.")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}

      {low.length > 0 && (
        <section className={cn(card, "p-5")} aria-labelledby="low-title">
          <h3 id="low-title" className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight">
            <PackageX className="h-4 w-4 text-ink/40" /> {tr("Low stock", "Estoque baixo")}
          </h3>
          <ul className="mt-3 divide-y divide-ink/10">
            {low.map((v) => (
              <li key={v.variantId}>
                <button type="button" onClick={() => openStudio("/studio?tab=inventory&item=" + v.itemId)} className="flex w-full items-center gap-3 py-2 text-left text-[12.5px] hover:bg-ink/[0.03]">
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {v.name}
                    {v.label && <span className="font-normal text-ink/55"> ({v.label})</span>}
                  </span>
                  <span className="tabular-nums text-ink/70">
                    {v.available <= 0 ? tr("sold out", "esgotado") : tr(`${v.available} left`, `restam ${v.available}`)}
                    {v.away > 0 && tr(` · ${v.away} at fairs`, ` · ${v.away} em feiras`)}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={cn(card, "p-5")}>
        <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold tracking-tight">
          <CalendarClock className="h-4 w-4 text-ink/40" /> {tr("Next deadlines", "Próximos prazos")}
        </h3>
        {next.length ? (
          <ul className="mt-3 divide-y divide-ink/10">
            {next.map((d) => (
              <li key={d.id + d.what[0]}>
                <button type="button" onClick={() => openStudio("/studio?tab=events&event=" + d.id)} className="flex w-full items-center gap-3 py-2 text-left text-[12.5px] hover:bg-ink/[0.03]">
                  <span className="w-28 shrink-0 tabular-nums text-ink/60">{formatDay(d.day, l)}</span>
                  <span className="text-ink/55">{tr(...d.what)}</span>
                  <span className="truncate font-medium">{d.name}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[12px] text-ink/50">{tr("No upcoming deadlines in Events.", "Nenhum prazo próximo em Eventos.")}</p>
        )}
      </section>
    </div>
  );
}

function Totals({ l, t }: { l: Lang; t: LedgerTotals }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const rows: [string, number][] = [
    [tr("Sales", "Vendas"), t.sales],
    [tr("Refunds", "Estornos"), t.refunds && -t.refunds],
    [tr("Expenses", "Despesas"), t.expenses && -t.expenses],
    [tr("Fees", "Taxas"), t.fees && -t.fees],
  ];
  return (
    <p className="flex flex-wrap gap-x-5 gap-y-1 text-[11.5px] text-ink/55">
      {rows.map(([k, v]) => (
        <span key={k}>
          {k}: <span className="tabular-nums text-ink/75">{formatCents(v, l)}</span>
        </span>
      ))}
      <span>
        {tr("Pieces sold", "Peças vendidas")}: <span className="tabular-nums text-ink/75">{t.pieces}</span>
      </span>
    </p>
  );
}
