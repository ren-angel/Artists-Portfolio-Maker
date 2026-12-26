"use client";
import { useCallback, useEffect, useState } from "react";
import { PackageCheck, PackagePlus } from "lucide-react";
import type { KitLine, LedgerEntry } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { productOptions, type ItemList } from "./model";

/* The fair kit of one event, inside its planner dialog: send units from
   home, then check the kit back in. The check-in suggests "sold" from the
   sales recorded for this event with a product, and the rest as "back";
   the artist corrects it and every unit still out must be accounted for. */

type Count = { back: number; sold: number; lost: number };

export function EventKit({ l, site, event, closed }: { l: Lang; site: string; event: string; closed: boolean }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const base = "/sites/" + site + "/inventory/kits/" + event;
  const [lines, setLines] = useState<KitLine[] | null>(null);
  const [items, setItems] = useState<ItemList["items"]>([]);
  const [mode, setMode] = useState<"send" | "check" | null>(null);
  const [send, setSend] = useState<Record<string, number>>({});
  const [check, setCheck] = useState<Record<string, Count>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => api<{ lines: KitLine[] }>(base).then((r) => setLines(r.lines), (e: Error) => setError(e.message)), [base]);
  useEffect(() => void load(), [load]);

  const openSend = async () => {
    setError(null);
    const r = await api<ItemList>("/sites/" + site + "/inventory/items").catch((e: Error) => (setError(e.message), null));
    if (!r) return;
    setItems(r.items);
    setSend({});
    setMode("send");
  };
  const openCheck = async () => {
    setError(null);
    // Suggest what sold from the sales recorded at this event with a product.
    const result = await api<{ entries: LedgerEntry[] }>("/sites/" + site + "/ledger/events/" + event).catch(() => ({ entries: [] as LedgerEntry[] }));
    const soldBy = (v: string) =>
      result.entries.filter((x) => x.variantId === v).reduce((n, x) => n + (x.kind === "sale" ? (x.quantity ?? 1) : x.kind === "refund" ? -(x.quantity ?? 1) : 0), 0);
    setCheck(
      Object.fromEntries(
        (lines ?? [])
          .filter((x) => x.away > 0)
          .map((x) => {
            const sold = Math.max(0, Math.min(x.away, soldBy(x.variantId) - x.sold));
            return [x.variantId, { sold, back: x.away - sold, lost: 0 }];
          }),
      ),
    );
    setMode("check");
  };
  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const r =
        mode === "send"
          ? await api<{ lines: KitLine[] }>(base + "/send", "POST", {
              lines: Object.entries(send)
                .filter(([, n]) => n > 0)
                .map(([variantId, quantity]) => ({ variantId, quantity })),
            })
          : await api<{ lines: KitLine[] }>(base + "/return", "POST", {
              lines: Object.entries(check).map(([variantId, c]) => ({ variantId, ...c })),
            });
      setLines(r.lines);
      setMode(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (!lines) return null;
  const out = lines.filter((x) => x.away > 0);
  const options = productOptions(items).filter((o) => o.tracked);
  const num = "w-16 rounded-lg border border-ink/15 bg-paper px-2 py-1 text-right tabular-nums text-[12.5px]";

  return (
    <section aria-label={tr("Fair kit", "Kit da feira")}>
      <p className="mb-1.5 block text-[10px] font-semibold uppercase tracking-[0.16em] text-ink/45">{tr("Fair kit", "Kit da feira")}</p>
      {lines.length > 0 ? (
        <table className="w-full text-[12px]">
          <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink/45">
            <tr>
              <th className="py-1 font-semibold">{tr("Item", "Item")}</th>
              <th className="py-1 text-right font-semibold">{tr("Sent", "Enviado")}</th>
              <th className="py-1 text-right font-semibold">{tr("Sold", "Vendido")}</th>
              <th className="py-1 text-right font-semibold">{tr("Lost", "Perdido")}</th>
              <th className="py-1 text-right font-semibold">{tr("Still out", "Ainda fora")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((x) => (
              <tr key={x.variantId} className="border-t border-ink/10">
                <td className="py-1">
                  {x.itemName}
                  {x.variantLabel && <span className="text-ink/55"> ({x.variantLabel})</span>}
                </td>
                <td className="py-1 text-right tabular-nums">{x.sent}</td>
                <td className="py-1 text-right tabular-nums">{x.sold}</td>
                <td className="py-1 text-right tabular-nums">{x.lost}</td>
                <td className={cn("py-1 text-right tabular-nums", x.away > 0 && "font-semibold")}>{x.away}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="text-[12px] text-ink/50">{tr("Nothing sent to this fair yet.", "Nada enviado para esta feira ainda.")}</p>
      )}

      {mode === "send" && (
        <div className="mt-2 space-y-1.5 rounded-xl border border-ink/10 bg-paper p-3" role="group" aria-label={tr("Send items", "Enviar itens")}>
          {options.length ? (
            options.map((o) => (
              <label key={o.id} className="flex items-center justify-between gap-3 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                <span className="text-[11px] text-ink/50">{tr(`${o.available} at home`, `${o.available} em casa`)}</span>
                <input
                  type="number"
                  min={0}
                  max={o.available}
                  aria-label={tr("Units of ", "Unidades de ") + o.label}
                  value={send[o.id] ?? ""}
                  onChange={(e) => setSend((s) => ({ ...s, [o.id]: Number(e.target.value) }))}
                  className={num}
                />
              </label>
            ))
          ) : (
            <p className="text-[12px] text-ink/50">{tr("Add items in Stock first.", "Cadastre itens em Estoque primeiro.")}</p>
          )}
        </div>
      )}
      {mode === "check" && (
        <div className="mt-2 space-y-1.5 rounded-xl border border-ink/10 bg-paper p-3" role="group" aria-label={tr("Check kit in", "Conferir kit")}>
          <p className="text-[11.5px] text-ink/55">
            {tr("Sold is suggested from the sales you recorded here with a product.", "O vendido é sugerido pelas vendas lançadas aqui com produto.")}
          </p>
          {out.map((x) => {
            const c = check[x.variantId] ?? { back: x.away, sold: 0, lost: 0 };
            const name = x.itemName + (x.variantLabel ? " (" + x.variantLabel + ")" : "");
            const set = (k: keyof Count, v: number) => setCheck((s) => ({ ...s, [x.variantId]: { ...c, [k]: Math.max(0, v) } }));
            const ok = c.back + c.sold + c.lost === x.away;
            return (
              <div key={x.variantId} className="flex flex-wrap items-center gap-2 text-[12.5px]">
                <span className="min-w-0 flex-1 truncate">
                  {name} <span className="text-ink/50">· {tr(`${x.away} out`, `${x.away} fora`)}</span>
                </span>
                {(["back", "sold", "lost"] as const).map((k) => (
                  <label key={k} className="flex items-center gap-1 text-[11.5px] text-ink/60">
                    {{ back: tr("Back", "Voltou"), sold: tr("Sold", "Vendido"), lost: tr("Lost", "Perdido") }[k]}
                    <input type="number" min={0} max={x.away} aria-label={{ back: tr("Back", "Voltou"), sold: tr("Sold", "Vendido"), lost: tr("Lost", "Perdido") }[k] + " · " + name} value={c[k]} onChange={(e) => set(k, Number(e.target.value))} className={num} />
                  </label>
                ))}
                {!ok && <span className="text-[11px] text-[#8a2f25]">{tr(`must add up to ${x.away}`, `precisa somar ${x.away}`)}</span>}
              </div>
            );
          })}
        </div>
      )}
      {error && <p role="alert" className="mt-1.5 text-[12px] text-coral">{message(l, error)}</p>}
      <div className="mt-2 flex flex-wrap gap-2">
        {mode ? (
          <>
            <button type="button" className="rounded-full border border-ink/15 px-3 py-1.5 text-[12px] hover:border-ink/40" onClick={() => setMode(null)}>
              {tr("Cancel", "Cancelar")}
            </button>
            <button type="button" disabled={busy} className="rounded-full bg-ink px-3 py-1.5 text-[12px] text-paper disabled:opacity-50" onClick={() => void submit()}>
              {mode === "send" ? tr("Send to fair", "Enviar para a feira") : tr("Confirm check-in", "Confirmar conferência")}
            </button>
          </>
        ) : (
          <>
            {!closed && (
              <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 text-[12px] hover:border-ink/40" onClick={() => void openSend()}>
                <PackagePlus className="h-3.5 w-3.5" /> {tr("Send items", "Enviar itens")}
              </button>
            )}
            {out.length > 0 && (
              <button type="button" className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 px-3 py-1.5 text-[12px] hover:border-ink/40" onClick={() => void openCheck()}>
                <PackageCheck className="h-3.5 w-3.5" /> {tr("Check kit in", "Conferir kit")}
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
