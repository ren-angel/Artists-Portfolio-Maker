"use client";
import { useEffect, useState } from "react";
import { orderStatusLabels, type PublicOrder } from "@doodallery/shared";
import { message, type Lang } from "../../../shared/lib/copy";
import { formatMoney } from "./cart";
import { SellerDetails } from "./Checkout";

/* The buyer's order page (/go/orders/<id>/<key>): status, what to pay and
   how, downloads once paid, tracking, the refund policy, who sells and the
   buyer's rights (withdrawal, refunds, data), with the buyer terms. */
export function OrderPage({ order, base, lang, orderKey, terms }: { order: PublicOrder; base: string; lang: Lang; orderKey: string; terms: string }) {
  const en = lang === "en";
  const tr = (a: string, b: string) => (en ? a : b);
  const money = (c: number) => formatMoney(lang, c, order.currency);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The hold time is formatted in the buyer's time zone, after hydration:
  // the server renders in its own zone and the text would not match.
  const [heldUntil, setHeldUntil] = useState("");
  useEffect(() => {
    if (order.expiresAt)
      setHeldUntil(new Date(order.expiresAt).toLocaleString(en ? "en-US" : "pt-BR", { dateStyle: "short", timeStyle: "short" }));
  }, [order.expiresAt, en]);
  const post = async (action: "cancel" | "download", extra: Record<string, string> = {}) => {
    setBusy(true);
    setError("");
    const r = await fetch(base + "/go/store/" + action, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ id: order.id, key: orderKey, ...extra }),
    }).catch(() => null);
    const data = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r?.ok) {
      setError(message(lang, data.error ?? "request_failed"));
      return null;
    }
    return data as { url?: string };
  };
  const whatsapp = order.payment.whatsapp
    ? "https://wa.me/" +
      order.payment.whatsapp +
      "?text=" +
      encodeURIComponent(
        tr(`Hi! I'm paying order #${order.number} (${money(order.totalCents)}).`, `Oi! Estou pagando o pedido #${order.number} (${money(order.totalCents)}).`),
      )
    : "";
  return (
    <article className="grid gap-6" aria-label={tr("Order", "Pedido") + " #" + order.number}>
      <header>
        <p className="text-[12px] uppercase tracking-[0.18em] opacity-60">{order.artist}</p>
        <h1 className="mt-1 text-[28px] font-semibold">
          {tr("Order", "Pedido")} #{order.number}
        </h1>
        <p className="mt-2 inline-block rounded-full border border-current/20 px-3 py-1 text-[13px]" data-status={order.status}>
          {orderStatusLabels[order.status][en ? 0 : 1]}
        </p>
      </header>

      {order.status === "awaiting_payment" && (
        <section className="rounded-2xl border border-current/15 p-5" aria-label={tr("How to pay", "Como pagar")}>
          <h2 className="text-[18px] font-semibold">{tr("How to pay", "Como pagar")}</h2>
          <p className="mt-2 text-[14px]">
            {tr("Pay the artist directly. Total:", "Pague diretamente ao artista. Total:")} <strong>{money(order.totalCents)}</strong>
          </p>
          {order.payment.pixKey && (
            <p className="mt-2 text-[14px]">
              {tr("Pix key:", "Chave Pix:")} <strong className="select-all break-all">{order.payment.pixKey}</strong>
            </p>
          )}
          {order.payment.instructions && <p className="mt-2 whitespace-pre-line text-[14px]">{order.payment.instructions}</p>}
          {whatsapp && (
            <a href={whatsapp} rel="noreferrer" className="mt-3 inline-block underline underline-offset-4">
              {tr("Send a message on WhatsApp", "Mandar mensagem no WhatsApp")}
            </a>
          )}
          {heldUntil && (
            <p className="mt-3 text-[13px] opacity-75">
              {tr("Items held until", "Itens reservados até")}{" "}
              {heldUntil}.
            </p>
          )}
          <p className="mt-3 text-[12px] opacity-70">
            {tr(
              "The artist confirms the payment by hand after checking it. The platform does not receive, check or refund payments.",
              "O artista confirma o pagamento manualmente depois de conferir. A plataforma não recebe, não confere e não reembolsa pagamentos.",
            )}
          </p>
          <button
            type="button"
            disabled={busy}
            className="mt-4 text-[13px] underline"
            onClick={async () => {
              if (!confirm(tr("Cancel this order?", "Cancelar este pedido?"))) return;
              if (await post("cancel")) location.reload();
            }}
          >
            {tr("Cancel order", "Cancelar pedido")}
          </button>
        </section>
      )}

      <section aria-label={tr("Items", "Itens")}>
        <ul className="divide-y divide-current/10">
          {order.lines.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-3 py-3">
              <span className="flex-1">
                {l.quantity}× {l.title}
              </span>
              <span>{money(l.unitCents * l.quantity)}</span>
              {l.download && (
                <button
                  type="button"
                  disabled={busy}
                  className="rounded-full border border-current/30 px-3 py-1 text-[13px]"
                  onClick={async () => {
                    const r = await post("download", { item: l.id });
                    if (r?.url) location.assign(r.url);
                  }}
                >
                  {tr("Download", "Baixar")}
                </button>
              )}
            </li>
          ))}
        </ul>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-[14px]">
          <dt>{tr("Subtotal", "Subtotal")}</dt>
          <dd>{money(order.subtotalCents)}</dd>
          {order.discountCents > 0 && (
            <>
              <dt>{tr("Discount", "Desconto")}</dt>
              <dd>−{money(order.discountCents)}</dd>
            </>
          )}
          {order.shippingMethod !== "none" && (
            <>
              <dt>{order.shippingMethod === "pickup" ? tr("Pickup", "Retirada") : tr("Delivery", "Entrega")}</dt>
              <dd>{money(order.shippingCents)}</dd>
            </>
          )}
          <dt className="font-semibold">{tr("Total", "Total")}</dt>
          <dd className="font-semibold">{money(order.totalCents)}</dd>
          {order.refundedCents > 0 && (
            <>
              <dt>{tr("Refunded", "Reembolsado")}</dt>
              <dd>{money(order.refundedCents)}</dd>
            </>
          )}
        </dl>
      </section>

      {order.shippingMethod === "pickup" && order.pickupNote && (
        <p className="text-[14px]">
          {tr("Pickup:", "Retirada:")} {order.pickupNote}
        </p>
      )}
      {order.trackingCode && (
        <p className="text-[14px]">
          {tr("Tracking:", "Rastreio:")}{" "}
          {order.trackingUrl ? (
            <a href={order.trackingUrl} rel="noreferrer" className="underline underline-offset-4">
              {order.trackingCode}
            </a>
          ) : (
            <strong>{order.trackingCode}</strong>
          )}
        </p>
      )}
      {error && (
        <p role="alert" className="text-[13px] text-red-700">
          {error}
        </p>
      )}
      {order.refundPolicy && (
        <details>
          <summary className="cursor-pointer text-[13px] underline">{tr("Refund policy", "Política de reembolso")}</summary>
          <p className="mt-2 whitespace-pre-line text-[13px] opacity-80">{order.refundPolicy}</p>
        </details>
      )}
      <section aria-label={tr("Seller and your rights", "Vendedor e seus direitos")} className="grid gap-2 border-t border-current/10 pt-4 text-[13px] opacity-80">
        <SellerDetails lang={lang} contact={order.contactEmail} info={order.sellerInfo} />
        <p>
          {tr(
            `${order.artist} is the seller and handles delivery, invoices and refunds. You may withdraw within 7 days of receiving the items (Consumer Defense Code, art. 49): contact the artist to withdraw, ask for a refund or report a problem. Refunds are paid by the artist, outside the platform.`,
            `${order.artist} é o vendedor e cuida da entrega, da nota fiscal e dos reembolsos. Você pode desistir em até 7 dias depois de receber os itens (Código de Defesa do Consumidor, art. 49): fale com o artista para desistir, pedir reembolso ou relatar um problema. O reembolso é pago pelo artista, fora da plataforma.`,
          )}
        </p>
        <a href={terms} target="_blank" rel="noreferrer" className="underline underline-offset-2">
          {tr("Buyer terms", "Termos de compra")}
        </a>
      </section>
      <p className="text-[12px] opacity-60">
        {tr("Keep this link: it is the only way back to this order.", "Guarde este link: é o único caminho de volta para este pedido.")}
      </p>
    </article>
  );
}
