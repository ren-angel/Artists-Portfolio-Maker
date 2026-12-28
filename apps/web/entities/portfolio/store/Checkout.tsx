"use client";
import { useEffect, useMemo, useState } from "react";
import { brazilStates, STORE_MAX_QUANTITY, type BrazilState, type PublicStore, type Quote, type ShippingChoice } from "@doodallery/shared";
import { message, type Lang } from "../../../shared/lib/copy";
import { formatMoney, onCartChange, readCart, writeCart, type CartItem } from "./cart";

/* Cart and checkout on the artist's site (/go/cart). The server prices the
   cart on every change; the order is placed only when it reports no issue.
   Payment happens outside the platform: the order page shows the artist's
   instructions. Before ordering the buyer sees who sells, the right of
   withdrawal, who controls their data and the buyer terms (on the platform
   origin: /legal is not served on artist hosts), and accepts them. */

const field = "mt-1 w-full rounded-lg border border-current/20 bg-transparent px-3 py-2 text-[14px]";
const button = "rounded-full bg-[var(--accent,#222)] px-5 py-2.5 text-[14px] font-semibold text-white disabled:opacity-50";

const issueText = (en: boolean, code: string) =>
  (
    ({
      unavailable: ["No longer for sale. Remove it to continue.", "Não está mais à venda. Remova para continuar."],
      sold_out: ["Out of stock. Remove it to continue.", "Fora de estoque. Remova para continuar."],
      not_enough_stock: ["Fewer units left than you picked.", "Restam menos unidades do que você escolheu."],
      invalid_coupon: ["This coupon is not valid.", "Este cupom não é válido."],
      shipping_required: ["Choose how to receive the physical items.", "Escolha como receber os itens físicos."],
      shipping_unavailable: ["The artist does not deliver this way.", "O artista não entrega dessa forma."],
    }) as Record<string, [string, string]>
  )[code]?.[en ? 0 : 1] ?? code;

export function Checkout({ store, base, lang, seller, terms }: { store: PublicStore; base: string; lang: Lang; seller: string; terms: string }) {
  const en = lang === "en";
  const tr = (a: string, b: string) => (en ? a : b);
  const money = (c: number) => formatMoney(lang, c, store.currency);
  const [items, setItems] = useState<CartItem[]>([]);
  const [loaded, setLoaded] = useState(false);
  const canShip = store.shipping.flat !== null || Object.keys(store.shipping.byState).length > 0;
  const [method, setMethod] = useState<"ship" | "pickup">(canShip ? "ship" : "pickup");
  const [state, setState] = useState<BrazilState>("SP");
  const [coupon, setCoupon] = useState("");
  const [applied, setApplied] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [buyer, setBuyer] = useState({ name: "", email: "", phone: "" });
  const [address, setAddress] = useState({ zip: "", street: "", number: "", complement: "", district: "", city: "" });
  const [accept, setAccept] = useState(false);

  useEffect(() => {
    const sync = () => {
      setItems(readCart(base));
      setLoaded(true);
    };
    sync();
    return onCartChange(sync);
  }, [base]);

  const products = useMemo(() => new Map(store.products.map((p) => [p.pageId, p])), [store.products]);
  const physical = items.some((i) => products.get(i.pageId)?.digital === false);
  const shipping: ShippingChoice = !physical ? { method: "none" } : method === "pickup" ? { method: "pickup" } : { method: "ship", state };
  const body = useMemo(
    () => ({ lines: items.map((i) => ({ pageId: i.pageId, variantId: i.variantId, quantity: i.quantity })), shipping, coupon: applied }),
    [items, physical, method, state, applied],
  );

  useEffect(() => {
    if (!items.length) {
      setQuote(null);
      return;
    }
    const timer = setTimeout(async () => {
      const r = await fetch(base + "/go/store/quote", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
      }).catch(() => null);
      const data = r ? await r.json().catch(() => ({})) : {};
      if (r?.ok) {
        setQuote(data as Quote);
        setError("");
      } else setError(message(lang, data.error ?? "request_failed"));
    }, 250);
    return () => clearTimeout(timer);
  }, [base, body, items.length, lang]);

  const change = (k: number, quantity: number) => {
    const next = items.map((i, n) => (n === k ? { ...i, quantity } : i)).filter((i) => i.quantity > 0);
    writeCart(base, next);
  };

  async function place(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const website = String(new FormData(e.currentTarget).get("website") ?? "");
    const r = await fetch(base + "/go/store/order", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        ...body,
        buyer,
        shipTo: shipping.method === "ship" ? { ...address, state } : null,
        accept,
        website,
      }),
    }).catch(() => null);
    const data = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r?.ok) {
      setError(issueText(en, data.error) !== data.error ? issueText(en, data.error) : message(lang, data.error ?? "request_failed"));
      return;
    }
    writeCart(base, []);
    location.assign(base + "/go/orders/" + data.id + "/" + data.key);
  }

  if (!loaded) return null;
  if (!store.orders)
    return <p className="py-10 text-center">{tr("This store is not taking orders right now.", "Esta loja não está recebendo pedidos agora.")}</p>;
  if (!items.length)
    return (
      <div className="py-10 text-center">
        <p>{tr("Your cart is empty.", "Seu carrinho está vazio.")}</p>
        <a href={base || "/"} className="mt-4 inline-block underline underline-offset-4">
          {tr("Back to the store", "Voltar para a loja")}
        </a>
      </div>
    );

  const lineIssue = (i: CartItem) => quote?.issues.find((x) => x.pageId === i.pageId && x.variantId === i.variantId);
  const blocking = !quote || quote.issues.length > 0;
  return (
    <div className="grid gap-8">
      <section aria-label={tr("Cart", "Carrinho")}>
        <h1 className="text-[28px] font-semibold">{tr("Cart", "Carrinho")}</h1>
        <ul className="mt-4 divide-y divide-current/10">
          {items.map((i, k) => {
            const issue = lineIssue(i);
            const line = quote?.lines.find((x) => x.pageId === i.pageId && x.variantId === i.variantId);
            return (
              <li key={i.pageId + ":" + i.variantId} className="flex flex-wrap items-center gap-3 py-3">
                <span className="min-w-0 flex-1">
                  <strong className="block">{line?.title ?? i.title}</strong>
                  <span className="text-[13px] opacity-70">{money(line?.unitCents ?? i.unitCents)}</span>
                  {issue && (
                    <span role="alert" className="block text-[13px] text-red-700">
                      {issueText(en, issue.code)}
                    </span>
                  )}
                </span>
                <label className="text-[13px]">
                  <span className="sr-only">{tr("Quantity", "Quantidade") + " · " + i.title}</span>
                  <input
                    type="number"
                    min={1}
                    max={STORE_MAX_QUANTITY}
                    value={i.quantity}
                    onChange={(e) => change(k, Math.max(1, Math.min(STORE_MAX_QUANTITY, Number(e.target.value) || 1)))}
                    className="w-16 rounded-lg border border-current/20 bg-transparent px-2 py-1"
                  />
                </label>
                <button type="button" className="text-[13px] underline" onClick={() => change(k, 0)}>
                  {tr("Remove", "Remover")}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <form onSubmit={place} className="grid gap-6" aria-label={tr("Checkout", "Finalizar pedido")} id="checkout">
        {physical && (
          <fieldset className="grid gap-2">
            <legend className="font-semibold">{tr("Delivery", "Entrega")}</legend>
            {canShip && (
              <label className="flex items-center gap-2">
                <input type="radio" name="method" checked={method === "ship"} onChange={() => setMethod("ship")} />
                {tr("Ship to my address", "Enviar para meu endereço")}
              </label>
            )}
            {store.shipping.pickup && (
              <label className="flex items-center gap-2">
                <input type="radio" name="method" checked={method === "pickup"} onChange={() => setMethod("pickup")} />
                {tr("Pick up", "Retirar")}
                {store.shipping.pickupNote && <span className="text-[13px] opacity-70">· {store.shipping.pickupNote}</span>}
              </label>
            )}
            {!canShip && !store.shipping.pickup && <p role="alert">{issueText(en, "shipping_unavailable")}</p>}
          </fieldset>
        )}

        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend className="font-semibold">{tr("Your details", "Seus dados")}</legend>
          <label>
            {tr("Name", "Nome")}
            <input className={field} required minLength={2} maxLength={120} autoComplete="name" value={buyer.name} onChange={(e) => setBuyer({ ...buyer, name: e.target.value })} />
          </label>
          <label>
            {tr("Email", "E-mail")}
            <input className={field} required type="email" maxLength={254} autoComplete="email" value={buyer.email} onChange={(e) => setBuyer({ ...buyer, email: e.target.value })} />
          </label>
          <label>
            {tr("Phone (optional)", "Telefone (opcional)")}
            <input className={field} maxLength={30} autoComplete="tel" value={buyer.phone} onChange={(e) => setBuyer({ ...buyer, phone: e.target.value })} />
          </label>
          {/* Honeypot: hidden from people, filled by bots. */}
          <label className="hidden" aria-hidden>
            Website
            <input name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </fieldset>

        {shipping.method === "ship" && (
          <fieldset className="grid gap-3 sm:grid-cols-3">
            <legend className="font-semibold">{tr("Address", "Endereço")}</legend>
            <label>
              {tr("ZIP code", "CEP")}
              <input className={field} required pattern="\d{5}-?\d{3}" autoComplete="postal-code" value={address.zip} onChange={(e) => setAddress({ ...address, zip: e.target.value })} />
            </label>
            <label className="sm:col-span-2">
              {tr("Street", "Rua")}
              <input className={field} required maxLength={160} autoComplete="address-line1" value={address.street} onChange={(e) => setAddress({ ...address, street: e.target.value })} />
            </label>
            <label>
              {tr("Number", "Número")}
              <input className={field} required maxLength={20} value={address.number} onChange={(e) => setAddress({ ...address, number: e.target.value })} />
            </label>
            <label>
              {tr("Complement", "Complemento")}
              <input className={field} maxLength={80} autoComplete="address-line2" value={address.complement} onChange={(e) => setAddress({ ...address, complement: e.target.value })} />
            </label>
            <label>
              {tr("District", "Bairro")}
              <input className={field} maxLength={80} value={address.district} onChange={(e) => setAddress({ ...address, district: e.target.value })} />
            </label>
            <label>
              {tr("City", "Cidade")}
              <input className={field} required maxLength={80} autoComplete="address-level2" value={address.city} onChange={(e) => setAddress({ ...address, city: e.target.value })} />
            </label>
            <label>
              {tr("State", "Estado")}
              <select className={field} value={state} onChange={(e) => setState(e.target.value as BrazilState)}>
                {brazilStates.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          </fieldset>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label>
            {tr("Coupon", "Cupom")}
            <input className={field} maxLength={40} value={coupon} onChange={(e) => setCoupon(e.target.value)} />
          </label>
          <button type="button" className="rounded-full border border-current/30 px-4 py-2 text-[13px]" onClick={() => setApplied(coupon.trim())}>
            {tr("Apply", "Aplicar")}
          </button>
        </div>

        {quote && (
          <dl className="grid grid-cols-[1fr_auto] gap-y-1 text-[14px]" aria-label={tr("Summary", "Resumo")}>
            <dt>{tr("Subtotal", "Subtotal")}</dt>
            <dd>{money(quote.subtotalCents)}</dd>
            {quote.discountCents > 0 && (
              <>
                <dt>{tr("Discount", "Desconto") + (quote.coupon ? " · " + quote.coupon : "")}</dt>
                <dd>−{money(quote.discountCents)}</dd>
              </>
            )}
            {physical && (
              <>
                <dt>{tr("Delivery", "Entrega")}</dt>
                <dd>{money(quote.shippingCents)}</dd>
              </>
            )}
            <dt className="pt-2 text-[16px] font-semibold">{tr("Total", "Total")}</dt>
            <dd className="pt-2 text-[16px] font-semibold">{money(quote.totalCents)}</dd>
          </dl>
        )}
        {quote?.issues
          .filter((x) => !x.pageId)
          .map((x) => (
            <p key={x.code} role="alert" className="text-[13px] text-red-700">
              {issueText(en, x.code)}
            </p>
          ))}

        <section aria-label={tr("Before you order", "Antes de fazer o pedido")} className="grid gap-2 text-[13px] opacity-80">
          <p>
            {tr(
              `You pay ${seller} directly after ordering (Pix or as the artist explains). Your items are held while you pay; the artist confirms the payment by hand. The platform does not receive or check payments.`,
              `Você paga diretamente a ${seller} depois de fazer o pedido (Pix ou como o artista explicar). Os itens ficam reservados enquanto você paga; o artista confirma o pagamento manualmente. A plataforma não recebe nem confere pagamentos.`,
            )}
          </p>
          <p>
            {tr(
              `${seller} is the seller and handles delivery, invoices and refunds. You may withdraw within 7 days of receiving the items (Consumer Defense Code, art. 49).`,
              `${seller} é o vendedor e cuida da entrega, da nota fiscal e dos reembolsos. Você pode desistir em até 7 dias depois de receber os itens (Código de Defesa do Consumidor, art. 49).`,
            )}
          </p>
          <p>
            {tr(
              `Your details go to ${seller}, who uses them for this order; the platform stores them on the artist's behalf (LGPD).`,
              `Seus dados vão para ${seller}, que os usa para este pedido; a plataforma os guarda em nome do artista (LGPD).`,
            )}
          </p>
          <SellerDetails lang={lang} contact={store.contactEmail} info={store.sellerInfo} />
        </section>
        {store.refundPolicy && (
          <details>
            <summary className="cursor-pointer text-[13px] underline">{tr("Refund policy", "Política de reembolso")}</summary>
            <p className="mt-2 whitespace-pre-line text-[13px] opacity-80">{store.refundPolicy}</p>
          </details>
        )}
        <label className="flex items-start gap-2 text-[13px]">
          <input type="checkbox" required checked={accept} onChange={(e) => setAccept(e.target.checked)} className="mt-1" />
          <span>
            {tr("I accept the ", "Aceito os ")}
            <a href={terms} target="_blank" rel="noreferrer" className="underline underline-offset-2">
              {tr("buyer terms", "termos de compra")}
            </a>
            {store.refundPolicy ? tr(" and the artist's refund policy.", " e a política de reembolso do artista.") : "."}
          </span>
        </label>
        {error && (
          <p role="alert" className="text-[13px] text-red-700">
            {error}
          </p>
        )}
        <div>
          <button type="submit" className={button} disabled={busy || blocking || !accept}>
            {busy ? tr("Placing order…", "Enviando pedido…") : tr("Place order", "Fazer pedido")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Who sells and how to reach them (seller terms), on checkout and the order page. */
export function SellerDetails({ lang, contact, info }: { lang: Lang; contact: string; info: string }) {
  const en = lang === "en";
  if (!contact && !info) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1" aria-label={en ? "Seller" : "Vendedor"}>
      {info && (
        <>
          <dt className="opacity-70">{en ? "Seller" : "Vendedor"}</dt>
          <dd className="whitespace-pre-line">{info}</dd>
        </>
      )}
      {contact && (
        <>
          <dt className="opacity-70">{en ? "Contact" : "Contato"}</dt>
          <dd>
            <a href={"mailto:" + contact} className="break-all underline underline-offset-2">
              {contact}
            </a>
          </dd>
        </>
      )}
    </dl>
  );
}
