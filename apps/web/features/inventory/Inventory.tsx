"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Package, Plus, Search, Upload } from "lucide-react";
import type { Art, InventoryItem } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";
import { ItemDetail } from "./ItemDetail";
import { ImportDialog } from "../spreadsheets/ImportDialog";
import { ExportMenu } from "../spreadsheets/ExportMenu";
import { badgeLabel, badgeTone, formatCents, parseCents, type ItemList, type ProductPage } from "./model";

/* Business → Stock: items and their variants, what is at home, out at fairs
   and available, low-stock marks, and a detail dialog to move stock with a
   reason, see the history, link the product page and artwork, and set the
   public stock badge. */

export function Inventory({ l, site, artworks, products, onUpgrade }: { l: Lang; site: string; artworks: Art[]; products: ProductPage[]; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [data, setData] = useState<ItemList | null>(null);
  const [q, setQ] = useState("");
  const [low, setLow] = useState(false);
  const [archived, setArchived] = useState(false);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importing, setImporting] = useState(false);

  const load = useCallback(() => {
    const p = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(low && { low: "1" }), ...(archived && { archived: "1" }) });
    return api<ItemList>("/sites/" + site + "/inventory/items?" + p).then(setData, (e: Error) => setError(e.message));
  }, [site, q, low, archived]);
  useEffect(() => void load(), [load]);
  // A notice link (?item=<id>) opens the item.
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("item");
    if (id) setOpen(id);
  }, []);
  const close = () => {
    setOpen(null);
    if (new URLSearchParams(location.search).has("item")) history.replaceState(null, "", "?tab=inventory");
    void load();
  };

  const create = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    const money = (k: string) => {
      const c = parseCents(value(k));
      return c === "invalid" ? undefined : c;
    };
    const price = money("price");
    const cost = money("cost");
    if (price === undefined || cost === undefined) return setError("invalid_amount");
    setBusy(true);
    setError(null);
    try {
      const item = await api<InventoryItem>("/sites/" + site + "/inventory/items", "POST", {
        name: value("name"),
        sku: value("sku"),
        lowStockAt: value("lowStockAt") ? Number(value("lowStockAt")) : null,
        variants: [{ priceCents: price, costCents: cost, initialStock: Number(value("initialStock") || 0), tracked: f.get("tracked") === "on" }],
      });
      setAdding(false);
      await load();
      setOpen(item.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const full = data && data.quota.used >= data.quota.limit;
  const filtered = Boolean(q.trim() || low || archived);
  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow={tr("Business", "Negócio")}
        title={tr("Stock", "Estoque")}
        subtitle={tr(
          "What you have at home, what went to a fair and what is left. Stock only changes through movements, so the history always adds up.",
          "O que você tem em casa, o que foi para a feira e o que sobrou. O estoque só muda por movimentações, então o histórico sempre fecha.",
        )}
        actions={
          <>
            {data && (
              <span className={cn("rounded-full px-3 py-1.5 text-[11.5px]", full ? "bg-butter/60" : "bg-ink/[0.05] text-ink/60")}>
                {tr(`${data.quota.used} of ${data.quota.limit} items`, `${data.quota.used} de ${data.quota.limit} itens`)}
              </span>
            )}
            <button type="button" className={ghostPill} onClick={() => setImporting(true)}>
              <Upload className="h-3.5 w-3.5" /> {tr("Import", "Importar")}
            </button>
            <ExportMenu l={l} site={site} datasets={["items", "movements"]} />
            <button type="button" className={inkPill} disabled={!!full} onClick={() => setAdding(true)} aria-expanded={adding}>
              <Plus className="h-3.5 w-3.5" /> {tr("New item", "Novo item")}
            </button>
          </>
        }
      />
      {importing && <ImportDialog l={l} site={site} target="items" onClose={() => setImporting(false)} onDone={() => void load()} onUpgrade={onUpgrade} />}
      {full && (
        <p className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/75">
          {message(l, "item_limit")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">{message(l, error)}</p>}

      {adding && (
        <form onSubmit={(e) => void create(e)} aria-label={tr("New item", "Novo item")} className="grid gap-3 rounded-[1.2rem] border border-ink/10 bg-ivory p-4 sm:grid-cols-4">
          <label className="sm:col-span-2">
            <span className={label}>{tr("Name", "Nome")}</span>
            <input name="name" required maxLength={120} className={input} placeholder={tr("Print A4 — Moth", "Print A4 — Mariposa")} />
          </label>
          <label>
            <span className={label}>{tr("SKU (optional)", "SKU (opcional)")}</span>
            <input name="sku" maxLength={60} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Units at home", "Unidades em casa")}</span>
            <input name="initialStock" type="number" min={0} max={100000} defaultValue={0} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Price", "Preço")}</span>
            <input name="price" inputMode="decimal" placeholder="0,00" className={input} />
          </label>
          <label>
            <span className={label}>{tr("Unit cost", "Custo unitário")}</span>
            <input name="cost" inputMode="decimal" placeholder="0,00" className={input} />
          </label>
          <label>
            <span className={label}>{tr("Warn at (optional)", "Avisar com (opcional)")}</span>
            <input name="lowStockAt" type="number" min={0} max={100000} className={input} placeholder="5" />
          </label>
          <label className="flex items-end gap-2 pb-2.5 text-[12.5px] text-ink/70">
            <input name="tracked" type="checkbox" defaultChecked /> {tr("Count stock (off for digital)", "Controlar estoque (desligue para digital)")}
          </label>
          <p className="text-[11.5px] text-ink/50 sm:col-span-3">
            {tr("Sizes, materials or colors become variants in the item after it is created.", "Tamanhos, materiais ou cores viram variantes no item depois de criado.")}
          </p>
          <div className="flex justify-end gap-2">
            <button type="button" className={ghostPill} onClick={() => setAdding(false)}>
              {tr("Cancel", "Cancelar")}
            </button>
            <button type="submit" className={inkPill} disabled={busy}>
              {tr("Create item", "Criar item")}
            </button>
          </div>
        </form>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-1.5 rounded-full border border-ink/15 bg-ivory px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-ink/40" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} aria-label={tr("Search items", "Buscar itens")} placeholder={tr("Name or SKU", "Nome ou SKU")} className="w-44 bg-transparent text-[12px] focus:outline-none" />
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-ink/65">
          <input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> {tr("Low or sold out only", "Só baixo ou esgotado")}
        </label>
        <label className="flex items-center gap-1.5 text-[12px] text-ink/65">
          <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} /> {tr("Show archived", "Mostrar arquivados")}
        </label>
      </div>

      {!data ? (
        <p className="text-[12.5px] text-ink/50">{tr("Loading…", "Carregando…")}</p>
      ) : !data.items.length && !filtered ? (
        <EmptyStudio tone="lilac" title={tr("No items yet", "Nenhum item ainda")} body={tr("Add the prints, zines and stickers you sell to know what is left before the next fair.", "Cadastre os prints, zines e adesivos que você vende para saber o que sobrou antes da próxima feira.")}>
          <button type="button" className={inkPill} onClick={() => setAdding(true)}>
            <Package className="h-3.5 w-3.5" /> {tr("New item", "Novo item")}
          </button>
        </EmptyStudio>
      ) : (
        <section className={cn(card, "overflow-x-auto")} aria-label={tr("Items", "Itens")}>
          <table className="w-full min-w-[720px] text-[12.5px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink/45">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{tr("Item", "Item")}</th>
                <th className="px-2 py-2.5 font-semibold">{tr("Status", "Situação")}</th>
                <th className="px-2 py-2.5 text-right font-semibold">{tr("At home", "Em casa")}</th>
                <th className="px-2 py-2.5 text-right font-semibold">{tr("At fairs", "Em feiras")}</th>
                <th className="px-2 py-2.5 text-right font-semibold">{tr("Price", "Preço")}</th>
                <th className="px-4 py-2.5 text-right font-semibold">{tr("Variants", "Variantes")}</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((i) => {
                const prices = i.variants.filter((v) => !v.archived && v.priceCents !== null).map((v) => v.priceCents!);
                const min = Math.min(...prices);
                const max = Math.max(...prices);
                return (
                  <tr key={i.id} className={cn("border-t border-ink/10", i.archived && "text-ink/45")}>
                    <td className="px-4 py-2">
                      <button type="button" className="text-left font-medium hover:underline" onClick={() => setOpen(i.id)}>
                        {i.name}
                      </button>
                      {i.sku && <span className="ml-2 font-mono text-[10.5px] text-ink/45">{i.sku}</span>}
                      {i.archived && <span className="ml-2 text-[10.5px]">{tr("archived", "arquivado")}</span>}
                    </td>
                    <td className="px-2 py-2">
                      <span className={cn("rounded-full px-2 py-0.5 text-[11px]", badgeTone[i.badge])}>{badgeLabel(l, i.badge)}</span>
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{i.badge === "untracked" ? "—" : i.stock}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-ink/65">{i.away || ""}</td>
                    <td className="px-2 py-2 text-right tabular-nums text-ink/70">
                      {prices.length ? (min === max ? formatCents(min, l) : formatCents(min, l) + " – " + formatCents(max, l)) : ""}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums text-ink/60">{i.variants.filter((v) => !v.archived).length}</td>
                  </tr>
                );
              })}
              {!data.items.length && (
                <tr>
                  <td colSpan={6} className="px-4 py-4 text-[12px] text-ink/50">
                    {tr("No items match.", "Nenhum item corresponde.")}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      )}

      {open && <ItemDetail key={open} l={l} site={site} id={open} artworks={artworks} products={products} variantLimit={data?.variantLimit ?? 3} onClose={close} onUpgrade={onUpgrade} />}
    </div>
  );
}
