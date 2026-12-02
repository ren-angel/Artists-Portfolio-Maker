"use client";
import { useEffect, useState } from "react";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill } from "../../shared/ui/studio-kit";

/* Email preferences for one reader on one portfolio. The token in the
   fragment identifies a single membership; the reader's other lists on the
   same portfolio are shown so each can be ended separately. Confirmation
   needs a click, so link scanners in mail clients cannot confirm. */

type Membership = { id: string; list: "series" | "club"; series: string | null; status: "pending" | "confirmed" | "unsubscribed"; current: boolean };
type View = { artist: string; url: string | null; en: boolean; memberships: Membership[] };

export function Subscriptions({ l: initial, name }: { l: Lang; name: string }) {
  const [token, setToken] = useState("");
  const [view, setView] = useState<View | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const l: Lang = view ? (view.en ? "en" : "pt-BR") : initial;
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  useEffect(() => {
    const t = location.hash.slice(1);
    setToken(t);
    if (!/^[A-Za-z0-9_-]{43}$/.test(t)) {
      setError("not_found");
      return;
    }
    api<View>("/audience/lookup", "POST", { token: t })
      .then(setView)
      .catch((e: Error) => setError(e.message));
  }, []);
  const run = async (path: string, body: object) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      setView(await api<View>(path, "POST", { token, ...body }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const what = (m: Membership) =>
    m.list === "club" ? "Mail Club" : tr("New chapters of ", "Novos capítulos de ") + (m.series ?? tr("a series", "uma série"));
  const state = (m: Membership) =>
    m.status === "confirmed" ? tr("Subscribed", "Inscrito") : m.status === "pending" ? tr("Waiting for confirmation", "Aguardando confirmação") : tr("Not subscribed", "Não inscrito");
  return (
    <main className="ui min-h-screen bg-paper px-5 py-14 text-ink">
      <div className="mx-auto max-w-[560px] space-y-6">
        <p className="text-[11px] uppercase tracking-[0.2em] text-ink/45">{name}</p>
        <h1 className="font-display text-[30px] font-semibold leading-tight">
          {view ? tr("Email preferences for ", "Preferências de e-mail de ") + view.artist : tr("Email preferences", "Preferências de e-mail")}
        </h1>
        {error && (
          <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[13px]">
            {error === "not_found" ? tr("This link is invalid or expired.", "Este link é inválido ou expirou.") : message(l, error)}
          </p>
        )}
        {view && (
          <ul className="space-y-3">
            {view.memberships.map((m) => (
              <li key={m.id} className={cn(card, "flex flex-wrap items-center gap-3 p-4")} data-testid="membership">
                <span className="min-w-0 flex-1">
                  <strong className="block text-[14px]">{what(m)}</strong>
                  <span className="text-[12px] text-ink/55">{state(m)}</span>
                </span>
                {m.current && m.status === "pending" && (
                  <button type="button" className={inkPill} disabled={busy} onClick={() => void run("/audience/confirm", {})}>
                    {tr("Confirm", "Confirmar")}
                  </button>
                )}
                {m.status !== "unsubscribed" && (
                  <button type="button" className={ghostPill} disabled={busy} onClick={() => void run("/audience/unsubscribe", { id: m.id })}>
                    {m.list === "club" ? tr("Leave the Mail Club", "Sair do Mail Club") : tr("Stop following", "Deixar de seguir")}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {view?.url && (
          <a href={view.url} className="text-[13px] underline underline-offset-4">
            {tr("Visit the portfolio", "Visitar o portfólio")}
          </a>
        )}
      </div>
    </main>
  );
}
