"use client";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card } from "../../shared/ui/studio-kit";
import { formatCents, type Summary } from "./model";

/* Studio: which months sell. A table of revenue per calendar month and year,
   shaded from light to dark by revenue (one blue, never color alone: every
   cell shows its value and the exact figures are in its tooltip). */

// One hue, light → dark. The last step is dark enough for white text.
const RAMP = ["#e8f1fc", "#c5dcf7", "#8fbbef", "#4f94e6", "#1f63b8"];

const compact = (cents: number, l: Lang) =>
  new Intl.NumberFormat(l === "en" ? "en" : "pt-BR", { notation: "compact", maximumFractionDigits: 1 }).format(cents / 100);

export function Seasonality({ l, data }: { l: Lang; data: NonNullable<Summary["seasonality"]> }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const month = (m: number, long = false) =>
    new Date(Date.UTC(2026, m - 1, 15)).toLocaleDateString(l === "en" ? "en" : "pt-BR", { month: long ? "long" : "short", timeZone: "UTC" });
  const max = Math.max(0, ...data.cells.map((c) => c.revenue));
  const step = (v: number) => (v <= 0 || !max ? -1 : Math.min(RAMP.length - 1, Math.floor((v / max) * RAMP.length - 1e-9)));
  return (
    <section className={cn(card, "p-5")} aria-labelledby="season-title">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id="season-title" className="font-display text-[15px] font-semibold tracking-tight">{tr("Seasonality", "Sazonalidade")}</h3>
        <p className="text-[12px] text-ink/55">
          {data.bestMonth
            ? tr(`On average ${month(data.bestMonth, true)} sells the most.`, `Em média, ${month(data.bestMonth, true)} é o mês que mais vende.`)
            : tr("Revenue per month appears here as you record sales.", "A receita por mês aparece aqui conforme você lança vendas.")}
        </p>
      </div>
      {data.years.length > 0 && (
        <>
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-[2px] text-[11.5px] tabular-nums">
              <caption className="sr-only">{tr("Revenue per month and year", "Receita por mês e ano")}</caption>
              <thead>
                <tr>
                  <th scope="col" className="w-12 text-left font-medium text-ink/45">{tr("Year", "Ano")}</th>
                  {Array.from({ length: 12 }, (_, i) => (
                    <th key={i} scope="col" className="font-medium text-ink/45">{month(i + 1)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.years.map((year) => (
                  <tr key={year}>
                    <th scope="row" className="text-left font-medium text-ink/60">{year}</th>
                    {data.cells
                      .filter((c) => c.year === year)
                      .map((c) => {
                        const s = step(c.revenue);
                        return (
                          <td
                            key={c.month}
                            title={`${month(c.month, true)} ${year}: ${tr("revenue", "receita")} ${formatCents(c.revenue, l)} · ${tr("profit", "lucro")} ${formatCents(c.profit, l)}`}
                            className={cn("h-9 rounded-[4px] px-1 text-center", s === RAMP.length - 1 ? "text-white" : "text-ink/80", s < 0 && "bg-ink/[0.03] text-ink/30")}
                            style={s >= 0 ? { background: RAMP[s] } : undefined}
                          >
                            {c.revenue ? compact(c.revenue, l) : "–"}
                          </td>
                        );
                      })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 flex items-center gap-2 text-[11px] text-ink/50">
            {tr("Less", "Menos")}
            <span className="flex gap-[2px]" aria-hidden>
              {RAMP.map((c) => <span key={c} className="h-3 w-5 rounded-[3px]" style={{ background: c }} />)}
            </span>
            {tr("more revenue (R$, refunds taken out)", "mais receita (R$, sem os estornos)")}
          </p>
        </>
      )}
    </section>
  );
}
