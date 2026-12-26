"use client";
import { useEffect, useState } from "react";
import { BellRing, Plus, Trash2 } from "lucide-react";
import { REMINDER_MAX_OFFSET, reminderKinds, type ReminderKind, type ReminderRule } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill } from "../../shared/ui/studio-kit";

/* Reminder rules: when the studio (and, on paid plans, email) reminds the
   artist about deadlines, payments, the event itself and logging sales.
   Without saved rules the server's defaults apply. */

type Settings = { rules: ReminderRule[]; custom: boolean; limit: number; email: boolean };

export const KIND_NAMES: Record<ReminderKind, { name: [string, string]; unit: [string, string] }> = {
  application_closing: { name: ["Applications close", "Inscrições fecham"], unit: ["days before", "dias antes"] },
  payment_due: { name: ["Payment due", "Pagamento vence"], unit: ["days before", "dias antes"] },
  event_soon: { name: ["Event starts", "Evento começa"], unit: ["days before", "dias antes"] },
  log_sales: { name: ["Log sales", "Registrar vendas"], unit: ["days after it ends", "dias depois do fim"] },
};

const field = "rounded-full border border-ink/15 bg-paper px-3 py-1.5 text-[12px] focus:border-ink/40 focus:outline-none";

export function ReminderRules({ l, site, onUpgrade }: { l: Lang; site: string; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [saved, setSaved] = useState<Settings | null>(null);
  const [rules, setRules] = useState<ReminderRule[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  const apply = (s: Settings) => {
    setSaved(s);
    setRules(s.rules);
  };
  useEffect(() => {
    api<Settings>("/sites/" + site + "/planner/reminders").then(apply, (e: Error) => setError(e.message));
  }, [site]);

  const run = async (call: () => Promise<Settings>) => {
    setBusy(true);
    setError(null);
    setDone(false);
    try {
      apply(await call());
      setDone(true);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const save = () =>
    run(() =>
      api<Settings>("/sites/" + site + "/planner/reminders", "PUT", {
        // Email rules saved on a paid plan go back to the app after a downgrade.
        rules: rules.map((r) => (saved?.email ? r : { ...r, channel: "app" })),
      }),
    );
  const reset = () => run(() => api<Settings>("/sites/" + site + "/planner/reminders", "DELETE"));
  const change = (i: number, patch: Partial<ReminderRule>) => {
    setDone(false);
    setRules((list) => list.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  };

  if (!saved) return <p className="text-[12.5px] text-ink/50">{error ? message(l, error) : tr("Loading…", "Carregando…")}</p>;
  const dirty = JSON.stringify(rules) !== JSON.stringify(saved.rules);
  const full = rules.length >= saved.limit;
  const duplicate = new Set(rules.map((r) => r.kind + ":" + r.offsetDays)).size !== rules.length;

  return (
    <section className={cn(card, "p-5")} aria-labelledby="reminders-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="reminders-title" className="flex items-center gap-2 font-display text-[15px] font-semibold">
            <BellRing className="h-4 w-4 text-ink/40" /> {tr("Reminders", "Lembretes")}
          </h3>
          <p className="mt-1 max-w-xl text-[12px] text-ink/55">
            {tr(
              "Reminders arrive at 9:00 in your time zone, on the Overview",
              "Os lembretes chegam às 9h no seu fuso, na Visão geral",
            )}
            {saved.email ? tr(" and by email when you choose.", " e por e-mail quando você escolher.") : "."}{" "}
            {!saved.custom && tr("These are the defaults.", "Estes são os padrões.")}
          </p>
        </div>
        <span className="rounded-full bg-ink/[0.05] px-3 py-1 text-[11.5px] text-ink/60">
          {tr(`${rules.length} of ${saved.limit} rules`, `${rules.length} de ${saved.limit} regras`)}
        </span>
      </div>

      <ul className="mt-4 space-y-2">
        {rules.map((r, i) => (
          <li key={i} className={cn("flex flex-wrap items-center gap-2 rounded-xl border border-ink/10 bg-paper/60 px-3 py-2", !r.enabled && "opacity-60")}>
            <input
              type="checkbox"
              checked={r.enabled}
              onChange={(e) => change(i, { enabled: e.target.checked })}
              aria-label={tr("Rule on", "Regra ativa")}
              className="h-4 w-4 accent-ink"
            />
            <select aria-label={tr("Reminder", "Lembrete")} value={r.kind} onChange={(e) => change(i, { kind: e.target.value as ReminderKind })} className={field}>
              {reminderKinds.map((k) => (
                <option key={k} value={k}>
                  {tr(...KIND_NAMES[k].name)}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={0}
              max={REMINDER_MAX_OFFSET}
              value={r.offsetDays}
              onChange={(e) => change(i, { offsetDays: Math.max(0, Math.min(REMINDER_MAX_OFFSET, Math.trunc(Number(e.target.value) || 0))) })}
              aria-label={tr("Days", "Dias")}
              className={cn(field, "w-20 tabular-nums")}
            />
            <span className="text-[12px] text-ink/60">{tr(...KIND_NAMES[r.kind].unit)}</span>
            <select
              aria-label={tr("Delivery", "Entrega")}
              value={saved.email ? r.channel : "app"}
              disabled={!saved.email}
              onChange={(e) => change(i, { channel: e.target.value as ReminderRule["channel"] })}
              className={cn(field, "ml-auto")}
            >
              <option value="app">{tr("In the studio", "No estúdio")}</option>
              <option value="email">{tr("Studio and email", "Estúdio e e-mail")}</option>
            </select>
            <button type="button" className="rounded-full p-1.5 text-ink/40 hover:bg-ink/5 hover:text-ink" aria-label={tr("Remove rule", "Remover regra")} onClick={() => setRules((list) => list.filter((_, j) => j !== i))}>
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          </li>
        ))}
        {!rules.length && <li className="text-[12px] text-ink/50">{tr("No reminders. Add a rule to get one.", "Nenhum lembrete. Adicione uma regra para receber.")}</li>}
      </ul>

      {!saved.email && (
        <p className="mt-3 text-[11.5px] text-ink/55">
          {tr("Email reminders and more rules come with Artist and Studio.", "Lembretes por e-mail e mais regras vêm com o Artist e o Studio.")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {duplicate && <p role="alert" className="mt-3 text-[12px] text-coral">{tr("Two rules have the same reminder and days.", "Duas regras têm o mesmo lembrete e os mesmos dias.")}</p>}
      {error && <p role="alert" className="mt-3 text-[12px] text-coral">{message(l, error)}</p>}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          className={ghostPill}
          disabled={full}
          onClick={() => setRules((list) => [...list, { kind: "event_soon", offsetDays: 7, channel: saved.email ? "email" : "app", enabled: true }])}
        >
          <Plus className="h-3.5 w-3.5" /> {tr("Add rule", "Adicionar regra")}
        </button>
        {saved.custom && (
          <button type="button" className={ghostPill} disabled={busy} onClick={() => void reset()}>
            {tr("Restore defaults", "Voltar aos padrões")}
          </button>
        )}
        <span role="status" className="ml-auto text-[11.5px] text-ink/50">
          {done && !dirty ? tr("Saved", "Salvo") : ""}
        </span>
        <button type="button" className={inkPill} disabled={busy || !dirty || duplicate || rules.length > saved.limit} onClick={() => void save()}>
          {tr("Save reminders", "Salvar lembretes")}
        </button>
      </div>
    </section>
  );
}
