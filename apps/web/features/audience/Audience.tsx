"use client";
import { useCallback, useEffect, useState } from "react";
import { Mail, Plus, Send, TestTube2 } from "lucide-react";
import { newBlock, newsletterText, type Draft } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import type { Update } from "../studio/use-draft";
import { card, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";

/* Mail Club and series followers. Club settings live in the draft and are
   published with the site; newsletters and member lists come from the API.
   Each list is a separate preference: leaving the club keeps series follows. */

type Overview = {
  enabled: boolean;
  mailClub: boolean;
  quotas: { subscribers: number; broadcastsPerMonth: number };
  broadcastsThisMonth: number;
  lists: { list: "series" | "club"; page: string | null; status: "pending" | "confirmed" | "unsubscribed"; n: number }[];
  broadcasts: { id: string; subject: string; recipients: number; createdAt: string }[];
};

export function Audience({
  d,
  update,
  l,
  site,
  entitled,
  onUpgrade,
  onSave,
}: {
  d: Draft;
  update: Update;
  l: Lang;
  site: string;
  entitled: boolean;
  onUpgrade: () => void;
  onSave: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const club = d.club;
  const set = (fn: (c: Draft["club"]) => void) => update((x) => fn(x.club));
  const [info, setInfo] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  // One ID per composed newsletter: a retried send never goes out twice.
  const [sendId, setSendId] = useState(() => crypto.randomUUID());
  const [preview, setPreview] = useState(false);
  const load = useCallback(
    () =>
      api<Overview>("/sites/" + site + "/audience")
        .then(setInfo)
        .catch((e: Error) => setError(e.message)),
    [site],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const count = (list: "club" | "series", status: "confirmed" | "pending", page?: string) =>
    (info?.lists ?? [])
      .filter((x) => x.list === list && x.status === status && (page === undefined || x.page === page))
      .reduce((n, x) => n + x.n, 0);
  const hasSection = d.pages.some((p) => p.blocks.some((b) => b.type === "mailClub" && b.visible));
  const series = d.pages.filter((p) => p.creative?.kind === "comic");
  const field = (key: "title" | "frequency", max: number, text: [string, string]) => (
    <label className="block">
      <span className={label}>{tr(text[0], text[1])}</span>
      <input className={input} value={club[key]} maxLength={max} onChange={(e) => set((c) => void (c[key] = e.target.value))} />
    </label>
  );
  const confirmed = count("club", "confirmed");
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Audience", "Público")}
        title={tr("Mail Club & followers", "Mail Club e seguidores")}
        subtitle={tr(
          "An optional club for your readers, and email notices when a followed series gets a new chapter. Readers confirm by email and can leave each list separately.",
          "Um clube opcional para seus leitores e avisos por e-mail quando uma série seguida ganha capítulo novo. Leitores confirmam por e-mail e podem sair de cada lista separadamente.",
        )}
        actions={
          <button type="button" className={inkPill} onClick={onSave}>
            {tr("Save", "Salvar")}
          </button>
        }
      />
      {info && !info.enabled && (
        <p className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/70">
          {tr(
            "Email updates are not enabled on this server yet (AUDIENCE_EMAIL). You can prepare everything; forms appear once it is on.",
            "Os avisos por e-mail ainda não estão ativados neste servidor (AUDIENCE_EMAIL). Você pode preparar tudo; os formulários aparecem quando for ativado.",
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">
          {message(l, error)}
        </p>
      )}
      {notice && (
        <p role="status" className="rounded-xl bg-mint/30 px-4 py-3 text-[12.5px]">
          {notice}
        </p>
      )}

      <section className={cn(card, "space-y-4 p-5")}>
        <h2 className="font-display text-[18px] font-semibold">Mail Club</h2>
        {!entitled && (
          <p className="text-[12.5px] text-ink/65">
            {tr("The Mail Club is part of Artist and Studio.", "O Mail Club faz parte dos planos Artista e Estúdio.")}{" "}
            <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
              {tr("See plans", "Ver planos")}
            </button>
          </p>
        )}
        <fieldset className="flex flex-wrap gap-2" aria-label={tr("Club type", "Tipo de clube")}>
          {(
            [
              ["off", ["Off", "Desligado"]],
              ["digital", ["By email", "Por e-mail"]],
              ["physical", ["By post (external)", "Pelo correio (externo)"]],
            ] as const
          ).map(([mode, text]) => (
            <label key={mode} className={cn("cursor-pointer rounded-full border px-3 py-1.5 text-[12.5px]", club.mode === mode ? "border-ink bg-ink text-paper" : "border-ink/15")}>
              <input type="radio" name="club-mode" className="sr-only" checked={club.mode === mode} onChange={() => set((c) => void (c.mode = mode))} />
              {tr(text[0], text[1])}
            </label>
          ))}
        </fieldset>
        {club.mode !== "off" && (
          <div className="grid gap-4 sm:grid-cols-2">
            {field("title", 120, ["Name", "Nome"])}
            {field("frequency", 80, ["Frequency (e.g. monthly)", "Frequência (ex.: mensal)"])}
            <label className="block sm:col-span-2">
              <span className={label}>{tr("What members receive", "O que os membros recebem")}</span>
              <textarea className={input} rows={4} maxLength={2000} value={club.description} onChange={(e) => set((c) => void (c.description = e.target.value))} />
            </label>
            <label className="block">
              <span className={label}>{tr("Image", "Imagem")}</span>
              <select className={input} value={club.artId ?? ""} onChange={(e) => set((c) => void (c.artId = e.target.value || null))}>
                <option value="">{tr("No image", "Sem imagem")}</option>
                {d.artworks.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className={label}>{tr("Perks, one per line", "Benefícios, um por linha")}</span>
              <Perks key={club.perks.join("\n")} value={club.perks} onChange={(perks) => set((c) => void (c.perks = perks))} />
            </label>
            {club.mode === "physical" && (
              <label className="block sm:col-span-2">
                <span className={label}>{tr("External join page (https)", "Página externa para participar (https)")}</span>
                <input className={input} type="url" placeholder="https://" value={club.joinUrl} onChange={(e) => set((c) => void (c.joinUrl = e.target.value.trim()))} />
                <span className="mt-1 block text-[11.5px] text-ink/50">
                  {tr(
                    "Addresses, payment and shipping stay with that service. Doodallery only shows what members receive and links there.",
                    "Endereços, pagamento e envio ficam nesse serviço. O Doodallery só mostra o que os membros recebem e leva até lá.",
                  )}
                </span>
              </label>
            )}
          </div>
        )}
        {club.mode !== "off" && !hasSection && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl bg-lilac/15 px-4 py-3 text-[12.5px]">
            {tr("Add a Mail Club section to a page so visitors can see it.", "Adicione uma seção Mail Club a uma página para os visitantes verem.")}
            <button
              type="button"
              className={ghostPill}
              onClick={() =>
                update((x) => {
                  const home = x.pages.find((p) => p.id === x.home);
                  if (home && home.blocks.length < 60) home.blocks.push(newBlock("mailClub"));
                })
              }
            >
              <Plus className="h-3.5 w-3.5" /> {tr("Add to home page", "Adicionar à página inicial")}
            </button>
          </div>
        )}
      </section>

      {club.mode === "digital" && entitled && (
        <section className={cn(card, "space-y-4 p-5")}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="font-display text-[18px] font-semibold">{tr("Newsletter", "Newsletter")}</h2>
            <p className="text-[12px] text-ink/55">
              {tr("Members", "Membros")}: {confirmed} · {tr("pending", "pendentes")}: {count("club", "pending")}
              {info && ` · ${tr("sent this month", "enviadas no mês")}: ${info.broadcastsThisMonth}/${info.quotas.broadcastsPerMonth}`}
            </p>
          </div>
          <label className="block">
            <span className={label}>{tr("Subject", "Assunto")}</span>
            <input className={input} value={subject} maxLength={150} onChange={(e) => setSubject(e.target.value)} />
          </label>
          <label className="block">
            <span className={label}>{tr("Message (plain text)", "Mensagem (texto simples)")}</span>
            <textarea className={input} rows={8} maxLength={20000} value={body} onChange={(e) => setBody(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={ghostPill} disabled={!subject.trim() || !body.trim()} onClick={() => setPreview(!preview)}>
              <Mail className="h-3.5 w-3.5" /> {preview ? tr("Hide preview", "Ocultar prévia") : tr("Preview", "Prévia")}
            </button>
            <button
              type="button"
              className={ghostPill}
              disabled={busy || !subject.trim() || !body.trim()}
              onClick={() =>
                void run(async () => {
                  const r = await api<{ to: string }>("/sites/" + site + "/club/test", "POST", { subject, body });
                  setNotice(tr("Test sent only to ", "Teste enviado só para ") + r.to);
                })
              }
            >
              <TestTube2 className="h-3.5 w-3.5" /> {tr("Send test to me", "Enviar teste para mim")}
            </button>
            <button
              type="button"
              className={inkPill}
              disabled={busy || !subject.trim() || !body.trim() || !confirmed}
              onClick={() =>
                void run(async () => {
                  if (!confirm(tr(`Send to ${confirmed} confirmed members?`, `Enviar para ${confirmed} membros confirmados?`))) return;
                  const r = await api<{ recipients: number }>("/sites/" + site + "/club/broadcasts", "POST", { id: sendId, subject, body });
                  setNotice(tr(`Queued for ${r.recipients} members.`, `Na fila para ${r.recipients} membros.`));
                  setSubject("");
                  setBody("");
                  setPreview(false);
                  setSendId(crypto.randomUUID());
                  await load();
                })
              }
            >
              <Send className="h-3.5 w-3.5" /> {tr("Send to members", "Enviar aos membros")}
            </button>
          </div>
          {preview && (
            <div className="rounded-xl border border-ink/10 bg-paper p-4 text-[13px]" data-testid="newsletter-preview">
              <p className="font-semibold">{subject}</p>
              <pre className="mt-2 whitespace-pre-wrap font-sans text-ink/75">
                {newsletterText(body, d.title, tr("(unsubscribe link)", "(link para sair)"), l === "en")}
              </pre>
            </div>
          )}
          {!!info?.broadcasts.length && (
            <ul className="space-y-1 text-[12px] text-ink/60">
              {info.broadcasts.map((b) => (
                <li key={b.id}>
                  {new Intl.DateTimeFormat(l, { dateStyle: "medium" }).format(new Date(b.createdAt))} · {b.subject} · {b.recipients}{" "}
                  {tr("recipients", "destinatários")}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <section className={cn(card, "space-y-3 p-5")}>
        <h2 className="font-display text-[18px] font-semibold">{tr("Series followers", "Seguidores de séries")}</h2>
        {!series.length && <p className="text-[12.5px] text-ink/55">{tr("Create a comic series to let readers follow it.", "Crie uma série em quadrinhos para os leitores poderem seguir.")}</p>}
        <ul className="space-y-2">
          {series.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
              <span>{p.title}</span>
              <span className="text-ink/55">
                {count("series", "confirmed", p.id)} {tr("following", "seguindo")}
                {p.creative?.follow === false && " · " + tr("follow button off", "botão de seguir desligado")}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-[11.5px] text-ink/50">
          {tr(
            "Followers get one email per new chapter, sent only after the chapter is public. Republishing never repeats a notice.",
            "Seguidores recebem um e-mail por capítulo novo, enviado só depois que o capítulo fica público. Republicar nunca repete o aviso.",
          )}
        </p>
      </section>
    </div>
  );
}

/** One perk per line; saved when the field loses focus. */
function Perks({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <textarea
      className={input}
      rows={3}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() =>
        onChange(
          text
            .split("\n")
            .map((x) => x.trim().slice(0, 100))
            .filter(Boolean)
            .slice(0, 12),
        )
      }
    />
  );
}
