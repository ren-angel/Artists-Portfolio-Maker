"use client";
import { useCallback, useEffect, useState } from "react";
import { Zap } from "lucide-react";
import type { LedgerEntry, LedgerTotals } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { formatCents, formatDay, kindName, openStudio, signed } from "./model";

/* The money side of one event, shown inside its planner dialog: what was
   sold and spent there, and the booth price and application fee as expenses
   the artist records with one click (never automatically, so nothing is
   counted twice). Planner fields stay the plan; ledger entries are the fact. */

type Result = {
  totals: LedgerTotals;
  entries: LedgerEntry[];
  costs: Record<"booth" | "application", { amount: number | null; recorded: boolean }>;
};

export function EventResult({ l, site, event, version }: { l: Lang; site: string; event: string; version: number }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [data, setData] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const base = "/sites/" + site + "/ledger/events/" + event;
  const load = useCallback(() => api<Result>(base).then(setData, (e: Error) => setError(e.message)), [base]);
  // Saving the event (a new booth price, say) refreshes what can be recorded.
  useEffect(() => void load(), [load, version]);

  const record = async (cost: "booth" | "application") => {
    setError(null);
    await api(base + "/costs", "POST", { cost }).catch((e: Error) => setError(e.message));
    await load();
  };
  if (!data) return error ? <p className="text-[12px] text-coral">{message(l, error)}</p> : null;
  const t = data.totals;
  const costs = (["booth", "application"] as const).filter((c) => data.costs[c].amount);

  return (
    <section aria-label={tr("Result", "Resultado")}>
      <p className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-ink/45">{tr("Result", "Resultado")}</p>
      <dl className="grid grid-cols-3 gap-2 text-[12px]">
        {[
          [tr("Revenue", "Receita"), t.revenue],
          [tr("Costs", "Custos"), t.cost],
          [tr("Profit", "Lucro"), t.profit],
        ].map(([k, v]) => (
          <div key={k as string} className="rounded-xl bg-ink/[0.04] px-3 py-2">
            <dt className="text-ink/55">{k}</dt>
            <dd className="font-display text-[15px] font-semibold tabular-nums">{formatCents(v as number, l)}</dd>
          </div>
        ))}
      </dl>
      {t.saleCount > 0 && (
        <p className="mt-1.5 text-[11.5px] text-ink/55">
          {t.saleCount === 1 ? tr("1 sale", "1 venda") : tr(`${t.saleCount} sales`, `${t.saleCount} vendas`)}
          {t.pieces > 0 && tr(` · ${t.pieces} pieces`, ` · ${t.pieces} peças`)}
          {t.ticket !== null && " · " + tr("average ", "ticket médio ") + formatCents(t.ticket, l)}
        </p>
      )}
      {costs.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {costs.map((c) => (
            <li key={c} className="flex flex-wrap items-center gap-2 text-[12px]">
              <span className="text-ink/65">
                {c === "booth" ? tr("Booth", "Estande") : tr("Application fee", "Taxa de inscrição")} {formatCents(data.costs[c].amount, l)}
              </span>
              {data.costs[c].recorded ? (
                <span className="rounded-full bg-mint/50 px-2 py-0.5 text-[11px]">{tr("Recorded as expense", "Lançado como despesa")}</span>
              ) : (
                <button type="button" onClick={() => void record(c)} className="rounded-full border border-ink/15 px-2.5 py-1 text-[11.5px] hover:border-ink/40">
                  {c === "booth" ? tr("Record booth as expense", "Lançar estande como despesa") : tr("Record fee as expense", "Lançar taxa como despesa")}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {error && <p role="alert" className="mt-1.5 text-[12px] text-coral">{message(l, error)}</p>}
      {data.entries.length > 0 && (
        <ul className="mt-2 max-h-40 divide-y divide-ink/10 overflow-y-auto text-[12px]">
          {data.entries.map((x) => (
            <li key={x.id} className="flex gap-2 py-1.5">
              <span className="w-20 shrink-0 tabular-nums text-ink/55">{formatDay(x.occurredOn, l, "short")}</span>
              <span className="w-16 shrink-0 text-ink/55">{kindName(l, x.kind)}</span>
              <span className="min-w-0 flex-1 truncate">{x.description || x.category}</span>
              <span className="tabular-nums">{formatCents(signed(x), l)}</span>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => openStudio("/studio?tab=quick&event=" + event)}
        className="mt-2 inline-flex items-center gap-1.5 rounded-full px-1 py-1 text-[12px] text-ink/70 underline-offset-2 hover:text-ink hover:underline"
      >
        <Zap className="h-3.5 w-3.5" /> {tr("Record sales for this event", "Lançar vendas deste evento")}
      </button>
    </section>
  );
}
