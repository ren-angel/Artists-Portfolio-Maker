"use client";
import type { Draft } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import type { Update } from "../studio/use-draft";
import { cn } from "../../shared/lib/cn";
import { card, input, label } from "../../shared/ui/studio-kit";

/* Storefront settings. Products are pages of kind "product"; this decides
   whether the "Shop catalog" section lists them or shows only a button to
   the artist's own store. Payment, shipping and refunds stay external. */
export function ShopSettings({ d, update, l }: { d: Draft; update: Update; l: Lang }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const shop = d.shop;
  const set = (fn: (s: Draft["shop"]) => void) => update((x) => fn(x.shop));
  return (
    <section className={cn(card, "mb-6 space-y-4 p-5")} aria-label={tr("Store settings", "Configurações da lojinha")}>
      <div>
        <h2 className="font-display text-[18px] font-semibold">{tr("Store settings", "Configurações da lojinha")}</h2>
        <p className="mt-1 text-[12.5px] text-ink/55">
          {tr(
            "Add a \"Shop catalog\" section to any page. Buy buttons send visitors to each product's checkout; unavailable products show their state without a buy button.",
            "Adicione uma seção \"Catálogo da lojinha\" a qualquer página. Os botões de compra levam ao checkout de cada produto; produtos indisponíveis mostram o estado sem botão de compra.",
          )}
        </p>
      </div>
      <fieldset className="flex flex-wrap gap-2" aria-label={tr("Store mode", "Modo da lojinha")}>
        {(
          [
            ["catalog", ["Full catalog here", "Catálogo completo aqui"]],
            ["external", ["Only a button to my store", "Só um botão para minha loja"]],
          ] as const
        ).map(([mode, text]) => (
          <label key={mode} className={cn("cursor-pointer rounded-full border px-3 py-1.5 text-[12.5px]", shop.mode === mode ? "border-ink bg-ink text-paper" : "border-ink/15")}>
            <input type="radio" name="shop-mode" className="sr-only" checked={shop.mode === mode} onChange={() => set((s) => void (s.mode = mode))} />
            {tr(text[0], text[1])}
          </label>
        ))}
      </fieldset>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block">
          <span className={label}>{tr("My store (https)", "Minha loja (https)")}</span>
          <input className={input} type="url" placeholder="https://" value={shop.url} onChange={(e) => set((s) => void (s.url = e.target.value.trim()))} />
        </label>
        <label className="block">
          <span className={label}>{tr("Button text", "Texto do botão")}</span>
          <input
            className={input}
            maxLength={60}
            placeholder={tr("Visit my store", "Visitar minha loja")}
            value={shop.label}
            onChange={(e) => set((s) => void (s.label = e.target.value))}
          />
        </label>
      </div>
    </section>
  );
}
