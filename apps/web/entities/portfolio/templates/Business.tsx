import type { ReactNode } from "react";
import { CalendarDays, MapPin } from "lucide-react";
import {
  blockModule,
  isBusinessBlock,
  moneyMetrics,
  metricName,
  publicMetricNames,
  type Block,
  type PublicEvent,
  type PublicFigure,
  type PublicStock,
} from "@doodallery/shared";
import { Inline, Rich, type Ctx, type Route } from "./kit";
import { cn } from "../../../shared/lib/cn";
import type { Lang } from "../../../shared/lib/copy";

/* Public business sections: upcoming events, the fair history and numbers.
   The publication decides which sections exist and what they show; the
   data arrives live in ctx.business. Like the commission sections they use
   only the template's palette, type and accent, so they fit every design. */

const W = ({ children }: { children: ReactNode }) => <div className="mx-auto max-w-[1120px] px-5">{children}</div>;
const sy = (rem: number) => ({ paddingBlock: `calc(${rem}rem * var(--sy, 1))` });

const FALLBACK: Record<"upcomingEvents" | "pastEvents" | "businessNumbers", [string, string]> = {
  upcomingEvents: ["Where to find me", "Onde me encontrar"],
  pastEvents: ["Fairs and events", "Feiras e eventos"],
  businessNumbers: ["In numbers", "Em números"],
};

const day = (iso: string) => new Date(iso + "T00:00:00Z");
function dateRange(ctx: Ctx, e: PublicEvent) {
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(ctx.l, { timeZone: "UTC", ...o });
  const start = day(e.startsOn);
  if (!e.endsOn || e.endsOn === e.startsOn) return f({ day: "numeric", month: "long", year: "numeric" }).format(start);
  return f({ day: "numeric", month: "long", year: "numeric" }).formatRange(start, day(e.endsOn));
}

function Upcoming({ ctx, b, list }: { ctx: Ctx; b: Block; list: PublicEvent[] }) {
  const items = list.slice(0, b.items ?? 6);
  if (!items.length)
    return <p className="mt-6 text-[14px] text-pf-ink/60">{ctx.tr("No events scheduled right now.", "Nenhum evento marcado no momento.")}</p>;
  return (
    <ol className="mt-7 grid gap-3 csm:grid-cols-2">
      {items.map((e, i) => {
        const d = day(e.startsOn);
        return (
          <li key={i} className="flex gap-4 rounded-[1.1rem] border border-pf-ink/12 bg-pf-surface p-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-xl bg-pf-accent/15 text-center leading-none text-pf-ink">
              <span>
                <span className="block font-pf-display text-[22px]">{new Intl.DateTimeFormat(ctx.l, { day: "numeric", timeZone: "UTC" }).format(d)}</span>
                <span className="mt-0.5 block text-[10px] uppercase tracking-[0.12em] text-pf-ink/60">
                  {new Intl.DateTimeFormat(ctx.l, { month: "short", timeZone: "UTC" }).format(d).replace(".", "")}
                </span>
              </span>
            </span>
            <span className="min-w-0">
              <strong className="block font-pf-display text-[17px] leading-tight">{e.name}</strong>
              <span className="mt-1 flex items-center gap-1.5 text-[12.5px] text-pf-ink/65">
                <CalendarDays aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                {dateRange(ctx, e)}
                {e.startTime && " · " + e.startTime + (e.endTime ? "–" + e.endTime : "")}
              </span>
              {(e.city || e.address) && (
                <span className="mt-0.5 flex items-start gap-1.5 text-[12.5px] text-pf-ink/65">
                  <MapPin aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  {[e.address, e.city].filter(Boolean).join(" · ")}
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Past({ b, list }: { b: Block; list: PublicEvent[] }) {
  const items = list.slice(0, b.items ?? 12);
  const years = [...new Set(items.map((e) => e.startsOn.slice(0, 4)))];
  return (
    <dl className="mt-7 grid gap-x-8 gap-y-5 csm:grid-cols-[6rem_1fr]">
      {years.map((y) => (
        <div key={y} className="contents">
          <dt className="font-pf-display text-[22px] leading-none text-pf-accent">{y}</dt>
          <dd>
            <ul className="space-y-1.5">
              {items
                .filter((e) => e.startsOn.startsWith(y))
                .map((e, i) => (
                  <li key={i} className="text-[14px] leading-snug">
                    <strong className="font-semibold">{e.name}</strong>
                    {e.city && <span className="text-pf-ink/60"> · {e.city}</span>}
                  </li>
                ))}
            </ul>
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** "+1,200", "R$ 12,000", "2019". Values arrive already rounded. */
export function figureText(l: Lang, key: keyof typeof publicMetricNames, f: PublicFigure, currency: string) {
  if (key === "since") return String(f.value);
  const plus = f.approx && key !== "ticket" ? "+" : "";
  const value = moneyMetrics.has(key)
    ? new Intl.NumberFormat(l, { style: "currency", currency, maximumFractionDigits: 0 }).format(f.value / 100)
    : new Intl.NumberFormat(l).format(f.value);
  return plus + value;
}

function Numbers({ ctx, b }: { ctx: Ctx; b: Block }) {
  const business = ctx.business!;
  const shown = (b.metrics ?? []).flatMap((m) => {
    const f = business.figures?.[m.key];
    return f ? [{ ...m, f }] : [];
  });
  const style = b.numberStyle ?? "simple";
  return (
    <>
      <ul
        className={cn(
          "mt-7 grid gap-4",
          style === "large" ? "csm:grid-cols-1" : shown.length > 2 ? "grid-cols-2 csm:grid-cols-3" : "grid-cols-2",
          b.layout === "center" && "text-center",
        )}
      >
        {shown.map((m) => {
          const name = m.label || ctx.tr(...metricName(m.key, m.f));
          const value = figureText(ctx.l, m.key, m.f, business.currency);
          return (
            <li
              key={m.key}
              className={cn(
                style === "cards" && "rounded-[1.1rem] border border-pf-ink/12 bg-pf-surface p-5",
                style === "large" && "border-b border-pf-ink/12 pb-4",
              )}
            >
              {m.key === "since" && !m.label ? (
                <>
                  <span className="block text-[12px] uppercase tracking-[0.14em] text-pf-ink/55">{name}</span>
                  <strong className={cn("block font-pf-display leading-none text-pf-accent", style === "large" ? "mt-2 text-[64px]" : "mt-1 text-[38px]")}>{value}</strong>
                </>
              ) : (
                <>
                  <strong className={cn("block font-pf-display leading-none text-pf-accent", style === "large" ? "text-[64px]" : "text-[38px]")}>{value}</strong>
                  <span className="mt-1.5 block text-[12.5px] text-pf-ink/65">{name}</span>
                </>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-5 text-[11px] text-pf-ink/45">{ctx.tr("Figures reported by the artist.", "Números informados pelo artista.")}</p>
    </>
  );
}

/** Editor-only note when a section has nothing to show yet. */
function Pending({ ctx, b }: { ctx: Ctx; b: Block }) {
  const module = blockModule[b.type as keyof typeof blockModule];
  const off = ctx.business?.modules?.[module] === false;
  return (
    <p className="mt-6 rounded-[1rem] border border-dashed border-current/30 px-4 py-5 text-[12.5px] opacity-70">
      {off
        ? ctx.tr(
            "This part of your business is private. Turn it on in Business → Public visibility to show it here.",
            "Esta parte do seu negócio está privada. Ative em Negócio → Visibilidade pública para mostrar aqui.",
          )
        : b.type === "businessNumbers"
          ? ctx.tr("No numbers to show yet: numbers equal to zero stay hidden.", "Ainda não há números para mostrar: números iguais a zero ficam escondidos.")
          : ctx.tr("No public events yet. Mark events as public in Events.", "Ainda não há eventos públicos. Marque eventos como públicos em Eventos.")}
    </p>
  );
}

export function businessBlock(b: Block, ctx: Ctx): ReactNode {
  if (!isBusinessBlock(b.type)) return undefined;
  const data = ctx.business;
  let body: ReactNode = null;
  if (data) {
    if (b.type === "upcomingEvents" && data.upcoming) body = <Upcoming ctx={ctx} b={b} list={data.upcoming} />;
    // An empty history or a section whose numbers are all zero shows nothing.
    if (b.type === "pastEvents" && data.past?.length) body = <Past b={b} list={data.past} />;
    if (b.type === "businessNumbers" && (b.metrics ?? []).some((m) => data.figures?.[m.key])) body = <Numbers ctx={ctx} b={b} />;
  }
  if (!body) {
    // Public pages leave out a section with nothing to show; the editor explains why.
    // false, not null: the renderer chain must stop here.
    if (!ctx.editing) return false;
    body = <Pending ctx={ctx} b={b} />;
  }
  return (
    <W>
      <section style={sy(3.5)} className={cn(b.layout === "center" && "text-center", b.layout === "right" && "text-right")}>
        <h2 className="font-pf-display text-[28px] leading-[1.05] tracking-[-0.02em] csm:text-[36px]">
          <Inline text={b.heading || ctx.tr(...FALLBACK[b.type])} em="italic text-pf-accent" />
        </h2>
        {b.text && <Rich text={b.text} className="mt-3 max-w-[560px] text-[14px] leading-relaxed text-pf-ink/65" />}
        {body}
      </section>
    </W>
  );
}

/** "Available", "Last units", "Out of stock", with the count when the artist
    shows it exactly. */
export function StockLabel({ ctx, stock }: { ctx: Ctx; stock: PublicStock | undefined }) {
  if (!stock) return null;
  const n = stock.available;
  const text =
    stock.badge === "sold_out"
      ? ctx.tr("Out of stock", "Fora de estoque")
      : stock.badge === "low"
        ? n !== null
          ? ctx.tr(n === 1 ? "Last unit" : `Last ${n} units`, n === 1 ? "Última unidade" : `Últimas ${n} unidades`)
          : ctx.tr("Last units", "Últimas unidades")
        : n !== null
          ? ctx.tr(`${n} available`, n === 1 ? "1 disponível" : `${n} disponíveis`)
          : ctx.tr("Available", "Disponível");
  return (
    <span
      data-stock={stock.badge}
      className={cn(
        "creative-stock inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold",
        stock.badge === "sold_out" ? "bg-pf-ink/10 text-pf-ink/70" : stock.badge === "low" ? "bg-butter text-ink" : "bg-mint text-ink",
      )}
    >
      {text}
    </span>
  );
}

/** Whether a route renders anything that needs live business data. */
export function routeWantsBusiness(route: Route | undefined) {
  if (route?.kind !== "page" || route.chapter) return false;
  return route.page.creative?.kind === "product" || route.page.blocks.some((b) => isBusinessBlock(b.type) || b.type === "productCards");
}
