import type { CommissionRequestInput } from "@doodallery/shared";

/* Request emails. Pure text builders so wording is reviewable and tested.
   Headers never receive visitor text except a validated email address. */

const line = (s: string) => s.replace(/[\r\n]+/g, " ").trim();

function money(en: boolean, currency: string, min: number | null, max: number | null) {
  const f = (v: number) => new Intl.NumberFormat(en ? "en" : "pt-BR", { style: "currency", currency }).format(v);
  if (min === null && max === null) return en ? "not informed" : "não informado";
  if (min !== null && max !== null) return f(min) + " – " + f(max);
  return min !== null ? (en ? "from " : "a partir de ") + f(min) : (en ? "up to " : "até ") + f(max!);
}

export function summary(r: CommissionRequestInput, type: string, currency: string, en: boolean) {
  return [
    (en ? "Type: " : "Tipo: ") + line(type),
    (en ? "Deadline: " : "Prazo: ") + (r.deadline ?? (en ? "flexible" : "flexível")),
    (en ? "Budget: " : "Orçamento: ") + money(en, currency, r.budgetMin, r.budgetMax),
    ...(r.references.length ? [(en ? "References:" : "Referências:"), ...r.references.map((u) => "  " + u)] : []),
    "",
    r.description,
  ].join("\n");
}

export function clientMessage(input: {
  r: CommissionRequestInput;
  type: string;
  currency: string;
  artist: string;
  platform: string;
  waitlist: boolean;
  en: boolean;
}) {
  const { r, en, waitlist } = input;
  const artist = line(input.artist);
  return {
    subject: line(
      waitlist
        ? en ? `You're on ${artist}'s waitlist` : `Você entrou na lista de espera de ${artist}`
        : en ? `Request received · ${artist}` : `Pedido recebido · ${artist}`,
    ),
    text: [
      (en ? "Hi " : "Olá, ") + line(r.name) + ",",
      "",
      waitlist
        ? en
          ? `${artist} has added your interest in “${line(input.type)}” to the waitlist. They'll contact you at this address when a slot opens.`
          : `${artist} registrou seu interesse em “${line(input.type)}” na lista de espera. O contato será feito por este e-mail quando houver vaga.`
        : en
          ? `${artist} received your commission request for “${line(input.type)}” and will reply to this address.`
          : `${artist} recebeu seu pedido de encomenda “${line(input.type)}” e vai responder por este e-mail.`,
      "",
      summary(r, input.type, input.currency, en),
      "",
      en
        ? `This is an automatic confirmation sent by ${input.platform}. Prices, payment and delivery are agreed directly with the artist.`
        : `Esta é uma confirmação automática enviada por ${input.platform}. Valores, pagamento e entrega são combinados diretamente com o artista.`,
    ].join("\n"),
  };
}

export function artistMessage(input: {
  r: CommissionRequestInput;
  type: string;
  currency: string;
  waitlist: boolean;
  studio: string;
  en: boolean;
}) {
  const { r, en } = input;
  return {
    subject: line(
      (input.waitlist ? (en ? "Waitlist: " : "Lista de espera: ") : en ? "New request: " : "Novo pedido: ") +
        input.type +
        " · " +
        r.name,
    ),
    text: [
      (en ? "From: " : "De: ") + line(r.name) + " <" + r.email + ">",
      summary(r, input.type, input.currency, en),
      "",
      en ? "Reply to this email to answer the client directly." : "Responda este e-mail para falar direto com o cliente.",
    ].join("\n"),
    link: input.studio,
  };
}
