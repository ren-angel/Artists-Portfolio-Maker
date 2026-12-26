"use client";
import { useState } from "react";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { formatCents, monthLabel, type Summary } from "./model";

/* Revenue and cost per month as paired bars on one money axis. Colors are
   the validated reference slots 1 and 2 (blue, orange); the orange is below
   3:1 against the surface, so the legend and the table view carry identity
   and values. Hovering or focusing a month shows its figures. */

const REVENUE = "#257de0";
const COST = "#f47230";

export function MonthChart({ l, months }: { l: Lang; months: Summary["months"] }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...months.flatMap((m) => [m.totals.revenue, m.totals.cost]));
  // A round axis top: 1, 2 or 5 times a power of ten (in reais).
  const reais = max / 100;
  const step = 10 ** Math.floor(Math.log10(reais || 1));
  const top = ([1, 2, 5, 10].map((n) => n * step).find((n) => n >= reais) ?? reais) * 100;
  const shown = active ?? months.length - 1;
  const m = months[shown];
  const axis = (cents: number) => new Intl.NumberFormat(l, { style: "currency", currency: "BRL", minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(cents / 100);

  return (
    <figure>
      <div className="flex flex-wrap items-center gap-4 text-[11.5px] text-ink/65">
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: REVENUE }} /> {tr("Revenue", "Receita")}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COST }} /> {tr("Costs", "Custos")}
        </span>
        {m && (
          <span role="status" className="ml-auto tabular-nums text-ink/75">
            {monthLabel(m.month, l, true)} · {tr("revenue", "receita")} {formatCents(m.totals.revenue, l)} · {tr("costs", "custos")}{" "}
            {formatCents(m.totals.cost, l)} · {tr("profit", "lucro")} {formatCents(m.totals.profit, l)}
          </span>
        )}
      </div>
      <div className="mt-3 flex h-44 gap-2">
        <div className="flex w-14 shrink-0 flex-col justify-between text-right text-[10px] tabular-nums text-ink/45">
          <span>{axis(top)}</span>
          <span>{axis(top / 2)}</span>
          <span>0</span>
        </div>
        <div className="relative flex flex-1 items-end gap-[6px] border-b border-ink/15">
          {[0.5, 1].map((f) => (
            <span key={f} className="pointer-events-none absolute inset-x-0 border-t border-dashed border-ink/10" style={{ bottom: f * 100 + "%" }} />
          ))}
          {months.map((x, i) => (
            <button
              key={x.month}
              type="button"
              aria-label={`${monthLabel(x.month, l, true)}: ${tr("revenue", "receita")} ${formatCents(x.totals.revenue, l)}, ${tr("costs", "custos")} ${formatCents(x.totals.cost, l)}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onMouseLeave={() => setActive(null)}
              onBlur={() => setActive(null)}
              className={cn("relative flex h-full flex-1 items-end justify-center gap-[2px] rounded-t-md px-[2px] outline-offset-2", i === shown && active !== null && "bg-ink/[0.04]")}
            >
              {[
                [x.totals.revenue, REVENUE],
                [x.totals.cost, COST],
              ].map(([v, color]) => (
                <span
                  key={color as string}
                  className="w-full max-w-5 rounded-t-[4px]"
                  style={{ height: Math.max(0, (v as number) / top) * 100 + "%", background: color as string, minHeight: (v as number) > 0 ? 2 : 0 }}
                />
              ))}
            </button>
          ))}
        </div>
      </div>
      <figcaption className="mt-1.5 flex justify-between pl-16 text-[10px] text-ink/50">
        <span>{months[0] && monthLabel(months[0].month, l)}</span>
        <button type="button" className="underline underline-offset-2 hover:text-ink" aria-expanded={table} onClick={() => setTable((t) => !t)}>
          {table ? tr("Hide table", "Ocultar tabela") : tr("Show as table", "Ver como tabela")}
        </button>
        <span>{months.at(-1) && monthLabel(months.at(-1)!.month, l)}</span>
      </figcaption>
      {table && (
        <table className="mt-3 w-full text-[12px] tabular-nums">
          <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink/45">
            <tr>
              <th className="py-1 font-semibold">{tr("Month", "Mês")}</th>
              <th className="py-1 text-right font-semibold">{tr("Revenue", "Receita")}</th>
              <th className="py-1 text-right font-semibold">{tr("Costs", "Custos")}</th>
              <th className="py-1 text-right font-semibold">{tr("Profit", "Lucro")}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((x) => (
              <tr key={x.month} className="border-t border-ink/10">
                <td className="py-1">{monthLabel(x.month, l, true)}</td>
                <td className="py-1 text-right">{formatCents(x.totals.revenue, l)}</td>
                <td className="py-1 text-right">{formatCents(x.totals.cost, l)}</td>
                <td className="py-1 text-right">{formatCents(x.totals.profit, l)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
