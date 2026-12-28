"use client";
import { useState } from "react";
import { STORE_MAX_QUANTITY, type StoreProduct } from "@doodallery/shared";
import { addToCart, formatMoney } from "./cart";

/* Variant, quantity and "Add to cart" for one product, when the store takes
   orders. Availability is live from the server; the cart re-checks it. */
export function AddToCart({ product, base, lang }: { product: StoreProduct; base: string; lang: string }) {
  const en = lang === "en";
  const tr = (a: string, b: string) => (en ? a : b);
  const choices = product.variants.filter((v) => v.available === null || v.available > 0);
  const [variant, setVariant] = useState(choices[0]?.id ?? null);
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  const v = product.variants.find((x) => x.id === variant) ?? choices[0];
  if (!v) return <span className="creative-stock-out">{tr("Out of stock", "Fora de estoque")}</span>;
  const max = Math.min(STORE_MAX_QUANTITY, v.available ?? STORE_MAX_QUANTITY);
  return (
    <form
      className="creative-cart"
      aria-label={tr("Add to cart", "Adicionar ao carrinho") + " · " + product.title}
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        addToCart(base, {
          pageId: product.pageId,
          variantId: v.id,
          quantity,
          title: v.label ? product.title + " · " + v.label : product.title,
          unitCents: v.priceCents,
          currency: product.currency,
        });
        setAdded(true);
      }}
      onClick={(e) => e.stopPropagation()}
    >
      {product.variants.length > 1 && (
        <label>
          <span className="sr-only">{tr("Option", "Opção")}</span>
          <select value={variant ?? ""} onChange={(e) => (setVariant(e.target.value || null), setAdded(false))}>
            {product.variants.map((x) => (
              <option key={x.id ?? ""} value={x.id ?? ""} disabled={x.available === 0}>
                {(x.label || tr("Standard", "Padrão")) + " · " + formatMoney(lang, x.priceCents, product.currency) + (x.available === 0 ? " · " + tr("out of stock", "fora de estoque") : "")}
              </option>
            ))}
          </select>
        </label>
      )}
      <label>
        <span className="sr-only">{tr("Quantity", "Quantidade")}</span>
        <input type="number" min={1} max={max} value={quantity} onChange={(e) => setQuantity(Math.max(1, Math.min(max, Number(e.target.value) || 1)))} />
      </label>
      <button type="submit">{tr("Add to cart", "Adicionar ao carrinho")}</button>
      <span role="status">
        {added && <a href={base + "/go/cart"}>{tr("Added · View cart", "Adicionado · Ver carrinho")}</a>}
      </span>
    </form>
  );
}
