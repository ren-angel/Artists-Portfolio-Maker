"use client";
import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Inbox, Mail } from "lucide-react";
import { requestStatuses, requestTransitions, type CommissionRequest, type RequestStatus } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio, ghostPill, PageHeader } from "../../shared/ui/studio-kit";
import { commissionPrice } from "../../entities/portfolio/commission-price";

/* Commission request inbox. Requests arrive from the "Request" form on the
   published commission section; only this artist can see them. */

const NAMES: Record<RequestStatus, [string, string]> = {
  received: ["Received", "Recebido"],
  talking: ["Talking", "Em conversa"],
  accepted: ["Accepted", "Aceito"],
  declined: ["Declined", "Recusado"],
  done: ["Done", "Concluído"],
  archived: ["Archived", "Arquivado"],
};
const TONE: Record<RequestStatus, string> = {
  received: "bg-butter/60",
  talking: "bg-lilac/30",
  accepted: "bg-mint/40",
  declined: "bg-ink/10",
  done: "bg-mint/20",
  archived: "bg-ink/5",
};
type Inbox = { requests: CommissionRequest[]; counts: Partial<Record<RequestStatus, number>> };

export function Requests({
  l,
  site,
  entitled,
  onUpgrade,
  onSettings,
}: {
  l: Lang;
  site: string;
  entitled: boolean;
  onUpgrade: () => void;
  onSettings: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [filter, setFilter] = useState<RequestStatus | "">("");
  const [data, setData] = useState<Inbox | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(
    () =>
      api<Inbox>("/sites/" + site + "/requests" + (filter ? "?status=" + filter : ""))
        .then(setData)
        .catch((e: Error) => setError(e.message)),
    [site, filter],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const move = async (id: string, status: RequestStatus) => {
    setError("");
    try {
      await api("/sites/" + site + "/requests/" + id, "PATCH", { status });
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const date = (s: string) => new Intl.DateTimeFormat(l, { dateStyle: "medium", timeStyle: "short" }).format(new Date(s));
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Commissions", "Encomendas")}
        title={tr("Requests", "Pedidos")}
        subtitle={tr(
          "Requests sent from the form on your commission section. Clients get an email confirmation; you get a notice you can reply to directly.",
          "Pedidos enviados pelo formulário da sua seção de encomendas. O cliente recebe uma confirmação por e-mail; você recebe um aviso e pode responder direto.",
        )}
        actions={
          <button type="button" className={ghostPill} onClick={onSettings}>
            {tr("Commission settings", "Configurar encomendas")}
          </button>
        }
      />
      {!entitled && (
        <p className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/70">
          {tr(
            "The request form is available on Artist and Studio. Your contact links keep working on every plan.",
            "O formulário de pedidos está disponível nos planos Artista e Estúdio. Seus links de contato continuam funcionando em todos os planos.",
          )}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">
          {message(l, error)}
        </p>
      )}
      <div role="tablist" aria-label={tr("Filter by status", "Filtrar por status")} className="flex flex-wrap gap-1.5">
        {(["", ...requestStatuses] as const).map((s) => (
          <button
            key={s || "all"}
            role="tab"
            aria-selected={filter === s}
            type="button"
            onClick={() => setFilter(s)}
            className={cn(
              "rounded-full border px-3 py-1.5 text-[12px]",
              filter === s ? "border-ink bg-ink text-paper" : "border-ink/15 text-ink/65 hover:border-ink/40",
            )}
          >
            {s ? tr(...NAMES[s]) : tr("Active", "Ativos")}
            {s && data?.counts[s] ? " · " + data.counts[s] : ""}
          </button>
        ))}
      </div>
      {data && !data.requests.length && (
        <EmptyStudio
          title={tr("No requests here yet", "Nenhum pedido por aqui")}
          body={tr("Publish a commission section with prices to receive requests.", "Publique uma seção de encomendas com valores para receber pedidos.")}
          tone="butter"
        />
      )}
      <ul className="space-y-3">
        {data?.requests.map((r) => {
          const expanded = open === r.id;
          return (
            <li key={r.id} className={cn(card, "p-4")} data-testid="request">
              <button
                type="button"
                onClick={() => setOpen(expanded ? null : r.id)}
                aria-expanded={expanded}
                className="flex w-full flex-wrap items-center gap-3 text-left"
              >
                <Inbox className="h-4 w-4 text-ink/40" />
                <span className="min-w-0 flex-1">
                  <strong className="block truncate text-[14px]">{r.name}</strong>
                  <span className="text-[12px] text-ink/55">
                    {r.typeName} · {date(r.createdAt)}
                    {r.intake === "waitlist" && " · " + tr("waitlist", "lista de espera")}
                  </span>
                </span>
                <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-medium", TONE[r.status])}>{tr(...NAMES[r.status])}</span>
              </button>
              {expanded && (
                <div className="mt-4 grid gap-4 border-t border-ink/10 pt-4 text-[13px] sm:grid-cols-[1.4fr_1fr]">
                  <div className="space-y-2">
                    <p className="whitespace-pre-wrap leading-relaxed text-ink/80">{r.description}</p>
                    {r.references.length > 0 && (
                      <ul className="space-y-1">
                        {r.references.map((u) => (
                          <li key={u}>
                            <a
                              href={u}
                              target="_blank"
                              rel="noreferrer nofollow"
                              className="inline-flex items-center gap-1 break-all text-[12px] underline underline-offset-2"
                            >
                              {u} <ExternalLink className="h-3 w-3 shrink-0" />
                            </a>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <dl className="space-y-2 text-[12.5px]">
                    <div>
                      <dt className="text-ink/45">Email</dt>
                      <dd>
                        <a href={"mailto:" + r.email} className="inline-flex items-center gap-1 underline underline-offset-2">
                          <Mail className="h-3 w-3" /> {r.email}
                        </a>
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink/45">{tr("Deadline", "Prazo")}</dt>
                      <dd>{r.deadline ?? tr("Flexible", "Flexível")}</dd>
                    </div>
                    <div>
                      <dt className="text-ink/45">{tr("Budget", "Orçamento")}</dt>
                      <dd>
                        {r.budgetMin === null && r.budgetMax === null
                          ? tr("Not informed", "Não informado")
                          : commissionPrice(l, r.currency, r.budgetMin, r.budgetMax)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink/45">{tr("Move to", "Mover para")}</dt>
                      <dd className="mt-1 flex flex-wrap gap-1.5">
                        {requestTransitions[r.status].map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => void move(r.id, s)}
                            className="rounded-full border border-ink/15 px-2.5 py-1 text-[11.5px] hover:border-ink/50"
                          >
                            {tr(...NAMES[s])}
                          </button>
                        ))}
                      </dd>
                    </div>
                  </dl>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
