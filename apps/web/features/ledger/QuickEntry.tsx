"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Minus, Plus, Undo2 } from "lucide-react";
import { ledgerChannels, type LedgerChannel, type LedgerEntry, type LedgerKind, type PlannerEvent } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, input, label } from "../../shared/ui/studio-kit";
import { centsInput, channelName, formatCents, kindName, parseCents, signed, type EntryList } from "./model";
import { productOptions, type ItemList } from "../inventory/model";

/* Business → Quick entry: made for a phone at the fair. Three big buttons,
   the amount with the numeric keypad, and "I'm at fair X" remembered per
   site so every sale lands on the right event. Today's entries can be undone. */

const KINDS: LedgerKind[] = ["sale", "expense", "fee"];
const memory = (site: string) => "doodallery-quick:" + site;

export function QuickEntry({ l, site }: { l: Lang; site: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [kind, setKind] = useState<LedgerKind>("sale");
  const [amount, setAmount] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [description, setDescription] = useState("");
  const [event, setEvent] = useState("");
  const [channel, setChannel] = useState<LedgerChannel>("event");
  const [events, setEvents] = useState<PlannerEvent[]>([]);
  const [today, setToday] = useState<EntryList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<LedgerEntry | null>(null);
  const [products, setProducts] = useState<ReturnType<typeof productOptions>>([]);
  const [product, setProduct] = useState("");

  useEffect(() => {
    // A link from an event ("record a sale here") wins over the remembered fair.
    const fromLink = new URLSearchParams(location.search).get("event");
    const saved = JSON.parse(localStorage.getItem(memory(site)) ?? "{}") as { event?: string; channel?: LedgerChannel };
    setEvent(fromLink ?? saved.event ?? "");
    if (fromLink) localStorage.setItem(memory(site), JSON.stringify({ ...saved, event: fromLink }));
    if (saved.channel) setChannel(saved.channel);
    api<{ events: PlannerEvent[] }>("/sites/" + site + "/planner/events?scope=all&sort=starts_on&dir=desc").then((r) => setEvents(r.events), () => {});
    api<ItemList>("/sites/" + site + "/inventory/items").then((r) => setProducts(productOptions(r.items)), () => {});
  }, [site]);
  const loadToday = useCallback(
    (day?: string) =>
      api<EntryList>("/sites/" + site + "/ledger/entries" + (day ? "?from=" + day + "&to=" + day : "")).then((r) =>
        day ? setToday(r) : api<EntryList>("/sites/" + site + "/ledger/entries?from=" + r.today + "&to=" + r.today).then(setToday),
      ),
    [site],
  );
  useEffect(() => void loadToday().catch((e: Error) => setError(e.message)), [loadToday]);
  const remember = (next: { event?: string; channel?: LedgerChannel }) =>
    localStorage.setItem(memory(site), JSON.stringify({ event, channel, ...next }));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    const cents = parseCents(amount);
    if (cents === "invalid" || cents === null || cents <= 0) return setError("invalid_amount");
    setBusy(true);
    setError(null);
    try {
      const made = await api<LedgerEntry>("/sites/" + site + "/ledger/entries", "POST", {
        kind,
        occurredOn: today?.today,
        amount: cents,
        quantity: kind === "sale" ? quantity : null,
        channel: event ? "event" : channel,
        eventId: event || null,
        variantId: kind === "sale" ? product || null : null,
        description: description.trim(),
      });
      setLast(made);
      setAmount("");
      setQuantity(1);
      setDescription("");
      setProduct("");
      await loadToday(today?.today);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const undo = async (id: string) => {
    await api("/sites/" + site + "/ledger/entries/" + id, "DELETE").catch((err: Error) => setError(err.message));
    if (last?.id === id) setLast(null);
    await loadToday(today?.today);
  };

  const upcoming = events.filter((x) => !x.past || x.id === event);
  return (
    <div className="mx-auto max-w-md space-y-4">
      <form onSubmit={(e) => void save(e)} className={cn(card, "space-y-4 p-4")} aria-label={tr("Quick entry", "Lançamento rápido")}>
        <div role="radiogroup" aria-label={tr("Type", "Tipo")} className="grid grid-cols-3 gap-2">
          {KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              onClick={() => setKind(k)}
              className={cn("rounded-2xl border py-4 text-[15px] font-semibold", kind === k ? "border-ink bg-ink text-paper" : "border-ink/15 bg-paper text-ink/70")}
            >
              {kindName(l, k)}
            </button>
          ))}
        </div>
        {kind === "sale" && products.length > 0 && (
          <label className="block">
            <span className={label}>{tr("Product (optional)", "Produto (opcional)")}</span>
            <select
              value={product}
              onChange={(e) => {
                setProduct(e.target.value);
                // The product price fills an empty amount.
                const p = products.find((x) => x.id === e.target.value);
                if (p?.price && !amount) setAmount(centsInput(p.price * quantity, l));
              }}
              className={input}
            >
              <option value="">{tr("None", "Nenhum")}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                  {p.tracked ? " · " + (p.away > 0 && event ? tr(`${p.away} at fairs`, `${p.away} em feiras`) : tr(`${p.available} at home`, `${p.available} em casa`)) : ""}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className={label}>{tr("Amount", "Valor")}</span>
          <input
            inputMode="decimal"
            autoComplete="off"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="0,00"
            className="w-full rounded-2xl border border-ink/15 bg-paper px-4 py-4 text-center font-display text-[32px] font-semibold tabular-nums focus:border-ink/50 focus:outline-none"
          />
        </label>
        {kind === "sale" && (
          <div className="flex items-center justify-between">
            <span className="text-[12.5px] text-ink/65">{tr("Pieces", "Peças")}</span>
            <div className="flex items-center gap-2">
              <button type="button" aria-label={tr("One less", "Uma a menos")} className="rounded-full border border-ink/15 p-2.5" onClick={() => setQuantity((q) => Math.max(1, q - 1))}>
                <Minus className="h-4 w-4" />
              </button>
              <span aria-live="polite" className="w-8 text-center font-display text-[18px] font-semibold tabular-nums">
                {quantity}
              </span>
              <button type="button" aria-label={tr("One more", "Uma a mais")} className="rounded-full border border-ink/15 p-2.5" onClick={() => setQuantity((q) => Math.min(999, q + 1))}>
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        <label className="block">
          <span className={label}>{tr("I'm at", "Estou em")}</span>
          <select
            value={event}
            onChange={(e) => {
              setEvent(e.target.value);
              remember({ event: e.target.value });
            }}
            className={input}
          >
            <option value="">{tr("No event", "Nenhum evento")}</option>
            {upcoming.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </label>
        {!event && (
          <label className="block">
            <span className={label}>{tr("Channel", "Canal")}</span>
            <select
              value={channel}
              onChange={(e) => {
                setChannel(e.target.value as LedgerChannel);
                remember({ channel: e.target.value as LedgerChannel });
              }}
              className={input}
            >
              {ledgerChannels.filter((c) => c !== "event" && c !== "store").map((c) => (
                <option key={c} value={c}>
                  {channelName(l, c)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="block">
          <span className={label}>{tr("What (optional)", "O quê (opcional)")}</span>
          <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} className={input} placeholder={tr("Print A4, sticker pack…", "Print A4, cartela de adesivos…")} />
        </label>
        {error && <p role="alert" className="text-[12.5px] text-coral">{message(l, error)}</p>}
        <button type="submit" disabled={busy || !today} className="w-full rounded-2xl bg-ink py-4 text-[16px] font-semibold text-paper disabled:opacity-50">
          {tr("Record ", "Lançar ") + kindName(l, kind).toLowerCase()}
        </button>
        {last && (
          <p role="status" className="text-center text-[12.5px] text-ink/65">
            {tr("Recorded: ", "Lançado: ") + kindName(l, last.kind) + " " + formatCents(last.amount, l)}
          </p>
        )}
      </form>

      {today && (
        <section className={cn(card, "p-4")} aria-labelledby="today-title">
          <h3 id="today-title" className="flex items-baseline justify-between font-display text-[15px] font-semibold">
            {tr("Today", "Hoje")}
            <span className="text-[12px] font-normal tabular-nums text-ink/60">
              {tr("revenue ", "receita ") + formatCents(today.totals.revenue, l)} · {tr("profit ", "lucro ") + formatCents(today.totals.profit, l)}
            </span>
          </h3>
          <ul className="mt-2 divide-y divide-ink/10">
            {today.entries.map((x) => (
              <li key={x.id} className="flex items-center gap-2 py-2 text-[12.5px]">
                <span className="w-16 shrink-0 text-ink/55">{kindName(l, x.kind)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {x.description || x.productName || x.eventName || channelName(l, x.channel)}
                  {x.quantity ? " · " + x.quantity + tr(" pcs", " pç") : ""}
                </span>
                <span className="tabular-nums">{formatCents(signed(x), l)}</span>
                {x.source !== "store" && (
                  <button type="button" onClick={() => void undo(x.id)} aria-label={tr("Undo ", "Desfazer ") + formatCents(x.amount, l)} className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink">
                    <Undo2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            ))}
            {!today.entries.length && <li className="py-2 text-[12px] text-ink/50">{tr("Nothing recorded today yet.", "Nada lançado hoje ainda.")}</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
