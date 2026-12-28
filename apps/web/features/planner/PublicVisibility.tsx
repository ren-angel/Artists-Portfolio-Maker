"use client";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CalendarDays, Hash, History, Package, PenLine } from "lucide-react";
import {
  metricName,
  publicMetrics,
  stockVisibilities,
  type BusinessModule,
  type BusinessPreview,
  type Draft,
  type InventoryItem,
  type PlannerEvent,
  type StockVisibility,
} from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, PageHeader } from "../../shared/ui/studio-kit";
import { figureText } from "../../entities/portfolio/templates/Business";

/* Business → Public visibility: one switch per module (the master key), the
   records each one may show, and whether the site has the section for it.
   Nothing here publishes the site: sections come from the last publication,
   the data is read live and appears within about 30 seconds. */

type Settings = { visibility: Record<BusinessModule, boolean> };
type EventList = { events: PlannerEvent[] };
type ItemList = { items: InventoryItem[] };

const SECTION: Record<BusinessModule, Draft["pages"][number]["blocks"][number]["type"] | null> = {
  events: "upcomingEvents",
  past_events: "pastEvents",
  metrics: "businessNumbers",
  stock: null,
};

function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn("relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50", on ? "bg-ink" : "bg-ink/20")}
    >
      <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-paper shadow transition-all", on ? "left-[22px]" : "left-0.5")} />
    </button>
  );
}

export function PublicVisibility({
  l,
  site,
  d,
  onEditor,
  onEvents,
  onInventory,
}: {
  l: Lang;
  site: string;
  d: Draft;
  onEditor: () => void;
  onEvents: () => void;
  onInventory: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [vis, setVis] = useState<Record<BusinessModule, boolean> | null>(null);
  const [preview, setPreview] = useState<BusinessPreview | null>(null);
  const [upcoming, setUpcoming] = useState<PlannerEvent[]>([]);
  const [past, setPast] = useState<PlannerEvent[]>([]);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = "/sites/" + site;

  const load = useCallback(async () => {
    try {
      const [s, p, u, a, i] = await Promise.all([
        api<Settings>(base + "/business"),
        api<BusinessPreview>(base + "/business/public-preview"),
        api<EventList>(base + "/planner/events?scope=upcoming&status=approved,paid,confirmed"),
        api<EventList>(base + "/planner/events?status=attended&sort=starts_on&dir=desc"),
        api<ItemList>(base + "/inventory/items"),
      ]);
      setVis(s.visibility);
      setPreview(p);
      setUpcoming(u.events.filter((e) => e.startsOn));
      setPast(a.events);
      setItems(i.items.filter((x) => x.pageId && !x.archived));
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base]);
  useEffect(() => void load(), [load]);

  const run = async (call: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await call();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      await load();
      setBusy(false);
    }
  };
  // Optimistic: the control flips at once; a failure reloads the real state.
  const toggleModule = (m: BusinessModule, value: boolean) => {
    setVis((v) => v && { ...v, [m]: value });
    return run(() => api(base + "/business/visibility", "PUT", { [m]: value }));
  };
  const toggleEvent = (e: PlannerEvent) => {
    const visibility: PlannerEvent["visibility"] = e.visibility === "public" ? "private" : "public";
    const flip = (list: PlannerEvent[]) => list.map((x) => (x.id === e.id ? { ...x, visibility } : x));
    setUpcoming(flip);
    setPast(flip);
    return run(() => api(base + "/planner/events/" + e.id, "PATCH", { version: e.version, visibility }));
  };
  const setStock = (i: InventoryItem, v: StockVisibility) => {
    setItems((list) => list.map((x) => (x.id === i.id ? { ...x, stockVisibility: v } : x)));
    return run(() => api(base + "/inventory/items/" + i.id, "PATCH", { version: i.version, stockVisibility: v }));
  };

  const sections = new Set(d.pages.flatMap((p) => p.blocks.filter((b) => b.visible).map((b) => b.type)));
  const pageTitle = (id: string | null) => d.pages.find((p) => p.id === id)?.title ?? "";
  const date = (iso: string | null) => (iso ? new Intl.DateTimeFormat(l, { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(iso + "T00:00:00Z")) : "");

  const header = (
    <PageHeader
      eyebrow={tr("Business", "Negócio")}
      title={tr("Public visibility", "Visibilidade pública")}
      subtitle={tr(
        "Choose what of your business visitors can see. Each switch is the master key for one part; inside it, only what you mark below appears. Changes show on your published site within about 30 seconds.",
        "Escolha o que do seu negócio os visitantes podem ver. Cada chave libera uma parte; dentro dela, só aparece o que você marcar abaixo. As mudanças aparecem no site publicado em até uns 30 segundos.",
      )}
    />
  );
  if (!vis)
    return (
      <div className="space-y-6">
        {header}
        <p className="text-[13px] text-ink/50">{error ? message(l, error) : tr("Loading…", "Carregando…")}</p>
      </div>
    );

  const moduleCard = ({ m, icon, title, text, children }: { m: BusinessModule; icon: ReactNode; title: string; text: string; children?: ReactNode }) => {
    const section = SECTION[m];
    return (
      <section key={m} className={cn(card, "p-5")} aria-labelledby={"vis-" + m}>
        <div className="flex items-start gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-coral/15 text-coral">{icon}</span>
          <div className="min-w-0 flex-1">
            <h2 id={"vis-" + m} className="font-display text-[16px] font-semibold">
              {title}
            </h2>
            <p className="mt-1 text-[12.5px] leading-relaxed text-ink/60">{text}</p>
          </div>
          <Switch on={vis[m]} disabled={busy} label={title} onChange={(v) => void toggleModule(m, v)} />
        </div>
        <p className={cn("mt-3 text-[11.5px] font-medium", vis[m] ? "text-ink" : "text-ink/45")}>
          {vis[m] ? tr("Public", "Público") : tr("Private: nothing from here appears on your site.", "Privado: nada daqui aparece no seu site.")}
        </p>
        {section && vis[m] && !sections.has(section) && (
          <p className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-butter/40 px-3 py-2 text-[12px] text-ink/70">
            {tr("Your site has no section for this yet. Add it in the editor and publish.", "Seu site ainda não tem uma seção para isso. Adicione no editor e publique.")}
            <button type="button" onClick={onEditor} className={cn(ghostPill, "py-1")}>
              <PenLine className="h-3.5 w-3.5" /> {tr("Open the editor", "Abrir o editor")}
            </button>
          </p>
        )}
        {children && <div className="mt-4 border-t border-ink/10 pt-4">{children}</div>}
      </section>
    );
  };

  const eventRows = (list: PlannerEvent[], empty: string) =>
    list.length ? (
      <ul className="space-y-1.5">
        {list.slice(0, 40).map((e) => (
          <li key={e.id}>
            <label className="flex items-center gap-2.5 text-[13px]">
              <input type="checkbox" checked={e.visibility === "public"} disabled={busy} onChange={() => void toggleEvent(e)} />
              <span className="min-w-0 flex-1 truncate">
                <strong className="font-medium">{e.name}</strong>
                <span className="text-ink/50"> · {[date(e.startsOn), e.city].filter(Boolean).join(" · ")}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-[12.5px] text-ink/50">
        {empty}{" "}
        <button type="button" onClick={onEvents} className="underline underline-offset-2">
          {tr("Open Events", "Abrir Eventos")}
        </button>
      </p>
    );

  const figures = preview?.figures ?? {};
  const shownFigures = publicMetrics.filter((k) => figures[k]);

  return (
    <div className="space-y-6">
      {header}
      <div className="max-w-[760px] space-y-4">
      {error && (
        <p role="alert" className="rounded-lg bg-coral/15 px-3 py-2 text-[12.5px]">
          {message(l, error)}
        </p>
      )}

      {moduleCard({
        m: "events",
        icon: <CalendarDays className="h-4 w-4" />,
        title: tr("Upcoming events", "Próximos eventos"),
        text: tr(
          "Fairs you are going to (approved, paid or confirmed), with name, dates, hours, city and address. Also opens your public calendar feed on paid plans.",
          "Feiras em que você vai estar (aprovado, pago ou confirmado), com nome, datas, horário, cidade e endereço. Também libera o feed público de calendário nos planos pagos.",
        ),
        children: (
          <>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/45">{tr("Public events", "Eventos públicos")}</p>
        {eventRows(upcoming, tr("No approved or confirmed events ahead.", "Nenhum evento aprovado ou confirmado pela frente."))}
          </>
        ),
      })}

      {moduleCard({
        m: "past_events",
        icon: <History className="h-4 w-4" />,
        title: tr("Fair history", "Feiras que participei"),
        text: tr("Fairs you attended, by year, with name and city. A résumé of where you have been.", "Feiras em que você participou, por ano, com nome e cidade. Um currículo de onde você já esteve."),
        children: (
          <>
        <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-ink/45">{tr("Public fairs", "Feiras públicas")}</p>
        {eventRows(past, tr("No attended fairs yet.", "Nenhuma feira participada ainda."))}
          </>
        ),
      })}

      {moduleCard({
        m: "metrics",
        icon: <Hash className="h-4 w-4" />,
        title: tr("Numbers", "Números"),
        text: tr(
          "Totals such as fairs, pieces sold and since when, rounded for the showcase and labeled as reported by you. Each Numbers section lists the ones it shows; money appears only on paid plans and only when you pick it.",
          "Totais como feiras, peças vendidas e desde quando, arredondados para a vitrine e marcados como informados por você. Cada seção Números escolhe os que mostra; dinheiro só aparece nos planos pagos e só se você escolher.",
        ),
        children: (
          <>
        {shownFigures.length ? (
          <ul className="flex flex-wrap gap-2">
            {shownFigures.map((k) => (
              <li key={k} className="rounded-full border border-ink/12 px-3 py-1 text-[12px]">
                <strong>{figureText(l, k, figures[k]!, preview!.currency)}</strong>{" "}
                <span className="text-ink/55">{tr(...metricName(k, figures[k]))}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-ink/50">
            {vis.metrics
              ? tr("No numbers yet: record fairs and sales first. Zeros stay hidden.", "Ainda sem números: registre feiras e vendas antes. Zeros ficam escondidos.")
              : tr("Turn this on to preview your numbers here.", "Ative para ver aqui uma prévia dos seus números.")}
          </p>
        )}
          </>
        ),
      })}

      {moduleCard({
        m: "stock",
        icon: <Package className="h-4 w-4" />,
        title: tr("Stock badges", "Selo de estoque"),
        text: tr(
          "“Available”, “Last units” or “Sold out” on product pages and in the shop catalog, for stock items linked to a product page.",
          "“Disponível”, “Últimas unidades” ou “Esgotado” nas páginas de produto e no catálogo da lojinha, para itens de estoque ligados a uma página de produto.",
        ),
        children: (
          <>
        {items.length ? (
          <ul className="space-y-2">
            {items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className="min-w-0 flex-1 truncate">
                  <strong className="font-medium">{i.name}</strong>
                  <span className="text-ink/50"> · {pageTitle(i.pageId)}</span>
                </span>
                <select
                  aria-label={tr("Badge for ", "Selo de ") + i.name}
                  className="rounded-lg border border-ink/15 bg-paper px-2 py-1 text-[12px]"
                  value={i.stockVisibility}
                  disabled={busy}
                  onChange={(e) => void setStock(i, e.target.value as StockVisibility)}
                >
                  {stockVisibilities.map((v) => (
                    <option key={v} value={v}>
                      {{ hidden: tr("Hidden", "Escondido"), badge: tr("Badge only", "Só o selo"), exact: tr("Badge and count", "Selo e quantidade") }[v]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-[12.5px] text-ink/50">
            {tr("No stock item is linked to a product page.", "Nenhum item de estoque está ligado a uma página de produto.")}{" "}
            <button type="button" onClick={onInventory} className="underline underline-offset-2">
              {tr("Open Stock", "Abrir Estoque")}
            </button>
          </p>
        )}
          </>
        ),
      })}

      <p className="text-[11.5px] leading-relaxed text-ink/45">
        {tr(
          "Never public: fees, payments, contacts, notes, costs and exact revenue. Turning a switch off hides that part within about 30 seconds.",
          "Nunca públicos: taxas, pagamentos, contatos, notas, custos e o faturamento exato. Desligar uma chave esconde aquela parte em até uns 30 segundos.",
        )}
      </p>
      </div>
    </div>
  );
}
