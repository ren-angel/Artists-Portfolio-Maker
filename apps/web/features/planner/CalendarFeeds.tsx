"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { CalendarPlus, Copy, Link2, RefreshCw, Trash2 } from "lucide-react";
import { goingStatuses, type CalendarFeed, type FeedScope } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";

/* iCal feeds: addresses to subscribe to in Google Calendar, Apple Calendar
   or Outlook. Each feed's address can be shown and copied again; "New
   address" replaces it when it leaked. */

type FeedList = { feeds: CalendarFeed[]; used: number; limit: number; publicAllowed: boolean; eventsPublic: boolean };

function Address({ l, url }: { l: Lang; url: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [copied, setCopied] = useState(false);
  const webcal = url.replace(/^https?:/, "webcal:");
  return (
    <div className="mt-2 w-full rounded-xl bg-paper/70 p-3">
      <div className="flex flex-wrap gap-2">
        <input readOnly value={url} aria-label={tr("Feed address", "Endereço do feed")} className={cn(input, "min-w-0 flex-1 font-mono text-[11.5px]")} onFocus={(e) => e.currentTarget.select()} />
        <button type="button" className={ghostPill} onClick={() => navigator.clipboard?.writeText(url).then(() => setCopied(true), () => setCopied(false))}>
          <Copy className="h-3.5 w-3.5" /> {copied ? tr("Copied", "Copiado") : tr("Copy", "Copiar")}
        </button>
      </div>
      <p className="mt-2 flex flex-wrap gap-3 text-[12px]">
        <a className="underline underline-offset-2" href={"https://calendar.google.com/calendar/r?cid=" + encodeURIComponent(webcal)} target="_blank" rel="noreferrer noopener">
          {tr("Add to Google Calendar", "Adicionar ao Google Agenda")}
        </a>
        <a className="underline underline-offset-2" href={webcal}>
          {tr("Open in Apple Calendar or Outlook", "Abrir no Calendário da Apple ou no Outlook")}
        </a>
      </p>
      <p className="mt-2 text-[11px] text-ink/50">
        {tr("Anyone with this address can read this calendar.", "Quem tiver este endereço consegue ler este calendário.")}
      </p>
    </div>
  );
}

export function CalendarFeeds({ l, site, onUpgrade }: { l: Lang; site: string; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [data, setData] = useState<FeedList | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [scope, setScope] = useState<FeedScope>("private");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const base = "/sites/" + site + "/planner/feeds";

  const load = useCallback(() => api<FeedList>(base).then(setData, (e: Error) => setError(e.message)), [base]);
  useEffect(() => void load(), [load]);

  const run = async (call: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await call();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const create = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const tag = String(f.get("tag") ?? "").trim();
    const onlyGoing = f.get("which") === "going";
    const form = e.currentTarget;
    void run(async () => {
      const made = await api<CalendarFeed>(base, "POST", {
        name: String(f.get("name") ?? "").trim(),
        scope,
        filter: { ...(onlyGoing && scope === "private" && { statuses: [...goingStatuses] }), ...(tag && { tag }) },
      });
      setShown(made.id);
      form.reset();
      setScope("private");
    });
  };
  const renew = (id: string) =>
    run(async () => {
      setShown((await api<CalendarFeed>(base + "/" + id + "/renew", "POST")).id);
    });
  const revoke = (id: string) =>
    run(async () => {
      await api(base + "/" + id, "DELETE");
    });
  const publishEvents = () => run(() => api("/sites/" + site + "/business/visibility", "PUT", { events: true }));

  if (!data) return <p className="text-[12.5px] text-ink/50">{error ? message(l, error) : tr("Loading…", "Carregando…")}</p>;
  const full = data.used >= data.limit;
  const hasPublic = data.feeds.some((f) => f.scope === "public");

  return (
    <section className={cn(card, "p-5")} aria-labelledby="feeds-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="feeds-title" className="flex items-center gap-2 font-display text-[15px] font-semibold">
            <CalendarPlus className="h-4 w-4 text-ink/40" /> {tr("Calendar subscriptions", "Assinaturas de calendário")}
          </h3>
          <p className="mt-1 max-w-xl text-[12px] text-ink/55">
            {tr(
              "Follow your events in Google Calendar, Apple Calendar or Outlook. Calendar apps refresh on their own schedule, usually within a few hours.",
              "Acompanhe seus eventos no Google Agenda, no Calendário da Apple ou no Outlook. Os apps de calendário atualizam no ritmo deles, em geral em algumas horas.",
            )}
          </p>
        </div>
        <span className="rounded-full bg-ink/[0.05] px-3 py-1 text-[11.5px] text-ink/60">
          {tr(`${data.used} of ${data.limit} feeds`, `${data.used} de ${data.limit} feeds`)}
        </span>
      </div>

      {data.feeds.length > 0 && (
        <ul className="mt-4 divide-y divide-ink/10 rounded-xl border border-ink/10">
          {data.feeds.map((f) => (
            <li key={f.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-[12.5px]">
              <Link2 className="h-3.5 w-3.5 text-ink/40" />
              <span className="font-medium">{f.name}</span>
              <span className={cn("rounded-full px-2 py-0.5 text-[10.5px]", f.scope === "public" ? "bg-butter/60" : "bg-ink/[0.06]")}>
                {f.scope === "public" ? tr("Public", "Público") : tr("Private", "Privado")}
              </span>
              {f.filter.tag && <span className="text-[11.5px] text-ink/50">#{f.filter.tag}</span>}
              <span className="text-[11px] text-ink/45">
                {f.lastUsedAt
                  ? tr("Last read ", "Lido pela última vez em ") + new Date(f.lastUsedAt).toLocaleString(l)
                  : tr("Not read by a calendar yet", "Nenhum calendário leu ainda")}
              </span>
              <span className="ml-auto flex gap-1">
                <button type="button" className={ghostPill} aria-expanded={shown === f.id} onClick={() => setShown((s) => (s === f.id ? null : f.id))}>
                  <Link2 className="h-3.5 w-3.5" /> {shown === f.id ? tr("Hide address", "Ocultar endereço") : tr("Show address", "Ver endereço")}
                </button>
                <button type="button" className={ghostPill} disabled={busy} onClick={() => void renew(f.id)} aria-label={tr("New address for ", "Novo endereço para ") + f.name}>
                  <RefreshCw className="h-3.5 w-3.5" /> {tr("New address", "Novo endereço")}
                </button>
                <button type="button" className={ghostPill} disabled={busy} onClick={() => void revoke(f.id)} aria-label={tr("Delete ", "Apagar ") + f.name}>
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </span>
              {shown === f.id &&
                (f.url ? (
                  <Address l={l} url={f.url} />
                ) : (
                  <p className="mt-2 w-full text-[12px] text-ink/60">
                    {tr(
                      "This address changed on the server. Use New address to get a working one and update your calendar.",
                      "Este endereço mudou no servidor. Use Novo endereço para gerar um que funcione e atualize seu calendário.",
                    )}
                  </p>
                ))}
            </li>
          ))}
        </ul>
      )}

      {hasPublic && !data.eventsPublic && (
        <p className="mt-3 rounded-xl bg-butter/40 px-4 py-3 text-[12px] text-ink/75">
          {tr(
            "Your public feed is empty while your events are private. Turning events public shows only the events you marked Public and are going to.",
            "Seu feed público fica vazio enquanto seus eventos estão privados. Tornar os eventos públicos mostra só os eventos marcados como Público em que você vai.",
          )}{" "}
          <button type="button" className="underline underline-offset-2" disabled={busy} onClick={() => void publishEvents()}>
            {tr("Make events public", "Tornar eventos públicos")}
          </button>
        </p>
      )}

      {full ? (
        <p className="mt-4 text-[12px] text-ink/55">
          {tr("You're using all your feeds. Delete one or see plans for more.", "Você está usando todos os seus feeds. Apague um ou veja os planos para ter mais.")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      ) : (
        <form onSubmit={create} className="mt-4 grid gap-3 sm:grid-cols-[1.4fr_1fr_1.2fr_1fr_auto] sm:items-end">
          <label>
            <span className={label}>{tr("Name", "Nome")}</span>
            <input name="name" required maxLength={80} defaultValue={tr("My events", "Meus eventos")} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Who sees it", "Quem vê")}</span>
            <select value={scope} onChange={(e) => setScope(e.target.value as FeedScope)} className={input}>
              <option value="private">{tr("Only me", "Só eu")}</option>
              <option value="public" disabled={!data.publicAllowed}>
                {tr("Public", "Público")}
                {!data.publicAllowed ? " (Artist)" : ""}
              </option>
            </select>
          </label>
          <label>
            <span className={label}>{tr("Events", "Eventos")}</span>
            {scope === "public" ? (
              <span className="block py-2 text-[11.5px] text-ink/55">{tr("Public events you're going to", "Eventos públicos em que você vai")}</span>
            ) : (
              <select name="which" defaultValue="all" className={input}>
                <option value="all">{tr("Everything in progress", "Tudo em andamento")}</option>
                <option value="going">{tr("Only where I'm going", "Só onde vou")}</option>
              </select>
            )}
          </label>
          <label>
            <span className={label}>{tr("Tag (optional)", "Tag (opcional)")}</span>
            <input name="tag" maxLength={40} className={input} />
          </label>
          <button type="submit" className={inkPill} disabled={busy}>
            {tr("Create feed", "Criar feed")}
          </button>
        </form>
      )}
      {!data.publicAllowed && !full && (
        <p className="mt-2 text-[11.5px] text-ink/50">
          {tr("A public feed for your followers comes with Artist and Studio.", "Um feed público para seus seguidores vem com o Artist e o Studio.")}
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-[12px] text-coral">{message(l, error)}</p>}
    </section>
  );
}
