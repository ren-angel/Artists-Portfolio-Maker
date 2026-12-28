"use client";
import { useEffect, useState } from "react";
import { ShoppingBag } from "lucide-react";
import { onCartChange, readCart } from "./cart";

/* A small floating link to the cart, shown only when it has items. */
export function CartButton({ base, lang }: { base: string; lang: string }) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    const sync = () => setCount(readCart(base).reduce((a, i) => a + i.quantity, 0));
    sync();
    return onCartChange(sync);
  }, [base]);
  if (!count) return null;
  return (
    <a
      href={base + "/go/cart"}
      className="fixed bottom-5 right-5 z-40 inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2.5 text-[13px] font-semibold text-paper shadow-lg"
    >
      <ShoppingBag aria-hidden className="h-4 w-4" />
      {(lang === "en" ? "Cart" : "Carrinho") + " (" + count + ")"}
    </a>
  );
}
