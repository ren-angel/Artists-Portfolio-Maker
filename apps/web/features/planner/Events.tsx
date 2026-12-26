"use client";
import { useMemo, useState, type FormEvent } from "react";
import { BellRing, CalendarDays, Columns3, History, Plus, Search, Table2, Upload } from "lucide-react";
import { eventStatuses, type Art, type EventStatus } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { EmptyStudio, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";
import { statusName } from "./model";
import { useEvents } from "./use-events";
import { EventSheet } from "./EventSheet";
import { EventBoard } from "./EventBoard";
import { EventCalendar } from "./EventCalendar";
import { EventDetail } from "./EventDetail";
import { PastEvents } from "./PastEvents";
import { ReminderRules } from "./ReminderRules";
import { CalendarFeeds } from "./CalendarFeeds";
import { ImportDialog } from "../spreadsheets/ImportDialog";
import { ExportMenu } from "../spreadsheets/ExportMenu";

/* Business → Events: fairs, markets and open calls in a sheet, a Kanban by
   status, a calendar and the record of past fairs. Everything here is
   private to the artist. */

type View = "sheet" | "board" | "calendar" | "past" | "alerts";
const VIEWS: { id: View; icon: typeof Table2; name: [string, string] }[] = [
  { id: "sheet", icon: Table2, name: ["Sheet", "Planilha"] },
  { id: "board", icon: Columns3, name: ["Board", "Kanban"] },
  { id: "calendar", icon: CalendarDays, name: ["Calendar", "Calendário"] },
  { id: "past", icon: History, name: ["Past fairs", "Feiras passadas"] },
  { id: "alerts", icon: BellRing, name: ["Reminders and calendar", "Lembretes e agenda"] },
];

export function Events({ l, site, artworks, onUpgrade }: { l: Lang; site: string; artworks: Art[]; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [view, setView] = useState<View>("sheet");
  const [scope, setScope] = useState<"upcoming" | "all">("upcoming");
  const [query, setQuery] = useState({ q: "", status: "" as EventStatus | "", tag: "" });
  // A notice links here with ?event=<id>.
  const [open, setOpenState] = useState<string | null>(() => new URLSearchParams(location.search).get("event"));
  const setOpen = (id: string | null) => {
    setOpenState(id);
    if (!id && new URLSearchParams(location.search).has("event")) history.replaceState(null, "", "?tab=events");
  };
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  const store = useEvents(site, query);
  const { data, error } = store;
  const [knownTags, setKnownTags] = useState<string[]>([]);
  const tags = useMemo(() => {
    const seen = new Map(knownTags.map((t) => [t.toLowerCase(), t]));
    for (const e of data?.events ?? []) for (const t of e.tags) seen.set(t.toLowerCase(), t);
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [data, knownTags]);
  if (tags.length !== knownTags.length) setKnownTags(tags);

  const events = data?.events ?? [];
  const shown = scope === "upcoming" ? events.filter((e) => !e.past) : events;
  const selected = open ? events.find((e) => e.id === open) : undefined;
  const quota = data?.quota;
  const full = quota && quota.limit !== null && quota.active >= quota.limit;
  const filtered = Boolean(query.q || query.status || query.tag);

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    setCreating(true);
    try {
      const made = await store.create({
        name: value("name"),
        status: value("status") as EventStatus,
        startsOn: value("startsOn") || null,
        endsOn: value("endsOn") || null,
        city: value("city"),
      });
      setAdding(false);
      setOpen(made.id);
    } catch (err) {
      store.setError((err as Error).message);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={tr("Business", "Negócio")}
        title={tr("Events and open calls", "Eventos e editais")}
        subtitle={tr(
          "Track fairs, markets and open calls from interest to the day after. Only you see this; dates follow your time zone in Settings.",
          "Acompanhe feiras, eventos e editais do interesse até o dia seguinte. Só você vê isto; as datas seguem o fuso das Configurações.",
        )}
        actions={
          <>
            {quota && (
              <span className={cn("rounded-full px-3 py-1.5 text-[11.5px]", full ? "bg-butter/60" : "bg-ink/[0.05] text-ink/60")}>
                {quota.limit === null
                  ? tr(quota.active + " active", quota.active + " ativos")
                  : tr(`${quota.active} of ${quota.limit} active`, `${quota.active} de ${quota.limit} ativos`)}
              </span>
            )}
            <button type="button" className={ghostPill} onClick={() => setImporting(true)}>
              <Upload className="h-3.5 w-3.5" /> {tr("Import", "Importar")}
            </button>
            <ExportMenu l={l} site={site} datasets={["events"]} />
            <button type="button" className={inkPill} onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
              <Plus className="h-3.5 w-3.5" /> {tr("New event", "Novo evento")}
            </button>
          </>
        }
      />

      {importing && <ImportDialog l={l} site={site} target="events" onClose={() => setImporting(false)} onDone={() => void store.load()} onUpgrade={onUpgrade} />}
      {(error === "event_limit" || (adding && full)) && (
        <p role="alert" className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/75">
          {message(l, "event_limit")}{" "}
          {tr(
            "Past, canceled, skipped, rejected and attended events don't count. Higher limits are available on Artist and Studio.",
            "Eventos passados, cancelados, sem inscrição, não selecionados e com participação não contam. Limites maiores estão disponíveis no Artist e no Studio.",
          )}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && error !== "event_limit" && (
        <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">
          {message(l, error)}
        </p>
      )}

      {adding && (
        <form onSubmit={(e) => void create(e)} className="grid gap-3 rounded-[1.2rem] border border-ink/10 bg-ivory p-4 sm:grid-cols-[2fr_1fr_1fr_1fr_1.2fr_auto] sm:items-end">
          <label>
            <span className={label}>{tr("Name", "Nome")}</span>
            <input name="name" required maxLength={160} autoFocus className={input} placeholder={tr("Comic fair, zine market…", "Feira de quadrinhos, feira de zines…")} />
          </label>
          <label>
            <span className={label}>{tr("Starts", "Início")}</span>
            <input name="startsOn" type="date" className={input} />
          </label>
          <label>
            <span className={label}>{tr("Ends", "Fim")}</span>
            <input name="endsOn" type="date" className={input} />
          </label>
          <label>
            <span className={label}>{tr("City", "Cidade")}</span>
            <input name="city" maxLength={120} className={input} />
          </label>
          <label>
            <span className={label}>Status</span>
            <select name="status" defaultValue="interest" className={input}>
              {eventStatuses.map((s) => (
                <option key={s} value={s}>
                  {statusName(l, s)}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={inkPill} disabled={creating}>
            {tr("Add", "Adicionar")}
          </button>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={tr("View", "Visualização")} className="inline-flex flex-wrap rounded-full border border-ink/15 bg-ivory p-0.5">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              type="button"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn("inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px]", view === v.id ? "bg-ink text-paper" : "text-ink/60 hover:text-ink")}
            >
              <v.icon className="h-3.5 w-3.5" /> {tr(...v.name)}
            </button>
          ))}
        </div>
        {(view === "sheet" || view === "board") && (
          <select aria-label={tr("Which events", "Quais eventos")} value={scope} onChange={(e) => setScope(e.target.value as typeof scope)} className="rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px]">
            <option value="upcoming">{tr("Upcoming and undated", "Próximos e sem data")}</option>
            <option value="all">{tr("All, including past", "Todos, incluindo passados")}</option>
          </select>
        )}
        {view !== "alerts" && <div className="ml-auto flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 rounded-full border border-ink/15 bg-ivory px-3 py-1.5">
            <Search className="h-3.5 w-3.5 text-ink/40" />
            <input
              type="search"
              value={query.q}
              onChange={(e) => setQuery((q) => ({ ...q, q: e.target.value }))}
              placeholder={tr("Name, organizer or city", "Nome, organização ou cidade")}
              aria-label={tr("Search events", "Buscar eventos")}
              className="w-48 bg-transparent text-[12px] focus:outline-none"
            />
          </label>
          <select aria-label={tr("Filter by status", "Filtrar por status")} value={query.status} onChange={(e) => setQuery((q) => ({ ...q, status: e.target.value as EventStatus | "" }))} className="rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px]">
            <option value="">{tr("Any status", "Qualquer status")}</option>
            {eventStatuses.map((s) => (
              <option key={s} value={s}>
                {statusName(l, s)}
                {data?.counts[s] ? " · " + data.counts[s] : ""}
              </option>
            ))}
          </select>
          {tags.length > 0 && (
            <select aria-label={tr("Filter by tag", "Filtrar por tag")} value={query.tag} onChange={(e) => setQuery((q) => ({ ...q, tag: e.target.value }))} className="rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px]">
              <option value="">{tr("Any tag", "Qualquer tag")}</option>
              {tags.map((t) => (
                <option key={t} value={t}>
                  #{t}
                </option>
              ))}
            </select>
          )}
          {filtered && (
            <button type="button" className={ghostPill} onClick={() => setQuery({ q: "", status: "", tag: "" })}>
              {tr("Clear", "Limpar")}
            </button>
          )}
        </div>}
      </div>

      {view === "alerts" ? (
        <div className="grid gap-5 xl:grid-cols-2">
          <ReminderRules l={l} site={site} onUpgrade={onUpgrade} />
          <CalendarFeeds l={l} site={site} onUpgrade={onUpgrade} />
        </div>
      ) : !data ? (
        <p role="status" className="text-[12.5px] text-ink/50">
          {tr("Loading…", "Carregando…")}
        </p>
      ) : !events.length && !filtered ? (
        <EmptyStudio
          tone="butter"
          title={tr("No events yet", "Nenhum evento ainda")}
          body={tr("Add a fair or open call you're interested in. You can fill in dates, fees and rules later.", "Adicione uma feira ou edital que te interessa. Datas, taxas e regras podem vir depois.")}
        >
          <button type="button" className={inkPill} onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> {tr("New event", "Novo evento")}
          </button>
        </EmptyStudio>
      ) : view === "sheet" ? (
        shown.length ? (
          <EventSheet l={l} events={shown} store={store} onOpen={setOpen} />
        ) : (
          <EmptyStudio compact title={tr("Nothing here", "Nada por aqui")} body={tr("No events match. Try All or clear the filters.", "Nenhum evento corresponde. Tente Todos ou limpe os filtros.")} />
        )
      ) : view === "board" ? (
        <EventBoard l={l} events={shown} store={store} onOpen={setOpen} />
      ) : view === "calendar" ? (
        <EventCalendar l={l} events={events} today={data.today} onOpen={setOpen} />
      ) : (
        <PastEvents l={l} site={site} events={events} artworks={artworks} onOpen={setOpen} />
      )}

      {selected && <EventDetail key={selected.id} l={l} site={site} event={selected} artworks={artworks} store={store} onClose={() => setOpen(null)} />}
    </div>
  );
}
