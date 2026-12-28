"use client";
import { useEffect, useState } from "react";
import { brazilStates, STORE_SELLER_TERMS, type BrazilState, type StoreSettings as Settings } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";

/* Store → orders: showcase (external buy links) or manual orders taken on
   the artist's site, paid directly to the artist and confirmed here. Also
   the payment instructions, how long an unpaid order holds stock, shipping
   and coupons. Saved on the server (orders depend on them live), not in the
   draft. Manual orders need a contact email for buyers and the current
   seller terms, accepted here (the server records the version and time). */

type Coupon = { id: string; code: string; percentBps: number | null; amountCents: number | null; maxUses: number | null; uses: number; expiresOn: string | null };

const toReais = (c: number | null | undefined) => (c === null || c === undefined ? "" : (c / 100).toFixed(2).replace(".", ","));
const toCents = (s: string) => {
  const t = s.trim().replace(/\s|R\$/g, "").replace(/\./g, "").replace(",", ".");
  if (!t) return null;
  const n = Math.round(Number(t) * 100);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

export function StoreSettings({ l, site, onUpgrade }: { l: Lang; site: string; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [s, setS] = useState<Settings | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [flat, setFlat] = useState("");
  const [states, setStates] = useState<Partial<Record<BrazilState, string>>>({});
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [coupons, setCoupons] = useState<{ coupons: Coupon[]; limit: number } | null>(null);
  const [draftCoupon, setDraftCoupon] = useState({ code: "", kind: "percent", value: "", maxUses: "", expiresOn: "" });
  const [acceptTerms, setAcceptTerms] = useState(false);

  const load = async () => {
    const r = await api<{ settings: Settings; ordersEnabled: boolean }>("/sites/" + site + "/store/settings");
    setS(r.settings);
    setEnabled(r.ordersEnabled);
    setFlat(toReais(r.settings.shipping.flat));
    setStates(Object.fromEntries(Object.entries(r.settings.shipping.byState).map(([k, v]) => [k, toReais(v)])));
    setCoupons(await api("/sites/" + site + "/store/coupons"));
  };
  useEffect(() => {
    load().catch((e) => setError((e as Error).message));
  }, [site]);

  if (!s) return error ? <p role="alert">{message(l, error)}</p> : null;
  const set = (patch: Partial<Settings>) => {
    setS({ ...s, ...patch });
    setSaved(false);
    setError("");
  };

  const needsTerms = s.mode === "manual" && s.termsVersion !== STORE_SELLER_TERMS;

  async function save() {
    setError("");
    if (needsTerms && !acceptTerms) return setError("store_terms_required");
    const byState = Object.fromEntries(
      Object.entries(states)
        .map(([k, v]) => [k, toCents(v ?? "")])
        .filter(([, v]) => v !== null),
    );
    try {
      const next = await api<Settings>("/sites/" + site + "/store/settings", "PUT", {
        ...s!,
        shipping: { ...s!.shipping, flat: toCents(flat), byState },
        acceptTerms: needsTerms && acceptTerms,
      });
      setS(next);
      setAcceptTerms(false);
      setSaved(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function addCoupon() {
    setError("");
    const value = Number(draftCoupon.value.replace(",", "."));
    try {
      await api("/sites/" + site + "/store/coupons", "POST", {
        code: draftCoupon.code,
        percentBps: draftCoupon.kind === "percent" ? Math.round(value * 100) : null,
        amountCents: draftCoupon.kind === "amount" ? toCents(draftCoupon.value) : null,
        maxUses: draftCoupon.maxUses ? Number(draftCoupon.maxUses) : null,
        expiresOn: draftCoupon.expiresOn || null,
      });
      setDraftCoupon({ code: "", kind: "percent", value: "", maxUses: "", expiresOn: "" });
      setCoupons(await api("/sites/" + site + "/store/coupons"));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  return (
    <section className={cn(card, "mb-6 space-y-5 p-5")} aria-label={tr("Orders and payment", "Pedidos e pagamento")}>
      <div>
        <h2 className="font-display text-[18px] font-semibold">{tr("Orders and payment", "Pedidos e pagamento")}</h2>
        <p className="mt-1 text-[12.5px] text-ink/55">
          {tr(
            "Manual orders: buyers order on your site and pay you directly (Pix or as you explain). The items are held while they pay; you check your statement and confirm here. The platform never receives the money and charges no fee per sale.",
            "Pedidos manuais: o comprador faz o pedido no seu site e paga diretamente a você (Pix ou como você explicar). Os itens ficam reservados enquanto ele paga; você confere o extrato e confirma aqui. A plataforma nunca recebe o dinheiro e não cobra taxa por venda.",
          )}
        </p>
      </div>
      <fieldset className="flex flex-wrap gap-2" aria-label={tr("How the store sells", "Como a loja vende")}>
        {(
          [
            ["showcase", tr("Showcase: each product's own buy link", "Vitrine: link de compra de cada produto")],
            ["manual", tr("Manual orders on my site", "Pedidos manuais no meu site")],
          ] as const
        ).map(([mode, text]) => (
          <label
            key={mode}
            className={cn("cursor-pointer rounded-full border px-3 py-1.5 text-[12.5px]", s.mode === mode ? "border-ink bg-ink text-paper" : "border-ink/15", mode === "manual" && !enabled && "opacity-50")}
          >
            <input type="radio" name="store-mode" className="sr-only" disabled={mode === "manual" && !enabled} checked={s.mode === mode} onChange={() => set({ mode })} />
            {text}
          </label>
        ))}
      </fieldset>
      {!enabled && <p className="text-[12.5px] text-ink/55">{tr("Manual orders are not available on this server yet.", "Pedidos manuais ainda não estão disponíveis neste servidor.")}</p>}
      {s.mode === "manual" && (
        <>
          <p className="text-[12.5px] text-ink/55">
            {tr(
              "Mark each product \"Sell through my store\" in Pages. Products linked to a stock item sell their variants at the variant price, and the stock is held and taken automatically.",
              "Marque cada produto com \"Vender pela minha loja\" em Páginas. Produtos ligados a um item de estoque vendem as variantes pelo preço da variante, e o estoque é reservado e baixado sozinho.",
            )}
          </p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={label}>{tr("Pix key shown to buyers", "Chave Pix mostrada ao comprador")}</span>
              <input className={input} maxLength={140} value={s.pixKey} onChange={(e) => set({ pixKey: e.target.value })} />
            </label>
            <label>
              <span className={label}>{tr("WhatsApp (digits with country code)", "WhatsApp (só números, com DDI)")}</span>
              <input className={input} inputMode="numeric" maxLength={15} placeholder="5511999999999" value={s.whatsapp} onChange={(e) => set({ whatsapp: e.target.value.replace(/\D/g, "") })} />
            </label>
            <label className="sm:col-span-2">
              <span className={label}>{tr("Payment instructions", "Instruções de pagamento")}</span>
              <textarea className={input} rows={3} maxLength={1000} value={s.instructions} onChange={(e) => set({ instructions: e.target.value })} />
            </label>
            <label>
              <span className={label}>{tr("Hold unpaid orders for (hours)", "Reservar pedidos não pagos por (horas)")}</span>
              <input className={input} type="number" min={1} max={72} value={s.pendingHours} onChange={(e) => set({ pendingHours: Math.max(1, Math.min(72, Number(e.target.value) || 24)) })} />
            </label>
            <label className="sm:col-span-2">
              <span className={label}>{tr("Refund policy", "Política de reembolso")}</span>
              <textarea className={input} rows={3} maxLength={2000} value={s.refundPolicy} onChange={(e) => set({ refundPolicy: e.target.value })} />
            </label>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <label>
              <span className={label}>{tr("Contact email for buyers", "E-mail de contato para compradores")}</span>
              <input
                className={input}
                type="email"
                required
                maxLength={254}
                value={s.contactEmail}
                onChange={(e) => set({ contactEmail: e.target.value.trim() })}
              />
              <span className="mt-1 block text-[11.5px] text-ink/50">
                {tr("Shown at checkout and on the order page; buyers' replies to order emails go here.", "Aparece no checkout e na página do pedido; as respostas dos compradores aos e-mails do pedido chegam aqui.")}
              </span>
            </label>
            <label>
              <span className={label}>{tr("Seller details (optional)", "Dados do vendedor (opcional)")}</span>
              <textarea
                className={input}
                rows={2}
                maxLength={300}
                placeholder={tr("Name, CPF or CNPJ, city", "Nome, CPF ou CNPJ, cidade")}
                value={s.sellerInfo}
                onChange={(e) => set({ sellerInfo: e.target.value })}
              />
              <span className="mt-1 block text-[11.5px] text-ink/50">
                {tr("Shown to buyers. See the seller terms for what the law may ask.", "Aparece para o comprador. Veja nos termos do vendedor o que a lei pode exigir.")}
              </span>
            </label>
          </div>
          <fieldset className="space-y-3">
            <legend className={label}>{tr("Delivery of physical items", "Entrega de itens físicos")}</legend>
            <label className="block max-w-[260px]">
              <span className="text-[12.5px]">{tr("Shipping, one price (empty: off)", "Frete, preço único (vazio: desligado)")}</span>
              <input className={input} inputMode="decimal" placeholder="0,00" value={flat} onChange={(e) => (setFlat(e.target.value), setSaved(false))} />
            </label>
            <details>
              <summary className="cursor-pointer text-[12.5px] text-ink/60">{tr("Price per state (overrides the single price)", "Preço por estado (substitui o preço único)")}</summary>
              <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-6">
                {brazilStates.map((uf) => (
                  <label key={uf} className="text-[11px]">
                    {uf}
                    <input className={input} inputMode="decimal" value={states[uf] ?? ""} onChange={(e) => (setStates({ ...states, [uf]: e.target.value }), setSaved(false))} />
                  </label>
                ))}
              </div>
            </details>
            <label className="flex items-center gap-2 text-[12.5px]">
              <input type="checkbox" checked={s.shipping.pickup} onChange={(e) => set({ shipping: { ...s.shipping, pickup: e.target.checked } })} />
              {tr("Free pickup", "Retirada grátis")}
            </label>
            {s.shipping.pickup && (
              <input
                className={input}
                maxLength={200}
                aria-label={tr("Where and when to pick up", "Onde e quando retirar")}
                placeholder={tr("At the fair, booth 12, Jan 15", "Na feira, mesa 12, 15/01")}
                value={s.shipping.pickupNote}
                onChange={(e) => set({ shipping: { ...s.shipping, pickupNote: e.target.value } })}
              />
            )}
          </fieldset>
          <SellerTerms l={l} settings={s} needs={needsTerms} accept={acceptTerms} onAccept={(v) => (setAcceptTerms(v), setSaved(false), setError(""))} />
        </>
      )}
      <div className="flex items-center gap-3">
        <button type="button" className={inkPill} onClick={save}>
          {tr("Save store settings", "Salvar configurações da loja")}
        </button>
        {saved && <span role="status" className="text-[12.5px] text-ink/55">{tr("Saved", "Salvo")}</span>}
      </div>

      {s.mode === "manual" && coupons && (
        <section aria-label={tr("Coupons", "Cupons")} className="space-y-3 border-t border-ink/10 pt-4">
          <h3 className="font-display text-[15px] font-semibold">{tr("Coupons", "Cupons")}</h3>
          {coupons.limit === 0 ? (
            <p className="text-[12.5px] text-ink/55">
              {tr("Coupons come with the Artist plan.", "Cupons vêm com o plano Artist.")}{" "}
              <button type="button" className="underline" onClick={onUpgrade}>
                {tr("See plans", "Ver planos")}
              </button>
            </p>
          ) : (
            <>
              <ul className="space-y-1 text-[13px]">
                {coupons.coupons.map((c) => (
                  <li key={c.id} className="flex items-center gap-3">
                    <strong>{c.code}</strong>
                    <span className="text-ink/60">
                      {c.percentBps !== null ? c.percentBps / 100 + "%" : "R$ " + toReais(c.amountCents)} · {c.uses}
                      {c.maxUses ? "/" + c.maxUses : ""} {tr("uses", "usos")}
                      {c.expiresOn ? " · " + tr("until", "até") + " " + c.expiresOn : ""}
                    </span>
                    <button
                      type="button"
                      className="text-[12px] underline"
                      onClick={async () => {
                        await api("/sites/" + site + "/store/coupons/" + c.id, "DELETE");
                        setCoupons(await api("/sites/" + site + "/store/coupons"));
                      }}
                    >
                      {tr("Archive", "Arquivar")}
                    </button>
                  </li>
                ))}
              </ul>
              <div className="flex flex-wrap items-end gap-2">
                <label>
                  <span className={label}>{tr("Code", "Código")}</span>
                  <input className={input} maxLength={30} value={draftCoupon.code} onChange={(e) => setDraftCoupon({ ...draftCoupon, code: e.target.value })} />
                </label>
                <label>
                  <span className={label}>{tr("Kind", "Tipo")}</span>
                  <select className={input} value={draftCoupon.kind} onChange={(e) => setDraftCoupon({ ...draftCoupon, kind: e.target.value })}>
                    <option value="percent">%</option>
                    <option value="amount">R$</option>
                  </select>
                </label>
                <label>
                  <span className={label}>{tr("Value", "Valor")}</span>
                  <input className={input} inputMode="decimal" value={draftCoupon.value} onChange={(e) => setDraftCoupon({ ...draftCoupon, value: e.target.value })} />
                </label>
                <label>
                  <span className={label}>{tr("Max uses", "Máx. de usos")}</span>
                  <input className={input} type="number" min={1} value={draftCoupon.maxUses} onChange={(e) => setDraftCoupon({ ...draftCoupon, maxUses: e.target.value })} />
                </label>
                <label>
                  <span className={label}>{tr("Valid until", "Válido até")}</span>
                  <input className={input} type="date" value={draftCoupon.expiresOn} onChange={(e) => setDraftCoupon({ ...draftCoupon, expiresOn: e.target.value })} />
                </label>
                <button type="button" className={ghostPill} onClick={addCoupon} disabled={coupons.coupons.length >= coupons.limit}>
                  {tr("Add coupon", "Adicionar cupom")}
                </button>
              </div>
            </>
          )}
        </section>
      )}
      {error && (
        <p role="alert" className="text-[12.5px] text-coral">
          {message(l, error)}
        </p>
      )}
    </section>
  );
}

/** The seller terms in short, with the full text and the acceptance. */
function SellerTerms({ l, settings, needs, accept, onAccept }: { l: Lang; settings: Settings; needs: boolean; accept: boolean; onAccept: (v: boolean) => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const link = (
    <a href="/legal/store-seller" target="_blank" className="underline underline-offset-2">
      {tr("Read the seller terms", "Ler os termos do vendedor")}
    </a>
  );
  if (!needs)
    return (
      <p className="text-[12px] text-ink/55" data-terms={settings.termsVersion}>
        {tr("Seller terms accepted", "Termos do vendedor aceitos")}
        {settings.termsAcceptedAt ? " " + tr("on", "em") + " " + new Date(settings.termsAcceptedAt).toLocaleDateString(l === "en" ? "en-US" : "pt-BR") : ""} ·{" "}
        {tr("version", "versão")} {settings.termsVersion} · {link}
      </p>
    );
  return (
    <section aria-label={tr("Seller terms", "Termos do vendedor")} className="space-y-2 rounded-xl border border-ink/15 bg-ink/[0.03] p-4">
      <h3 className="font-display text-[15px] font-semibold">{tr("Seller terms", "Termos do vendedor")}</h3>
      {settings.termsVersion && (
        <p className="text-[12.5px] text-ink/70">{tr("The seller terms changed. Accept the new version to keep saving the store.", "Os termos do vendedor mudaram. Aceite a nova versão para continuar salvando a loja.")}</p>
      )}
      <ul className="list-disc space-y-1 pl-5 text-[12.5px] text-ink/70">
        <li>{tr("You are the seller: the sale is between you and the buyer.", "Você é o vendedor: a venda é entre você e o comprador.")}</li>
        <li>
          {tr(
            "Buyers pay you directly. The platform never receives or checks payments and charges no fee per sale. Confirm only what you see in your statement.",
            "O comprador paga diretamente a você. A plataforma nunca recebe nem confere pagamentos e não cobra taxa por venda. Confirme só o que aparecer no seu extrato.",
          )}
        </li>
        <li>
          {tr(
            "You follow consumer law (CDC): clear information, delivery as announced, 7-day withdrawal for online purchases and warranty against defects.",
            "Você cumpre o Código de Defesa do Consumidor: informação clara, entrega como anunciada, arrependimento em 7 dias nas compras pela internet e garantia contra defeitos.",
          )}
        </li>
        <li>{tr("You issue invoices, handle your taxes and make refunds yourself, recording them here.", "Você emite a nota fiscal, cuida dos seus impostos e faz os reembolsos por conta própria, registrando-os aqui.")}</li>
        <li>
          {tr(
            "You are the controller of your buyers' data (LGPD); the platform processes it on your behalf.",
            "Você é o controlador dos dados dos compradores (LGPD); a plataforma os trata em seu nome.",
          )}
        </li>
      </ul>
      <p className="text-[12px]">
        {link} · {tr("Draft pending legal review", "Rascunho pendente de revisão jurídica")}
      </p>
      <label className="flex items-start gap-2 text-[12.5px]">
        <input type="checkbox" className="mt-0.5" checked={accept} onChange={(e) => onAccept(e.target.checked)} />
        {tr("I have read and accept the seller terms", "Li e aceito os termos do vendedor")} ({tr("version", "versão")} {STORE_SELLER_TERMS})
      </label>
    </section>
  );
}
