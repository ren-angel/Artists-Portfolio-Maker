"use client";
import { useMemo, useState, type KeyboardEvent } from "react";
import { ArrowDown, ArrowUp, Maximize2 } from "lucide-react";
import { eventMoves, type PlannerEvent } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card } from "../../shared/ui/studio-kit";
import { centsInput, formatCents, parseCents, PAYMENT_NAMES, statusName, STATUS_TONE, type Patch } from "./model";
import type { Events } from "./use-events";

/* Spreadsheet view: sort by any column and edit cells in place. Each cell
   saves when it loses focus or on Enter; Escape restores the saved value. */

type Column = "name" | "status" | "startsOn" | "endsOn" | "city" | "applicationCloses" | "boothPrice" | "boothSize" | "paymentStatus";
const cellInput =
  "w-full min-w-0 rounded-md border border-transparent bg-transparent px-1.5 py-1 text-[12.5px] text-ink hover:border-ink/15 focus:border-ink/40 focus:bg-paper focus:outline-none";

function TextCell({ value, onSave, label, required }: { value: string; onSave: (v: string) => void; label: string; required?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== value && (!required || draft.trim())) onSave(draft.trim());
    setDraft(null);
  };
  return (
    <input
      aria-label={label}
      className={cellInput}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e: KeyboardEvent<HTMLInputElement>) => {
        if (e.key === "Enter") e.currentTarget.blur();
        if (e.key === "Escape") {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

function DateCell({ value, onSave, label }: { value: string | null; onSave: (v: string | null) => void; label: string }) {
  return (
    <input
      type="date"
      aria-label={label}
      className={cn(cellInput, "w-[8.6rem] font-mono text-[11.5px]")}
      defaultValue={value ?? ""}
      key={value ?? ""}
      onBlur={(e) => {
        const v = e.target.value || null;
        if (v !== value) onSave(v);
      }}
    />
  );
}

function MoneyCell({ value, onSave, label, l, onInvalid }: { value: number | null; onSave: (v: number | null) => void; label: string; l: Lang; onInvalid: () => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      inputMode="decimal"
      aria-label={label}
      className={cn(cellInput, "w-24 text-right tabular-nums")}
      value={draft ?? centsInput(value, l)}
      placeholder="–"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (draft !== null) {
          const cents = parseCents(draft);
          if (cents === "invalid") onInvalid();
          else if (cents !== value) onSave(cents);
        }
        setDraft(null);
      }}
      onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
    />
  );
}

export function EventSheet({ l, events, store, onOpen }: { l: Lang; events: PlannerEvent[]; store: Events; onOpen: (id: string) => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [sort, setSort] = useState<{ by: Column; dir: 1 | -1 }>({ by: "startsOn", dir: 1 });
  const rows = useMemo(() => {
    const key = (e: PlannerEvent): string | number | null => {
      const v = e[sort.by];
      return typeof v === "string" ? v.toLowerCase() : v;
    };
    return [...events].sort((a, b) => {
      const x = key(a), y = key(b);
      if (x === y) return a.name.localeCompare(b.name);
      if (x === null || x === "") return 1; // empty cells stay at the bottom
      if (y === null || y === "") return -1;
      return (x < y ? -1 : 1) * sort.dir;
    });
  }, [events, sort]);
  const save = (id: string, change: Patch) => void store.patch(id, change);
  const head = (by: Column, text: string, className = "") => (
    <th scope="col" className={cn("px-2 py-2 text-left font-semibold", className)} aria-sort={sort.by === by ? (sort.dir === 1 ? "ascending" : "descending") : "none"}>
      <button
        type="button"
        className="inline-flex items-center gap-1 uppercase tracking-[0.12em] hover:text-ink"
        onClick={() => setSort((s) => ({ by, dir: s.by === by ? (s.dir === 1 ? -1 : 1) : 1 }))}
      >
        {text}
        {sort.by === by && (sort.dir === 1 ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
      </button>
    </th>
  );
  return (
    <div className={cn(card, "overflow-x-auto")}>
      <table className="w-full min-w-[1080px] border-collapse text-[12.5px]">
        <thead className="border-b border-ink/10 text-[9.5px] text-ink/45">
          <tr>
            {head("name", tr("Event", "Evento"), "min-w-[200px]")}
            {head("status", "Status")}
            {head("startsOn", tr("Starts", "Início"))}
            {head("endsOn", tr("Ends", "Fim"))}
            {head("city", tr("City", "Cidade"))}
            {head("applicationCloses", tr("Applications close", "Inscrição até"))}
            {head("boothPrice", tr("Booth", "Estande"), "text-right")}
            {head("boothSize", tr("Table", "Mesa"))}
            {head("paymentStatus", tr("Payment", "Pagamento"))}
            <th scope="col" className="w-10 px-2">
              <span className="sr-only">{tr("Open", "Abrir")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((e) => {
            const moves = eventMoves(e.status, e);
            return (
              <tr key={e.id} className={cn("border-b border-ink/[0.06] last:border-0", e.past && "text-ink/60")}>
                <td className="px-1 py-1">
                  <TextCell value={e.name} label={tr("Event name", "Nome do evento")} required onSave={(name) => save(e.id, { name })} />
                </td>
                <td className="px-1 py-1">
                  <select
                    aria-label={tr("Status of ", "Status de ") + e.name}
                    value={e.status}
                    disabled={!moves.length}
                    onChange={(x) => void store.move(e.id, x.target.value as PlannerEvent["status"])}
                    className={cn("rounded-full border-0 px-2.5 py-1 text-[11.5px] font-medium focus:outline-2 focus:outline-ink/40", STATUS_TONE[e.status])}
                  >
                    <option value={e.status}>{statusName(l, e.status)}</option>
                    {moves.map((s) => (
                      <option key={s} value={s}>
                        → {statusName(l, s)}
                      </option>
                    ))}
                  </select>
                </td>
                <td className="px-1 py-1">
                  <DateCell value={e.startsOn} label={tr("Start date", "Data de início")} onSave={(startsOn) => save(e.id, { startsOn })} />
                </td>
                <td className="px-1 py-1">
                  <DateCell value={e.endsOn} label={tr("End date", "Data de fim")} onSave={(endsOn) => save(e.id, { endsOn })} />
                </td>
                <td className="px-1 py-1">
                  <TextCell value={e.city} label={tr("City", "Cidade")} onSave={(city) => save(e.id, { city })} />
                </td>
                <td className="px-1 py-1">
                  <DateCell
                    value={e.applicationCloses}
                    label={tr("Applications close", "Inscrição até")}
                    onSave={(applicationCloses) => save(e.id, { applicationCloses })}
                  />
                </td>
                <td className="px-1 py-1 text-right">
                  <MoneyCell
                    l={l}
                    value={e.boothPrice}
                    label={tr("Booth price", "Preço do estande")}
                    onSave={(boothPrice) => save(e.id, { boothPrice })}
                    onInvalid={() => store.setError("invalid_amount")}
                  />
                </td>
                <td className="w-28 px-1 py-1">
                  <TextCell value={e.boothSize} label={tr("Table size", "Tamanho da mesa")} onSave={(boothSize) => save(e.id, { boothSize })} />
                </td>
                <td className="px-1 py-1">
                  <select
                    aria-label={tr("Payment", "Pagamento")}
                    value={e.paymentStatus}
                    onChange={(x) => save(e.id, { paymentStatus: x.target.value as PlannerEvent["paymentStatus"] })}
                    className={cn(cellInput, "w-auto min-w-[9.5rem]")}
                  >
                    {(["none", "pending", "paid"] as const).map((p) => (
                      <option key={p} value={p}>
                        {PAYMENT_NAMES[p][l === "en" ? 0 : 1]}
                      </option>
                    ))}
                  </select>
                  {e.paidAmount !== null && e.paymentStatus === "paid" && (
                    <span className="block px-1.5 text-[10.5px] text-ink/45">{formatCents(e.paidAmount, l, e.currency)}</span>
                  )}
                </td>
                <td className="px-1 py-1">
                  <button
                    type="button"
                    onClick={() => onOpen(e.id)}
                    aria-label={tr("Open ", "Abrir ") + e.name}
                    className="grid h-7 w-7 place-items-center rounded-full text-ink/45 hover:bg-ink/[0.06] hover:text-ink"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
