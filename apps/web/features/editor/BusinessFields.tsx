"use client";
import { ArrowDown, ArrowUp } from "lucide-react";
import {
  allowedMetrics,
  moneyMetrics,
  numberStyles,
  numberTiers,
  publicEventCounts,
  publicMetricNames,
  publicMetrics,
  type Block,
  type BlockMetric,
  type Features,
  type PublicMetric,
} from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";

/* Properties of the public business sections. The section only chooses what
   to show; whether anything appears depends on Business → Public visibility
   and on each event's or item's own setting. */

const label = "mb-1 block text-[9.5px] uppercase tracking-[0.14em] text-ink/40";
const input =
  "w-full rounded-lg border border-ink/15 bg-paper px-2.5 py-2 text-[12px] leading-snug focus:border-ink/50 focus:outline-none";

export function BusinessFields({
  l,
  block,
  features,
  patch,
  onExit,
}: {
  l: Lang;
  block: Block;
  features: Features;
  patch: (v: Partial<Block>, key?: string) => void;
  onExit: (tab: "visibility" | "events" | "billing") => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const tier = numberTiers[features.publicNumbers];
  const chosen = block.metrics ?? [];
  const shown = new Set(allowedMetrics(chosen, features.publicNumbers).map((m) => m.key));
  const full = tier.metrics !== null && chosen.length >= tier.metrics;
  const set = (metrics: BlockMetric[]) => patch({ metrics });
  const toggle = (key: PublicMetric) =>
    set(chosen.some((m) => m.key === key) ? chosen.filter((m) => m.key !== key) : [...chosen, { key }]);
  const move = (i: number, by: number) => {
    const next = [...chosen];
    const [m] = next.splice(i, 1);
    next.splice(i + by, 0, m);
    set(next);
  };
  const name = (key: PublicMetric) => tr(...publicMetricNames[key]);

  return (
    <div className="space-y-4">
      <div className="rounded-lg bg-butter/40 px-2.5 py-2 text-[10.5px] leading-relaxed text-ink/65">
        {block.type === "businessNumbers"
          ? tr(
              "Numbers come from what you recorded in Business and are rounded for the showcase (1 234 becomes +1 200). They are labeled as reported by you.",
              "Os números vêm do que você registrou em Negócio e são arredondados para a vitrine (1.234 vira +1.200). Eles aparecem como informados por você.",
            )
          : tr(
              "Only events you mark as public appear, with name, dates and city. Fees, payments, contacts and notes never do.",
              "Só aparecem os eventos que você marcar como públicos, com nome, datas e cidade. Taxas, pagamentos, contatos e notas nunca aparecem.",
            )}{" "}
        <button type="button" onClick={() => onExit("visibility")} className="font-medium underline underline-offset-2 hover:text-ink">
          {tr("Public visibility", "Visibilidade pública")}
        </button>
        {block.type !== "businessNumbers" && (
          <>
            {" · "}
            <button type="button" onClick={() => onExit("events")} className="font-medium underline underline-offset-2 hover:text-ink">
              {tr("Events", "Eventos")}
            </button>
          </>
        )}
      </div>

      {block.type !== "businessNumbers" && (
        <label className="block">
          <span className={label}>{tr("Events shown", "Eventos mostrados")}</span>
          <select
            className={input}
            value={block.items ?? (block.type === "pastEvents" ? 12 : 6)}
            onChange={(e) => patch({ items: Number(e.target.value) })}
          >
            {publicEventCounts.map((n) => (
              <option key={n} value={n}>
                {tr(`Up to ${n}`, `Até ${n}`)}
              </option>
            ))}
          </select>
        </label>
      )}

      {block.type === "businessNumbers" && (
        <>
          <fieldset>
            <legend className={label}>
              {tr("Numbers", "Números")}
              {tier.metrics !== null && ` · ${chosen.length}/${tier.metrics}`}
            </legend>
            <ul className="space-y-1">
              {publicMetrics.map((key) => {
                const on = chosen.some((m) => m.key === key);
                const locked = moneyMetrics.has(key) && !tier.money;
                return (
                  <li key={key}>
                    <label className={cn("flex items-center gap-2 text-[11.5px]", (locked || (!on && full)) && "text-ink/40")}>
                      <input type="checkbox" checked={on} disabled={locked || (!on && full)} onChange={() => toggle(key)} />
                      <span className="flex-1">{name(key)}</span>
                      {locked && <span className="rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[9px] uppercase tracking-[0.1em]">Artist</span>}
                      {moneyMetrics.has(key) && !locked && <span className="text-[9.5px] text-ink/40">R$</span>}
                    </label>
                  </li>
                );
              })}
            </ul>
            {chosen.some((m) => !shown.has(m.key)) && (
              <p className="mt-1.5 text-[10px] leading-relaxed text-ink/50">
                {tr("Some numbers are above your plan and stay off the published site.", "Alguns números estão acima do seu plano e ficam fora do site publicado.")}{" "}
                <button type="button" onClick={() => onExit("billing")} className="underline underline-offset-2">
                  {tr("See plans", "Ver planos")}
                </button>
              </p>
            )}
          </fieldset>

          {chosen.length > 1 && (
            <div>
              <span className={label}>{tr("Order", "Ordem")}</span>
              <ol className="space-y-1">
                {chosen.map((m, i) => (
                  <li key={m.key} className="flex items-center gap-1.5 text-[11.5px]">
                    <span className="flex-1 truncate">{name(m.key)}</span>
                    <button type="button" aria-label={tr("Move up", "Subir")} disabled={i === 0} onClick={() => move(i, -1)} className="grid h-6 w-6 place-items-center rounded text-ink/50 hover:text-ink disabled:opacity-30">
                      <ArrowUp className="h-3 w-3" />
                    </button>
                    <button type="button" aria-label={tr("Move down", "Descer")} disabled={i === chosen.length - 1} onClick={() => move(i, 1)} className="grid h-6 w-6 place-items-center rounded text-ink/50 hover:text-ink disabled:opacity-30">
                      <ArrowDown className="h-3 w-3" />
                    </button>
                  </li>
                ))}
              </ol>
            </div>
          )}

          <label className="block">
            <span className={label}>{tr("Style", "Estilo")}</span>
            <select
              className={input}
              disabled={!tier.styles}
              value={tier.styles ? (block.numberStyle ?? "simple") : "simple"}
              onChange={(e) => patch({ numberStyle: e.target.value as Block["numberStyle"] })}
            >
              {numberStyles.map((s) => (
                <option key={s} value={s}>
                  {{ simple: tr("Simple", "Simples"), cards: tr("Cards", "Cartões"), large: tr("Large numbers", "Números grandes") }[s]}
                </option>
              ))}
            </select>
            {!tier.styles && <span className="mt-1 block text-[9.5px] text-ink/40">{tr("More styles with Artist or Studio.", "Mais estilos com Artista ou Estúdio.")}</span>}
          </label>

          {tier.labels && chosen.length > 0 && (
            <fieldset>
              <legend className={label}>{tr("Custom labels", "Rótulos próprios")}</legend>
              <div className="space-y-1.5">
                {chosen.map((m, i) => (
                  <input
                    key={m.key}
                    className={input}
                    maxLength={40}
                    placeholder={name(m.key)}
                    aria-label={tr("Label for ", "Rótulo para ") + name(m.key)}
                    value={m.label ?? ""}
                    onChange={(e) => set(chosen.map((x, j) => (j === i ? { ...x, label: e.target.value || undefined } : x)))}
                  />
                ))}
              </div>
            </fieldset>
          )}
        </>
      )}
    </div>
  );
}
