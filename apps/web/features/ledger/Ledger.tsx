"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Pencil, Plus, Search, Trash2, Upload, Zap } from "lucide-react";
import { ledgerChannels, ledgerKinds, type LedgerChannel, type LedgerEntry, type LedgerKind, type PlannerEvent } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";
import { Attachments } from "./Attachments";
import { ImportDialog } from "../spreadsheets/ImportDialog";
import { ExportMenu } from "../spreadsheets/ExportMenu";
import { productOptions, type ItemList } from "../inventory/model";
import { centsInput, channelName, formatCents, formatDay, kindName, parseCents, signed, type EntryList } from "./model";

/* Business → Sales and metrics: every entry with filters and totals, a form
   to add or fix one, and the metric screenshots from other platforms. */

type Filter = { from: string; to: string; kind: LedgerKind | ""; channel: LedgerChannel | ""; event: string; q: string };
const NONE: Filter = { from: "", to: "", kind: "", channel: "", event: "", q: "" };
const pillSelect = "rounded-full border border-ink/15 bg-ivory px-3 py-1.5 text-[12px]";

export function Ledger({ l, site, onQuick, onUpgrade }: { l: Lang; site: string; onQuick: () => void; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [filter, setFilter] = useState<Filter>(NONE);
  const [data, setData] = useState<EntryList | null>(null);
  const [events, setEvents] = useState<PlannerEvent[]>([]);
  const [products, setProducts] = useState<ReturnType<typeof productOptions>>([]);
  const [editing, setEditing] = useState<LedgerEntry | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(() => {
    const q = new URLSearchParams(Object.entries(filter).filter(([, v]) => v) as [string, string][]);
    return api<EntryList>("/sites/" + site + "/ledger/entries?" + q).then(setData, (e: Error) => setError(e.message));
  }, [site, filter]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    api<{ events: PlannerEvent[] }>("/sites/" + site + "/planner/events?scope=all&sort=starts_on&dir=desc").then((r) => setEvents(r.events), () => {});
    api<ItemList>("/sites/" + site + "/inventory/items").then((r) => setProducts(productOptions(r.items)), () => {});
  }, [site]);

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    const amount = parseCents(value("amount"));
    if (amount === "invalid" || amount === null || amount <= 0) return setError("invalid_amount");
    const quantity = value("quantity") ? Number(value("quantity")) : null;
    const body = {
      kind: value("kind") as LedgerKind,
      occurredOn: value("occurredOn"),
      amount,
      quantity: quantity && quantity > 0 ? Math.trunc(quantity) : null,
      channel: value("channel") as LedgerChannel,
      eventId: value("eventId") || null,
      variantId: value("variantId") || null,
      category: value("category"),
      description: value("description"),
    };
    setBusy(true);
    setError(null);
    try {
      if (editing === "new") await api("/sites/" + site + "/ledger/entries", "POST", body);
      else if (editing) await api("/sites/" + site + "/ledger/entries/" + editing.id, "PATCH", { ...body, version: editing.version });
      setEditing(null);
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const remove = async (entry: LedgerEntry) => {
    if (!confirm(tr("Delete this entry?", "Apagar este lançamento?"))) return;
    await api("/sites/" + site + "/ledger/entries/" + entry.id, "DELETE").catch((err: Error) => setError(err.message));
    await load();
  };

  const full = data && data.quota.used >= data.quota.limit;
  const filtered = Object.values(filter).some(Boolean);
  const form = editing === "new" ? null : editing;

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={tr("Business", "Negócio")}
        title={tr("Sales and metrics", "Vendas e métricas")}
        subtitle={tr(
          "Sales, expenses and fees you record, at fairs or anywhere, plus screenshots of numbers from other platforms. Only you see this.",
          "Vendas, despesas e taxas que você lança, em feiras ou em qualquer lugar, e prints de números de outras plataformas. Só você vê isto.",
        )}
        actions={
          <>
            {data && (
              <span className={cn("rounded-full px-3 py-1.5 text-[11.5px]", full ? "bg-butter/60" : "bg-ink/[0.05] text-ink/60")}>
                {tr(`${data.quota.used} of ${data.quota.limit} in 30 days`, `${data.quota.used} de ${data.quota.limit} em 30 dias`)}
              </span>
            )}
            <button type="button" className={ghostPill} onClick={() => setImporting(true)}>
              <Upload className="h-3.5 w-3.5" /> {tr("Import", "Importar")}
            </button>
            <ExportMenu l={l} site={site} datasets={["entries"]} />
            <button type="button" className={ghostPill} onClick={onQuick}>
              <Zap className="h-3.5 w-3.5" /> {tr("Quick entry", "Lançamento rápido")}
            </button>
            <button type="button" className={inkPill} onClick={() => setEditing("new")} aria-expanded={editing === "new"}>
              <Plus className="h-3.5 w-3.5" /> {tr("New entry", "Novo lançamento")}
            </button>
          </>
        }
      />

      {importing && <ImportDialog l={l} site={site} target="entries" onClose={() => setImporting(false)} onDone={() => void load()} onUpgrade={onUpgrade} />}
      {(error === "entry_limit" || (editing === "new" && full)) && (
        <p role="alert" className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/75">
          {message(l, "entry_limit")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && error !== "entry_limit" && <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">{message(l, error)}</p>}

      {editing && data && (
        <form
          key={form?.id ?? "new"}
          onSubmit={(e) => void submit(e)}
          aria-label={form ? tr("Edit entry", "Editar lançamento") : tr("New entry", "Novo lançamento")}
          className="grid gap-3 rounded-[1.2rem] border border-ink/10 bg-ivory p-4 sm:grid-cols-4"
        >
          <label>
            <span className={label}>{tr("Type", "Tipo")}</span>
            <select name="kind" defaultValue={form?.kind ?? "sale"} className={input}>
              {ledgerKinds.map((k) => (
                <option key={k} value={k}>
                  {kindName(l, k)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={label}>{tr("Date", "Data")}</span>
            <input name="occurredOn" type="date" required defaultValue={form?.occurredOn ?? data.today} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Amount", "Valor")}</span>
            <input name="amount" inputMode="decimal" required defaultValue={centsInput(form?.amount ?? null, l)} placeholder="0,00" className={input} />
          </label>
          <label>
            <span className={label}>{tr("Pieces (optional)", "Peças (opcional)")}</span>
            <input name="quantity" type="number" min={1} max={100000} defaultValue={form?.quantity ?? ""} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Channel", "Canal")}</span>
            <select name="channel" defaultValue={form?.channel ?? "other"} className={input}>
              {ledgerChannels.map((c) => (
                <option key={c} value={c}>
                  {channelName(l, c)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={label}>{tr("Event", "Evento")}</span>
            <select name="eventId" defaultValue={form?.eventId ?? ""} className={input}>
              <option value="">{tr("None", "Nenhum")}</option>
              {events.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          {products.length > 0 && (
            <label>
              <span className={label}>{tr("Product (optional)", "Produto (opcional)")}</span>
              <select name="variantId" defaultValue={form?.variantId ?? ""} className={input}>
                <option value="">{tr("None", "Nenhum")}</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <span className={label}>{tr("Category", "Categoria")}</span>
            <input name="category" maxLength={60} defaultValue={form?.category ?? ""} list="ledger-categories" className={input} />
            <datalist id="ledger-categories">
              {(l === "en" ? ["Booth", "Printing", "Materials", "Transport", "Food", "Card machine"] : ["Estande", "Impressão", "Materiais", "Transporte", "Alimentação", "Maquininha"]).map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
          <label>
            <span className={label}>{tr("Description", "Descrição")}</span>
            <input name="description" maxLength={300} defaultValue={form?.description ?? ""} className={input} />
          </label>
          <div className="flex justify-end gap-2 sm:col-span-4">
            <button type="button" className={ghostPill} onClick={() => setEditing(null)}>
              {tr("Cancel", "Cancelar")}
            </button>
            <button type="submit" className={inkPill} disabled={busy}>
              {form ? tr("Save entry", "Salvar lançamento") : tr("Add entry", "Adicionar lançamento")}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 text-[12px] text-ink/60">
          {tr("From", "De")}
          <input type="date" value={filter.from} onChange={(e) => setFilter((f) => ({ ...f, from: e.target.value }))} className={pillSelect} />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-ink/60">
          {tr("to", "até")}
          <input type="date" value={filter.to} onChange={(e) => setFilter((f) => ({ ...f, to: e.target.value }))} className={pillSelect} />
        </label>
        <select aria-label={tr("Filter by type", "Filtrar por tipo")} value={filter.kind} onChange={(e) => setFilter((f) => ({ ...f, kind: e.target.value as LedgerKind | "" }))} className={pillSelect}>
          <option value="">{tr("Any type", "Qualquer tipo")}</option>
          {ledgerKinds.map((k) => (
            <option key={k} value={k}>
              {kindName(l, k)}
            </option>
          ))}
        </select>
        <select aria-label={tr("Filter by channel", "Filtrar por canal")} value={filter.channel} onChange={(e) => setFilter((f) => ({ ...f, channel: e.target.value as LedgerChannel | "" }))} className={pillSelect}>
          <option value="">{tr("Any channel", "Qualquer canal")}</option>
          {ledgerChannels.map((c) => (
            <option key={c} value={c}>
              {channelName(l, c)}
            </option>
          ))}
        </select>
        <select aria-label={tr("Filter by event", "Filtrar por evento")} value={filter.event} onChange={(e) => setFilter((f) => ({ ...f, event: e.target.value }))} className={pillSelect}>
          <option value="">{tr("Any event", "Qualquer evento")}</option>
          {events.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 rounded-full border border-ink/15 bg-ivory px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-ink/40" />
          <input type="search" value={filter.q} onChange={(e) => setFilter((f) => ({ ...f, q: e.target.value }))} aria-label={tr("Search entries", "Buscar lançamentos")} placeholder={tr("Description or category", "Descrição ou categoria")} className="w-44 bg-transparent text-[12px] focus:outline-none" />
        </label>
        {filtered && (
          <button type="button" className={ghostPill} onClick={() => setFilter(NONE)}>
            {tr("Clear", "Limpar")}
          </button>
        )}
      </div>

      {!data ? (
        <p className="text-[12.5px] text-ink/50">{tr("Loading…", "Carregando…")}</p>
      ) : !data.entries.length && !filtered ? (
        <EmptyStudio tone="mint" title={tr("No entries yet", "Nenhum lançamento ainda")} body={tr("Record your first sale or expense. At a fair, Quick entry is faster on the phone.", "Lance sua primeira venda ou despesa. Na feira, o Lançamento rápido é mais prático no celular.")}>
          <button type="button" className={inkPill} onClick={() => setEditing("new")}>
            <Plus className="h-3.5 w-3.5" /> {tr("New entry", "Novo lançamento")}
          </button>
        </EmptyStudio>
      ) : (
        <section className={cn(card, "overflow-x-auto")} aria-label={tr("Entries", "Lançamentos")}>
          <p className="flex flex-wrap gap-x-5 gap-y-1 border-b border-ink/10 px-4 py-3 text-[12px] text-ink/60">
            <span>
              {tr("Revenue", "Receita")} <strong className="tabular-nums text-ink">{formatCents(data.totals.revenue, l)}</strong>
            </span>
            <span>
              {tr("Costs", "Custos")} <strong className="tabular-nums text-ink">{formatCents(data.totals.cost, l)}</strong>
            </span>
            <span>
              {tr("Profit", "Lucro")} <strong className="tabular-nums text-ink">{formatCents(data.totals.profit, l)}</strong>
            </span>
            <span className="ml-auto">{tr(data.entries.length + " entries", data.entries.length + " lançamentos")}</span>
          </p>
          <table className="w-full min-w-[760px] text-[12.5px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink/45">
              <tr>
                <th className="px-4 py-2 font-semibold">{tr("Date", "Data")}</th>
                <th className="px-2 py-2 font-semibold">{tr("Type", "Tipo")}</th>
                <th className="px-2 py-2 font-semibold">{tr("What", "O quê")}</th>
                <th className="px-2 py-2 font-semibold">{tr("Where", "Onde")}</th>
                <th className="px-2 py-2 text-right font-semibold">{tr("Pieces", "Peças")}</th>
                <th className="px-2 py-2 text-right font-semibold">{tr("Amount", "Valor")}</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {data.entries.map((x) => (
                <tr key={x.id} className="border-t border-ink/10">
                  <td className="px-4 py-2 tabular-nums text-ink/70">{formatDay(x.occurredOn, l, "short")}</td>
                  <td className="px-2 py-2">{kindName(l, x.kind)}</td>
                  <td className="px-2 py-2">
                    {x.description || x.productName || <span className="text-ink/40">—</span>}
                    {x.description && x.productName && <span className="ml-1.5 text-ink/55">· {x.productName}</span>}
                    {x.category && <span className="ml-2 rounded-full bg-ink/[0.06] px-2 py-0.5 text-[10.5px] text-ink/60">{x.category}</span>}
                  </td>
                  <td className="px-2 py-2 text-ink/70">{x.eventName ?? channelName(l, x.channel)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-ink/70">{x.quantity ?? ""}</td>
                  <td className="px-2 py-2 text-right font-medium tabular-nums">{formatCents(signed(x), l)}</td>
                  <td className="px-4 py-2 text-right">
                    {x.source === "store" ? (
                      <span className="text-[10.5px] text-ink/45">{tr("From the store", "Da loja")}</span>
                    ) : (
                      <span className="inline-flex gap-1">
                        <button type="button" className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink" aria-label={tr("Edit entry of ", "Editar lançamento de ") + formatCents(x.amount, l)} onClick={() => setEditing(x)}>
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink" aria-label={tr("Delete entry of ", "Apagar lançamento de ") + formatCents(x.amount, l)} onClick={() => void remove(x)}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {!data.entries.length && (
                <tr>
                  <td colSpan={7} className="px-4 py-4 text-[12px] text-ink/50">
                    {tr("No entries match these filters.", "Nenhum lançamento corresponde a estes filtros.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      <Attachments l={l} site={site} events={events} onUpgrade={onUpgrade} />
    </div>
  );
}
