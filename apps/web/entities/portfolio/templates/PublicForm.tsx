"use client";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { message, type Lang } from "../../../shared/lib/copy";
import { cn } from "../../../shared/lib/cn";

/* Client side of public portfolio forms. The form also works without
   JavaScript: it posts normally and the handler redirects back with the
   outcome in the URL fragment, which this component then shows. */

type State = { kind: "idle" | "sending" | "sent" | "error"; message?: string };

const field =
  "mt-1 w-full rounded-[0.8rem] border border-pf-ink/20 bg-pf-bg px-3 py-2 text-[14px] text-pf-ink outline-none focus:border-pf-accent disabled:opacity-60";
const label = "block text-[12px] font-semibold text-pf-ink/70";

const errorText = (l: Lang, code: string) => message(l, code);

/** Posts a form as JSON and reports the outcome inline. */
function usePublicForm(action: string, l: Lang, id: string, toBody: (f: FormData) => unknown) {
  const [state, setState] = useState<State>({ kind: "idle" });
  useEffect(() => {
    // Outcome of a no-JavaScript submission, or a deep link to this form.
    const h = location.hash;
    if (h === "#form-sent-" + id) setState({ kind: "sent" });
    else if (h.startsWith("#form-error-")) setState({ kind: "error", message: errorText(l, h.slice(12)) });
  }, [id, l]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState({ kind: "sending" });
    try {
      const r = await fetch(action, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(toBody(new FormData(e.currentTarget))),
      });
      const data = await r.json().catch(() => ({}));
      setState(r.ok ? { kind: "sent", message: data.intake } : { kind: "error", message: errorText(l, data.error ?? "request_failed") });
    } catch {
      setState({ kind: "error", message: errorText(l, "request_failed") });
    }
  }
  return { state, submit };
}

const Honeypot = () => (
  <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
    <label>
      Website <input name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
    </label>
  </div>
);

function Status({ state, sent }: { state: State; sent: ReactNode }) {
  if (state.kind === "sent")
    return (
      <p role="status" className="rounded-[0.8rem] bg-pf-accent/10 px-4 py-3 text-[13.5px] text-pf-ink">
        {sent}
      </p>
    );
  if (state.kind === "error")
    return (
      <p role="alert" className="rounded-[0.8rem] border border-pf-accent/40 px-4 py-3 text-[13px] text-pf-ink">
        {state.message}
      </p>
    );
  return null;
}

export function RequestForm({
  action,
  lang: l,
  types,
  mode,
}: {
  action: string;
  lang: Lang;
  types: { id: string; name: string }[];
  mode: "open" | "waitlist" | "closed";
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [type, setType] = useState(types[0]?.id ?? "");
  const disabled = mode === "closed";
  const { state, submit } = usePublicForm(action, l, "request", (f) => ({
    typeId: f.get("typeId"),
    name: f.get("name"),
    email: f.get("email"),
    description: f.get("description"),
    deadline: f.get("deadline") || null,
    budgetMin: f.get("budgetMin") === "" ? null : Number(f.get("budgetMin")),
    budgetMax: f.get("budgetMax") === "" ? null : Number(f.get("budgetMax")),
    references: String(f.get("references") ?? "").split(/\s+/).filter(Boolean),
    website: f.get("website") ?? "",
  }));
  // "Request" buttons on each card link to #request-<type id>.
  useEffect(() => {
    const pick = () => {
      const m = /^#request-(.+)$/.exec(location.hash);
      if (m && types.some((x) => x.id === m[1])) {
        setType(m[1]);
        document.getElementById("request")?.scrollIntoView({ block: "start" });
        (document.getElementById("request-name") as HTMLInputElement | null)?.focus({ preventScroll: true });
      }
    };
    pick();
    window.addEventListener("hashchange", pick);
    return () => window.removeEventListener("hashchange", pick);
  }, [types]);
  const sending = state.kind === "sending";
  return (
    <form
      id="request"
      method="post"
      action={action}
      onSubmit={submit}
      className="relative mt-10 scroll-mt-20 rounded-[1.5rem] border border-pf-ink/12 bg-pf-surface p-5 csm:p-7"
    >
      <h3 className="font-pf-display text-[22px] leading-tight">
        {mode === "waitlist" ? tr("Join the waitlist", "Entrar na lista de espera") : tr("Request a commission", "Solicitar encomenda")}
      </h3>
      <p className="mt-1 text-[13px] text-pf-ink/60">
        {disabled
          ? tr("Commissions are closed right now. You can still reach me through the contacts on this page.", "As encomendas estão fechadas no momento. Você ainda pode falar comigo pelos contatos desta página.")
          : mode === "waitlist"
            ? tr("Slots are full. Leave your idea and I'll contact you when one opens.", "As vagas estão preenchidas. Deixe sua ideia e eu entro em contato quando abrir uma vaga.")
            : tr("No account needed. You'll get a confirmation by email.", "Não precisa de conta. Você recebe uma confirmação por e-mail.")}
      </p>
      {state.kind === "sent" ? (
        <div className="mt-5">
          <Status
            state={state}
            sent={
              state.message === "waitlist" || mode === "waitlist"
                ? tr("You're on the waitlist. Check your email for the confirmation.", "Você entrou na lista de espera. Confira a confirmação no seu e-mail.")
                : tr("Request sent! Check your email for the confirmation.", "Pedido enviado! Confira a confirmação no seu e-mail.")
            }
          />
        </div>
      ) : (
        <fieldset disabled={disabled || sending} className="mt-5 grid gap-4 csm:grid-cols-2">
          <Honeypot />
          <label className={cn(label, "csm:col-span-2")}>
            {tr("Commission type", "Tipo de encomenda")}
            <select name="typeId" required value={type} onChange={(e) => setType(e.target.value)} className={field}>
              {types.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label className={label}>
            {tr("Name", "Nome")}
            <input id="request-name" name="name" required maxLength={80} autoComplete="name" className={field} />
          </label>
          <label className={label}>
            Email
            <input name="email" type="email" required maxLength={254} autoComplete="email" className={field} />
          </label>
          <label className={cn(label, "csm:col-span-2")}>
            {tr("Describe your idea", "Descreva sua ideia")}
            <textarea name="description" required minLength={10} maxLength={4000} rows={5} className={field} />
          </label>
          <label className={label}>
            {tr("Deadline (optional)", "Prazo (opcional)")}
            <input name="deadline" type="date" className={field} />
          </label>
          <div className={label}>
            {tr("Budget range (optional)", "Faixa de orçamento (opcional)")}
            <div className="flex gap-2">
              <input name="budgetMin" type="number" min={0} step="0.01" inputMode="decimal" aria-label={tr("Minimum", "Mínimo")} placeholder={tr("from", "de")} className={field} />
              <input name="budgetMax" type="number" min={0} step="0.01" inputMode="decimal" aria-label={tr("Maximum", "Máximo")} placeholder={tr("to", "até")} className={field} />
            </div>
          </div>
          <label className={cn(label, "csm:col-span-2")}>
            {tr("Reference links (optional, up to 5)", "Links de referência (opcional, até 5)")}
            <textarea name="references" rows={2} maxLength={2600} placeholder="https://" className={field} />
          </label>
          <div className="csm:col-span-2 space-y-3">
            <Status state={state} sent={null} />
            <button
              type="submit"
              className="inline-flex items-center rounded-full bg-pf-accent px-5 py-2.5 text-[13px] font-semibold text-white disabled:opacity-50"
            >
              {sending
                ? tr("Sending…", "Enviando…")
                : mode === "waitlist"
                  ? tr("Join waitlist", "Entrar na lista")
                  : tr("Send request", "Enviar pedido")}
            </button>
          </div>
        </fieldset>
      )}
    </form>
  );
}

/** Email signup for a series (`series` set) or the Mail Club. */
export function SignupForm({
  action,
  lang: l,
  series,
  cta,
  compact = false,
}: {
  action: string;
  lang: Lang;
  series?: string;
  cta?: string;
  compact?: boolean;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const id = series ? "follow" : "club";
  const { state, submit } = usePublicForm(action, l, id, (f) => ({
    email: f.get("email"),
    ...(series && { series }),
    website: f.get("website") ?? "",
  }));
  return (
    <form id={id} method="post" action={action} onSubmit={submit} className={cn("relative scroll-mt-20", compact ? "" : "mt-5")}>
      {series && <input type="hidden" name="series" value={series} />}
      {state.kind === "sent" ? (
        <Status
          state={state}
          sent={tr("Almost there: open the link we emailed you to confirm.", "Quase lá: abra o link que enviamos por e-mail para confirmar.")}
        />
      ) : (
        <fieldset disabled={state.kind === "sending"} className="flex flex-wrap items-end gap-2">
          <Honeypot />
          <label className="min-w-[200px] flex-1 text-[12px] font-semibold text-pf-ink/70">
            Email
            <input name="email" type="email" required maxLength={254} autoComplete="email" className={field} />
          </label>
          <button type="submit" className="rounded-full bg-pf-accent px-5 py-2.5 text-[13px] font-semibold text-white disabled:opacity-50">
            {cta ?? (series ? tr("Follow by email", "Seguir por e-mail") : tr("Join", "Entrar"))}
          </button>
          {state.kind === "error" && (
            <p role="alert" className="w-full text-[12.5px] text-pf-ink/75">
              {state.message}
            </p>
          )}
        </fieldset>
      )}
    </form>
  );
}

/** Password screen for a protected page or gallery. */
export function UnlockForm({ action, lang: l, kind, item }: { action: string; lang: Lang; kind: "page" | "gallery"; item: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [state, setState] = useState<State>({ kind: "idle" });
  useEffect(() => {
    if (location.hash.startsWith("#form-error-")) setState({ kind: "error", message: errorText(l, location.hash.slice(12)) });
  }, [l]);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setState({ kind: "sending" });
    const f = new FormData(e.currentTarget);
    const r = await fetch(action, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ kind, item, password: f.get("password") }),
    }).catch(() => null);
    if (r?.ok) return location.replace(location.pathname);
    const data = r ? await r.json().catch(() => ({})) : {};
    setState({ kind: "error", message: errorText(l, data.error ?? "request_failed") });
  }
  return (
    <form method="post" action={action} onSubmit={submit} className="mx-auto mt-6 flex max-w-[360px] flex-col gap-3 text-left">
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="item" value={item} />
      <label className="text-[12px] font-semibold text-pf-ink/70">
        {tr("Password", "Senha")}
        <input name="password" type="password" required autoComplete="current-password" className={field} />
      </label>
      <button type="submit" disabled={state.kind === "sending"} className="rounded-full bg-pf-accent px-5 py-2.5 text-[13px] font-semibold text-white disabled:opacity-50">
        {tr("Open", "Abrir")}
      </button>
      {state.kind === "error" && (
        <p role="alert" className="text-[12.5px] text-pf-ink/75">
          {state.message}
        </p>
      )}
    </form>
  );
}
