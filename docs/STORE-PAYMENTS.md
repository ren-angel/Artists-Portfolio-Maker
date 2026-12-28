# Loja dos artistas · pagamentos, textos legais e plano futuro

Status: **rascunho para revisão (Fase 8, 28/12/2026).** Nada aqui é parecer jurídico. Os textos legais citados estão no código marcados como rascunho e precisam de revisão por advogado no Brasil (CDC, Decreto 7.962/2013, LGPD, tributário) antes de ligar `STORE_ORDERS` em produção.

Origem: [`BUSINESS-TOOLS-PLAN.md`](BUSINESS-TOOLS-PLAN.md) §6, §9 e §11 (fase 8). Arquitetura: [`DDD-ARCHITECTURE.md`](DDD-ARCHITECTURE.md).

Sumário:
1. Como a loja funciona hoje (pedido manual)
2. Textos de comprador e de vendedor: onde ficam e o que dizem
3. O que falta para ligar `STORE_ORDERS` em produção
4. Pontos para revisão jurídica
5. LGPD e retenção
6. Plano futuro: pagamento integrado (não implementado)
7. Migração do pedido manual para o integrado

---

## 1. Como a loja funciona hoje (pedido manual)

A plataforma **não recebe, não guarda, não confere e não repassa dinheiro.** O artista é o vendedor de fato.

- **Modos** (`store_settings.mode`):
  - `showcase`: catálogo com link externo de compra em cada produto;
  - `manual`: carrinho e checkout no site do artista, que geram um pedido.
- **Fluxo do pedido manual:**
  1. O comprador monta o carrinho e aceita os termos de compra.
  2. O pedido nasce `awaiting` e reserva o estoque pelo prazo da loja (1 a 72 h).
  3. O comprador paga direto ao artista (Pix exibido, WhatsApp ou instruções livres).
  4. O artista confere o próprio extrato e clica **Confirmar pagamento** no studio. Isso baixa o estoque, lança a venda no ledger com `source='store'` ("informado pelo artista") e libera os downloads.
  5. Envio com rastreio, retirada, ou entrega automática quando o pedido é só digital.
  6. O reembolso é feito pelo artista, fora da plataforma, e registrado no pedido. O reembolso total revoga os links de download.
- **Sem taxa por venda** e **sem "verificado pela plataforma"**: a plataforma não vê o pagamento.
- **Flag:** `STORE_ORDERS=on|off`. Ligada no desenvolvimento e desligada por padrão em produção (`apps/api/src/platform/config.ts`). Com a flag desligada, só o modo vitrine aparece e a API recusa `mode=manual` com `store_orders_disabled`.

**Pronto para o integrado (§6 e §7):**
- `orders.mode` existe. Hoje o check aceita só `manual`; abrir `integrated` é trocar o check, sem reescrever a tabela.
- `payment_state` e `fulfillment_state` são máquinas separadas (`commerce/domain/order.ts`).
- O ledger já distingue `source='store'`, e os lançamentos da loja são imutáveis.
- A porta `SaleRecorder` (`recordPaid`/`recordRefund`) isola o `commerce` do `ledger`. O webhook do provedor chamaria a mesma porta.
- As chaves de idempotência do ledger (`order:<id>:item:<item>`, `order:<id>:refund:<n>:<item>`) servem para um webhook repetido.
- Todo valor leva a moeda junto (`currency` no pedido, no produto e na cotação). Hoje só `BRL`. USD é ampliar `storeCurrencies` e os checks.

---

## 2. Textos de comprador e de vendedor

### 2.1 Onde os textos já existiam

- `packages/shared/src/legal.ts`: versões dos documentos (`legalDocuments`). O aceite de conta fica na tabela `consents` (usuário, documento, versão, data).
- `apps/web/features/legal/legal.ts`: os textos em EN e PT. São renderizados em `/legal/<doc>` com a faixa "RASCUNHO pendente de revisão jurídica". O operador entra por `LEGAL_ENTITY_NAME` e `SUPPORT_EMAIL`; sem eles, aparecem os marcadores `[LEGAL ENTITY NAME AND CNPJ]` e `[SUPPORT EMAIL]`.
- Na loja, só havia frases soltas: "a plataforma não recebe nem confere pagamentos" no checkout, na página do pedido e no e-mail, e a caixa "Entendi como funciona o pagamento e aceito a política de reembolso do artista".

### 2.2 Decisão: dois documentos novos, mais resumos nos pontos de contato

| Documento | Versão | Página | Quem aceita, quando, e onde fica o registro |
|---|---|---|---|
| `store-buyer` · "Compras nas lojas dos artistas" | `2026-12-draft` | `/legal/store-buyer` | O comprador, a cada pedido (caixa obrigatória no checkout). A versão fica em `orders.terms_version` (migration `0023`). |
| `store-seller` · "Termos do vendedor nas lojas dos artistas" | `2026-12-draft` | `/legal/store-seller` | O artista, ao salvar a loja em modo manual. Fica em `store_settings.terms_version_accepted` e `terms_accepted_at`, e também em `consents` (documento `store-seller`). |

Também mudou a política de conteúdo (`content` → `2026-12-draft`). A seção "Produtos digitais" dizia que só a loja externa cuidava do pagamento; agora cita a loja do artista. Ela não é aceite obrigatório, então mudar a versão não pede novo aceite. **Os termos de uso (`terms`) e a privacidade (`privacy`) não mudaram:** são aceites obrigatórios, e mudar a versão pediria novo aceite a todas as contas. Ver §4.

**Por que um documento separado e não uma seção nos termos de uso:** o comprador não tem conta e não aceitou os termos de uso. O vendedor aceita uma vez, quando liga os pedidos, e só quem vende precisa aceitar.

**Os links legais apontam para a origem da plataforma** (`APP_ORIGIN/legal/...`): o `proxy.ts` devolve 404 para `/legal` nos hosts dos artistas (subdomínio e domínio próprio). No plano sem marca (`storeUnbranded`), o texto do link continua sem o nome da plataforma ("termos de compra"), mas o endereço é o da plataforma.

### 2.3 Onde cada texto aparece

| Ponto de contato | Arquivo | O que mostra |
|---|---|---|
| Checkout (`/go/cart`) | `entities/portfolio/store/Checkout.tsx` | Bloco "Antes de fazer o pedido": pagamento direto ao artista; a plataforma não recebe nem confere; o artista é o vendedor e cuida de entrega, nota fiscal e reembolso; arrependimento em 7 dias (CDC, art. 49); os dados vão para o artista, e a plataforma os guarda em nome dele (LGPD); contato e dados do vendedor. Caixa obrigatória: "Aceito os termos de compra e a política de reembolso do artista", com link. |
| Página do pedido (`/go/orders/<id>/<chave>`) | `entities/portfolio/store/OrderPage.tsx` | O aviso de pagamento que já existia, mais o bloco "Vendedor e seus direitos": contato (`mailto:`), dados do vendedor, arrependimento, "fale com o artista para desistir, pedir reembolso ou relatar um problema", reembolso pago pelo artista e o link dos termos de compra. |
| E-mail "pedido recebido" | `commerce/domain/messages.ts` (`buyerPlaced`) | Pagamento direto; o artista é o vendedor (entrega, nota, cancelamento, reembolso); arrependimento em 7 dias; como falar com o artista; link dos termos de compra. |
| E-mail "pedido enviado" | `messages.ts` (`buyerShipped`) | Arrependimento em 7 dias a partir do recebimento e o contato do artista. |
| Todos os e-mails ao comprador | `commerce/application/orders.ts` | `Reply-To` = e-mail de contato da loja. Responder fala com o artista, nunca com a plataforma. |
| E-mail ao artista (pedido novo) | `orders.ts` | `Reply-To` = e-mail do comprador. |
| Studio → Loja → "Pedidos e pagamento" | `features/store/StoreSettings.tsx` | Campos "E-mail de contato para compradores" (obrigatório no modo manual) e "Dados do vendedor" (opcional, até 300 caracteres). Quadro "Termos do vendedor" com o resumo em 5 pontos, link para o texto completo, aviso de rascunho e a caixa "Li e aceito os termos do vendedor (versão …)". Depois do aceite, mostra "Termos do vendedor aceitos em <data> · versão …". |
| Studio → Negócio → Pedidos (detalhe) | `features/store/Orders.tsx` | "Aceitou os termos de compra · <versão>". |
| Exportação LGPD (`/me/export`) | `compliance.routes.ts` | Contato, dados do vendedor e termos aceitos da loja; a versão dos termos de compra de cada pedido; os `consents`. |

### 2.4 Regras do aceite do vendedor (API)

`PUT /sites/:site/store/settings` (`commerce/application/settings.ts`):
- Salvar em `showcase` nunca pede contato nem termos.
- Salvar em `manual`:
  - sem `contactEmail`, a resposta é `400 store_contact_required`;
  - sem os termos aceitos na versão atual e sem `acceptTerms: true`, a resposta é `403 store_terms_required`.
- `acceptTerms: true` grava `terms_version_accepted = STORE_SELLER_TERMS` e `terms_accepted_at = now()`, e insere em `consents`. Aceitar de novo a mesma versão não muda a data.
- A loja **recebe pedidos** (`takesOrders`) só com a flag ligada, o modo manual e **algum** aceite registrado. Quando sai uma versão nova dos termos, a loja continua aberta e o próximo salvamento pede o novo aceite. Se a revisão jurídica exigir fechar a loja até o novo aceite, basta comparar com a versão atual em `takesOrders` (ver §4).
- Uma loja em modo manual sem aceite (gravada antes da `0023`) não recebe pedidos. Em produção ela não existe, porque a flag estava desligada.

Os textos completos estão em `apps/web/features/legal/legal.ts` (EN e PT). Resumo do que dizem:

**Comprador:** quem vende é o artista, e o contrato é com ele; a plataforma só fornece o sistema e não vende, não entrega, não recebe e não garante. O pagamento vai direto ao artista: a plataforma não recebe, não guarda, não confere e não reembolsa, e o comprador deve pagar só para a chave da página do pedido. A loja mostra preço, entrega, total, contato e dados do vendedor. Há o direito de arrependimento em 7 dias a partir do recebimento (CDC, art. 49), exercido pelo contato do artista. Reembolso, troca e garantia (art. 26) são do artista, e a política dele soma a esses direitos sem retirá-los; se o artista não responder, há um canal de suporte, mas a plataforma não reembolsa o que não recebeu. A nota fiscal é do artista. Na LGPD, o artista é o controlador e a plataforma é a operadora, com os prazos de retenção. O link do pedido é sigiloso.

**Vendedor:** a venda é feita em nome próprio. O pagamento é direto, sem taxa, e só deve ser confirmado com o extrato, porque a plataforma não detecta comprovante falso. O vendedor cumpre o CDC (informação, prazo, arrependimento, garantia). Contato e dados do vendedor devem estar visíveis (Decreto 7.962/2013, ponto para revisão). Impostos, nota, MEI e licenças são dele, e a plataforma não guarda registro fiscal por ele. Os reembolsos são feitos e registrados por ele. Na LGPD, ele é o controlador e a plataforma, a operadora; ele não pode incluir compradores em listas de e-mail sem consentimento e responde aos pedidos dos titulares. Só pode vender o que for legal. A plataforma pode desligar a loja após análise. Termos novos pedem novo aceite.

---

## 3. O que falta para ligar `STORE_ORDERS` em produção

Até cada item ser resolvido, `STORE_ORDERS` fica `off` em produção.

1. **Revisão jurídica** dos documentos `store-buyer` e `store-seller` (EN e PT), dos resumos no checkout, na página do pedido e no studio, e das frases dos e-mails. Resolver os marcadores `[REVISÃO JURÍDICA: …]` e os pontos da §4. Depois da revisão, publicar versões novas (por exemplo `2027-01`), sem o sufixo `-draft`.
2. **Identificação do operador:** `LEGAL_ENTITY_NAME` (nome e CPF/CNPJ do operador) e `SUPPORT_EMAIL` definidos no ambiente do web. Sem eles, as páginas legais mostram marcadores entre colchetes.
3. **Política de privacidade da plataforma:** incluir o papel de operadora dos dados dos compradores e a lista de suboperadores (hospedagem, banco, e-mail transacional), hoje `[LISTAR FORNECEDORES E PAÍSES]`. Isso muda a versão de `privacy`, que é aceite obrigatório: todas as contas aceitam de novo.
4. **Termos de uso:** citar os termos do vendedor como parte dos termos para quem liga a loja (mesma consequência: novo aceite de `terms`).
5. **Canal de reclamação:** um fluxo de suporte para comprador sem conta. Hoje existe `POST /support/public` só com os tópicos `copyright` e `other`. Avaliar um tópico `store` com número do pedido e um processo do operador para "desligar pedidos" de uma loja (hoje só existe a restrição da conta inteira).
6. **Logs de borda:** redigir o último segmento de `/go/orders/<id>/<chave>`, `/api/downloads/<token>` e `/api/calendar/<token>` (já está no `DEPLOYMENT.md`).
7. **E-mail:** os e-mails da loja levam `Reply-To` no header (como as comissões já fazem). Testar no provedor real que a resposta do comprador chega ao artista e que o `Reply-To` não piora a entregabilidade.
8. **Teste de ponta a ponta em staging** com a flag ligada: checkout no celular, e-mails reais, confirmação, envio, reembolso e exportação LGPD.

---

## 4. Pontos para revisão jurídica

Cada item é uma pergunta para o advogado. A implementação atual está indicada.

1. **Plataforma como "operadora" e não como intermediária (CDC).** Os textos dizem que a plataforma só fornece o software. Há risco de responsabilidade solidária de marketplace (CDC, arts. 7º, parágrafo único, e 25, §1º)? A marca da plataforma no checkout (planos sem `storeUnbranded`) muda a análise?
2. **Arrependimento em produto digital (CDC, art. 49).** Os textos afirmam o direito para toda compra e marcam como ponto de revisão o arquivo já baixado. Hoje o link de download nasce na confirmação do pagamento, e o reembolso total revoga os links futuros, mas não "desfaz" um download já feito.
3. **Prazo do arrependimento.** O texto conta "a partir do recebimento". No pedido só digital, a entrega é marcada no pagamento (`deliveredOnPayment`). Confirmar se o prazo conta da confirmação.
4. **Identificação do vendedor (Decreto 7.962/2013, art. 2º).** Hoje é um campo livre e **opcional** ("Dados do vendedor", até 300 caracteres) e um e-mail de contato **obrigatório**. Perguntas: o campo deve ser obrigatório? Quais dados (nome, CPF/CNPJ, endereço físico)? Mostrar CPF de pessoa física publicamente é proporcional (LGPD)? Vendedor eventual é "fornecedor"?
5. **Controlador e operador (LGPD, arts. 5º, VI e VII, e 39).** Os textos põem o artista como controlador e a plataforma como operadora. Falta um **contrato de operação de dados** (DPA) entre plataforma e artista: hoje ele está só implícito nos termos do vendedor. Os e-mails transacionais da plataforma ao comprador são tratamento em nome do artista?
6. **Retenção de 5 anos (CDC, art. 27).** Nome, e-mail e telefone ficam 5 anos a partir do pedido, e o endereço é apagado 180 dias depois da entrega. Se o pedido enviado nunca for marcado como entregue, o endereço fica até a anonimização dos 5 anos. Avaliar também um prazo a partir do envio (`shipped_at`).
7. **Exclusão de conta com pedidos fechados.** Excluir a conta apaga os pedidos em cascata (o artista pode exportar antes). Como a plataforma não processou pagamento, ela não teria registro fiscal próprio a guardar. Confirmar. A exclusão já é bloqueada com pedido aberto (`409 open_orders`).
8. **Responsabilidade fiscal do artista.** O texto atribui impostos, nota fiscal e cadastro ao artista. Avaliar se a plataforma precisa de algum aviso específico para pessoa física que vende com habitualidade.
9. **Nova versão dos termos do vendedor.** Hoje a loja continua aberta com um aceite antigo, e só o próximo salvamento pede o novo. Se a mudança for material, fechar a loja até o novo aceite (mudança de uma linha em `takesOrders`).
10. **Idioma.** Os textos em inglês citam a lei brasileira. A loja só vende em BRL e só entrega no Brasil (UFs), mas um comprador estrangeiro pode comprar produto digital. Definir a lei aplicável e o foro.
11. **Política de reembolso do artista.** É um texto livre. O aviso diz que ela "soma aos direitos e não pode tirá-los". Avaliar se a plataforma deve validar ou sugerir um modelo.

---

## 5. LGPD e retenção (marcado para revisão)

- **Papéis:** o artista é o controlador dos dados do comprador (nome, e-mail, telefone, endereço). A plataforma é a operadora: guarda os dados, manda os e-mails do pedido e aplica a retenção.
- **Export** (`/me/export`): configuração da loja (com contato, dados do vendedor e termos aceitos), cupons e pedidos como vendedor, com os dados dos compradores, itens, histórico e a versão dos termos de compra.
- **Retenção sem exclusão:**
  - endereço apagado 180 dias depois da entrega (`pruneOrders`);
  - nome, e-mail e telefone apagados 5 anos depois do pedido (`anonymized_at`). Os totais ficam para o artista.
- **Exclusão de conta:** bloqueada com pedido `awaiting` ou pago e não entregue (`409 open_orders`). Fora isso, o tenant cai em cascata, com pedidos e aceites incluídos.
- **Pedidos do titular comprador:** o artista responde (controlador). A plataforma pode receber pelo `SUPPORT_EMAIL` e encaminhar.
- **Sem marketing:** os dados do comprador não entram no Mail Club nem em nenhuma lista. Os termos do vendedor proíbem adicionar compradores sem consentimento. Não há código que faça isso.

---

## 6. Plano futuro: pagamento integrado (não implementado)

> **Nada desta seção tem código.** Os dados da Asaas vêm da documentação oficial consultada em 24/12/2026 (ver o plano) e precisam ser reconferidos quando o trabalho começar.

### 6.1 Pré-requisito que bloqueia: CNPJ

A conta raiz da Asaas precisa ser **PJ (CNPJ)**. Só contas PJ criam subcontas, por exigência das Resoluções Conjuntas 16 e 17 do Banco Central. O operador não tem CNPJ hoje, e por isso a v1 é manual.

Outras exigências da Asaas (reconferir):
- período de avaliação regulatória de até 60 dias, com no máximo 10 subcontas e R$ 2.000 em cobranças por subconta;
- depois desse período, gerenciar a `apiKey` das subcontas exige adequação ao BaaS da Asaas;
- o split precisa ser habilitado na conta raiz;
- a marca e os textos de responsabilidade da Asaas aparecem nos pontos de contato com o comprador.

### 6.2 Modelo previsto

- **Subcontas:** cada artista que ligar o integrado ganha uma subconta (KYC pela Asaas). Uma tabela nova `seller_accounts(site_id, provider, account_id, wallet_id, status, api_key_ref, created_at, updated_at)` guarda o vínculo. A `apiKey` da subconta nunca fica em texto puro no banco: fica em cofre ou cifrada com chave fora do banco.
- **Cobrança e split:** a cobrança nasce na subconta do artista, com split `fixedValue` para a carteira da plataforma. O split é calculado sobre o `netValue` (depois da tarifa do provedor).
- **Taxa por venda:** configurável por plano (`STORE_FEES`). Ideia inicial: Free 6%, Artist 3%, Studio 1,5%. A taxa é **congelada no pedido** (`orders.platform_fee_bps`, `platform_fee_cents`, `provider_fee_cents`, `net_cents`, sempre com `currency`), arredondada com o `allocate` do `commerce/domain/money.ts`, para que as partes somem o total.
- **Webhooks:**
  - `POST /webhooks/store/asaas`, autenticado pelo token do provedor no header;
  - a tabela `commerce_provider_events(provider, event_id unique, type, payload_digest, received_at, processed_at)` deduplica;
  - o handler **relê a cobrança na API do provedor** antes de agir (não confia no corpo), aceita eventos fora de ordem e só avança estados válidos (`commerce/domain/order.ts`);
  - eventos: `PAYMENT_CONFIRMED`/`PAYMENT_RECEIVED` → `recordPaid`; `PAYMENT_REFUNDED` e estornos parciais → `recordRefund`; `PAYMENT_OVERDUE` → expira o pedido e libera o estoque; `ACCOUNT_STATUS_*` → `seller_accounts.status`.
- **Estornos:** o artista pede o reembolso no studio, e a API chama `POST /v3/payments/{id}/refund` com `splitRefunds` (devolve também a parte da plataforma, se a política for essa). O webhook confirma, e só então o lançamento `refund` entra no ledger.
- **"Verificado pela plataforma":** venda confirmada por webhook é verificada. Hoje o ledger marca a origem por `source='store'`. Proposta: uma coluna `ledger_entries.verified boolean` (migration nova), `true` só quando quem lança é o webhook. As métricas públicas passam a separar "verificado" de "informado pelo artista" (§7 do plano).
- **Driver `mock`** local, nos moldes do billing (`modules/billing/infrastructure/mock.ts`): cobrança falsa, botão "confirmar" e eventos simulados, para os testes de integração e E2E.
- **Retenção:** os registros da taxa da plataforma ficam 5 anos, mesmo depois da exclusão da conta, numa tabela `retained_orders` sem dados do comprador (número, data, valores, taxa e moeda). Isso muda a exclusão em cascata da §5.
- **CSP:** com o checkout hospedado do provedor (redirecionamento), nada muda. Com formulário de cartão embutido, entram o domínio do provedor em `frame-src`/`connect-src` e a tokenização no navegador.

### 6.3 Textos legais no integrado

Os dois documentos ganham versões novas. A plataforma passa a intermediar o pagamento (por meio do provedor) e cobra taxa, o que muda a análise da §4.1. Entram a marca e os textos de responsabilidade da Asaas, a taxa por venda nos termos do vendedor e a política de estorno e chargeback. Os aceites seguem o mesmo mecanismo: `store_settings.terms_version_accepted` para o vendedor e `orders.terms_version` para o comprador.

### 6.4 Alternativas a avaliar

- **Mercado Pago Marketplace:** o vendedor conecta a própria conta por OAuth e a plataforma cobra `marketplace_fee`. Pode não exigir subconta criada pela plataforma; confirmar se aceita plataforma PF.
- **Outros provedores** que aceitem plataforma PF. A confirmação vem da documentação de cada um, não deste documento.

---

## 7. Migração do pedido manual para o integrado

1. **Migration nova** (número livre na hora):
   - `orders.mode` passa a aceitar `('manual','integrated')`;
   - `store_settings.mode` passa a aceitar `'integrated'`;
   - entram as colunas de taxa e provedor em `orders` (`provider`, `provider_payment_id unique`, `platform_fee_bps`, `platform_fee_cents`, `provider_fee_cents`, `net_cents`);
   - entram as tabelas `seller_accounts`, `commerce_provider_events` e `retained_orders`;
   - entra `ledger_entries.verified`.

   Os checks novos só valem para `mode='integrated'`, e as linhas manuais não mudam.
2. **Pedidos existentes ficam manuais.** Cada pedido guarda o modo em que nasceu. Trocar a loja para integrado só afeta pedidos novos. Os manuais abertos continuam com "Confirmar pagamento" até fechar.
3. **Ligar por loja**, depois de `seller_accounts.status = approved`. Sem subconta aprovada, a loja continua manual ou vitrine.
4. **O `SaleRecorder` não muda:** o webhook chama `recordPaid`/`recordRefund` com as mesmas chaves de idempotência. "Confirmar pagamento" fica escondido nos pedidos integrados.
5. **O estoque não muda:** reserva no pedido, venda na confirmação, liberação na expiração e o caminho `sellAgain`/`oversold` para um pagamento que chega depois da expiração.
6. **Downloads:** os mesmos `download_grants`, emitidos quando o webhook confirma.
7. **Flag própria** (`STORE_PAYMENTS=off|mock|asaas`), separada de `STORE_ORDERS`, para ligar em staging com o `mock` antes do provedor real.
8. **Testes:** os casos do `tests/commerce.test.ts` repetidos com o driver `mock`, com webhook duplicado, fora de ordem e forjado (token errado) e com estorno parcial com split. O E2E 2 também passa no modo integrado.
