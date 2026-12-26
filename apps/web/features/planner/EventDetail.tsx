"use client";
import { EventResult } from "../ledger/EventResult";
import { EventKit } from "../inventory/EventKit";
import { useEffect, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { CalendarPlus, Check, ExternalLink, Images, Trash2, X } from "lucide-react";
import { EVENT_PHOTO_LIMIT, eventMoves, type Art, type PlannerEvent } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";
import { centsInput, formatCents, formatDay, parseCents, PAYMENT_NAMES, statusName, STATUS_TONE, type EventHistory, type Patch } from "./model";
import type { Events } from "./use-events";

/* Event detail: every field, status changes with history, photos from the
   artwork library and deletion. Edits a copy and saves changed fields. */

type Form = Record<
  "name" | "organizer" | "city" | "address" | "startsOn" | "endsOn" | "startTime" | "endTime" | "boothSize" | "applicationUrl" | "contact" | "applicationOpens" | "applicationCloses" | "rulesUrl" | "rulesNotes"
    | "applicationFee" | "boothPrice" | "paidAmount" | "paidOn" | "paymentDue" | "resultNotes" | "notes" | "tags",
  string
> & { paymentStatus: PlannerEvent["paymentStatus"]; visibility: PlannerEvent["visibility"] };

const MONEY = ["applicationFee", "boothPrice", "paidAmount"] as const;
const DATES = ["startsOn", "endsOn", "startTime", "endTime", "applicationOpens", "applicationCloses", "paidOn", "paymentDue"] as const;
const TEXT = ["name", "organizer", "city", "address", "rulesUrl", "rulesNotes", "applicationUrl", "contact", "boothSize", "resultNotes", "notes"] as const;

function toForm(e: PlannerEvent, l: Lang): Form {
  return {
    ...Object.fromEntries(TEXT.map((k) => [k, e[k]])),
    ...Object.fromEntries(DATES.map((k) => [k, e[k] ?? ""])),
    ...Object.fromEntries(MONEY.map((k) => [k, centsInput(e[k], l)])),
    tags: e.tags.join(", "),
    paymentStatus: e.paymentStatus,
    visibility: e.visibility,
  } as Form;
}

/** The fields that differ from the saved event, or an error code. */
function changes(form: Form, e: PlannerEvent): Patch | string {
  const out: Patch = {};
  const set = <K extends keyof Patch>(k: K, v: Patch[K]) => {
    if (JSON.stringify(v) !== JSON.stringify(e[k])) out[k] = v;
  };
  for (const k of TEXT) set(k, form[k].trim());
  if (!form.name.trim()) return "name_required";
  for (const k of DATES) set(k, form[k] || null);
  for (const k of MONEY) {
    const cents = parseCents(form[k]);
    if (cents === "invalid") return "invalid_amount";
    set(k, cents);
  }
  set("tags", form.tags.split(",").map((t) => t.trim()).filter(Boolean));
  set("paymentStatus", form.paymentStatus);
  set("visibility", form.visibility);
  return out;
}

function Field({ name, children, wide }: { name: string; children: ReactNode; wide?: boolean }) {
  return (
    <label className={cn("block", wide && "sm:col-span-2")}>
      <span className={label}>{name}</span>
      {children}
    </label>
  );
}

export function EventDetail({
  l,
  site,
  event,
  artworks,
  store,
  onClose,
}: {
  l: Lang;
  site: string;
  event: PlannerEvent;
  artworks: Art[];
  store: Events;
  onClose: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [form, setForm] = useState(() => toForm(event, l));
  const [base, setBase] = useState(() => ({ version: event.version, form: toForm(event, l) }));
  // A status change while the dialog is open (e.g. "paid" filling in the
  // payment) updates every field the artist has not touched here.
  if (base.version !== event.version) {
    const fresh = toForm(event, l);
    const merged = Object.fromEntries(
      Object.entries(form).map(([k, v]) => [k, v === base.form[k as keyof Form] ? fresh[k as keyof Form] : v]),
    ) as Form;
    setBase({ version: event.version, form: fresh });
    setForm(merged);
  }
  const [history, setHistory] = useState<EventHistory | null>(null);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const moves = eventMoves(event.status, event);
  const thumb = (artId: string) => {
    const a = artworks.find((w) => w.id === artId);
    return a ? "/api/media/" + site + "/" + a.assetId + "/thumb" : null;
  };

  useEffect(() => {
    api<{ history: EventHistory }>("/sites/" + site + "/planner/events/" + event.id).then((r) => setHistory(r.history), () => setHistory([]));
  }, [site, event.id, event.status]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);

  const text = (k: keyof Form, type = "text", extra: InputHTMLAttributes<HTMLInputElement> = {}) => (
    <input type={type} className={input} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} {...extra} />
  );
  const area = (k: keyof Form) => (
    <textarea rows={3} className={cn(input, "resize-y")} value={form[k]} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} />
  );
  const save = async () => {
    const patch = changes(form, event);
    if (typeof patch === "string") return setError(patch);
    setError("");
    if (Object.keys(patch).length) await store.patch(event.id, patch);
    onClose();
  };
  const remove = async () => {
    if (!confirm(tr("Delete this event? Its history and photo links go too. Your library is not touched.", "Apagar este evento? O histórico e as fotos vinculadas também saem. Sua biblioteca não é alterada."))) return;
    setBusy(true);
    try {
      await store.remove(event.id);
      onClose();
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };
  const togglePhoto = (id: string) => {
    const next = event.photos.includes(id) ? event.photos.filter((p) => p !== id) : [...event.photos, id];
    if (next.length > EVENT_PHOTO_LIMIT) return setError("photo_limit");
    void store.photos(event.id, next);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-2 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="event-title">
      <button type="button" aria-label={tr("Close", "Fechar")} className="absolute inset-0 bg-ink/45 backdrop-blur-sm" onClick={onClose} />
      <div className="u-pop relative flex max-h-[92vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[1.5rem] border border-ink/10 bg-ivory shadow-2xl">
        <header className="flex items-start gap-3 border-b border-ink/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="event-title" className="truncate font-display text-[19px] font-semibold tracking-tight">
              {event.name}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-ink/55">
              <span className={cn("rounded-full px-2 py-0.5 font-medium text-ink", STATUS_TONE[event.status])}>{statusName(l, event.status)}</span>
              {event.past && <span>{tr("Past event", "Evento passado")}</span>}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={tr("Close", "Fechar")} className="grid h-8 w-8 place-items-center rounded-full bg-paper/80 text-ink/50 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {error && (
            <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-2.5 text-[12.5px]">
              {message(l, error)}
            </p>
          )}

          <section aria-label="Status">
            <p className={label}>{tr("Move to", "Mover para")}</p>
            <div className="flex flex-wrap gap-1.5">
              {moves.length ? (
                moves.map((s) => (
                  <button key={s} type="button" onClick={() => void store.move(event.id, s)} className={cn("rounded-full border border-ink/15 px-3 py-1.5 text-[12px] hover:border-ink/50", STATUS_TONE[s])}>
                    {statusName(l, s)}
                  </button>
                ))
              ) : (
                <span className="text-[12px] text-ink/50">{tr("This event is closed.", "Este evento está encerrado.")}</span>
              )}
            </div>
            {event.status === "approved" && (event.boothPrice ?? 0) > 0 && (
              <p className="mt-2 text-[11.5px] text-ink/50">{tr("Mark it as paid before confirming: this event has a booth fee.", "Marque como pago antes de confirmar: este evento tem taxa de estande.")}</p>
            )}
          </section>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field name={tr("Name", "Nome")} wide>
              {text("name", "text", { required: true, maxLength: 160 })}
            </Field>
            <Field name={tr("Organizer", "Organização")}>{text("organizer")}</Field>
            <Field name={tr("City", "Cidade")}>{text("city")}</Field>
            <Field name={tr("Address", "Endereço")} wide>
              {text("address")}
            </Field>
            <Field name={tr("Starts", "Início")}>{text("startsOn", "date")}</Field>
            <Field name={tr("Ends", "Fim")}>{text("endsOn", "date")}</Field>
            <Field name={tr("Opens at (optional)", "Abre às (opcional)")}>{text("startTime", "time")}</Field>
            <Field name={tr("Closes at (optional)", "Fecha às (opcional)")}>{text("endTime", "time")}</Field>
            <Field name={tr("Applications open", "Inscrições abrem")}>{text("applicationOpens", "date")}</Field>
            <Field name={tr("Applications close", "Inscrições fecham")}>{text("applicationCloses", "date")}</Field>
            <Field name={tr("Application form", "Link de inscrição")} wide>
              <div className="flex gap-2">
                {text("applicationUrl", "url", { placeholder: "https://" })}
                {event.applicationUrl && (
                  <a href={event.applicationUrl} target="_blank" rel="noreferrer noopener" className={cn(ghostPill, "shrink-0")} aria-label={tr("Open application form", "Abrir inscrição")}>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </Field>
            <Field name={tr("Rules link", "Link do edital")} wide>
              <div className="flex gap-2">
                {text("rulesUrl", "url", { placeholder: "https://" })}
                {event.rulesUrl && (
                  <a href={event.rulesUrl} target="_blank" rel="noreferrer noopener" className={cn(ghostPill, "shrink-0")} aria-label={tr("Open rules", "Abrir edital")}>
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            </Field>
            <Field name={tr("Contact", "Contato")}>{text("contact", "text", { placeholder: tr("@instagram, email or phone", "@instagram, e-mail ou telefone"), maxLength: 200 })}</Field>
            <Field name={tr("Table size", "Tamanho da mesa")}>{text("boothSize", "text", { placeholder: "1,40 x 0,60", maxLength: 60 })}</Field>
            <Field name={tr("Rules and requirements", "Regras e exigências")} wide>
              {area("rulesNotes")}
            </Field>
          </div>

          <fieldset className="grid gap-4 rounded-xl border border-ink/10 p-4 sm:grid-cols-3">
            <legend className="px-1 text-[11px] font-semibold text-ink/55">{tr("Fees and payment", "Taxas e pagamento")}</legend>
            <Field name={tr("Application fee", "Taxa de inscrição")}>{text("applicationFee", "text", { inputMode: "decimal", placeholder: "0,00" })}</Field>
            <Field name={tr("Booth price", "Preço do estande")}>{text("boothPrice", "text", { inputMode: "decimal", placeholder: "0,00" })}</Field>
            <Field name={tr("Payment due", "Vencimento")}>{text("paymentDue", "date")}</Field>
            <Field name={tr("Payment", "Pagamento")}>
              <select className={input} value={form.paymentStatus} onChange={(e) => setForm((f) => ({ ...f, paymentStatus: e.target.value as Form["paymentStatus"] }))}>
                {(["none", "pending", "paid"] as const).map((p) => (
                  <option key={p} value={p}>
                    {PAYMENT_NAMES[p][l === "en" ? 0 : 1]}
                  </option>
                ))}
              </select>
            </Field>
            <Field name={tr("Amount paid", "Valor pago")}>{text("paidAmount", "text", { inputMode: "decimal", placeholder: "0,00" })}</Field>
            <Field name={tr("Paid on", "Pago em")}>{text("paidOn", "date")}</Field>
            <p className="text-[11px] text-ink/45 sm:col-span-3">
              {tr("Amounts in ", "Valores em ")}
              {event.currency}. {tr("Nothing is charged here: this is your own record.", "Nada é cobrado aqui: é só o seu controle.")}
            </p>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field name={tr("What worked", "O que funcionou")} wide>
              {area("resultNotes")}
            </Field>
            <Field name={tr("Notes", "Notas")} wide>
              {area("notes")}
            </Field>
            <Field name={tr("Tags (comma separated)", "Tags (separadas por vírgula)")}>{text("tags", "text", { placeholder: tr("zine, prints", "zine, prints") })}</Field>
            <Field name={tr("Visibility", "Visibilidade")}>
              <select className={input} value={form.visibility} onChange={(e) => setForm((f) => ({ ...f, visibility: e.target.value as Form["visibility"] }))}>
                <option value="private">{tr("Private", "Privado")}</option>
                <option value="public">{tr("Can appear on my site", "Pode aparecer no meu site")}</option>
              </select>
              <span className="mt-1 block text-[10.5px] text-ink/45">
                {tr("Public event sections arrive in a later update; nothing is shown yet.", "As seções públicas de eventos chegam numa próxima atualização; nada aparece ainda.")}
              </span>
            </Field>
          </div>

          <section>
            <div className="flex items-center justify-between">
              <p className={label}>
                {tr("Photos from your library", "Fotos da sua biblioteca")} · {event.photos.length}/{EVENT_PHOTO_LIMIT}
              </p>
              <button type="button" className={ghostPill} onClick={() => setPicking((p) => !p)} aria-expanded={picking}>
                <Images className="h-3.5 w-3.5" /> {picking ? tr("Done", "Pronto") : tr("Choose photos", "Escolher fotos")}
              </button>
            </div>
            {!picking && (
              <ul className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-6">
                {event.photos.map((id) => {
                  const src = thumb(id);
                  return src ? (
                    <li key={id}>
                      <img src={src} alt={artworks.find((a) => a.id === id)?.alt || ""} className="aspect-square w-full rounded-lg object-cover" />
                    </li>
                  ) : null;
                })}
                {!event.photos.length && (
                  <li className="col-span-full text-[12px] text-ink/50">
                    {tr("Upload booth photos to the library first, then pick them here.", "Envie as fotos da banca para a biblioteca e depois escolha aqui.")}
                  </li>
                )}
              </ul>
            )}
            {picking && (
              <ul className="mt-2 grid max-h-[260px] grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-6">
                {artworks.map((a) => {
                  const on = event.photos.includes(a.id);
                  return (
                    <li key={a.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        aria-label={a.title}
                        onClick={() => togglePhoto(a.id)}
                        className={cn("relative block w-full overflow-hidden rounded-lg ring-2", on ? "ring-coral" : "ring-transparent hover:ring-ink/20")}
                      >
                        <img src={"/api/media/" + site + "/" + a.assetId + "/thumb"} alt="" className="aspect-square w-full object-cover" />
                        {on && (
                          <span className="absolute right-1 top-1 grid h-5 w-5 place-items-center rounded-full bg-coral text-ink">
                            <Check className="h-3 w-3" />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
                {!artworks.length && <li className="col-span-full text-[12px] text-ink/50">{tr("Your library is empty.", "Sua biblioteca está vazia.")}</li>}
              </ul>
            )}
          </section>

          <EventKit l={l} site={site} event={event.id} closed={["canceled", "rejected", "skipped"].includes(event.status)} />

          <EventResult l={l} site={site} event={event.id} version={event.version} />

          <section>
            <p className={label}>{tr("History", "Histórico")}</p>
            <ol className="space-y-1 text-[12px] text-ink/60">
              {history?.map((h, i) => (
                <li key={i}>
                  <time dateTime={h.at}>{new Date(h.at).toLocaleString(l)}</time> · {h.from ? statusName(l, h.from) + " → " : ""}
                  {statusName(l, h.to)}
                  {h.actor === "system" && " (" + tr("automatic", "automático") + ")"}
                </li>
              ))}
            </ol>
            <p className="mt-2 text-[11px] text-ink/40">
              {tr("Created", "Criado em")} {formatDay(event.createdAt.slice(0, 10), l)}
              {event.paidAmount !== null && event.paymentStatus === "paid" && " · " + tr("Paid", "Pago") + " " + formatCents(event.paidAmount, l, event.currency)}
            </p>
          </section>
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-ink/10 px-5 py-3">
          <button type="button" onClick={() => void remove()} disabled={busy} className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] text-[#8a2f25] hover:bg-coral/10">
            <Trash2 className="h-3.5 w-3.5" /> {tr("Delete", "Apagar")}
          </button>
          {(event.startsOn || event.applicationCloses) && (
            <a
              href={"/api/sites/" + site + "/planner/events/" + event.id + "/ics"}
              download
              className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] text-ink/65 hover:bg-ink/5 hover:text-ink"
            >
              <CalendarPlus className="h-3.5 w-3.5" /> {tr("Add to calendar (.ics)", "Adicionar ao calendário (.ics)")}
            </a>
          )}
          <div className="ml-auto flex gap-2">
            <button type="button" className={ghostPill} onClick={onClose}>
              {tr("Cancel", "Cancelar")}
            </button>
            <button type="button" className={inkPill} onClick={() => void save()}>
              {tr("Save", "Salvar")}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
