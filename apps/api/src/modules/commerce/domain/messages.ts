/* Store emails, in the site's language. Plain text with the order link at
   the end (the outbox adds it); never the payment data of the buyer. Buyer
   emails reply to the store contact, so the text says so only when there is
   one. The legal lines are drafts pending review (docs/STORE-PAYMENTS.md). */

export type Lang = "en" | "pt";
export const langOf = (language: string): Lang => (language === "en" ? "en" : "pt");

const money = (l: Lang, cents: number, currency: string) =>
  new Intl.NumberFormat(l === "en" ? "en-US" : "pt-BR", { style: "currency", currency }).format(cents / 100);

type OrderFacts = { number: number; artist: string; totalCents: number; currency: string; hours?: number };

/** How to reach the seller, for buyer emails. */
const reach = (l: Lang, artist: string, contact: string) =>
  contact ? (l === "en" ? `\nTo reach ${artist}, reply to this email or write to ${contact}.` : `\nPara falar com ${artist}, responda a este e-mail ou escreva para ${contact}.`) : "";

export function buyerPlaced(l: Lang, o: OrderFacts & { instructions: string; pixKey: string; contact: string; terms: string }) {
  const total = money(l, o.totalCents, o.currency);
  return l === "en"
    ? {
        subject: `Order #${o.number} at ${o.artist}: awaiting payment`,
        text:
          `Thanks for your order #${o.number} (${total}).\n\nPay ${o.artist} directly within ${o.hours} hours; your items are held until then.` +
          (o.pixKey ? `\nPix key: ${o.pixKey}` : "") +
          (o.instructions ? `\n\n${o.instructions}` : "") +
          `\n\nThe artist confirms the payment by hand. The platform does not receive or check payments.` +
          `\nThe artist is the seller and handles delivery, invoices, cancellations and refunds. You may withdraw from the purchase within 7 days of receiving it (CDC, art. 49).` +
          reach(l, o.artist, o.contact) +
          `\nBuyer terms: ${o.terms}\nYour order page:`,
      }
    : {
        subject: `Pedido #${o.number} em ${o.artist}: aguardando pagamento`,
        text:
          `Obrigado pelo pedido #${o.number} (${total}).\n\nPague diretamente a ${o.artist} em até ${o.hours} horas; os itens ficam reservados até lá.` +
          (o.pixKey ? `\nChave Pix: ${o.pixKey}` : "") +
          (o.instructions ? `\n\n${o.instructions}` : "") +
          `\n\nO artista confirma o pagamento manualmente. A plataforma não recebe nem confere pagamentos.` +
          `\nO artista é o vendedor e cuida da entrega, da nota fiscal, de cancelamentos e de reembolsos. Você pode desistir da compra em até 7 dias depois de receber (CDC, art. 49).` +
          reach(l, o.artist, o.contact) +
          `\nTermos de compra: ${o.terms}\nPágina do pedido:`,
      };
}

export function artistPlaced(l: Lang, o: OrderFacts & { buyer: string }) {
  const total = money(l, o.totalCents, o.currency);
  return l === "en"
    ? { subject: `New order #${o.number} (${total})`, text: `${o.buyer} ordered #${o.number} (${total}). Check your bank statement and confirm the payment in the studio:` }
    : { subject: `Novo pedido #${o.number} (${total})`, text: `${o.buyer} fez o pedido #${o.number} (${total}). Confira o extrato e confirme o pagamento no estúdio:` };
}

export function buyerPaid(l: Lang, o: OrderFacts & { downloads: boolean }) {
  return l === "en"
    ? {
        subject: `Order #${o.number}: payment confirmed`,
        text: `${o.artist} confirmed your payment for order #${o.number}.` + (o.downloads ? " Your downloads are on the order page." : "") + "\nYour order page:",
      }
    : {
        subject: `Pedido #${o.number}: pagamento confirmado`,
        text: `${o.artist} confirmou o pagamento do pedido #${o.number}.` + (o.downloads ? " Seus downloads estão na página do pedido." : "") + "\nPágina do pedido:",
      };
}

export function buyerShipped(l: Lang, o: OrderFacts & { tracking: string; contact: string }) {
  return l === "en"
    ? {
        subject: `Order #${o.number} shipped`,
        text:
          `${o.artist} shipped order #${o.number}.` +
          (o.tracking ? ` Tracking: ${o.tracking}.` : "") +
          `\nYou may withdraw within 7 days of receiving it (CDC, art. 49).` +
          reach(l, o.artist, o.contact) +
          "\nYour order page:",
      }
    : {
        subject: `Pedido #${o.number} enviado`,
        text:
          `${o.artist} enviou o pedido #${o.number}.` +
          (o.tracking ? ` Rastreio: ${o.tracking}.` : "") +
          `\nVocê pode desistir em até 7 dias depois de receber (CDC, art. 49).` +
          reach(l, o.artist, o.contact) +
          "\nPágina do pedido:",
      };
}

export function buyerEnded(l: Lang, o: OrderFacts & { why: "expired" | "canceled"; reason?: string }) {
  if (o.why === "expired")
    return l === "en"
      ? { subject: `Order #${o.number} expired`, text: `Order #${o.number} at ${o.artist} expired without a confirmed payment and the items were released. If you already paid, reply to the artist.\nYour order page:` }
      : { subject: `Pedido #${o.number} expirou`, text: `O pedido #${o.number} em ${o.artist} expirou sem pagamento confirmado e os itens foram liberados. Se você já pagou, fale com o artista.\nPágina do pedido:` };
  return l === "en"
    ? { subject: `Order #${o.number} canceled`, text: `Order #${o.number} at ${o.artist} was canceled.` + (o.reason ? ` ${o.reason}` : "") + "\nYour order page:" }
    : { subject: `Pedido #${o.number} cancelado`, text: `O pedido #${o.number} em ${o.artist} foi cancelado.` + (o.reason ? ` ${o.reason}` : "") + "\nPágina do pedido:" };
}

export function buyerRefunded(l: Lang, o: OrderFacts & { amountCents: number }) {
  const amount = money(l, o.amountCents, o.currency);
  return l === "en"
    ? { subject: `Order #${o.number}: refund recorded`, text: `${o.artist} recorded a refund of ${amount} for order #${o.number}, paid back outside the platform.\nYour order page:` }
    : { subject: `Pedido #${o.number}: reembolso registrado`, text: `${o.artist} registrou um reembolso de ${amount} no pedido #${o.number}, devolvido fora da plataforma.\nPágina do pedido:` };
}
