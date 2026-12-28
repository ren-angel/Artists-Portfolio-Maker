import { legalDocuments, type LegalDocument } from "@doodallery/shared";

/* DRAFT legal texts. They describe how the software actually behaves, but
   they are NOT legal advice and must be reviewed by a qualified lawyer in
   Brazil (LGPD, CDC, Marco Civil) before commercial launch. Operator details
   come from LEGAL_* environment variables. */

type Section = [heading: string, body: string];
type Doc = { title: string; sections: Section[] };
type Vars = { entity: string; email: string; brand: string };

const en = (v: Vars): Record<LegalDocument, Doc> => ({
  terms: {
    title: "Terms of service",
    sections: [
      ["Who we are", `${v.brand} is operated by ${v.entity}. Contact: ${v.email}.`],
      ["Your account", "You must provide accurate information, keep your password private and be old enough to contract under the law that applies to you. You are responsible for what you publish."],
      ["Your content stays yours", `You keep all rights to the artwork and text you upload. You grant ${v.brand} only the limited permission needed to store, process (resize and convert) and display your content on the portfolio you publish, for as long as it is published. We do not sell or license your work.`],
      ["Acceptable use", "Do not upload content you do not have the right to share, or content that is illegal, infringing, deceptive or harmful. See the acceptable-use policy."],
      ["Plans and payments", "Paid plans are billed through our payment provider. Features turn on after payment is confirmed. See the refund and cancellation policy."],
      ["Suspension", "We may restrict accounts that break these terms or the law, after review. Restricted portfolios go offline; you can still contact support and export your data."],
      ["Changes", "We will notify you of material changes and ask you to accept new versions."],
    ],
  },
  privacy: {
    title: "Privacy policy",
    sections: [
      ["Data we keep", "Account: email, display name, password hash, verification status. Content: your portfolio and uploads. Billing: plan, amounts, dates and the payment provider's customer reference. We do not store card numbers or your CPF/CNPJ; those go directly to the payment provider."],
      ["Reading and video", "Comic preferences and progress are stored on your device. Loading a YouTube player connects your browser to YouTube. Artists can separately opt into the public directory."],
      ["Visitor analytics", "Public portfolio views are counted on our servers as daily totals per page, a referrer category and, if our hosting edge supplies it, a country code. We do not use cookies for analytics and we do not store visitors' IP addresses, browsers or identifiers."],
      ["Processors", "Hosting, database, object storage, transactional email and the payment provider process data on our behalf. [LIST PROVIDERS AND COUNTRIES]."],
      ["Your rights (LGPD)", `You can export your data from Settings, correct it, or delete your account at any time. Contact ${v.email} for other requests.`],
      ["Retention", "Deleted accounts are removed from the live database immediately. Billing records required by law are kept without your login data. Backups expire after [RETENTION PERIOD]. Aggregate analytics are kept for up to 400 days."],
    ],
  },
  refunds: {
    title: "Refund and cancellation policy",
    sections: [
      ["Cancel any time", "Cancelling stops future charges. Paid features continue until the end of the period you already paid for. Your content is never deleted because a plan ends."],
      ["Card and Pix", "Card subscriptions renew automatically. Pix subscriptions send an invoice each cycle that you pay manually; they never renew without your payment."],
      ["Refunds", "[DEFINE REFUND WINDOW, e.g. right of withdrawal within 7 days under the Brazilian Consumer Defense Code (art. 49)]. Refund requests: " + v.email + "."],
      ["Failed payments", "If a renewal is not confirmed, your plan stays active for a 7-day grace period. After that the portfolio continues on the free plan with all content preserved."],
      ["Plan changes", "Upgrades apply as soon as the new payment is confirmed; there is no proration. Downgrades start when the current paid period ends."],
    ],
  },
  content: {
    title: "Content ownership policy",
    sections: [
      ["AI training", "We never use uploaded artist content to train AI models."],
      ["Digital products", "A product is sold either through the external store named on its page, which handles payment and order support, or through the artist's own store with manual orders (see the store terms). Files are delivered through private links that expire: issued by the artist after checking an external order, or on the order page once the artist confirms the payment."],
      ["Ownership", `Artists own their work. ${v.brand} claims no ownership of uploaded artwork, and the platform name never replaces your authorship on your portfolio.`],
      ["Processing", "Uploads are re-encoded for display and stripped of camera metadata. Originals are not shared with third parties beyond our storage processors."],
      ["After deletion", "Deleting an artwork or your account removes it from your portfolio; stored files are queued for deletion."],
    ],
  },
  "acceptable-use": {
    title: "Acceptable-use policy",
    sections: [
      ["Not allowed", "Content that infringes copyright or trademarks, sexual content involving minors, harassment, threats, malware, phishing, impersonation, or anything illegal in Brazil or where you live."],
      ["Mature art", "[DEFINE POLICY FOR ADULT OR MATURE ARTWORK]."],
      ["Enforcement", "Reports are reviewed by people. We may remove content or restrict accounts, and we keep a record of administrative actions."],
    ],
  },
  copyright: {
    title: "Copyright and takedown requests",
    sections: [
      ["Report infringement", "If a portfolio uses your work without permission, send the address of the page, a description of your work, your contact details and a statement that you are the rights holder or authorized to act for them."],
      ["Appeals", `Send the portfolio address, the decision you received and any supporting information to ${v.email} for human review.`],
      ["What happens next", "We review each notice, may restrict the content while we do, and inform the portfolio owner, who may respond."],
    ],
  },
  "store-buyer": {
    title: "Buying from an artist's store",
    sections: [
      ["Who sells to you", `Each store on ${v.brand} belongs to an independent artist, who is the seller. The sale is a contract between you and the artist. ${v.brand}, operated by ${v.entity}, only provides the store software: it does not sell, deliver, receive payment for or guarantee the products.`],
      ["How payment works", "You pay the artist directly, by Pix or as the artist explains on the order page. The platform does not receive, hold, check or refund payments. Your items are held for the time shown on the order page, and the artist confirms the payment by hand after checking it. Pay only to the key or account shown on your order page."],
      ["What the store tells you", "Checkout shows the price of each item, the delivery cost and the total before you order. The order page shows how to pay, how you receive the items, the artist's refund policy and how to reach the artist, plus the seller details the artist provides."],
      ["Right of withdrawal (7 days)", "Under the Brazilian Consumer Defense Code (CDC, art. 49), a purchase made outside a physical store can be withdrawn within 7 days of receiving the product, with a refund of everything you paid, delivery included. To withdraw, contact the artist through the contact on your order page. [LEGAL REVIEW: how this applies to digital files already downloaded.]"],
      ["Refunds, defects and problems", `Refunds, exchanges and warranty for defects (CDC, art. 26) are the artist's responsibility. The artist sends the money back outside the platform and records the refund on your order, and you get an email about it. The artist's refund policy adds to these rights and cannot take them away. If the artist does not answer, write to ${v.email} with the order number: we can forward the complaint and restrict stores that break the rules, but we cannot refund a payment we never received.`],
      ["Invoices", "Invoices (nota fiscal), when the law requires one, are issued by the artist."],
      ["Your data (LGPD)", `The artist is the controller of the details you give at checkout (name, email, phone and, for deliveries, address) and uses them to handle your order. ${v.brand} stores and processes them on the artist's behalf, as a processor, to run the store and send the order emails. The delivery address is deleted 180 days after delivery; name, email and phone are kept for 5 years from the order (CDC, art. 27), and then the order is anonymized. To see, correct or delete your data, contact the artist; you can also write to ${v.email}.`],
      ["Your order link", "The link in the order email is the only way back to your order. Do not share it: anyone with it can see the order and download its paid files."],
    ],
  },
  "store-seller": {
    title: "Seller terms for artist stores",
    sections: [
      ["You are the seller", `When you turn on manual orders, you sell in your own name and the sale is a contract between you and the buyer. ${v.brand} provides the store software and takes no part in the sale. These terms add to the terms of service and the acceptable-use policy.`],
      ["Payments", "Buyers pay you directly. The platform never receives, holds, checks or transfers money, and charges no fee per sale. Confirm a payment only after you see it in your own statement: the platform cannot detect a fake receipt. A confirmed order takes the stock, books the sale in Sales and metrics marked \"reported by the artist\" and releases digital downloads."],
      ["Consumer law (CDC)", "You must follow the Brazilian Consumer Defense Code: clear information about the product, price and delivery; delivery in the time you announce; the 7-day right of withdrawal for purchases made outside a physical store (art. 49), with a refund of everything paid, delivery included; and warranty against defects (art. 26). Your refund policy may add to these rights but cannot take them away."],
      ["Contact and seller details", "Keep your store contact email current: buyers see it and their replies to order emails reach it. The \"Seller details\" field is shown at checkout and on the order page. Online sales rules (Decreto 7.962/2013) ask sellers to show their name, CPF or CNPJ, address and contact. [LEGAL REVIEW: when this applies to each artist and what the field must hold.]"],
      ["Taxes and invoices", "You are responsible for your taxes, invoices (nota fiscal), registration (for example as MEI) and any licence your products need. The platform issues no invoice for your sales and keeps no tax record for you. Export your orders and sales before deleting the account."],
      ["Refunds", "You make refunds yourself, outside the platform, and record them on the order (full or partial, choosing whether the units come back to stock). A full refund ends the buyer's download links. The platform cannot refund a buyer for you."],
      ["Buyer data (LGPD)", `You are the controller of your buyers' data; ${v.brand} is the processor and handles it only to run your store (orders, order emails, retention). Use it for the order and what the law allows, and do not add buyers to mailing lists without their consent. Delivery addresses are deleted 180 days after delivery, and orders are anonymized 5 years after they were placed. You answer buyers' requests to see, correct or delete their data; the data export in Settings includes your orders. The account cannot be deleted while orders are open.`],
      ["What you may sell", "Only products you have the right to sell and that are legal in Brazil. We may turn off orders or restrict a store after review when these terms or the law are broken; your orders stay available for export."],
      ["Changes", "When these terms change, you are asked to accept the new version the next time you save the store with manual orders."],
    ],
  },
});
const pt = (v: Vars): Record<LegalDocument, Doc> => ({
  terms: {
    title: "Termos de uso",
    sections: [
      ["Quem somos", `${v.brand} é operado por ${v.entity}. Contato: ${v.email}.`],
      ["Sua conta", "Você deve fornecer informações corretas, manter a senha em sigilo e ter idade para contratar segundo a lei aplicável. Você é responsável pelo que publica."],
      ["Seu conteúdo continua seu", `Você mantém todos os direitos sobre as obras e textos enviados. Concede a ${v.brand} apenas a permissão limitada para armazenar, processar (redimensionar e converter) e exibir o conteúdo no portfólio que você publica, enquanto estiver publicado. Não vendemos nem licenciamos suas obras.`],
      ["Uso aceitável", "Não envie conteúdo que você não tenha direito de compartilhar, nem conteúdo ilegal, infrator, enganoso ou nocivo. Veja a política de uso aceitável."],
      ["Planos e pagamentos", "Planos pagos são cobrados pelo nosso provedor de pagamento. Os recursos são liberados após a confirmação do pagamento. Veja a política de reembolso e cancelamento."],
      ["Suspensão", "Podemos restringir contas que violem estes termos ou a lei, após análise. Portfólios restritos saem do ar; você ainda pode falar com o suporte e exportar seus dados."],
      ["Alterações", "Avisaremos sobre mudanças relevantes e pediremos seu aceite das novas versões."],
    ],
  },
  privacy: {
    title: "Política de privacidade",
    sections: [
      ["Dados que guardamos", "Conta: e-mail, nome artístico, hash da senha, status de verificação. Conteúdo: portfólio e envios. Cobrança: plano, valores, datas e a referência de cliente do provedor. Não guardamos números de cartão nem seu CPF/CNPJ; eles vão diretamente ao provedor de pagamento."],
      ["Estatísticas de visitantes", "Visualizações do portfólio público são contadas nos nossos servidores como totais diários por página, uma categoria de origem e, se a infraestrutura informar, o país. Não usamos cookies de estatística nem guardamos IP, navegador ou identificadores de visitantes."],
      ["Operadores", "Hospedagem, banco de dados, armazenamento de arquivos, e-mail transacional e provedor de pagamento tratam dados em nosso nome. [LISTAR FORNECEDORES E PAÍSES]."],
      ["Leitura e vídeo", "As preferências e o progresso de leitura ficam no seu dispositivo. Ao carregar um player do YouTube, seu navegador se conecta ao YouTube. Artistas podem optar separadamente por aparecer no diretório público."],
      ["Seus direitos (LGPD)", `Você pode exportar seus dados nas Configurações, corrigi-los ou excluir a conta a qualquer momento. Outros pedidos: ${v.email}.`],
      ["Retenção", "Contas excluídas saem do banco de dados ativo imediatamente. Registros de cobrança exigidos por lei são mantidos sem dados de acesso. Backups expiram após [PERÍODO]. Estatísticas agregadas ficam até 400 dias."],
    ],
  },
  refunds: {
    title: "Política de reembolso e cancelamento",
    sections: [
      ["Cancele quando quiser", "O cancelamento interrompe cobranças futuras. Os recursos pagos continuam até o fim do período já pago. Seu conteúdo nunca é apagado porque um plano terminou."],
      ["Cartão e Pix", "Assinaturas no cartão renovam automaticamente. No Pix enviamos uma fatura a cada ciclo para pagamento manual; nunca há renovação sem o seu pagamento."],
      ["Reembolsos", "[DEFINIR PRAZO, ex.: direito de arrependimento em 7 dias conforme o art. 49 do CDC]. Pedidos: " + v.email + "."],
      ["Pagamentos não confirmados", "Se uma renovação não for confirmada, o plano segue ativo por 7 dias de carência. Depois, o portfólio continua no plano grátis com todo o conteúdo preservado."],
      ["Mudança de plano", "Upgrades valem assim que o novo pagamento é confirmado, sem proporcionalidade. Reduções começam ao fim do período pago atual."],
    ],
  },
  content: {
    title: "Política de propriedade do conteúdo",
    sections: [
      ["Treinamento de IA", "Nunca usamos o conteúdo enviado por artistas para treinar modelos de IA."],
      ["Produtos digitais", "Um produto é vendido pela loja externa indicada na página dele, que cuida do pagamento e do atendimento, ou pela loja do próprio artista com pedidos manuais (veja os termos da loja). Os arquivos são entregues por links privados que expiram: emitidos pelo artista depois de conferir um pedido externo, ou na página do pedido quando o artista confirma o pagamento."],
      ["Propriedade", `As obras pertencem aos artistas. ${v.brand} não reivindica a propriedade das obras enviadas, e o nome da plataforma nunca substitui sua autoria no portfólio.`],
      ["Processamento", "Os envios são recodificados para exibição e têm os metadados de câmera removidos. Os originais não são compartilhados com terceiros além dos operadores de armazenamento."],
      ["Após a exclusão", "Excluir uma obra ou a conta a remove do portfólio; os arquivos armazenados entram na fila de exclusão."],
    ],
  },
  "acceptable-use": {
    title: "Política de uso aceitável",
    sections: [
      ["Não permitido", "Conteúdo que viole direitos autorais ou marcas, conteúdo sexual envolvendo menores, assédio, ameaças, malware, phishing, falsidade ideológica ou qualquer coisa ilegal no Brasil ou onde você vive."],
      ["Arte adulta", "[DEFINIR POLÍTICA PARA ARTE ADULTA OU SENSÍVEL]."],
      ["Aplicação", "Denúncias são analisadas por pessoas. Podemos remover conteúdo ou restringir contas, e registramos as ações administrativas."],
    ],
  },
  copyright: {
    title: "Direitos autorais e pedidos de remoção",
    sections: [
      ["Denuncie uma violação", "Se um portfólio usa sua obra sem permissão, envie o endereço da página, a descrição da obra, seus contatos e uma declaração de que você é titular dos direitos ou está autorizado a agir em nome dele."],
      ["Recursos", `Envie o endereço do portfólio, a decisão recebida e as informações de apoio para ${v.email} para análise humana.`],
      ["O que acontece depois", "Analisamos cada pedido, podemos restringir o conteúdo durante a análise e informamos o dono do portfólio, que pode responder."],
    ],
  },
  "store-buyer": {
    title: "Compras nas lojas dos artistas",
    sections: [
      ["Quem vende para você", `Cada loja em ${v.brand} pertence a um artista independente, que é o vendedor. A compra é um contrato entre você e o artista. ${v.brand}, operado por ${v.entity}, só fornece o sistema da loja: não vende, não entrega, não recebe o pagamento e não garante os produtos.`],
      ["Como funciona o pagamento", "Você paga diretamente ao artista, por Pix ou como ele explicar na página do pedido. A plataforma não recebe, não guarda, não confere e não reembolsa pagamentos. Os itens ficam reservados pelo prazo mostrado na página do pedido, e o artista confirma o pagamento manualmente depois de conferir. Pague só para a chave ou conta que aparece na página do seu pedido."],
      ["O que a loja informa", "O checkout mostra o preço de cada item, o valor da entrega e o total antes do pedido. A página do pedido mostra como pagar, como você recebe os itens, a política de reembolso do artista, o contato do artista e os dados do vendedor que ele informar."],
      ["Direito de arrependimento (7 dias)", "Pelo Código de Defesa do Consumidor (CDC, art. 49), a compra feita fora do estabelecimento comercial pode ser desfeita em até 7 dias a contar do recebimento do produto, com devolução de tudo o que você pagou, inclusive a entrega. Para desistir, fale com o artista pelo contato da página do pedido. [REVISÃO JURÍDICA: como isso se aplica a arquivos digitais já baixados.]"],
      ["Reembolsos, defeitos e problemas", `Reembolso, troca e garantia contra defeitos (CDC, art. 26) são responsabilidade do artista. Ele devolve o dinheiro fora da plataforma e registra o reembolso no pedido, e você recebe um e-mail avisando. A política de reembolso do artista soma a esses direitos e não pode tirá-los. Se o artista não responder, escreva para ${v.email} com o número do pedido: podemos encaminhar a reclamação e restringir lojas que descumprem as regras, mas não podemos reembolsar um pagamento que nunca recebemos.`],
      ["Nota fiscal", "A nota fiscal, quando a lei exigir, é emitida pelo artista."],
      ["Seus dados (LGPD)", `O artista é o controlador dos dados que você informa no checkout (nome, e-mail, telefone e, nas entregas, endereço) e os usa para atender o seu pedido. ${v.brand} guarda e trata esses dados em nome do artista, como operador, para fazer a loja funcionar e enviar os e-mails do pedido. O endereço de entrega é apagado 180 dias depois da entrega; nome, e-mail e telefone ficam guardados por 5 anos a partir do pedido (CDC, art. 27) e depois o pedido é anonimizado. Para ver, corrigir ou apagar seus dados, fale com o artista; você também pode escrever para ${v.email}.`],
      ["O link do pedido", "O link do e-mail do pedido é o único caminho de volta para ele. Não compartilhe: quem tiver o link vê o pedido e baixa os arquivos pagos."],
    ],
  },
  "store-seller": {
    title: "Termos do vendedor nas lojas dos artistas",
    sections: [
      ["Você é o vendedor", `Ao ligar os pedidos manuais, você vende em seu próprio nome, e a venda é um contrato entre você e o comprador. ${v.brand} fornece o sistema da loja e não participa da venda. Estes termos se somam aos termos de uso e à política de uso aceitável.`],
      ["Pagamentos", "O comprador paga diretamente a você. A plataforma nunca recebe, guarda, confere ou transfere dinheiro, e não cobra taxa por venda. Confirme um pagamento só depois de vê-lo no seu próprio extrato: a plataforma não detecta comprovante falso. Confirmar o pedido baixa o estoque, lança a venda em Vendas e métricas como \"informado pelo artista\" e libera os downloads digitais."],
      ["Lei do consumidor (CDC)", "Você deve cumprir o Código de Defesa do Consumidor: informação clara sobre produto, preço e entrega; entrega no prazo que você anunciar; direito de arrependimento em 7 dias nas compras fora do estabelecimento comercial (art. 49), com devolução de tudo o que foi pago, inclusive a entrega; e garantia contra defeitos (art. 26). Sua política de reembolso pode somar a esses direitos, mas não pode tirá-los."],
      ["Contato e dados do vendedor", "Mantenha o e-mail de contato da loja atualizado: o comprador o vê, e as respostas aos e-mails do pedido chegam nele. O campo \"Dados do vendedor\" aparece no checkout e na página do pedido. As regras do comércio eletrônico (Decreto 7.962/2013) pedem que o vendedor mostre nome, CPF ou CNPJ, endereço e contato. [REVISÃO JURÍDICA: quando isso se aplica a cada artista e o que o campo deve conter.]"],
      ["Impostos e nota fiscal", "Você é responsável pelos seus impostos, pela nota fiscal, pelo seu cadastro (por exemplo, como MEI) e por qualquer licença que seus produtos exijam. A plataforma não emite nota das suas vendas e não guarda registro fiscal por você. Exporte seus pedidos e suas vendas antes de excluir a conta."],
      ["Reembolsos", "Você faz o reembolso por conta própria, fora da plataforma, e o registra no pedido (total ou parcial, escolhendo se as unidades voltam ao estoque). O reembolso total encerra os links de download do comprador. A plataforma não reembolsa o comprador por você."],
      ["Dados dos compradores (LGPD)", `Você é o controlador dos dados dos seus compradores; ${v.brand} é o operador e os trata só para fazer a sua loja funcionar (pedidos, e-mails do pedido, retenção). Use os dados para o pedido e para o que a lei permitir, e não inclua compradores em listas de e-mail sem consentimento. O endereço de entrega é apagado 180 dias depois da entrega, e o pedido é anonimizado 5 anos depois de feito. Você responde aos pedidos dos compradores para ver, corrigir ou apagar os dados; a exportação em Configurações inclui seus pedidos. A conta não pode ser excluída com pedidos em aberto.`],
      ["O que você pode vender", "Só produtos que você tem o direito de vender e que sejam legais no Brasil. Podemos desligar os pedidos ou restringir a loja, após análise, quando estes termos ou a lei forem descumpridos; seus pedidos continuam disponíveis para exportação."],
      ["Alterações", "Quando estes termos mudarem, pediremos o aceite da nova versão na próxima vez que você salvar a loja com pedidos manuais."],
    ],
  },
});

export function legal(doc: string, lang: "en" | "pt-BR", brand: string) {
  if (!(doc in legalDocuments)) return null;
  const vars = {
    brand,
    entity: process.env.LEGAL_ENTITY_NAME || "[LEGAL ENTITY NAME AND CNPJ]",
    email: process.env.SUPPORT_EMAIL || "[SUPPORT EMAIL]",
  };
  return {
    ...(lang === "en" ? en(vars) : pt(vars))[doc as LegalDocument],
    version: legalDocuments[doc as LegalDocument],
  };
}
