"use client";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Archive, ArchiveRestore, Pencil, Plus, Trash2, X } from "lucide-react";
import { manualMovementKinds, variantLabel, type Art, type InventoryItem, type InventoryMovement, type InventoryVariant, type ManualMovementKind } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";
import { badgeLabel, badgeTone, centsInput, formatCents, kindLabel, parseCents, type ProductPage } from "./model";

/* One stock item: its fields and links, variants with what is at home, out
   at fairs and available, a form to move stock with a reason, and the
   history of every movement. */

export function ItemDetail({
  l,
  site,
  id,
  artworks,
  products,
  variantLimit,
  onClose,
  onUpgrade,
}: {
  l: Lang;
  site: string;
  id: string;
  artworks: Art[];
  products: ProductPage[];
  variantLimit: number;
  onClose: () => void;
  onUpgrade: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const base = "/sites/" + site + "/inventory/items/" + id;
  const [item, setItem] = useState<InventoryItem | null>(null);
  const [history, setHistory] = useState<InventoryMovement[]>([]);
  const [editing, setEditing] = useState<InventoryVariant | "new" | null>(null);
  const [kind, setKind] = useState<ManualMovementKind>("receipt");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(
    () => api<{ movements: InventoryMovement[] }>("/sites/" + site + "/inventory/movements?item=" + id).then((r) => setHistory(r.movements)),
    [site, id],
  );
  useEffect(() => {
    api<InventoryItem>(base).then(setItem, (e: Error) => setError(e.message));
    void loadHistory();
  }, [base, loadHistory]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [onClose]);

  const run = async (work: () => Promise<InventoryItem | unknown>) => {
    setBusy(true);
    setError(null);
    try {
      const r = await work();
      if (r && typeof r === "object" && "variants" in r) setItem(r as InventoryItem);
      await loadHistory();
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  if (!item)
    return (
      <Shell l={l} title={tr("Item", "Item")} onClose={onClose}>
        <p className="p-5 text-[12.5px] text-ink/55">{error ? message(l, error) : tr("Loading…", "Carregando…")}</p>
      </Shell>
    );

  const live = item.variants.filter((v) => !v.archived);
  const tracked = live.filter((v) => v.tracked);
  const saveFields = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    void run(() =>
      api<InventoryItem>(base, "PATCH", {
        version: item.version,
        name: value("name"),
        sku: value("sku"),
        lowStockAt: value("lowStockAt") ? Number(value("lowStockAt")) : null,
        stockVisibility: value("stockVisibility"),
        pageId: value("pageId") || null,
        artId: value("artId") || null,
        notes: value("notes"),
      }),
    );
  };
  const saveVariant = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const value = (k: string) => String(f.get(k) ?? "").trim();
    const price = parseCents(value("price"));
    const cost = parseCents(value("cost"));
    if (price === "invalid" || cost === "invalid") return setError("invalid_amount");
    const body = {
      options: { size: value("size"), material: value("material"), color: value("color") },
      sku: value("sku"),
      priceCents: price,
      costCents: cost,
      tracked: f.get("tracked") === "on",
    };
    const ok = await run(() =>
      editing === "new"
        ? api<InventoryItem>(base + "/variants", "POST", { ...body, initialStock: Number(value("initialStock") || 0) })
        : api<InventoryItem>(base + "/variants/" + (editing as InventoryVariant).id, "PATCH", { ...body, version: (editing as InventoryVariant).version }),
    );
    if (ok) setEditing(null);
  };
  const move = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const n = Number(f.get("quantity"));
    const variantId = String(f.get("variantId"));
    const note = String(f.get("note") ?? "").trim();
    const ok = await run(() =>
      api<InventoryItem>("/sites/" + site + "/inventory/movements", "POST", kind === "adjustment" ? { kind, variantId, counted: n, note } : { kind, variantId, quantity: n, note }),
    );
    if (ok) form.reset();
  };
  const variantName = (v: InventoryVariant) => variantLabel(v.options) || tr("Standard", "Padrão");

  return (
    <Shell l={l} title={item.name} onClose={onClose}>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
        <p className="flex flex-wrap items-center gap-2 text-[12px] text-ink/65">
          <span className={cn("rounded-full px-2 py-0.5 text-[11px]", badgeTone[item.badge])}>{badgeLabel(l, item.badge)}</span>
          {item.badge !== "untracked" && (
            <span>
              {tr(`${item.stock} at home · ${item.away} at fairs · ${item.available} available`, `${item.stock} em casa · ${item.away} em feiras · ${item.available} disponíveis`)}
            </span>
          )}
          {item.archived && <span>· {tr("archived", "arquivado")}</span>}
        </p>
        {error && (
          <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-3 py-2 text-[12.5px]">
            {message(l, error)}
            {(error === "variant_limit" || error === "item_limit") && (
              <button type="button" className="ml-1 underline underline-offset-2" onClick={onUpgrade}>
                {tr("See plans", "Ver planos")}
              </button>
            )}
          </p>
        )}

        <section aria-label={tr("Variants", "Variantes")}>
          <div className="mb-2 flex items-center justify-between">
            <p className={label}>{tr(`Variants · ${live.length} of ${variantLimit}`, `Variantes · ${live.length} de ${variantLimit}`)}</p>
            <button type="button" className={ghostPill} disabled={live.length >= variantLimit} onClick={() => setEditing("new")}>
              <Plus className="h-3.5 w-3.5" /> {tr("Add variant", "Adicionar variante")}
            </button>
          </div>
          <table className="w-full text-[12.5px]">
            <thead className="text-left text-[10.5px] uppercase tracking-wider text-ink/45">
              <tr>
                <th className="py-1.5 font-semibold">{tr("Variant", "Variante")}</th>
                <th className="py-1.5 text-right font-semibold">{tr("Price", "Preço")}</th>
                <th className="py-1.5 text-right font-semibold">{tr("Cost", "Custo")}</th>
                <th className="py-1.5 text-right font-semibold">{tr("At home", "Em casa")}</th>
                <th className="py-1.5 text-right font-semibold">{tr("At fairs", "Em feiras")}</th>
                <th className="py-1.5" />
              </tr>
            </thead>
            <tbody>
              {item.variants.map((v) => (
                <tr key={v.id} className={cn("border-t border-ink/10", v.archived && "text-ink/40")}>
                  <td className="py-1.5">
                    {variantName(v)}
                    {v.sku && <span className="ml-1.5 font-mono text-[10.5px] text-ink/45">{v.sku}</span>}
                    {!v.tracked && <span className="ml-1.5 text-[10.5px] text-ink/45">{tr("not counted", "sem contagem")}</span>}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{formatCents(v.priceCents, l)}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink/60">{formatCents(v.costCents, l)}</td>
                  <td className="py-1.5 text-right tabular-nums">{v.tracked ? v.stock : "—"}</td>
                  <td className="py-1.5 text-right tabular-nums text-ink/60">{v.away || ""}</td>
                  <td className="py-1.5 text-right">
                    <button type="button" className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink" aria-label={tr("Edit variant ", "Editar variante ") + variantName(v)} onClick={() => setEditing(v)}>
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      className="rounded-full p-1.5 text-ink/45 hover:bg-ink/5 hover:text-ink"
                      aria-label={(v.archived ? tr("Restore variant ", "Restaurar variante ") : tr("Archive variant ", "Arquivar variante ")) + variantName(v)}
                      onClick={() => void run(() => api<InventoryItem>(base + "/variants/" + v.id, "PATCH", { version: v.version, archived: !v.archived }))}
                    >
                      {v.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {editing && (
            <form
              key={editing === "new" ? "new" : editing.id}
              onSubmit={(e) => void saveVariant(e)}
              aria-label={editing === "new" ? tr("New variant", "Nova variante") : tr("Edit variant", "Editar variante")}
              className="mt-3 grid gap-2.5 rounded-xl border border-ink/10 bg-paper p-3 sm:grid-cols-4"
            >
              {(["size", "material", "color"] as const).map((k) => (
                <label key={k}>
                  <span className={label}>{{ size: tr("Size", "Tamanho"), material: tr("Material", "Material"), color: tr("Color", "Cor") }[k]}</span>
                  <input name={k} maxLength={40} defaultValue={editing === "new" ? "" : (editing.options[k] ?? "")} className={input} />
                </label>
              ))}
              <label>
                <span className={label}>SKU</span>
                <input name="sku" maxLength={60} defaultValue={editing === "new" ? "" : editing.sku} className={input} />
              </label>
              <label>
                <span className={label}>{tr("Price", "Preço")}</span>
                <input name="price" inputMode="decimal" defaultValue={editing === "new" ? "" : centsInput(editing.priceCents, l)} className={input} />
              </label>
              <label>
                <span className={label}>{tr("Unit cost", "Custo unitário")}</span>
                <input name="cost" inputMode="decimal" defaultValue={editing === "new" ? "" : centsInput(editing.costCents, l)} className={input} />
              </label>
              {editing === "new" && (
                <label>
                  <span className={label}>{tr("Units at home", "Unidades em casa")}</span>
                  <input name="initialStock" type="number" min={0} max={100000} defaultValue={0} className={input} />
                </label>
              )}
              <label className="flex items-end gap-2 pb-2.5 text-[12px] text-ink/70">
                <input name="tracked" type="checkbox" defaultChecked={editing === "new" ? true : editing.tracked} /> {tr("Count stock", "Controlar estoque")}
              </label>
              <div className="flex items-end justify-end gap-2 sm:col-span-4">
                <button type="button" className={ghostPill} onClick={() => setEditing(null)}>
                  {tr("Cancel", "Cancelar")}
                </button>
                <button type="submit" className={inkPill} disabled={busy}>
                  {tr("Save variant", "Salvar variante")}
                </button>
              </div>
            </form>
          )}
        </section>

        {tracked.length > 0 && (
          <section aria-label={tr("Move stock", "Movimentar estoque")}>
            <p className={label}>{tr("Move stock", "Movimentar estoque")}</p>
            <form onSubmit={(e) => void move(e)} className="grid gap-2.5 sm:grid-cols-[1.2fr_1.2fr_.7fr_1.5fr_auto]">
              <select name="variantId" aria-label={tr("Variant", "Variante")} className={input} hidden={tracked.length === 1} defaultValue={tracked[0].id}>
                {tracked.map((v) => (
                  <option key={v.id} value={v.id}>
                    {variantName(v)}
                  </option>
                ))}
              </select>
              <select aria-label={tr("Reason", "Motivo")} value={kind} onChange={(e) => setKind(e.target.value as ManualMovementKind)} className={input}>
                {manualMovementKinds.map((k) => (
                  <option key={k} value={k}>
                    {k === "adjustment" ? tr("Recount", "Recontagem") : kindLabel(l, k)}
                  </option>
                ))}
              </select>
              <input name="quantity" type="number" required min={kind === "adjustment" ? 0 : 1} max={100000} aria-label={kind === "adjustment" ? tr("Counted at home", "Contado em casa") : tr("Quantity", "Quantidade")} placeholder={kind === "adjustment" ? tr("Counted", "Contado") : tr("Qty", "Qtd.")} className={input} />
              <input name="note" maxLength={300} aria-label={tr("Note", "Observação")} placeholder={tr("Note (optional)", "Observação (opcional)")} className={input} />
              <button type="submit" className={inkPill} disabled={busy}>
                {tr("Record", "Registrar")}
              </button>
            </form>
            <p className="mt-1.5 text-[11px] text-ink/45">
              {tr(
                "Sales come from Sales and metrics, and fair kits from the event. A recount records the difference to what you counted.",
                "Vendas vêm de Vendas e métricas, e kits de feira, do evento. A recontagem registra a diferença para o que você contou.",
              )}
            </p>
          </section>
        )}

        <form onSubmit={saveFields} aria-label={tr("Item details", "Detalhes do item")} className="grid gap-3 sm:grid-cols-2">
          <label>
            <span className={label}>{tr("Name", "Nome")}</span>
            <input name="name" required maxLength={120} defaultValue={item.name} className={input} />
          </label>
          <label>
            <span className={label}>SKU</span>
            <input name="sku" maxLength={60} defaultValue={item.sku} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Warn when available is at or below", "Avisar quando o disponível chegar a")}</span>
            <input name="lowStockAt" type="number" min={0} max={100000} defaultValue={item.lowStockAt ?? ""} className={input} />
          </label>
          <label>
            <span className={label}>{tr("Stock on the public page", "Estoque na página pública")}</span>
            <select name="stockVisibility" defaultValue={item.stockVisibility} className={input}>
              <option value="hidden">{tr("Hidden", "Oculto")}</option>
              <option value="badge">{tr("Badge (in stock, low, sold out)", "Selo (em estoque, baixo, esgotado)")}</option>
              <option value="exact">{tr("Exact number", "Número exato")}</option>
            </select>
          </label>
          <label>
            <span className={label}>{tr("Product page", "Página de produto")}</span>
            <select name="pageId" defaultValue={item.pageId ?? ""} className={input}>
              <option value="">{tr("None", "Nenhuma")}</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className={label}>{tr("Artwork from the library", "Obra da biblioteca")}</span>
            <select name="artId" defaultValue={item.artId ?? ""} className={input}>
              <option value="">{tr("None", "Nenhuma")}</option>
              {artworks.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.title || tr("Untitled", "Sem título")}
                </option>
              ))}
            </select>
          </label>
          <label className="sm:col-span-2">
            <span className={label}>{tr("Notes", "Notas")}</span>
            <textarea name="notes" maxLength={1000} rows={2} defaultValue={item.notes} className={input} />
          </label>
          <p className="text-[11px] text-ink/45 sm:col-span-2">
            {tr("The public badge appears once public stock blocks arrive; the setting is kept until then.", "O selo público aparece quando os blocos públicos de estoque chegarem; a escolha fica guardada até lá.")}
          </p>
          <div className="flex justify-end sm:col-span-2">
            <button type="submit" className={inkPill} disabled={busy}>
              {tr("Save item", "Salvar item")}
            </button>
          </div>
        </form>

        <section aria-label={tr("History", "Histórico")}>
          <p className={label}>{tr("History", "Histórico")}</p>
          {history.length ? (
            <ol className="max-h-56 divide-y divide-ink/10 overflow-y-auto text-[12px]">
              {history.map((m) => (
                <li key={m.id} className="flex flex-wrap gap-x-3 py-1.5">
                  <time dateTime={m.createdAt} className="w-32 shrink-0 tabular-nums text-ink/50">
                    {new Date(m.createdAt).toLocaleString(l, { dateStyle: "short", timeStyle: "short" })}
                  </time>
                  <span className="w-36 shrink-0">{kindLabel(l, m.kind)}</span>
                  <span className={cn("w-12 shrink-0 text-right tabular-nums", m.dStock < 0 && "text-[#8a2f25]")}>
                    {m.dStock > 0 ? "+" + m.dStock : m.dStock || ""}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-ink/60">
                    {[m.variantLabel, m.eventName, m.note, m.actor === "system" ? tr("automatic", "automático") : ""].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-[12px] text-ink/50">{tr("No movements yet.", "Nenhuma movimentação ainda.")}</p>
          )}
        </section>
      </div>

      <footer className="flex flex-wrap items-center gap-2 border-t border-ink/10 px-5 py-3">
        <button
          type="button"
          className="inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-[12px] text-[#8a2f25] hover:bg-coral/10"
          onClick={() => {
            if (!confirm(tr("Delete this item? Only items with no history can be deleted.", "Apagar este item? Só itens sem histórico podem ser apagados."))) return;
            void run(() => api(base, "DELETE")).then((ok) => ok && onClose());
          }}
        >
          <Trash2 className="h-3.5 w-3.5" /> {tr("Delete", "Apagar")}
        </button>
        <button type="button" className={ghostPill} onClick={() => void run(() => api<InventoryItem>(base, "PATCH", { version: item.version, archived: !item.archived }))}>
          {item.archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
          {item.archived ? tr("Restore item", "Restaurar item") : tr("Archive item", "Arquivar item")}
        </button>
        <button type="button" className={cn(inkPill, "ml-auto")} onClick={onClose}>
          {tr("Done", "Concluir")}
        </button>
      </footer>
    </Shell>
  );
}

function Shell({ l, title, onClose, children }: { l: Lang; title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-2 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="item-title">
      <button type="button" aria-label={l === "en" ? "Close" : "Fechar"} className="absolute inset-0 bg-ink/45 backdrop-blur-sm" onClick={onClose} />
      <div className="u-pop relative flex max-h-[92vh] w-full max-w-[860px] flex-col overflow-hidden rounded-[1.5rem] border border-ink/10 bg-ivory shadow-2xl">
        <header className="flex items-start gap-3 border-b border-ink/10 px-5 py-4">
          <h2 id="item-title" className="min-w-0 flex-1 truncate font-display text-[19px] font-semibold tracking-tight">
            {title}
          </h2>
          <button type="button" onClick={onClose} aria-label={l === "en" ? "Close" : "Fechar"} className="rounded-full p-2 text-ink/50 hover:bg-ink/5 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}
