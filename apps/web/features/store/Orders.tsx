"use client";
import { useEffect, useState } from "react";
import { orderStatusLabels, paymentMethods, type OrderStatus, type PaymentMethod, type PaymentState, type ShipTo } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";

/* Business → Orders: the inbox of manual store orders. The artist checks the
   bank statement, confirms the payment (stock is taken and the sale goes to
   the ledger), ships or hands over, and records refunds made outside the
   platform. Every change is in the order's history. */

type Row = { id: string; number: number; status: OrderStatus; paymentState: PaymentState; buyer: string; email: string; items: number; totalCents: number; currency: string; oversold: boolean; createdAt: string; expiresAt: string | null };
type Item = { id: string; title: string; unitCents: number; quantity: number; digital: boolean; tracked: boolean; refundedCents: number; restocked: number };
type Detail = {
  id: string;
  number: number;
  status: OrderStatus;
  paymentState: PaymentState;
  fulfillmentState: string;
  stockState: string;
  buyer: { name: string; email: string; phone: string };
  shipTo: ShipTo | null;
  shippingMethod: "none" | "pickup" | "ship";
  shippingCents: number;
  subtotalCents: number;
  discountCents: number;
  totalCents: number;
  refundedCents: number;
  currency: string;
  coupon: string;
  method: PaymentMethod | null;
  pickupNote: string;
  oversold: boolean;
  expiresAt: string | null;
  paidOn: string | null;
  trackingCode: string;
  /** Buyer terms version accepted with the order (null before phase 8). */
  termsVersion: string | null;
  items: Item[];
  log: { field: string; from: string; to: string; actor: string; reason: string; at: string }[];
};

const methodNames: Record<PaymentMethod, [string, string]> = {
  pix_direct: ["Pix to me", "Pix para mim"],
  whatsapp: ["Agreed on WhatsApp", "Combinado no WhatsApp"],
  other: ["Other", "Outro"],
};
const tones: Partial<Record<OrderStatus, string>> = {
  awaiting_payment: "bg-butter/60",
  paid: "bg-mint/40",
  preparing: "bg-lilac/30",
  shipped: "bg-lilac/30",
  delivered: "bg-mint/40",
};
const today = () => new Intl.DateTimeFormat("en-CA").format(new Date());
const toCents = (s: string) => Math.round(Number(s.trim().replace(/\./g, "").replace(",", ".")) * 100);

export function Orders({ l, site }: { l: Lang; site: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const money = (c: number, currency = "BRL") => new Intl.NumberFormat(l === "en" ? "en-US" : "pt-BR", { style: "currency", currency }).format(c / 100);
  const [state, setState] = useState<PaymentState | "">("");
  const [list, setList] = useState<{ orders: Row[]; counts: Partial<Record<PaymentState, number>>; ordersEnabled: boolean } | null>(null);
  const [open, setOpen] = useState<Detail | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pay, setPay] = useState<{ method: PaymentMethod; paidOn: string }>({ method: "pix_direct", paidOn: today() });
  const [tracking, setTracking] = useState({ code: "", url: "" });
  const [refund, setRefund] = useState({ amount: "", note: "", restock: {} as Record<string, number> });

  const load = async () => setList(await api("/sites/" + site + "/orders" + (state ? "?state=" + state : "")));
  const show = async (id: string) => {
    setError("");
    setOpen(await api<Detail>("/sites/" + site + "/orders/" + id));
    setRefund({ amount: "", note: "", restock: {} });
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, [site, state]);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get("order");
    if (id) show(id).catch(() => undefined);
  }, [site]);

  const act = async (path: string, body: unknown) => {
    if (!open) return;
    setBusy(true);
    setError("");
    try {
      setOpen(await api<Detail>("/sites/" + site + "/orders/" + open.id + "/" + path, "POST", body));
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const paid = open && (open.paymentState === "paid" || open.paymentState === "partially_refunded");
  const handedOver = open && ["delivered", "picked_up", "canceled"].includes(open.fulfillmentState);
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Business", "Negócio")}
        title={tr("Orders", "Pedidos")}
        subtitle={tr(
          "Orders from your store. Confirm a payment only after you see it in your statement: the platform does not check payments.",
          "Pedidos da sua loja. Confirme um pagamento só depois de ver no extrato: a plataforma não confere pagamentos.",
        )}
        actions={
          <a className={ghostPill} href={"/api/sites/" + site + "/orders/export"}>
            {tr("Export CSV", "Exportar CSV")}
          </a>
        }
      />
      {list && !list.ordersEnabled && (
        <p className="text-[12.5px] text-ink/55">{tr("Manual orders are not available on this server yet.", "Pedidos manuais ainda não estão disponíveis neste servidor.")}</p>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Filter", "Filtro")}>
        {(["", "awaiting", "paid", "expired", "canceled", "refunded"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)} className={cn("rounded-full border px-3 py-1 text-[12.5px]", state === s ? "border-ink bg-ink text-paper" : "border-ink/15")}>
            {s === "" ? tr("All", "Todos") : s === "awaiting" ? orderStatusLabels.awaiting_payment[l === "en" ? 0 : 1] : orderStatusLabels[s][l === "en" ? 0 : 1]}
            {s && list?.counts[s] ? " · " + list.counts[s] : ""}
          </button>
        ))}
      </div>
      {list && !list.orders.length && (
        <EmptyStudio
          title={tr("No orders yet", "Nenhum pedido ainda")}
          body={tr("Turn on manual orders in Shop and mark products to sell through your store.", "Ligue os pedidos manuais em Loja e marque os produtos para vender pela sua loja.")}
        />
      )}
      {list && list.orders.length > 0 && (
        <table className={cn(card, "w-full overflow-hidden text-[13px]")}>
          <thead className="text-left text-[11px] uppercase tracking-[0.12em] text-ink/45">
            <tr>
              <th className="p-3">#</th>
              <th className="p-3">{tr("Buyer", "Comprador")}</th>
              <th className="p-3">{tr("Status", "Status")}</th>
              <th className="p-3 text-right">{tr("Total", "Total")}</th>
            </tr>
          </thead>
          <tbody>
            {list.orders.map((o) => (
              <tr key={o.id} className="border-t border-ink/10">
                <td className="p-3">
                  <button type="button" className="font-semibold underline" onClick={() => show(o.id)}>
                    #{o.number}
                  </button>
                </td>
                <td className="p-3">
                  {o.buyer}
                  <span className="block text-ink/50">
                    {o.items} {o.items === 1 ? tr("item", "item") : tr("items", "itens")} · {new Date(o.createdAt).toLocaleDateString(l === "en" ? "en-US" : "pt-BR")}
                  </span>
                </td>
                <td className="p-3">
                  <span className={cn("rounded-full px-2 py-0.5", tones[o.status] ?? "bg-ink/5")}>{orderStatusLabels[o.status][l === "en" ? 0 : 1]}</span>
                  {o.oversold && <span className="ml-2 text-coral">{tr("Oversold", "Vendido sem estoque")}</span>}
                </td>
                <td className="p-3 text-right">{money(o.totalCents, o.currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {open && (
        <section role="dialog" aria-label={tr("Order", "Pedido") + " #" + open.number} className={cn(card, "space-y-4 p-5")}>
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-[20px] font-semibold">
                {tr("Order", "Pedido")} #{open.number}
              </h2>
              <p className="text-[12.5px] text-ink/55" data-status={open.status}>
                {orderStatusLabels[open.status][l === "en" ? 0 : 1]}
                {open.expiresAt && " · " + tr("held until", "reservado até") + " " + new Date(open.expiresAt).toLocaleString(l === "en" ? "en-US" : "pt-BR", { dateStyle: "short", timeStyle: "short" })}
              </p>
            </div>
            <button type="button" className={ghostPill} onClick={() => setOpen(null)}>
              {tr("Close", "Fechar")}
            </button>
          </div>
          {open.oversold && (
            <p role="alert" className="rounded-lg bg-coral/15 p-3 text-[12.5px]">
              {tr(
                "Paid after the hold expired and the stock was no longer there. Send it if you can, or refund the buyer.",
                "Pago depois que a reserva expirou e o estoque já não estava lá. Envie se conseguir, ou devolva o dinheiro.",
              )}
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="text-[13px]">
              <p className={label}>{tr("Buyer", "Comprador")}</p>
              <p>{open.buyer.name}</p>
              <p className="text-ink/60">{open.buyer.email}</p>
              {open.buyer.phone && <p className="text-ink/60">{open.buyer.phone}</p>}
              {open.termsVersion && (
                <p className="text-[11.5px] text-ink/45">
                  {tr("Accepted the buyer terms", "Aceitou os termos de compra")} · {open.termsVersion}
                </p>
              )}
            </div>
            <div className="text-[13px]">
              <p className={label}>{tr("Delivery", "Entrega")}</p>
              {open.shippingMethod === "none" && <p>{tr("Digital only", "Só digital")}</p>}
              {open.shippingMethod === "pickup" && <p>{tr("Pickup", "Retirada") + (open.pickupNote ? " · " + open.pickupNote : "")}</p>}
              {open.shipTo && (
                <p>
                  {open.shipTo.street}, {open.shipTo.number}
                  {open.shipTo.complement && " · " + open.shipTo.complement}
                  <br />
                  {[open.shipTo.district, open.shipTo.city, open.shipTo.state].filter(Boolean).join(" · ")} · {open.shipTo.zip}
                </p>
              )}
              {open.trackingCode && <p className="text-ink/60">{tr("Tracking", "Rastreio") + ": " + open.trackingCode}</p>}
            </div>
          </div>
          <ul className="divide-y divide-ink/10 text-[13px]">
            {open.items.map((i) => (
              <li key={i.id} className="flex justify-between gap-3 py-2">
                <span>
                  {i.quantity}× {i.title}
                  {i.digital && <span className="ml-2 text-ink/50">{tr("digital", "digital")}</span>}
                </span>
                <span>{money(i.unitCents * i.quantity, open.currency)}</span>
              </li>
            ))}
          </ul>
          <p className="text-[13px]">
            {open.discountCents > 0 && <>{tr("Discount", "Desconto")} {open.coupon && "(" + open.coupon + ")"} −{money(open.discountCents, open.currency)} · </>}
            {open.shippingCents > 0 && <>{tr("Delivery", "Entrega")} {money(open.shippingCents, open.currency)} · </>}
            <strong>
              {tr("Total", "Total")} {money(open.totalCents, open.currency)}
            </strong>
            {open.refundedCents > 0 && <> · {tr("refunded", "reembolsado")} {money(open.refundedCents, open.currency)}</>}
          </p>

          {(open.paymentState === "awaiting" || open.paymentState === "expired") && (
            <div className="flex flex-wrap items-end gap-2 border-t border-ink/10 pt-4">
              <label>
                <span className={label}>{tr("Paid by", "Pago via")}</span>
                <select className={input} value={pay.method} onChange={(e) => setPay({ ...pay, method: e.target.value as PaymentMethod })}>
                  {paymentMethods.map((m) => (
                    <option key={m} value={m}>
                      {methodNames[m][l === "en" ? 0 : 1]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className={label}>{tr("Paid on", "Pago em")}</span>
                <input className={input} type="date" value={pay.paidOn} onChange={(e) => setPay({ ...pay, paidOn: e.target.value })} />
              </label>
              <button type="button" className={inkPill} disabled={busy} onClick={() => act("confirm-payment", pay)}>
                {tr("Confirm payment", "Confirmar pagamento")}
              </button>
              {open.paymentState === "awaiting" && (
                <button type="button" className={ghostPill} disabled={busy} onClick={() => act("fulfillment", { state: "canceled" })}>
                  {tr("Cancel order", "Cancelar pedido")}
                </button>
              )}
            </div>
          )}

          {paid && !handedOver && (
            <div className="flex flex-wrap items-end gap-2 border-t border-ink/10 pt-4">
              {open.fulfillmentState === "unfulfilled" && (
                <button type="button" className={ghostPill} disabled={busy} onClick={() => act("fulfillment", { state: "preparing" })}>
                  {tr("Mark as preparing", "Marcar em preparação")}
                </button>
              )}
              {open.shippingMethod === "ship" && open.fulfillmentState !== "shipped" && (
                <>
                  <label>
                    <span className={label}>{tr("Tracking code", "Código de rastreio")}</span>
                    <input className={input} maxLength={60} value={tracking.code} onChange={(e) => setTracking({ ...tracking, code: e.target.value })} />
                  </label>
                  <label>
                    <span className={label}>{tr("Tracking link (optional)", "Link de rastreio (opcional)")}</span>
                    <input className={input} type="url" placeholder="https://" value={tracking.url} onChange={(e) => setTracking({ ...tracking, url: e.target.value })} />
                  </label>
                  <button type="button" className={inkPill} disabled={busy} onClick={() => act("fulfillment", { state: "shipped", trackingCode: tracking.code, trackingUrl: tracking.url })}>
                    {tr("Mark as shipped", "Marcar como enviado")}
                  </button>
                </>
              )}
              {open.shippingMethod === "pickup" ? (
                <button type="button" className={inkPill} disabled={busy} onClick={() => act("fulfillment", { state: "picked_up" })}>
                  {tr("Picked up", "Retirado")}
                </button>
              ) : (
                <button type="button" className={ghostPill} disabled={busy} onClick={() => act("fulfillment", { state: "delivered" })}>
                  {tr("Delivered", "Entregue")}
                </button>
              )}
            </div>
          )}

          {paid && (
            <details className="border-t border-ink/10 pt-4">
              <summary className="cursor-pointer text-[13px] font-semibold">{tr("Record a refund", "Registrar reembolso")}</summary>
              <p className="mt-2 text-[12.5px] text-ink/55">
                {tr("Pay the buyer back yourself, then record it here. It goes to the ledger as a refund.", "Devolva o dinheiro ao comprador por conta própria e registre aqui. Entra no caixa como reembolso.")}
              </p>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label>
                  <span className={label}>{tr("Amount", "Valor")}</span>
                  <input className={input} inputMode="decimal" placeholder="0,00" value={refund.amount} onChange={(e) => setRefund({ ...refund, amount: e.target.value })} />
                </label>
                {open.stockState === "consumed" &&
                  open.items
                    .filter((i) => i.tracked && i.restocked < i.quantity)
                    .map((i) => (
                      <label key={i.id}>
                        <span className={label}>{tr("Back to stock", "Volta ao estoque") + " · " + i.title}</span>
                        <input
                          className={input}
                          type="number"
                          min={0}
                          max={i.quantity - i.restocked}
                          value={refund.restock[i.id] ?? 0}
                          onChange={(e) => setRefund({ ...refund, restock: { ...refund.restock, [i.id]: Number(e.target.value) || 0 } })}
                        />
                      </label>
                    ))}
                <label>
                  <span className={label}>{tr("Note", "Observação")}</span>
                  <input className={input} maxLength={300} value={refund.note} onChange={(e) => setRefund({ ...refund, note: e.target.value })} />
                </label>
                <button
                  type="button"
                  className={ghostPill}
                  disabled={busy || !refund.amount}
                  onClick={() =>
                    act("refund", {
                      amountCents: toCents(refund.amount),
                      note: refund.note,
                      restock: Object.entries(refund.restock)
                        .filter(([, q]) => q > 0)
                        .map(([itemId, quantity]) => ({ itemId, quantity })),
                    })
                  }
                >
                  {tr("Record refund", "Registrar reembolso")}
                </button>
              </div>
            </details>
          )}
          {paid && !handedOver && (
            <button type="button" className="text-[12.5px] underline" disabled={busy} onClick={() => act("fulfillment", { state: "canceled" })}>
              {tr("Cancel delivery (record the refund separately)", "Cancelar entrega (registre o reembolso à parte)")}
            </button>
          )}

          <details>
            <summary className="cursor-pointer text-[12.5px] text-ink/60">{tr("History", "Histórico")}</summary>
            <ol className="mt-2 space-y-1 text-[12px] text-ink/60">
              {open.log.map((e, k) => (
                <li key={k}>
                  {new Date(e.at).toLocaleString(l === "en" ? "en-US" : "pt-BR", { dateStyle: "short", timeStyle: "short" })} · {e.field}: {e.from || "—"} → {e.to} ({e.actor}){e.reason && " · " + e.reason}
                </li>
              ))}
            </ol>
          </details>
        </section>
      )}
      {error && (
        <p role="alert" className="text-[12.5px] text-coral">
          {message(l, error)}
        </p>
      )}
    </div>
  );
}
