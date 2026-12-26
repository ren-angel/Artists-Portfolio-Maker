"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ImagePlus, Pencil, Plus, Trash2, X } from "lucide-react";
import type { LedgerAttachment, PlannerEvent } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";
import { formatDay } from "./model";

/* Screenshots of numbers from other platforms (Instagram insights, a store
   dashboard, a fair's report) with the figures typed next to them. Files are
   private: served only to the owner, never cached, re-encoded as WebP. */

type List = { attachments: LedgerAttachment[]; used: number; limit: number };
type Figure = { name: string; value: string };

export function Attachments({ l, site, events, onUpgrade }: { l: Lang; site: string; events: PlannerEvent[]; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [data, setData] = useState<List | null>(null);
  const [editing, setEditing] = useState<LedgerAttachment | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const base = "/sites/" + site + "/ledger/attachments";

  const load = useCallback(() => api<List>(base).then(setData, (e: Error) => setError(e.message)), [base]);
  useEffect(() => void load(), [load]);

  const upload = async (file: File) => {
    setBusy(true);
    setError(null);
    try {
      const r = await fetch("/api" + base, {
        method: "POST",
        headers: { "x-doodallery-request": "1", "content-type": "application/octet-stream" },
        body: file,
      });
      const made = await r.json().catch(() => ({ error: "request_failed" }));
      if (!r.ok) throw Error(made.error || "request_failed");
      await load();
      setEditing(made as LedgerAttachment);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (a: LedgerAttachment) => {
    if (!confirm(tr("Delete this screenshot?", "Apagar este print?"))) return;
    await api(base + "/" + a.id, "DELETE").catch((e: Error) => setError(e.message));
    if (editing?.id === a.id) setEditing(null);
    await load();
  };

  const full = data && data.used >= data.limit;
  return (
    <section className={cn(card, "p-5")} aria-labelledby="attachments-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="attachments-title" className="font-display text-[15px] font-semibold tracking-tight">
            {tr("Metric screenshots", "Prints de métricas")}
          </h3>
          <p className="mt-1 max-w-xl text-[12px] text-ink/55">
            {tr(
              "Keep screenshots of numbers from other platforms and note the figures that matter. Only you can open them.",
              "Guarde prints de números de outras plataformas e anote os que importam. Só você consegue abrir.",
            )}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {data && <span className="text-[11.5px] text-ink/55">{tr(`${data.used} of ${data.limit}`, `${data.used} de ${data.limit}`)}</span>}
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="hidden"
            aria-label={tr("Screenshot file", "Arquivo do print")}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void upload(f);
            }}
          />
          <button type="button" className={inkPill} disabled={busy || !!full} onClick={() => picker.current?.click()}>
            <ImagePlus className="h-3.5 w-3.5" /> {busy ? tr("Uploading…", "Enviando…") : tr("Add screenshot", "Adicionar print")}
          </button>
        </div>
      </div>
      {full && (
        <p className="mt-3 rounded-xl bg-butter/40 px-4 py-2.5 text-[12px] text-ink/75">
          {message(l, "attachment_limit")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && <p role="alert" className="mt-3 text-[12.5px] text-coral">{message(l, error)}</p>}

      {editing && (
        <Editor
          key={editing.id + ":" + editing.version}
          l={l}
          attachment={editing}
          events={events}
          file={base + "/" + editing.id + "/file"}
          onClose={() => setEditing(null)}
          onSave={async (patch) => {
            try {
              await api(base + "/" + editing.id, "PATCH", { ...patch, version: editing.version });
              setEditing(null);
              await load();
            } catch (e) {
              setError((e as Error).message);
            }
          }}
        />
      )}

      {data && data.attachments.length > 0 && (
        <ul className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {data.attachments.map((a) => (
            <li key={a.id} className="overflow-hidden rounded-xl border border-ink/10 bg-paper">
              <a href={"/api" + base + "/" + a.id + "/file"} target="_blank" rel="noreferrer" className="block">
                <img src={"/api" + base + "/" + a.id + "/file"} alt={a.caption || tr("Metric screenshot", "Print de métrica")} className="h-36 w-full object-cover object-top" loading="lazy" />
              </a>
              <div className="space-y-1 p-3 text-[12px]">
                <p className="flex items-center justify-between gap-2">
                  <span className="font-medium">{a.platform || tr("No platform", "Sem plataforma")}</span>
                  <span className="text-ink/50">{formatDay(a.capturedOn, l, "short")}</span>
                </p>
                {a.caption && <p className="text-ink/65">{a.caption}</p>}
                {a.figures.length > 0 && (
                  <ul className="flex flex-wrap gap-1.5">
                    {a.figures.map((f) => (
                      <li key={f.name} className="rounded-full bg-ink/[0.06] px-2 py-0.5 text-[11px]">
                        {f.name}: <span className="tabular-nums">{new Intl.NumberFormat(l).format(f.value)}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="flex justify-end gap-1 pt-1">
                  <button type="button" className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink" aria-label={tr("Edit screenshot", "Editar print")} onClick={() => setEditing(a)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink" aria-label={tr("Delete screenshot", "Apagar print")} onClick={() => void remove(a)}>
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Editor({
  l,
  attachment: a,
  events,
  file,
  onClose,
  onSave,
}: {
  l: Lang;
  attachment: LedgerAttachment;
  events: PlannerEvent[];
  file: string;
  onClose: () => void;
  onSave: (patch: object) => Promise<void>;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [figures, setFigures] = useState<Figure[]>(a.figures.map((f) => ({ name: f.name, value: String(f.value) })));
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    void onSave({
      platform: String(f.get("platform") ?? "").trim(),
      capturedOn: String(f.get("capturedOn")),
      caption: String(f.get("caption") ?? "").trim(),
      eventId: String(f.get("eventId") ?? "") || null,
      figures: figures
        .filter((x) => x.name.trim() && x.value.trim())
        .map((x) => ({ name: x.name.trim(), value: Number(l === "en" ? x.value.replace(/,/g, "") : x.value.replace(/\./g, "").replace(",", ".")) || 0 })),
    });
  };
  return (
    <form onSubmit={submit} aria-label={tr("Screenshot details", "Detalhes do print")} className="mt-4 grid gap-4 rounded-xl border border-ink/10 bg-paper p-4 md:grid-cols-[180px_1fr]">
      <img src={"/api" + file} alt="" className="max-h-64 w-full rounded-lg object-contain" />
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={label}>{tr("Platform", "Plataforma")}</span>
          <input name="platform" maxLength={40} defaultValue={a.platform} list="metric-platforms" className={input} />
          <datalist id="metric-platforms">
            {["Instagram", "TikTok", "Bluesky", "X", "Shopee", "Etsy", "Nuvemshop"].map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
        </label>
        <label>
          <span className={label}>{tr("Date", "Data")}</span>
          <input name="capturedOn" type="date" required defaultValue={a.capturedOn} className={input} />
        </label>
        <label className="sm:col-span-2">
          <span className={label}>{tr("Caption", "Legenda")}</span>
          <input name="caption" maxLength={300} defaultValue={a.caption} className={input} />
        </label>
        <label className="sm:col-span-2">
          <span className={label}>{tr("Event", "Evento")}</span>
          <select name="eventId" defaultValue={a.eventId ?? ""} className={input}>
            <option value="">{tr("None", "Nenhum")}</option>
            {events.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="sm:col-span-2">
          <legend className={label}>{tr("Figures", "Números")}</legend>
          <div className="space-y-2">
            {figures.map((x, i) => (
              <div key={i} className="flex gap-2">
                <input aria-label={tr("Figure name", "Nome do número")} value={x.name} maxLength={40} placeholder={tr("Followers", "Seguidores")} onChange={(e) => setFigures((fs) => fs.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)))} className={input} />
                <input aria-label={tr("Figure value", "Valor do número")} value={x.value} inputMode="decimal" placeholder="1200" onChange={(e) => setFigures((fs) => fs.map((y, j) => (j === i ? { ...y, value: e.target.value } : y)))} className={cn(input, "w-32")} />
                <button type="button" aria-label={tr("Remove figure", "Remover número")} className="rounded-full p-2 text-ink/45 hover:bg-ink/5" onClick={() => setFigures((fs) => fs.filter((_, j) => j !== i))}>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
            {figures.length < 12 && (
              <button type="button" className={ghostPill} onClick={() => setFigures((fs) => [...fs, { name: "", value: "" }])}>
                <Plus className="h-3.5 w-3.5" /> {tr("Add figure", "Adicionar número")}
              </button>
            )}
          </div>
        </fieldset>
        <div className="flex justify-end gap-2 sm:col-span-2">
          <button type="button" className={ghostPill} onClick={onClose}>
            {tr("Close", "Fechar")}
          </button>
          <button type="submit" className={inkPill}>
            {tr("Save details", "Salvar detalhes")}
          </button>
        </div>
      </div>
    </form>
  );
}
