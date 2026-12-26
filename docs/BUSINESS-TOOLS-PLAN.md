# Plano · Gestão do negócio do artista e loja própria

Status: **aprovado em 24/12/2026, com uma mudança.** O pagamento integrado (subcontas e split) **não será implementado agora**, porque a Asaas exige CNPJ na conta raiz e o operador não tem CNPJ. Ele fica como plano futuro na §6.2. A loja é entregue com vitrine, link externo e pedido manual, em que o comprador paga direto ao artista. Este arquivo vira `docs/BUSINESS-TOOLS.md` e `docs/STORE-PAYMENTS.md` durante a implementação.

Fontes lidas: `README.md`, `docs/DDD-ARCHITECTURE.md`, `docs/FEATURE-STATUS.md`, `docs/PHASE3.md`, `docs/BILLING.md`, `packages/shared/src/plans.ts`, `tests/architecture.test.ts`, os módulos `tenancy`, `notifications`, `products`, `billing`, `media`, `migration`, `entitlements` e `compliance`, os jobs `scheduler`/`maintenance`, `schedule.ts`, `creative.ts`, `proxy.ts`, além de `Studio.tsx`, `DashLayout.tsx`, `ActivityFeed.tsx` e `Analytics.tsx`. A parte da Asaas vem da documentação oficial (docs.asaas.com) consultada hoje.

---

## Progresso e como continuar

**Regras de trabalho (do operador):**
- Implementar **uma fase por vez** (§11) e **parar no fim de cada fase** para revisão.
- **Não fazer commit** sem pedido explícito.
- Apontar conflitos com o código em vez de seguir o plano cegamente.
- Relatar com honestidade o que passou e o que não rodou.

**Convenções a seguir:**
- Bounded contexts com acesso entre módulos só pelo `index.ts`.
- `owned(tx, site, user)` no início de todo caso de uso com site.
- Zod em `packages/shared` e migrations versionadas (a próxima é `0022`).
- `Fault`/`assert` para erros.
- Textos em PT-BR e EN (`copy.ts`).
- Dinheiro em centavos inteiros.
- Pasta nova com classes Tailwind entra no `@source` de `shared/ui/ui.css`.
- `tests/architecture.test.ts` precisa continuar passando.
- Regras puras ficam em `domain/`, com testes em `tests/domain.test.ts`.

| Fase | Estado | Notas |
|---|---|---|
| 0. Linha de base | **concluída em 24/12/2026** | Detalhes abaixo |
| 1. Eventos e editais | **concluída e revisada em 25/12/2026** | Detalhes abaixo, incluindo o complemento da 0017 |
| 2. Lembretes e iCal | **concluída e revisada em 25/12/2026** | Detalhes abaixo. Sem migration nova. Correções da revisão incluídas |
| 3. Vendas, despesas, painel e anexos | **concluída e revisada em 25/12/2026** | Detalhes abaixo. Migrations 0018 e 0019 |
| 4. Estoque | **concluída e revisada em 25/12/2026** | Detalhes abaixo. Migration 0020 |
| 5. Importação e exportação | **concluída em 25/12/2026, aguardando revisão** | Detalhes abaixo. Migration 0021. Inclui sazonalidade e relatório do Studio. Sem commit |
| 6. Blocos públicos e visibilidade | próxima | A próxima migration é a `0022` |
| 7–10 | pendentes | |

**O que a Fase 0 fez:**
- `ZipWriter` movido para `apps/api/src/platform/zip.ts`. O `migration` reexporta.
- Grant de download extraído para `products/application/grants.ts` e exportado pelo `index.ts` (`issueManualGrant`, `resolveDownload`, `liveProduct`).
- Testes desatualizados corrigidos, sem mudança de comportamento:
  - `tests/api.test.ts` e `tests/platform.test.ts`: mídia não publicada devolve 404 para visitante anônimo, e capítulos trazem `schedule: null`.
  - `tests/browser/creator-tools.spec.ts`: localizadores ambíguos. O `<fieldset>` não conta como "disabled" para o Playwright, e o dev server do Next tem os próprios elementos `status`/`alert` e o botão "Open Next.js Dev Tools".
  - Não havia bug no formulário de comissão fechada: o formulário já ficava desabilitado.
- Docker Compose completo: `Dockerfile`, `.dockerignore`, `scripts/compose/initdb/` e os serviços `postgres`, `migrate`, `api` e `web` em `compose.yaml`. O README tem a seção "Full stack with Docker Compose".
- `docs/` saiu do `.gitignore`.

**O que a Fase 1 fez:**
- **Migrations** `0015_planner.sql` (`sites.time_zone` + `time_zone_set_at`, `business_visibility`, `planner_events`, `planner_status_log`, `planner_event_photos`, `reminder_rules`, `calendar_feeds`) e `0016_notices.sql` (`app_notices`). Espelhadas em `packages/db/src/schema.ts`.
- **Shared** `packages/shared/src/planner.ts`: status, grafo de transições (`eventMoves`/`canMoveEvent`), `localDate`, `validTimeZone` e os schemas Zod (`plannerEventCreate`/`plannerEventPatch`, dinheiro em centavos inteiros). Cota `quotas.activeEvents` em `plans.ts` (Free 15, Artist 150, Studio `null`).
- **API** módulo `planner` (`domain/status.ts`, `application/events.ts`, `presentation/planner.routes.ts`):
  - `GET|POST /sites/:site/planner/events`, `GET|PATCH|DELETE …/events/:id`, `POST …/:id/status`, `PUT …/:id/photos`.
  - `GET /sites/:site/business`, `PUT …/business/time-zone` (`auto: true` só preenche se ainda não houver fuso escolhido), `PUT …/business/visibility`.
  - Job `attendPastEvents` (confirmado → participei no dia seguinte ao fim, no fuso do site) na manutenção horária.
- **Notifications** ganhou `notify`/`listNotices`/`readNotice` e as rotas `GET /sites/:site/notices` e `POST …/notices/:id/read`. Nada cria avisos ainda (Fase 2).
- **Web** `features/planner`: grupo **Negócio** na navegação com **Eventos** (Planilha com edição inline otimista, Kanban com destinos válidos e menu "Mover para", Calendário mês/lista, Feiras passadas com fotos da biblioteca, diálogo de detalhe com histórico). Fuso em Configurações → Idioma e região, preenchido pelo navegador no primeiro acesso.
- **Export LGPD** (`/me/export`) inclui eventos, fotos, histórico, fuso e visibilidade.
- **Testes:** 9 casos em `tests/domain.test.ts`, 1 em `tests/architecture.test.ts` (dependências permitidas do planner e do notifications), bloco novo em `tests/database.sql`, `tests/planner.test.ts` (3 casos de integração) e `tests/browser/planner.spec.ts`.
- **Complemento a partir de uma planilha real de feiras** (`docs/Exemplo de planilha de eventos.csv`, export do Notion), na migration `0017_planner_fields.sql`:
  - `booth_size` (tamanho da mesa, texto livre: "0,7x0,8", "1,40x70"), `start_time`/`end_time` (horário opcional, igual em todos os dias, no fuso do site), `application_url` (link do formulário de inscrição, separado do link do edital) e `contact` (texto: @instagram, e-mail, telefone).
  - Status novo `skipped` ("Não me inscrevi"): sai de `interest` ou `open_call`, não conta na cota e pode ser reaberto como `interest`.
  - Atalho `applied → approved | rejected`: "Aguardando resultado" virou opcional, porque na planilha real "Aplicado" já significa esperando.
  - Horários: exigem data de início; a hora de fim exige a de início; num evento de um dia o fim vem depois do início (código `invalid_times`, também checado no banco).
  - Planilha ganhou a coluna "Mesa"; o detalhe ganhou horários, link de inscrição, contato e mesa; os cards do Kanban e a lista do calendário mostram horário e mesa; o export LGPD inclui os campos novos.
  - **A numeração da §2 a partir de `0017` anda uma casa**: `private_files` passa a ser `0018`, `ledger` `0019`, e assim por diante.
- **Para a Fase 5 (importação)**, o CSV mostrou: datas no formato do Notion ("29 de agosto de 2026 → 30 de agosto de 2026", "14 de junho de 2026 10:00 (BRT) → 18:00"), que o `tabular.ts` previsto não lê; dados na coluna errada ("1600" em contato, "Hotel Nikkey" em tamanho da mesa), que precisam virar erro por linha; e "Valor da Inscrição" ambíguo entre taxa de inscrição e preço do estande, que o mapeamento deve deixar o artista escolher. A coluna "Caixa de seleção." é só o checkbox de to-do do Notion de quem montou a planilha, sem significado próprio: a importação deve deixá-la de fora.

**Desvios do plano na Fase 1 (para revisão):**
- **Sem FK de `planner_event_photos` para `artworks`.** O `writeDraft` do portfolio apaga e reinsere todas as linhas de `artworks` a cada salvamento do draft. Uma FK com cascade apagaria as fotos a cada salvamento, e uma FK restritiva impediria tirar a obra da biblioteca. No lugar: trigger `BEFORE INSERT` que exige a obra do mesmo site, e uma constraint trigger adiada em `artworks` que remove a foto no commit só se a obra sumiu de verdade. Testado no SQL e pela API (salvar o draft mantém a foto).
- **O grafo de transições mora em `@doodallery/shared`**, não em `planner/domain`, porque o Kanban precisa dele (o web não importa a API). Mesmo padrão de `requestTransitions`. O `planner/domain/status.ts` usa o grafo e guarda as demais regras.
- **Reabrir:** `canceled → interest` foi adicionado (o plano não previa volta; sem isso um clique errado em "Cancelado" seria definitivo).
- **Eventos ativos** excluem também `rejected` e `attended`, além de passados e cancelados. Reabrir um evento ou mover as datas de um passado para o futuro também consome cota.
- **Datas opcionais:** `starts_on` aceita nulo (um edital de interesse pode não ter data ainda). Evento sem data nunca é passado e conta como ativo.
- Mover para `paid` preenche `payment_status='paid'`, `paid_on` (hoje) e `paid_amount` (preço do estande) quando vazios. Aprovar com taxa marca o pagamento como pendente.
- `GET …/events/:id/ics`, lembretes e feeds ficaram para a Fase 2, como na §11. A UI do painel de visibilidade fica para a Fase 6; a API e o campo por evento já existem.
- Só a entrada **Eventos** aparece no grupo Negócio; as demais entram com suas fases.

**Resultados da Fase 1 (25/12/2026, Postgres do compose):**
- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (65/65), `pnpm db:test:migrate`, `pnpm test:sql` (3 blocos) e `pnpm test` (92/92) passam no host, já com a 0017. Antes da 0017, `test:sql` e `test` também passaram dentro do container `api` (não repetido depois da 0017).
- No host, o `psql` não está no PATH: rode `test:sql` com `PATH="/c/Program Files/PostgreSQL/19/bin:$PATH"`.
- E2E rodados contra o compose: `planner`, `studio-sections` e `creator-tools` passam. O E2E completo e os visuais não foram rodados.
- Depois de mudar `packages/shared`, reinicie o container `web`: o polling do Next viu o arquivo novo, mas não o `index.ts` alterado.

**O que a Fase 2 fez:**
- **Sem migration:** as tabelas `reminder_rules`, `calendar_feeds` e `app_notices` já vinham da 0015/0016. A próxima continua sendo a `0018`.
- **Shared** (`planner.ts`): tipos e schemas de lembrete (`reminderKinds`, `reminderRule`, `reminderRules`, `defaultReminderRules`, `reminderText` em PT/EN) e de feed (`calendarFeedCreate`, `CalendarFeed`, `goingStatuses`, `feedDefaultStatuses`). Os nomes de status (`eventStatusNames`) saíram do web para o shared, porque o `.ics` também usa.
- **Planos** (`plans.ts`): `quotas.reminderRules` (4 / 10 / 30), `quotas.calendarFeeds` (1 / 3 / 10), `features.emailReminders` e `features.publicCalendar` (só nos pagos), como na §8.
- **Domínio:**
  - `planner/domain/reminders.ts`: alvo de cada tipo de lembrete, dia do disparo, chave `rem:<evento>:<tipo>:<data-alvo>:<offset>`, `dueReminders` e a validação das regras pelo plano.
  - `planner/domain/ical.ts`: RFC 5545 com `VALUE=DATE` e `DTEND` exclusivo, UID estável, `SEQUENCE=version`, escape, dobra em 75 octetos sem partir caractere, e o prazo de inscrição como VEVENT separado.
- **API:**
  - `GET|PUT|DELETE /sites/:site/planner/reminders` (o `DELETE` volta aos padrões).
  - `GET /sites/:site/planner/events/:id/ics`.
  - `GET|POST /sites/:site/planner/feeds`, `POST …/feeds/:id/renew`, `DELETE …/feeds/:id` e o público `GET /calendar/:token.ics` (pelo web: `/api/calendar/<token>.ics`).
  - `POST /sites/:site/notices/read` (marcar todos como lidos).
  - Job `sendReminders` no tick de minuto, entre os lançamentos de capítulos e o envio do outbox, para o e-mail sair na mesma passada. A manutenção horária apaga avisos com mais de 180 dias.
- **Web:**
  - Aba **Lembretes e agenda** em Eventos, com as regras (prazo editável, ligar e desligar, canal, voltar aos padrões) e os feeds (criar, copiar o endereço, abrir no Google Agenda ou via `webcal:`, gerar endereço novo, apagar).
  - Botão "Adicionar ao calendário (.ics)" no detalhe do evento.
  - Cartão **Lembretes** na Visão geral, com contador de não lidos. Clicar marca como lido e abre o evento (`?tab=events&event=<id>`); há também "marcar todos como lidos".
- **Export LGPD** inclui as regras de lembrete, os feeds (sem o endereço, que não fica guardado) e os avisos.
- **Testes:** 7 casos em `tests/domain.test.ts`, 2 de integração em `tests/planner.test.ts` (lembretes e iCal) e `tests/browser/planner-reminders.spec.ts`, que usa o scheduler real do container `api`.

**Desvios e decisões da Fase 2 (para revisão):**
- **Canal "email" quer dizer estúdio e e-mail:** o lembrete sempre aparece no estúdio. Sem regras salvas, os padrões são "estúdio e e-mail" nos pagos e "no estúdio" no Free (C7). Depois de um downgrade, as regras de e-mail continuam salvas, mas só chegam no estúdio. Para salvar de novo no Free, a tela converte essas regras para "no estúdio".
- **Lista vazia:** desligar tudo é guardado como uma regra desligada, para não se confundir com "nunca configurou", que aplica os padrões.
- **A que status cada lembrete se aplica:**
  - Inscrições fecham: só em `interest` e `open_call`.
  - Pagamento vence: com pagamento pendente, em evento que não esteja fechado.
  - Evento começa: em `approved`, `paid` e `confirmed`.
  - Registrar vendas: em `confirmed` e `attended`, contado a partir do último dia.
- **Atraso e evento adicionado tarde:** um lembrete vencido ainda dispara enquanto a data-alvo não passou. No caso de "registrar vendas", ele dispara por até 2 dias. Quando várias regras do mesmo tipo vencem juntas (um evento cadastrado em cima da hora), só a mais próxima da data dispara. Mudar a data rearma o lembrete, porque a chave inclui a data-alvo.
- **O e-mail só vai para endereço confirmado** e no idioma do site. A chave é a do aviso mais `:mail`.
- **O endereço do feed pode ser visto de novo** (decidido na revisão). O token é derivado do ID do feed com o segredo do servidor (`keyed(INTERNAL_TOKEN, "calendar-feed", id)`), e o banco continua guardando só o digest: quem vazar a tabela não consegue montar endereços. Trocar o `INTERNAL_TOKEN` muda todos os endereços; o feed afetado aparece sem endereço até o artista usar "Novo endereço", que revoga o antigo e mantém nome e filtro. O README avisa disso.
- **O feed público só serve eventos se tudo isto valer:**
  - o plano tem `publicCalendar`;
  - o módulo `events` está público em `business_visibility`;
  - o evento está marcado como público;
  - o status é de quem vai (`approved`, `paid`, `confirmed` ou `attended`);
  - a conta não está restrita.

  Enquanto o painel de visibilidade da Fase 6 não existe, a tela de feeds oferece o botão "Tornar eventos públicos".
- **Horários no `.ics`** viram instantes UTC repetidos por dia (`RRULE:FREQ=DAILY;COUNT=n`), em vez de `TZID` com `VTIMEZONE`. Uma troca de horário de verão no meio do evento deslocaria os dias seguintes em uma hora. O Brasil não tem horário de verão hoje. Hora de fim menor que a de início é lida como uma noite (ex.: de 20:00 do dia 13 até 02:00 do dia 14).
- **Limite do feed público:** 30 leituras por minuto **por token** (não por IP, porque o Google lê de IPs compartilhados). `last_used_at` é gravado no máximo uma vez por hora.
- **Custo do tick:** a consulta de lembretes varre `planner_events` com uma janela folgada de datas a cada minuto. Isso é aceitável no volume atual. Se crescer, a saída é um índice por data-alvo ou rodar os lembretes a cada 5 minutos.
- **Criar um evento já num status avançado aplica os efeitos de pagamento do caminho** (corrigido na revisão; antes só valiam ao mover). `approved` com taxa deixa o pagamento pendente. `paid` marca como pago, e `confirmed` ou `attended` com taxa também, porque o caminho passa por `paid`. Os campos de pagamento enviados explicitamente vencem (`creationEffects` em `domain/status.ts`).

**Resultados da Fase 2 (25/12/2026, Postgres do compose):**
- No host passam:
  - `pnpm lint`, `pnpm typecheck`, `pnpm db:test:migrate` e `pnpm test:sql` (3 blocos);
  - `pnpm test:unit` (71/71);
  - `pnpm test` (100/100).
- E2E contra o compose passam: `planner-reminders`, `planner`, `studio-sections` e `creator-tools`. A spec `planner` precisou de um seletor exato, porque "Calendar" agora também casa com a aba "Reminders and calendar".
- Não foram rodados: o E2E completo, os visuais, e `test:sql`/`test` dentro do container.

**O que a Fase 3 fez:**
- **Migrations `0018_private_files.sql` e `0019_ledger.sql`** (numeração deslocada uma casa, como combinado na Fase 1):
  - `private_files` com trigger que põe `private/<namespace>/<site>/<id>` na fila do `garbage` ao apagar. Os bytes entram em `usage()` e contam no limite de armazenamento.
  - `ledger_entries` como na §2, sem `item_id`/`variant_id` (ver desvios). FK composta para `planner_events` com `on delete set null (event_id)`, `unique (site_id, source_key)` e o trigger `ledger_store_immutable`: entradas `source='store'` não mudam nem somem. As exceções são a exclusão do tenant e o `event_id` virando `null` quando o evento é apagado.
  - `ledger_attachments` ligado a `private_files` com cascade. `figures` é um array JSON de até 12 itens.
- **`media/application/private-files.ts`:** `storePrivateImage` (reencoda em WebP, checa armazenamento, grava, registra e tira da fila de lixo na mesma transação), `readPrivateFile` e `deletePrivateFile`, exportados pelo `index.ts`.
- **Módulo `ledger`** (`domain/aggregates.ts`, `application/entries.ts`, `application/attachments.ts`, `presentation/ledger.routes.ts`):
  - `GET|POST /sites/:site/ledger/entries` (filtros `from`, `to`, `kind`, `channel`, `event`, `q`; devolve totais e cota) e `PATCH|DELETE …/entries/:id`, com versão otimista. Entradas da loja dão 409 `entry_locked`.
  - `GET …/ledger/summary?from&to&compare=previous|year`: totais, série mensal sem buracos, top 10 eventos por lucro, canais e categorias de custo.
  - `GET …/ledger/events/:id` (resultado do evento) e `POST …/ledger/events/:id/costs {cost: booth|application}`.
  - `GET|POST …/ledger/attachments`, `PATCH|DELETE …/attachments/:id` e `GET …/attachments/:id/file` (privado, `no-store`, `nosniff`).
  - Cota de lançamentos: entradas manuais e importadas criadas nos últimos 30 dias (`ledgerEntriesPerMonth`). Editar nunca é bloqueado.
- **Planos:** `reports` (`basic` no Free, `compare` nos pagos) libera a comparação. `historyMonths` (12 no Free) limita até onde o painel volta.
- **Export LGPD:** `business.ledger` e `business.metricAttachments`, este com o endereço autenticado de cada arquivo.
- **Web** (`features/ledger`, grupo Negócio da barra lateral):
  - **Painel** (`?tab=business`): período, comparação (desabilitada no Free, com link para planos), quatro indicadores com variação, gráfico mensal de receita e custo com tabela alternativa, rankings de eventos, canais e categorias, e os próximos prazos do planner.
  - **Vendas e métricas** (`?tab=ledger`): lista com filtros e totais, formulário de lançamento, cota visível e prints de métricas (envio, legenda, plataforma, números, evento).
  - **Lançamento rápido** (`?tab=quick`): pensado para o celular, com três botões grandes, teclado numérico, contador de peças, "Estou em" lembrado por site no `localStorage` e a lista de hoje com desfazer.
  - **Resultado no detalhe do evento:** receita, custo e lucro, os lançamentos do evento, os botões "Lançar estande/taxa como despesa" e o atalho para o lançamento rápido já com a feira escolhida.
  - A barra lateral agora rola até a aba atual em telas baixas: com quatro itens em Negócio, o item ativo ficava atrás do cartão de armazenamento.
- **Gráfico:** feito com a skill `dataviz`. Barras pareadas num eixo só, nas cores validadas azul `#257de0` e laranja `#f47230` (o validador passou CVD e visão normal). O laranja fica abaixo de 3:1 contra o fundo, por isso a legenda, a leitura por foco/hover e a tabela carregam os valores.
- **Testes:**
  - 3 casos em `tests/domain.test.ts`;
  - um bloco novo em `tests/database.sql` (valores, FK entre tenants, `source_key`, imutabilidade, evento apagado, anexos e lixo, exclusão do tenant);
  - 4 casos de integração em `tests/ledger.test.ts`;
  - `tests/browser/ledger.spec.ts`, que é o **E2E 1**;
  - `tests/architecture.test.ts` passou a limitar o `ledger` a `tenancy`, `entitlements`, `identity`, `media` e `planner`.

**Desvios e decisões da Fase 3 (para revisão):**
- **Importação adiada para a Fase 5:** `ledger_imports`, `ledger_import_rows` e `ledger_mappings` ficaram fora da `0019`, junto com as rotas de import/export. Entram na migration da Fase 5, com a tela que as usa.
- **`item_id`/`variant_id` adiados para a Fase 4:** a FK composta precisa de `inventory_variants`, que ainda não existe. A migration do estoque adiciona as colunas e o índice `(site_id, variant_id)`.
- **O trigger de imutabilidade entrou já,** mesmo sem a loja. Hoje nada grava `source='store'`, mas os testes cobrem a regra.
- **`summary` sem `group`:** a rota devolve mês, evento, canal e categoria de uma vez, em vez de um agrupamento por chamada. O painel usa tudo numa tela só, e são consultas agregadas pequenas. "Produto" entra com o estoque (Fase 4).
- **Custos do planner não viram lançamento sozinhos.** O preço do estande e a taxa de inscrição são o plano. O artista lança cada um com um clique no resultado do evento, uma vez só: `source_key` `planner:<id>:booth|application`, e 409 `already_recorded` na segunda vez. Assim nada conta em dobro, e o lançamento continua editável. O estande usa o valor pago (`paidAmount`) e a data do pagamento, quando existem.
- **Anexos aceitam só imagem** (PNG, JPEG ou WebP, reencodados em WebP, sem EXIF). PDF fica para quando houver necessidade.
- **Histórico do Free:** `historyMonths` só limita o **painel**, a partir do 1º dia do mês, 11 meses atrás. A lista de lançamentos mostra tudo, porque esconder dados já digitados confundiria.
- **O detalhe do evento (planner, web) importa `features/ledger/EventResult`.** No servidor o `planner` continua sem ver o `ledger`, como manda a §1: a tela busca as duas APIs.
- **Ficaram para depois:** sazonalidade e exportação de relatório (Studio) na Fase 5, junto com o export; métricas públicas com arredondamento de vitrine na Fase 6; margem por produto na Fase 4.

**Resultados da Fase 3 (25/12/2026, Postgres do compose):**
- No host passam:
  - `pnpm lint`, `pnpm typecheck` e `pnpm db:test:migrate`;
  - `pnpm test:sql` (4 blocos);
  - `pnpm test:unit` (75/75);
  - `pnpm test` (108/108).
- E2E contra o compose passam: `ledger` (E2E 1), `planner`, `planner-reminders`, `studio-sections`, `creator-tools`, `artist`, `marketing`, `billing` e `creative`. `billing` e `creative` falharam na primeira rodada com 429 do limite de cadastro e passaram depois de `docker compose restart api`.
- Os visuais não puderam ser comparados: só existem referências `*-linux.png`. Os `*-win32.png` gerados foram apagados.
- Não foram rodados `test:sql`/`test` dentro do container.
- Conferido por captura de tela: painel, lista, lançamento rápido a 390 px e resultado no detalhe do evento.

**O que a Fase 4 fez:**
- **Migration `0020_inventory.sql`:**
  - `inventory_items` (SKU único por site sem diferenciar maiúsculas, `low_stock_at`, `stock_visibility`, notas, arquivamento) e `inventory_variants` (opções tamanho/material/cor, SKU, custo, preço, `tracked`).
  - `inventory_balances`, escrita **só** pelo trigger de `inventory_movements`. Um trigger de guarda recusa qualquer `update` que não venha dele, e o `check` recusa saldo negativo e `reserved > stock`.
  - `inventory_movements` só aceita inserção. Os deltas são conferidos por `kind` num `check` igual à função pura. Editar e apagar só são possíveis na exclusão do tenant, ou para limpar o vínculo com evento ou lançamento apagado.
  - View `event_kits`.
  - Apagar um evento com kit fora traz as unidades de volta (`from_event` automático).
  - Vínculo com página de produto (`creative_pages` de tipo `product`) e com obra da biblioteca, no mesmo padrão das fotos do planner (0015): o trigger confere o tenant e um trigger adiado limpa o vínculo quando a página ou obra some de verdade.
  - `ledger_entries.item_id`/`variant_id` com FK restritiva e o índice `(site_id, variant_id)`.
- **Módulo `inventory`:**
  - `domain/movements.ts`: `deltas`, `applyMovement` (409 `out_of_stock`), `stockBadge`, `crossedLow`, `recount` e as regras do kit e das cotas.
  - `application/stock.ts`: o único lugar que grava movimentações. Trava o saldo com `for update`, confere a regra pura, insere e avisa no estúdio quando o disponível cruza a marca de estoque baixo (`kind: "stock"`, um aviso por cruzamento, "esgotou" quando chega a zero).
  - `application/items.ts` e rotas:
    - `GET|POST /sites/:site/inventory/items`, `GET|PATCH|DELETE …/items/:id` e `POST|PATCH …/items/:id/variants[/:variant]`;
    - `GET|POST …/inventory/movements` (entrada, perda, devolução e recontagem) e `GET …/inventory/low`;
    - `GET …/inventory/kits/:event`, `POST …/kits/:event/send` e `POST …/kits/:event/return`.
- **Venda manual com produto (ledger → inventory):** um lançamento de venda com `variantId` tira as unidades de casa (`manual_sale`, ligado ao lançamento). A exceção é a variante estar no kit daquele evento: aí quem conta o vendido é a conferência do kit. Editar o que, quanto ou onde desfaz a movimentação antiga e grava a nova; apagar devolve as unidades (`return`). Vender mais do que há em casa dá 409, e nada é gravado.
- **Painel:** ranking "Produtos por receita" (peças e, nos pagos, margem = receita − peças × custo, só quando toda variante vendida tem custo) e o cartão "Estoque baixo".
- **Planos:** `inventoryItems` 30/300/3.000 (itens não arquivados) e `variantsPerItem` 3/20/100.
- **Export LGPD:** `business.inventory` (itens, variantes e saldos) e `business.stockMovements`. Os lançamentos passam a levar `itemId`/`variantId`.
- **Web:**
  - **Estoque** (`?tab=inventory`, grupo Negócio): lista com situação, em casa, em feiras, preço e variantes; busca, "só baixo ou esgotado" e arquivados; criação rápida; diálogo do item com variantes, "Movimentar estoque" com motivo, campos, vínculos, visibilidade do selo, histórico, arquivar e apagar. `?item=<id>` abre o item, e é para lá que o aviso leva.
  - **Kit da feira** no detalhe do evento: enviar itens e conferir o kit. A conferência sugere o vendido a partir das vendas com produto lançadas no evento e o resto como "voltou", e exige que a soma bata.
  - **Produto opcional** no formulário de lançamento e no lançamento rápido. O lançamento rápido preenche o valor pelo preço e mostra quantas unidades há em casa ou na feira.
  - O cartão de avisos da Visão geral passou de "Lembretes" para **"Avisos"**, porque agora também traz estoque.
- **Testes:**
  - 3 casos em `tests/domain.test.ts`;
  - um bloco novo em `tests/database.sql` (saldo = soma das movimentações, negativo recusado, delta incoerente recusado, `update` direto no saldo recusado, histórico imutável, kit trazido de volta ao apagar o evento, FKs entre tenants, item vendido não apaga, SKU, exclusão do tenant);
  - 3 casos de integração em `tests/inventory.test.ts`;
  - `tests/browser/inventory.spec.ts`;
  - `tests/architecture.test.ts` limita o `inventory` a `tenancy`, `entitlements`, `identity`, `notifications` e `planner`, e o `ledger` ganha `inventory`.

**Desvios e decisões da Fase 4 (para revisão):**
- **Reservas adiadas para a Fase 7:** `inventory_reservations`, `reservation_id` e `order_id` ficaram fora da `0020`, porque dependem dos pedidos. Os tipos `reserve`, `release` e `store_sale` e a coluna `reserved` já existem, com o `check` valendo.
- **Modelo do saldo:** `stock` = unidades em casa, `away` = unidades em kits, disponível online = `stock − reserved` (como na §2). Enviar para a feira tira de casa e põe em `away`.
- **Conferência do kit:** para cada tipo ter um efeito fixo, tudo o que estava fora volta (`from_event` com o total), e então saem `manual_sale` (vendido) e `loss` (perdido) com o `event_id`. A view mostra "voltou" como esse total; a tela mostra enviado, vendido, perdido e ainda fora.
- **Venda na feira com kit fora não mexe no estoque na hora:** quem conta é a conferência, que sugere o número a partir dos lançamentos. Assim a mesma peça não sai duas vezes.
- **A conferência não cria lançamentos de receita.** O dinheiro continua vindo do que foi lançado. Peças marcadas como vendidas sem lançamento mexem no estoque, mas não na receita.
- **Itens com histórico não apagam:** uma movimentação ou um lançamento que cite o item bloqueia a exclusão (FK restritiva). O `inventory` não lê a tabela do `ledger`: a exclusão tenta dentro de um savepoint e traduz a violação de FK para 409 `item_has_history`.
- **Recontagem em vez de ajuste livre:** na tela, "Recontagem" pede o número contado e grava a diferença como `adjustment`.
- **Vendas não são registradas pela tela de estoque** (só entrada, perda, devolução e recontagem), para não haver venda sem receita. Vendas vêm de Vendas e métricas e do lançamento rápido.
- **Estorno com produto não devolve unidades sozinho.** Se a peça voltou, o artista registra uma devolução no estoque.
- **Selo público:** `stock_visibility` é salvo e editável, mas só aparece na página pública com os blocos da Fase 6.
- **Aviso de estoque baixo:** compara o disponível de cada variante com a marca do item, e avisa só ao cruzar, não a cada venda depois.

**Resultados da Fase 4 (25/12/2026, Postgres do compose):**
- No host passam:
  - `pnpm lint`, `pnpm typecheck` e `pnpm db:test:migrate`;
  - `pnpm test:sql` (5 blocos);
  - `pnpm test:unit` (78/78);
  - `pnpm test` (114/114).
- E2E contra o compose passam todas as specs funcionais (15 testes): `inventory`, `ledger`, `planner`, `planner-reminders`, `studio-sections`, `creator-tools`, `artist`, `billing`, `creative` e `marketing`. Rodei `docker compose restart api` entre os lotes por causa do limite de cadastro.
- Os visuais não foram rodados: só há referências `*-linux.png`.
- Não foram rodados `test:sql`/`test` dentro do container.
- Conferido por captura de tela: lista de estoque, diálogo do item e conferência do kit no evento.

**O que a Fase 5 fez:**
- **Migration `0021_ledger_imports.sql`:** `ledger_imports` (alvo `entries|events|items`, origem `csv|xlsx|notion`, mapeamento, status `planned|staged|confirmed|expired`, prazo, contagens), `ledger_import_rows` (célula por campo, registro validado, chave de deduplicação, resultado, erro e `warnings`), `ledger_mappings` (único por nome e alvo) e a FK composta `ledger_entries.import_id` com `on delete set null (import_id)`.
- **`packages/shared/src/tabular.ts`**, usado pelo navegador para a prévia e pelo servidor para validar de novo:
  - CSV RFC 4180 (detecta `,`, `;` ou tab; BOM; aspas; quebras de linha dentro de células) e cabeçalhos em branco ou repetidos;
  - dinheiro brasileiro e internacional (`R$ 1.234,56`, `1,234.56`, `1.600` = 1600, `(12,00)` negativo);
  - datas `dd/mm/aaaa` (ou `mm/dd`), ISO, número de série do Excel, nomes de mês em português e inglês e os intervalos do Notion com horário ("14 de junho de 2026 10:00 (BRT) → 18:00");
  - campos por alvo, sugestão de coluna por cabeçalho (também os do próprio export), sugestão de valor ("Aceita e pago" → pago, "Não Aplicado" → não me inscrevi), validação por linha e a chave de deduplicação;
  - CSV de saída com BOM, e texto que começaria uma fórmula (`=`, `+`, `-`, `@`) recebe um apóstrofo.
- **Fluxo planejar → staged → confirmar** (`ledger/application/imports.ts`):
  - `POST /sites/:site/ledger/imports` → `POST …/:id/rows` (lotes de 500, em ordem) → `GET …/:id?outcome=` (prévia) → `POST …/:id/confirm` | `DELETE`; `GET …/imports` lista as últimas.
  - A confirmação grava tudo numa transação. Lançamentos usam `source='import'` e `source_key` único; eventos passam pela mesma regra do formulário (`importEvents` do `planner`, com datas, horários, efeitos do status e cota de ativos); itens passam por `importItems` do `inventory` (linhas com o mesmo nome viram variantes de um item, com estoque inicial como entrada, e cotas de itens e variantes).
  - Nome de evento numa linha de lançamento é ligado ao evento do planner de mesmo nome; sem par, o nome vai para a descrição.
  - Duplicados: lançamentos pelo registro inteiro, numerado quando há linhas iguais no arquivo (duas vendas iguais no mesmo dia entram; reimportar o arquivo não duplica); eventos por nome e primeiro dia; itens pelo nome já existente no estoque.
  - Importações não confirmadas expiram em 2 h sem atividade; a manutenção horária (`expireLedgerImports`) apaga as linhas delas e as das confirmadas depois de um dia. No máximo 5 abertas por site.
- **Mapeamentos salvos:** `GET|POST|DELETE /sites/:site/ledger/mappings` (salvar com o mesmo nome substitui). O `GET` também diz o que o plano permite, para o navegador avisar antes de enviar.
- **Exportação:** `GET /sites/:site/ledger/export?dataset=entries|events|items|movements|report&format=csv|xlsx&from&to&lang`. Cabeçalhos com os nomes dos campos da importação, então um arquivo exportado se mapeia sozinho quando importado de volta. CSV em português usa `;` e vírgula decimal. `platform/xlsx.ts` escreve XLSX sem dependência (uma aba, datas reais, dinheiro com duas casas, cabeçalho em negrito e congelado), sobre o `ZipWriter`.
- **Relatórios do Studio** (adiados da Fase 3): `reports` ganhou o nível `full`. O resumo traz `seasonality` (receita e lucro por mês do calendário dos últimos cinco anos e o mês que mais vende em média) e o export `report` (totais, meses, eventos com lucro detalhado, canais, produtos e categorias de custo).
- **Planos:** `spreadsheets` (`csv` no Grátis; `all` = XLSX, Notion e mapeamentos nos pagos), `importRows` 500/5.000/50.000 e `savedMappings` 0/10/50.
- **Export LGPD:** `business.importMappings` e `business.imports` (histórico sem as linhas).
- **Web** (`features/spreadsheets`):
  - `read-file.ts` lê no navegador CSV (UTF-8 ou Windows-1252), XLSX (primeira aba, strings compartilhadas, texto inline, números; frações com vírgula decimal para não virarem milhar) e ZIP do Notion (prefere o `_all.csv`, aceita um ZIP dentro do outro). `zip-reader.ts` foi para `shared/lib`.
  - `ImportDialog`: arquivo → colunas (sugestões, "deixar de fora", primeiro valor, colunas não importadas, valores de status/tipo/canal, ordem das datas, padrões, prévia ao vivo, mapeamentos salvos) → revisão do servidor (para importar, já existem, com erro, célula de fora, com as linhas) → confirmação.
  - `ExportMenu` (CSV sempre; XLSX desabilitado com aviso no Grátis; período opcional).
  - Botões Importar/Exportar em Vendas e métricas, Eventos e Estoque; no Painel, o export do relatório e o cartão "Sazonalidade" (Studio), com aviso discreto nos outros planos.
- **Testes:**
  - `tests/tabular.test.ts` (6 casos, entra no `test:unit`), incluindo XLSX escrito pela API e lido pelo leitor do navegador;
  - um bloco novo em `tests/database.sql`;
  - `tests/spreadsheets.test.ts` (4 casos, incluindo a planilha real do Notion em `docs/`);
  - `tests/browser/spreadsheets.spec.ts`.

**Desvios e decisões da Fase 5 (para revisão):**
- **Célula no lugar errado vira aviso, não erro.** A nota da Fase 1 pedia erro por linha para "1600" em contato e "Hotel Nikkey" em tamanho da mesa. Fiz diferente: a célula opcional que não é do tipo certo fica de fora, a linha entra, e a revisão mostra "célula de fora" com o campo. Campo obrigatório ilegível (nome, data, valor) continua sendo erro da linha.
- **Importação não gasta a cota mensal de lançamentos.** Com a cota contando importados, o Grátis (150 por 30 dias) nunca usaria as 500 linhas por importação da §8. A cota passou a contar só `source='manual'`; a importação tem o próprio limite de linhas. Eventos e itens importados continuam respeitando as cotas de ativos e de estoque.
- **Lançamentos importados não ligam produto** (nem mexem no estoque): histórico antigo baixaria o estoque de hoje. O nome do evento é ligado; o produto fica na descrição.
- **Itens existentes não ganham variantes pela importação:** um item com o mesmo nome marca a linha como "já existe". Variantes novas de um item existente são adicionadas na tela do item.
- **SKU já usado fica em branco** em vez de falhar a importação inteira (a revisão avisa).
- **Valor desconhecido de status** usa o status padrão com aviso; tipo de lançamento desconhecido é erro.
- **A exportação ignora o limite de histórico do painel** (12 meses no Grátis): os dados são do artista, e a §8 diz "CSV sempre, em qualquer volume".
- **Sazonalidade e relatório** vieram para esta fase, como a Fase 3 registrou. O relatório é uma aba só, com uma coluna "Seção", porque o escritor XLSX tem uma aba.
- **Linhas guardadas no servidor:** as células mapeadas ficam em `ledger_import_rows` até a expiração (2 h sem confirmar, ou um dia depois de confirmar) para a revisão; depois só ficam as contagens.

**Resultados da Fase 5 (25/12/2026, Postgres do compose):**
- No host passam:
  - `pnpm lint`, `pnpm typecheck` e `pnpm db:test:migrate`;
  - `pnpm test:sql` (6 blocos);
  - `pnpm test:unit` (84/84);
  - `pnpm test` (124/124).
- E2E contra o compose passam todas as specs funcionais (16 testes): `spreadsheets`, `inventory`, `ledger`, `planner`, `planner-reminders`, `studio-sections`, `creator-tools`, `artist`, `billing`, `creative` e `marketing`. Rodei `docker compose restart api` entre os lotes por causa do limite de cadastro.
- O XLSX gerado foi aberto pelo `openpyxl` num container Python descartável, sem avisos (data real, formato de dinheiro, cabeçalho em negrito e congelado). Não foi aberto no Excel nem no LibreOffice.
- Os visuais não foram rodados: só há referências `*-linux.png`. Não foram rodados `test:sql`/`test` dentro do container.
- Conferido por captura de tela: colunas e valores da importação, revisão (desktop e celular) e o cartão de sazonalidade. As capturas mostraram dois defeitos, já corrigidos: o texto original dos valores de status sumia (largura do select) e "Não Aplicado" era sugerido como "Inscrito".

**Ambiente:**
- O Docker roda **dentro do WSL `Ubuntu`**. Não está no PATH do Windows e não há Docker Desktop.
- Subir o stack pelo Git Bash: `MSYS_NO_PATHCONV=1 wsl.exe -d Ubuntu --cd "/mnt/c/Users/Murillo Fernandes/Desktop/Artists-Portfolio-Maker" -- sh -c 'docker compose up -d --wait'`. Só ponha `MSYS_NO_PATHCONV` na chamada do `wsl.exe`, nunca na do `pnpm`.
- O WSL desliga a VM quando não há sessão aberta. Durante os testes, mantenha `wsl.exe -d Ubuntu -- sleep infinity` rodando em segundo plano.
- O Postgres do compose fica em `localhost:5433`, com a mesma senha do `.env`, então `pnpm test` e `pnpm e2e` rodam a partir do Windows.
- Para E2E a partir do host, use `LOCAL_DATA_DIR=.local/compose-data`. Para rodar dentro do container: `docker compose exec -T api sh -c "cd /app && pnpm test"`.
- Antes de rodar o E2E inteiro, faça `docker compose restart api`: o limite de cadastro (10 a cada 10 min por IP) fica em memória.
- Testes visuais: só existem referências `*-linux.png`, então falham no Windows. Apague os `*-win32.png` que forem gerados. Testar os visuais dentro do container exigiria instalar o Chromium na imagem.
- O cluster antigo em `.local/pgdata` também usa a porta 5433. Mantenha-o parado enquanto o compose estiver rodando.

**Resultados da linha de base:**
- `pnpm lint`, `pnpm typecheck`, `pnpm test:unit` (55/55), `pnpm test:sql` e `pnpm test` (79/79) passam, tanto no host quanto dentro do container.
- E2E funcional: as specs que falhavam (`creator-tools`, `studio-sections`, `artist`) passam contra o compose.
- O E2E completo não foi rodado de uma vez depois das correções, por causa do limite de cadastro.

---

## 0. Conflitos com o código atual (decididos)

| # | Conflito | Proposta |
|---|---|---|
| C1 | **Já existe uma tabela `events`**: o log de atividade da conta, usado em `/me/activity`. Um context `events` com tabelas `events_*` cria ambiguidade em SQL, nos testes e na documentação. | Chamar o context de **`planner`**, com tabelas `planner_*`. Na interface continua "Eventos". |
| C2 | **Não existe fuso do artista guardado.** O `schedule.ts` recebe `timeZone` por capítulo agendado. | Migration adiciona `sites.time_zone` (IANA, padrão `America/Sao_Paulo`), preenchido pelo navegador no primeiro acesso ao studio e editável em Configurações. Os lembretes usam `zonedInstant()`. |
| C3 | **Dinheiro em float no draft:** `creative.sale.price` e `commissions.priceFrom/To` são `z.number()` em reais. | Na loja, quem manda no preço é `inventory_variants.price_cents` (inteiro, lido no servidor). O draft ganha `sale.amount` (centavos, inteiro) com `preprocess` que converte o `price` legado (`Math.round(price*100)`), então snapshots antigos continuam sendo lidos. Os preços de comissão ficam como estão (são texto de vitrine) e ficam registrados como dívida técnica. |
| C4 | **A marca da plataforma está inconsistente.** O commit `5fae1ab` e o `BILLING.md` dizem que nenhum plano remove "Made with Doodallery", mas o código atual (`plans.ts`, `AppearanceOptions.tsx`, `index.ts`) deixa os pagos esconderem o crédito. O `docs/CREATOR-TOOLS.md` citado no README **não existe**. | **Decidido:** vale o código, ou seja, os pagos podem esconder o crédito. Nova feature `storeUnbranded` para o checkout sem marca nos pagos. A Fase 9 corrige o `BILLING.md`, e o `CREATOR-TOOLS.md` é recriado ou o link removido. |
| C5 | **O grant de download é único por produto** (`product_assets.grant_digest`, e "um link novo invalida o anterior"). Uma loja com vários compradores precisa de um grant por item de pedido. | Nova tabela `download_grants`, do módulo `products`, com um grant por item de pedido ou emissão manual. O fluxo manual atual migra para ela, mantendo a regra de que o grant manual mais recente revoga o anterior do mesmo produto. O código de grant sai de `presentation/` e vai para `products/application/grants.ts`, exportado pelo `index.ts`. |
| C6 | **O arquivo digital privado só existe nos planos pagos** (`privateDownloads`), o que contradiz o Princípio 2 para a loja. | Liberar no Free com cota de volume (`digitalFiles`: Free 3, Artist 50, Studio 500) e contando no armazenamento. |
| C7 | **O outbox `notifications` só envia e-mail** (`mail_outbox`) e não existe notificação dentro do app. | O context `notifications` ganha a tabela `app_notices` (avisos no app, com `dedupe_key` único). Os lembretes do Free usam só ela. Nos pagos, o mesmo evento também entra no `mail_outbox` com a chave `…:mail`. |
| C8 | **O `ZipWriter` está em `migration/domain`.** O `ledger` precisa dele para gerar XLSX, mas `ledger → migration → portfolio → ledger` formaria ciclo. | Mover para `apps/api/src/platform/zip.ts`. O `migration` reexporta. |
| C9 | **Rotas públicas novas** (`/cart`, `/checkout`, `/orders`) colidiriam com slugs de páginas que já existam. | Usar o prefixo `go`, que já é reservado: `/go/cart`, `/go/checkout`, `/go/orders/<id>`. Assim nenhum slug existente quebra. A página da loja continua com o slug que o artista escolher. |
| C10 | **Bloqueadores regulatórios da Asaas para produção** (detalhes na §6): a conta raiz precisa ter CNPJ; há um período de avaliação de até 60 dias, com no máximo 10 subcontas e R$ 2.000 em cobranças por subconta; depois dele, gerenciar a `apiKey` das subcontas exige adequação ao BaaS da Asaas; o split precisa ser habilitado manualmente na conta raiz. | **Decidido:** não implementar agora. O operador não tem CNPJ. O plano futuro fica documentado em `STORE-PAYMENTS.md` (§6.2). A loja atual não movimenta dinheiro pela plataforma. |
| C11 | **As suítes com banco do "creator tools" nunca rodaram** (aviso do commit `339d42e`). Hoje o PC tem Postgres local na porta 5433. | **Fase 0**: rodar a linha de base completa antes de mexer em qualquer coisa e relatar o que já falha. |

---

## 1. Bounded contexts e dependências

| Context (API) | Web | É dono de |
|---|---|---|
| `planner` (novo) | `features/planner` | Eventos e editais, transições de status, fotos de feira (da biblioteca), regras de lembrete, feeds iCal, catálogo de editais da plataforma (fase 10) |
| `ledger` (novo) | `features/ledger` | Lançamentos (venda, despesa, taxa, estorno), agregados do painel, anexos de métricas externas, import/export, métricas públicas |
| `inventory` (novo) | `features/inventory` | Itens, variantes, movimentações, saldos derivados, reservas, kit da feira |
| `commerce` (novo) | `features/store` (studio), `entities/portfolio/store` (público) | Configuração da loja, frete, pedidos (manuais agora; a interface de provedor fica preparada para o futuro), confirmação de pagamento pelo artista, reembolsos registrados, cupons |
| `products` (existe) | igual | Ganha `application/grants.ts` e `download_grants` |
| `notifications` (existe) | `features/studio/ActivityFeed` | Ganha `app_notices` |
| `media` (existe) | igual | Ganha `private_files` (namespace privado e genérico, contado em `usage()`) |
| `portfolio` (existe) | igual | Page kind `store`, blocos públicos novos e leitura pública ao vivo `/public/:handle/business` |

**Por que quatro contexts e não menos:** cada um tem invariantes e ciclo de vida próprios. O estoque nunca fica negativo e o saldo vem de movimentações. O ledger é imutável para origens automáticas. O pedido tem máquina de estados com provedor externo. O planner tem calendário e fuso. Juntar `ledger` e `inventory` parece natural, mas o commerce precisa reservar estoque sem enxergar o ledger. Separados, o grafo fica acíclico sem truques.

### Grafo novo (sem ciclos)

```
planner     → tenancy, entitlements, identity, notifications
inventory   → tenancy, entitlements, identity, notifications, planner
ledger      → tenancy, entitlements, identity, media, planner, inventory
products    → tenancy, entitlements, media, identity            (sem mudança)
commerce    → tenancy, entitlements, identity, notifications, inventory, products
portfolio   → (atuais) + planner, inventory, ledger, commerce   (leituras públicas)
compliance  → (atuais) + planner, ledger, inventory, commerce   (export/exclusão)
administration → (atuais) + commerce, planner                   (console, catálogo)
```

- **commerce → ledger por porta, não por import.** O `commerce` recebe no composition root (`app.ts`) um `SaleRecorder` (`recordPaid(tx, sale)`, `recordRefund(tx, refund)`), implementado por uma função exportada do `ledger`, no mesmo padrão de `IdentityHooks`. O tipo `StoreSale` mora em `packages/shared/src/commerce.ts`. O lançamento entra na mesma transação que marca o pedido como pago: se der errado, nada fica pela metade.
- **commerce → inventory** para reservar, liberar e baixar, e **commerce → products** para emitir o grant.
- **portfolio → planner/inventory/ledger/commerce** só para leituras públicas filtradas. Nenhum desses módulos importa `portfolio`: a checagem "produto publicado" usa SQL sobre `revisions`, como `products` já faz.
- O `ledger` mostra o resultado por evento (vendas, custo e lucro da feira) e importa `planner`. O `planner` **não** importa o `ledger`. A tela de detalhe do evento busca as duas APIs.
- O `tests/architecture.test.ts` continua valendo do jeito que está e ganha um caso que verifica que `commerce` não importa `ledger` nem `billing`.

---

## 2. Modelo de dados (migrations 0015–0024)

Convenções: PK `(site_id, id)`, FKs compostas `(site_id, x_id)`, dinheiro em `integer` (centavos) com `check (>= 0)`, somas em `bigint`, `currency char(3) default 'BRL'`, e `created_at`/`updated_at`. Registros editáveis têm `version int` para concorrência otimista (409 `conflict`).

### 0015_planner.sql
- `sites.time_zone text not null default 'America/Sao_Paulo'` (C2).
- `business_visibility(site_id, module, public bool default false)`, com `module ∈ {events, past_events, metrics, stock}`. É a chave mestra por módulo.
- `planner_events`: `name, organizer, city, address, starts_on date, ends_on date, application_opens date, application_closes date, rules_url, rules_notes, application_fee int, booth_price int, payment_status ∈ {none, pending, paid}, paid_amount int, paid_on date, payment_due date, status, result_notes (o que funcionou), notes, tags text[], visibility ∈ {private, public} default private, catalog_id uuid null, version`.
  - `status ∈ {interest, open_call, applied, awaiting_result, approved, rejected, paid, confirmed, attended, canceled}`.
  - Checks: `ends_on >= starts_on`, `application_closes >= application_opens` e valores ≥ 0.
  - Índices: `(site_id, starts_on)`, `(site_id, status)`, parcial `(site_id, application_closes) where status in ('interest','open_call')` e parcial público `(site_id, ends_on) where visibility='public'`.
- `planner_event_photos(site_id, event_id, art_id, position)`, com FK para `artworks`. Fotos vêm da biblioteca, sem upload novo.
- `planner_status_log(site_id, event_id, from_status, to_status, at)`: trilha de auditoria.
- `reminder_rules(site_id, id, kind, offset_days, channel ∈ {app, email}, enabled)`.
  - `kind ∈ {application_closing, payment_due, event_soon, log_sales}`.
  - Sem linhas valem os padrões do código: inscrição fecha em 3 dias, pagamento vence em 2, evento amanhã e registrar vendas no dia seguinte ao fim.
- `calendar_feeds(site_id, id, name, scope ∈ {private, public}, filter jsonb, token_digest unique, created_at, revoked_at, last_used_at)`.

### 0016_notices.sql (notifications)
- `app_notices(site_id, id, dedupe_key unique, kind, title_key, params jsonb, link, created_at, read_at, dismissed_at)`.
- Os textos são resolvidos no web por chave em `copy.ts`, para sair PT-BR ou EN.

### 0017_private_files.sql (media)
- `private_files(site_id, id, namespace ∈ {ledger, product}, bytes, mime, name, created_at)`.
- Entra em `usage()` e tem trigger de exclusão para o `garbage`. As chaves de objeto ficam em `private/<namespace>/<site>/<id>`.

### 0018_ledger.sql
- `ledger_entries`: `kind ∈ {sale, expense, fee, refund}, occurred_on date, amount int > 0, currency, quantity int null, channel, event_id null, item_id null, variant_id null, description, category, source ∈ {manual, store, import}, source_key text, import_id null, voided_at`.
  - `channel ∈ {event, store, external_store, commission, instagram, other}`.
  - `event_id`, `item_id` e `variant_id` usam FK composta com `on delete set null (col)`, disponível desde o PG 15.
  - `unique (site_id, source_key)` deduplica entradas automáticas (`order:<id>:sale`, `order:<id>:platform_fee`, `order:<id>:gateway_fee`, `order:<id>:refund:<n>`) e importações (hash da linha).
  - Um trigger impede `update`/`delete` de entradas com `source='store'`: o "verificado" não pode ser editado.
  - Índices: `(site_id, occurred_on)`, `(site_id, event_id)`, `(site_id, variant_id)` e `(site_id, channel, occurred_on)`.
- `ledger_attachments(site_id, id, file_id → private_files, platform, captured_on, caption, figures jsonb)`.
  - `figures` guarda números digitados pelo artista (seguidores, alcance, visitas...), validados por Zod.
- `ledger_imports(site_id, id, target ∈ {entries, events, items}, source ∈ {csv, xlsx, notion}, mapping jsonb, status ∈ {planned, staged, confirmed, expired}, expires_at, rows_total, rows_ok, rows_dup, rows_error)`.
- `ledger_import_rows(site_id, import_id, row_no, data jsonb, hash, outcome, error)`.
- `ledger_mappings(site_id, id, name, target, mapping jsonb)`: mapeamentos salvos, só nos pagos.

### 0019_inventory.sql
- `inventory_items(site_id, id, name, sku, page_id null → pages, art_id null → artworks, low_stock_at int, stock_visibility ∈ {hidden, badge, exact} default hidden, archived_at, version)`.
  - Índice único parcial `(site_id, lower(sku)) where sku <> ''`.
- `inventory_variants(site_id, id, item_id, options jsonb {size, material, color}, sku, cost_cents, price_cents, tracked bool, position, archived_at)`.
  - Todo item tem pelo menos uma variante (a padrão). Produto digital usa `tracked=false`.
- `inventory_movements(site_id, id, variant_id, kind, quantity int <> 0, d_stock, d_reserved, d_away, event_id null, reservation_id null, order_id null, ledger_entry_id null, note, actor, created_at)`.
  - `kind ∈ {receipt, manual_sale, store_sale, reserve, release, to_event, from_event, adjustment, loss, return}`.
  - Os deltas são derivados do `kind` numa função pura e conferidos por um `check` no SQL.
- `inventory_balances(site_id, variant_id, stock, reserved, away)`, com `check (stock>=0 and reserved>=0 and away>=0 and reserved<=stock)`.
  - É **mantida só por trigger** em `inventory_movements`, e o código não faz `update` nela. Então "nunca é um número editado solto": o saldo é sempre a soma das movimentações. O `database.sql` testa essa igualdade e testa que o negativo é rejeitado.
  - Disponível online = `stock − reserved`. `away` é o que está no kit de uma feira.
- `inventory_reservations(site_id, id, order_id, variant_id, quantity, expires_at, state ∈ {held, released, consumed})`.
- View `event_kits` (enviado, voltou, vendido por evento e variante), derivada das movimentações.

### 0020_downloads.sql (products)
- `download_grants(site_id, id, page_id, order_item_id null, token_digest unique, expires_at, max_uses, uses, revoked_at, created_at)`.
- O grant manual migra para cá (C5). A rota `/downloads/:token` lê esta tabela e mantém as checagens atuais: produto publicado, disponível e conta não restrita.
- Validade: o link da página do pedido gera um grant curto (5 min) na hora do clique. O link do e-mail aponta para a página do pedido, nunca direto para o arquivo.

### 0021_commerce.sql
- `store_settings(site_id PK, mode ∈ {showcase, manual}, refund_policy, pending_hours, manual_instructions, whatsapp, pix_key_display, shipping jsonb, terms_version_accepted, updated_at)`.
  - `shipping` aceita frete fixo, frete por UF ou retirada em eventos (lista de `planner_events`).
  - `pix_key_display` é só texto mostrado ao comprador. A plataforma não valida nem recebe o Pix.
- `orders`:
  - Identidade e modo: `number` (sequencial por site, `unique(site_id, number)`) e `mode ∈ {manual}`. O enum aceita `integrated` no futuro sem precisar reescrever a tabela.
  - Estado: `payment_state ∈ {awaiting, paid, expired, canceled, refunded, partially_refunded}` e `fulfillment_state ∈ {unfulfilled, preparing, shipped, delivered, picked_up, canceled}`.
  - Comprador: `buyer_name, buyer_email, buyer_phone null, ship_to jsonb null` (só pedidos físicos).
  - Valores: `shipping_method, shipping_cents, subtotal_cents, discount_cents, total_cents, currency`.
  - Pagamento: `method ∈ {pix_direct, whatsapp, other}`, informado pelo artista ao confirmar.
  - Datas e envio: `expires_at, paid_at, tracking_code, tracking_url, shipped_at, delivered_at, refunded_cents`.
  - Acesso e flags: `access_digest` (link assinado da página do pedido), `oversold bool`, `created_at`.
  - Checks: `total = subtotal − discount + shipping` e `refunded_cents <= total_cents`.
- `order_items(site_id, order_id, id, variant_id, page_id, title, unit_cents, quantity, digital bool)`.
- `order_log(site_id, order_id, id, field, from_value, to_value, actor ∈ {buyer, artist, system, operator}, reason, at)`: trilha de auditoria.
- `coupons(site_id, id, code, percent_bps null, amount_cents null, max_uses, uses, expires_at)`: só nos pagos.
  - Únicos: `unique(site_id, lower(code))`, mais um check que exige exatamente um dos dois descontos.
- Ficam **para o futuro** (pagamento integrado): `seller_accounts`, `commerce_provider_events`, `retained_orders` e as colunas de provedor e taxa em `orders`.

### 0022_store_page.sql
Não cria tabela: a page kind `store` mora no draft. A migration só cria os índices auxiliares de `revisions` para achar produto publicado por `page_id`, se o benchmark mostrar necessidade.

### 0023_catalog.sql (fase 10)
- `catalog_calls(id, name, organizer, city, url, typical_month, application_window text, fee_cents, notes, tags, source, updated_at)`: tabela de **plataforma**, sem `site_id`.
- O `planner_events.catalog_id` aponta para ela (`on delete set null`).

### `tests/database.sql` ganha
- FK cruzada entre tenants rejeitada em eventos, lançamentos, variantes e pedidos.
- Saldo negativo rejeitado, e `reserved > stock` também.
- Soma das movimentações igual ao saldo.
- `source_key` duplicado rejeitado.
- Lançamento `store` imutável.
- Check de totais do pedido.
- Exclusão de conta: apaga o tenant inteiro, pedidos incluídos.

---

## 3. Regras puras (`domain/`) com testes em `tests/domain.test.ts`

- `planner/domain/status.ts`: grafo de transições do evento, por exemplo `interest→open_call→applied→awaiting_result→approved|rejected`, `approved→paid→confirmed→attended` e `*→canceled` (exceto `attended`).
  - Atalhos permitidos: `interest→applied` e `approved→confirmed` quando não há taxa.
  - Também decide quando o evento é passado: `ends_on <` hoje no fuso do site. Um job diário move `confirmed→attended` e cria o lembrete "registrar vendas".
- `planner/domain/reminders.ts`: calcula `dueAt(rule, event, timeZone)` com `zonedInstant` às 09:00 locais e a dedupe key `rem:<event>:<kind>:<data-alvo>:<offset>`. Mudar a data rearma o lembrete; mudar nada não duplica.
- `planner/domain/ical.ts`: RFC 5545 com `VALUE=DATE` para dia inteiro, `DTEND` exclusivo, UID estável, `SEQUENCE=version`, escape e dobra de linha em 75 octetos. O prazo de inscrição sai como VEVENT separado.
- `inventory/domain/movements.ts`: deltas por `kind`, `applyMovement(balance, m)`, que recusa resultado negativo, e `stockBadge(available, lowAt) → available | low | sold_out`.
- `commerce/domain/order.ts`: transições de pagamento e de fulfillment, que juntas formam o status exibido (`aguardando pagamento`, `pago`, `em preparação`, `enviado`, `entregue`, `cancelado`, `reembolsado`, `reembolsado parcialmente`). Digital pago vira `delivered` automaticamente.
- `commerce/domain/money.ts`:
  - `quote(items, prices, shipping, coupon)` recalcula tudo no servidor em centavos. O desconto percentual arredonda meio para cima.
  - `allocateRefund(order, amount)` reparte o reembolso entre os itens pelo método do maior resto, sem perder nem criar centavo. Há teste de propriedade: a soma das partes é igual ao total.
- `ledger/domain/aggregates.ts`: receita, custo, lucro, ticket médio, rankings, comparação de período (anterior e mesmo período do ano anterior) e as métricas públicas, com arredondamento de vitrine ("+1.200").
- `packages/shared/src/tabular.ts`: parser CSV RFC 4180 (detecta `,`/`;`, BOM, aspas), números BR (`1.234,56`, `R$`), datas (`dd/mm/aaaa`, ISO, serial do Excel), aplicação do mapeamento, validação Zod por linha e hash de deduplicação. Fica em `shared` porque o navegador pré-visualiza e o servidor revalida.

---

## 4. Endpoints

Todas as rotas autenticadas começam com `owned(tx, site, user)`. As mutações exigem `Origin` e o cabeçalho `x-doodallery-request: 1`, como já acontece.

**planner**
- `GET|POST /sites/:site/planner/events` (filtros de status, tag, período, texto e ordenação) e `PATCH|DELETE /sites/:site/planner/events/:id` (com `version`).
- `POST …/events/:id/status` (valida a transição), `PUT …/events/:id/photos` e `GET …/events/:id/ics`.
- `GET|PUT /sites/:site/planner/reminders`.
- `GET|POST|DELETE /sites/:site/planner/feeds` e o público `GET /calendar/:token.ics` (token só por digest, com rate limit).
- `GET /sites/:site/notices`, `POST /sites/:site/notices/:id/read` (notifications) e `PUT /sites/:site/business/visibility`.

**ledger**
- `GET|POST /sites/:site/ledger/entries` e `PATCH|DELETE …/:id` (só entradas manuais e importadas).
- `GET /sites/:site/ledger/summary?from&to&compare=previous|year&group=month|event|product|channel`.
- `POST|GET|PATCH|DELETE /sites/:site/ledger/attachments[/:id]` e `GET …/:id/file` (privado, `no-store`).
- Importação: `POST /sites/:site/ledger/imports` → `POST …/:id/rows` (lotes) → `GET …/:id` (pré-visualização) → `POST …/:id/confirm` | `DELETE`.
- `GET|POST|DELETE /sites/:site/ledger/mappings` e `GET /sites/:site/ledger/export?dataset=entries|events|items|movements&format=csv|xlsx`.

**inventory**
- `GET|POST /sites/:site/inventory/items`, `PATCH …/:id` (arquivar, nunca apagar com histórico), `POST|PATCH …/:id/variants[/:v]`.
- `POST /sites/:site/inventory/movements` e `GET …/movements?variant=&event=`.
- `GET /sites/:site/inventory/kits/:event`, `POST …/kits/:event/send` e `POST …/kits/:event/return` (a conferência gera as movimentações `from_event`, `manual_sale` e `loss`).

**commerce (studio)**
- `GET|PUT /sites/:site/store/settings`.
- `GET /sites/:site/orders?state=`, `GET …/:id`, `POST …/:id/fulfillment` (preparing, shipped + rastreio, delivered, picked_up, canceled), `POST …/:id/confirm-payment {method, paidOn}`, `POST …/:id/refund {amountCents, restock[]}` (registra um reembolso feito fora da plataforma) e `GET …/orders/export`.
- `GET|POST|DELETE /sites/:site/store/coupons`.

**commerce (público)**
- `GET /public/:handle/store`: preços, estoque e frete ao vivo.
- `POST /public/:handle/store/quote`.
- `POST /public/:handle/store/orders`: cria o pedido manual e a reserva e devolve as instruções de pagamento do artista.
- `GET /public/orders/:id` (com cabeçalho `x-order-key`) e `POST /public/orders/:id/cancel` (comprador cancela um pendente).

**portfolio**
- `GET /public/:handle/business?blocks=…`: dados ao vivo dos blocos públicos (§7).

**administration**
- `GET /admin/commerce` (pedidos com `oversold` e volume por site, para moderação).
- `pnpm admin catalog import arquivo.csv` e um console de catálogo (fase 10).

---

## 5. Estoque e reserva sem overselling

1. O pedido trava as linhas de `inventory_balances` das variantes envolvidas com `select … for update`, **ordenadas por `variant_id`** para não dar deadlock. Depois confere `stock − reserved ≥ qty` e insere as movimentações `reserve`.
2. O trigger atualiza o saldo. O `check (reserved <= stock)` é a rede de proteção: mesmo que o código erre, o banco recusa.
3. Quando o artista confirma o pagamento, entra `store_sale` (`stock−n`, `reserved−n`) e a reserva vai para `consumed`.
4. Expiração ou cancelamento geram `release` e a reserva vai para `released`.
5. **Expiração:** o tick de minuto libera os pedidos `awaiting` com `expires_at` vencido e avisa o comprador e o artista.
6. **Confirmação tardia** (o comprador pagou e o artista confirmou depois da expiração): se ainda houver estoque, baixa normalmente. Se não houver, o pedido fica `paid` com `oversold=true`, entra um aviso urgente no studio e o artista decide entre atender e devolver o dinheiro.
7. Janela de pendência: 24 h por padrão, configurável entre 1 e 72 h em `pending_hours`. O pagamento manual depende do artista conferir o extrato.
8. **Teste de concorrência:** N requisições simultâneas pela última unidade, com `Promise.all` contra o Postgres real. Exatamente uma reserva é criada e as outras recebem 409 `out_of_stock`.

---

## 6. Loja

### 6.1 Agora: vitrine, link externo e pedido manual

A plataforma **não recebe nem repassa dinheiro**. Isso dispensa CNPJ, subconta, split e KYC, e o artista continua sendo o vendedor de fato.

- **Modos da loja** (`store_settings.mode`):
  - `showcase`: catálogo com estoque ao vivo e botão para o link externo de cada produto (itch.io etc., como hoje).
  - `manual`: carrinho e checkout no site do artista, que geram um **pedido**.
- **Checkout manual:**
  1. O carrinho fica no `localStorage` (ids de variante e quantidades). O servidor nunca confia nele.
  2. `quote`: o servidor relê o preço da variante, se o produto está publicado e disponível, o estoque, o frete e o cupom.
  3. `orders`:
     - Validação: Zod, honeypot, throttle por IP e por e-mail (`platform/throttle.ts`), teto de itens e de quantidade e no máximo 3 pedidos pendentes por e-mail.
     - Na transação: reserva (§5) e criação do pedido `awaiting`.
     - Depois: o comprador vê as instruções do artista (chave Pix exibida, WhatsApp com mensagem pronta e o número do pedido) e recebe um e-mail com o link assinado do pedido.
  4. O artista confere o extrato e clica **Confirmar pagamento** no studio. Na mesma transação:
     - baixa o estoque;
     - para itens digitais, emite os grants automaticamente e envia o e-mail de download;
     - `SaleRecorder.recordPaid` lança a venda no ledger, marcada como "informado pelo artista";
     - cria o aviso no app.
  5. Envio: o artista informa o código de rastreio e o comprador recebe o e-mail de envio. Também há a opção de retirada em evento.
  6. Reembolso: o artista devolve o dinheiro por fora e registra no studio (valor total ou parcial, e se as unidades voltam ao estoque). Isso gera um lançamento `refund` e revoga os grants no reembolso total.
- **Página do pedido** (`/go/orders/<id>/<chave>`, com `Referrer-Policy: no-referrer`): status, instruções de pagamento, downloads, rastreio e a política de reembolso do artista.
- **O grant digital automático** substitui o manual nas vendas feitas pela loja. O manual continua existindo para vendas externas (C5).
- **"Verificado pela plataforma"** não existe nesta versão, porque a plataforma não vê o pagamento. Toda venda aparece como "informado pelo artista". O campo `source` do ledger já distingue `store` para quando o pagamento integrado vier.
- **Taxa da plataforma por venda: não há.** Sem split, não dá para cobrar. A diferença entre os planos na loja vem de volume de produtos, variantes, cupons, domínio próprio e checkout sem marca (§8).
- **Flag:** `STORE_ORDERS=on|off`, ligada localmente e desligada em produção até a revisão dos textos de comprador e vendedor (CDC, LGPD). Com a flag desligada, só o modo vitrine fica disponível.
- **CSP:** nada muda. Não há iframe nem formulário externo, e o link do WhatsApp é navegação comum.
- **Logs:** as rotas `/api/downloads/`, `/api/calendar/` e `/go/orders/` entram na lista de redação de logs (`DEPLOYMENT.md`).

### 6.2 Futuro: pagamento integrado (não implementar agora)

O plano fica documentado em `docs/STORE-PAYMENTS.md`, sem código.

**Pré-requisito que bloqueia:** a conta raiz da Asaas precisa ter **CNPJ**. Só contas PJ criam subcontas, por exigência das Resoluções Conjuntas 16 e 17 do Banco Central.

**Outras exigências da Asaas:**
- Período de avaliação regulatória de até 60 dias, com no máximo 10 subcontas e R$ 2.000 em cobranças por subconta.
- Depois do período, gerenciar a `apiKey` das subcontas exige adequação ao BaaS da Asaas.
- A criação de split precisa ser habilitada na conta raiz.
- A marca e os textos de responsabilidade da Asaas precisam aparecer nos pontos de contato com o cliente.

**Modelo previsto:**
- A cobrança nasce na subconta do artista, com split `fixedValue` para a carteira da plataforma. O split é calculado sobre o `netValue`.
- A taxa da plataforma é gravada por pedido e configurável por plano (`STORE_FEES`). Ideia inicial: Free 6%, Artist 3%, Studio 1,5%.
- Webhooks `PAYMENT_*` e `ACCOUNT_STATUS_*` com deduplicação e releitura do provedor. Estornos por `POST /v3/payments/{id}/refund` com `splitRefunds`.
- Driver `mock` local, nos moldes do billing.
- Retenção de 5 anos dos registros da taxa da plataforma.

**O que a v1 já deixa pronto para isso:**
- `orders.mode` aceita `integrated`.
- `payment_state` é separado de `fulfillment_state`.
- O ledger já tem `source='store'`.
- A porta `SaleRecorder` já existe.

**Alternativas a avaliar quando chegar a hora:** Mercado Pago Marketplace (o vendedor conecta a própria conta por OAuth e a plataforma cobra `marketplace_fee`) e outros provedores que aceitem plataforma PF. A confirmação vem da documentação de cada um, não deste plano.

## 7. Público: ao vivo, não no snapshot

**Decisão:** o **snapshot guarda o layout e o consentimento**, e os **dados são lidos ao vivo**.
- No snapshot: quais blocos existem, onde ficam, o estilo e quais métricas foram escolhidas.
- Ao vivo: eventos, estoque e valores.

**Por quê:**
1. Uma venda ou uma nova feira não pode obrigar a republicar o site. A republicação ainda publicaria de carona edições do draft que o artista não queria publicar.
2. A leitura pública atual já é ao vivo (`no-store` + SSR que chama a API interna), então não há regressão de custo.
3. Pôr no snapshot a escolha das métricas torna a publicação um opt-in explícito e auditável: só são calculadas as métricas listadas num bloco publicado.

**Filtros em toda leitura:**
- Site publicado e dono não restrito, como no `readPublic`.
- Módulo público em `business_visibility`.
- Registro público (`visibility` ou `stock_visibility`).
- Bloco presente no snapshot ativo.

**Cache:**
- A API responde com cache em memória de 30 s por site (LRU limitado) e `Cache-Control: public, max-age=30, stale-while-revalidate=60`.
- O SSR busca com `next: { revalidate: 30 }`. Essa busca não leva grants de acesso, então pode ser cacheada.
- Mudar para privado leva no máximo cerca de 30 s para sumir do site.
- Estoque e preço sempre são revalidados no checkout.

**Blocos novos** (`blockTypes` e `creativeLabels`): `upcomingEvents`, `pastEvents` (currículo de feiras), `businessNumbers` e `storeCatalog` (a página `store`). O selo de estoque aparece sozinho em `productCards`, na página de produto e na loja quando `stock_visibility ≠ hidden`.
- Selos: "Disponível", "Últimas unidades" e "Esgotado", com quantidade exata opcional.
- Métricas: nesta versão, todas saem rotuladas como "informado pelo artista". O rótulo "verificado pela plataforma" fica reservado para vendas com pagamento integrado (§6.2).
- Exemplos: "32 feiras", "+1.200 peças vendidas", "desde 2019".
- Valores em dinheiro nunca aparecem no Free público. Nos pagos, só se o artista marcar explicitamente.

---

## 8. Escada de planos (`plans.ts`)

Os números são hipóteses configuráveis. "∞" significa sem limite: o código usa `null`, e o `limitsFor` atual passa a aceitar isso.

| Eixo | Free | Artist | Studio |
|---|---|---|---|
| Eventos ativos (não passados e não cancelados) | 15 | 150 | ∞ |
| Itens de estoque | 30 | 300 | 3.000 |
| Variantes por item | 3 | 20 | 100 |
| Lançamentos por mês | 150 | 2.000 | 20.000 |
| Anexos de métricas | 20 | 200 | 2.000 (e todos contam no armazenamento) |
| Produtos na loja (pedido manual) | 10 | 100 | 1.000 |
| Arquivos digitais (C6) | 3 | 50 | 500 |
| Linhas por importação | 500 (CSV) | 5.000 | 50.000 |
| Formatos de importação e exportação | CSV | + XLSX, Notion ZIP, mapeamentos salvos | o mesmo, com mais mapeamentos |
| Histórico do painel | 12 meses | ∞ | ∞ |
| Relatórios | básico (receita, custo, lucro, ticket, rankings) | + comparação de períodos e eventos, margem por produto | + lucro por evento detalhado, sazonalidade, exportação de relatório |
| Lembretes | no app, 4 regras padrão com prazo editável | + e-mail, 10 regras | + e-mail, 30 regras |
| Feeds iCal | 1 privado | 3, com feed público | 10, com feed público |
| Cupons ativos | 0 | 10 | 100 |
| Checkout sem marca Doodallery (C4) | – | ✓ | ✓ |
| Domínio próprio na loja | – | ✓ (segue `customDomain`) | ✓ |
| Métricas públicas | 3, estilo básico | 8, mais estilos | todas, com personalização |

- **Sem taxa por venda nesta versão**, porque a plataforma não processa pagamento. A taxa por plano (`STORE_FEES`) fica no plano futuro (§6.2).
- **Downgrade:** nada é apagado. Acima da cota, o artista vê, edita, exporta (CSV sempre, em qualquer volume) e arquiva. Só a criação nova fica bloqueada, com o erro `plan_limit` e o aviso discreto "disponível no Artist".
- Recursos acima do plano que já estão publicados: deixam de ser servidos, mas ficam no draft, como acontece com os blocos de comissão. A exceção são as vendas: um produto da loja acima da cota continua à venda, para não quebrar a loja depois de um downgrade. Só não dá para adicionar produto novo.
- Cada fase acrescenta e **aplica** a sua cota no momento em que entra. A fase 9 cuida da página de preços, do `CompareTable`, de `plan-text.ts`, do `BILLING.md` e da revisão geral.

---

## 9. LGPD e retenção

- **Export** (`/me/export`): passa a incluir eventos, lembretes, lançamentos, anexos (os arquivos vão no ZIP), estoque e movimentações, configuração da loja e pedidos como vendedor (com os dados dos compradores, porque o artista é o controlador desses dados).
- **Exclusão de conta:**
  - Fica bloqueada enquanto houver pedidos `awaiting` ou pedidos pagos ainda não entregues. O artista conclui ou cancela antes, e o comprador é avisado por e-mail. *Ponto para revisão.*
  - Ao excluir, o tenant inteiro cai em cascata, pedidos incluídos. Como a plataforma não processou pagamento nem recebeu taxa, ela não tem obrigação fiscal própria a reter. Quem guarda a nota e o registro fiscal é o artista, que pode exportar tudo antes de excluir. *Ponto para revisão jurídica.*
- **Sem exclusão:** o endereço de entrega é limpo 180 dias depois da entrega. Nome e e-mail do comprador ficam 5 anos (prazo do CDC, art. 27) e depois o pedido é anonimizado.
- Tudo isso vai para `STORE-PAYMENTS.md` **marcado para revisão jurídica**.

---

## 10. Telas do studio (seção "Negócio")

Na navegação, o grupo **Negócio** fica entre Create e Growth, com Painel, Eventos, Vendas & Métricas, Estoque, Loja e Pedidos. Isso entra em `Tab`, `DashLayout.tsx` e `Studio.tsx`, e cada pasta nova é adicionada ao `@source` de `ui.css`.

- **Painel:**
  - KPIs (receita, custo, lucro, ticket), séries mensais e rankings de produtos e eventos.
  - Próximos prazos, estoque baixo e pedidos novos.
  - Os gráficos seguem a skill `dataviz` e são SVG próprio, como em `Analytics.tsx`, sem dependência nova.
- **Eventos:**
  - Abas Planilha (ordenar, filtrar e editar inline com salvamento otimista), Kanban (arrastar entre status válidos; status inválido nem aparece como destino) e Calendário (mês e lista).
  - Detalhe do evento: taxas, pagamento, regras e notas, fotos da biblioteca, kit da feira e resultado (vendas, custo, lucro e "o que funcionou").
  - Configuração de lembretes e feeds iCal.
- **Vendas & Métricas:**
  - **Lançamento rápido mobile-first**: botões grandes Venda, Despesa e Taxa; valor com teclado numérico; canal e evento preselecionados por "estou na feira X"; produto e quantidade opcionais.
  - Lista de lançamentos, anexos (upload de print, plataforma, data, legenda e números) e importar e exportar.
  - Rota `/studio?tab=quick` pensada para usar no celular durante a feira.
- **Estoque:** itens e variantes, movimentar com motivo, histórico, alerta de estoque baixo, vínculo com a página de produto e a obra da biblioteca, e a visibilidade do selo.
- **Loja:**
  - Modo (vitrine ou pedido manual), instruções de pagamento (chave Pix exibida, WhatsApp), prazo da reserva, frete, política de reembolso e cupons.
- **Pedidos:** caixa com filtros, detalhe com trilha de auditoria, "Confirmar pagamento", mudança de status, rastreio, registro de reembolso e exportação.
- **Visibilidade:** um painel em Negócio que reúne as chaves de visibilidade de cada módulo, mais o controle registro a registro em cada tela.
- **Overview e ActivityFeed:** mostram `app_notices` (lembretes, estoque baixo, pedido novo, `oversold`) com "marcar como lido".

**Público** (`entities/portfolio`, sem importar código do studio):
- Página `store` com categorias (tags do produto), filtros, seletor de variantes e estoque ao vivo.
- `/go/cart`, `/go/checkout` e `/go/orders/<id>` (status, instruções de pagamento do artista, downloads, rastreio e política de reembolso).
- Tudo funciona no subdomínio e no domínio próprio, porque `proxy.ts` já reescreve as duas formas.

---

## 11. Fases (ajustadas)

Cada fase termina com lint, typecheck, test:unit, os testes de banco e o relatório para você revisar. Não faço commit.

0. **Linha de base (curta).** Rodar a sequência inteira do README no Postgres local (5433) e relatar as falhas que já existem.
   - Refatorações sem mudança de comportamento: `ZipWriter` vai para `platform/` (C8), e `products` ganha `application/` com o grant extraído das rotas.
1. **Eventos e editais.** Migrations 0015/0016 (`planner`, `time_zone`, `business_visibility`, `app_notices`), domínio de status, CRUD, Planilha, Kanban, Calendário e feiras passadas com fotos. Esqueleto da seção Negócio. Cota de eventos ativos.
2. **Lembretes e iCal.** Regras, tick de minuto, `app_notices` e e-mail nos pagos, export `.ics` e feeds com token revogável.
3. **Vendas, despesas, painel e anexos.** `private_files`, `ledger`, agregados, painel, lançamento rápido mobile e resultado por evento. **E2E 1:** criar evento → inscrever → pagar → participar → lançar vendas → ver no painel.
4. **Estoque.** Itens, variantes, movimentações, trigger de saldo, kit da feira, vínculo com produto e obra, venda manual com produto (ledger → inventory) e aviso de estoque baixo.
5. **Import/export.** `tabular.ts` com CSV, XLSX (leitor no navegador reaproveitando `zip-reader.ts` e escritor no servidor) e Notion (ZIP contendo CSV). Mapeamento com pré-visualização, deduplicação e o fluxo planejar → staged → confirmar.
6. **Blocos públicos e visibilidade.** Endpoint ao vivo, cache, blocos no editor, selo de estoque e métricas com origem rotulada.
7. **Loja.** Page kind `store`, catálogo, carrinho, quote, pedido manual com reserva, teste de concorrência, máquina de estados, "Confirmar pagamento", caixa de pedidos, frete, `download_grants` com grant automático, e-mails, `SaleRecorder` e a flag `STORE_ORDERS`. **E2E 2:** produto com estoque → pedido na loja → artista confirma no studio → estoque baixa → venda no ledger → bloco público atualiza.
8. **Documentação da loja e textos legais.** `STORE-PAYMENTS.md` com o plano futuro de pagamento integrado (§6.2) e textos de comprador e vendedor (CDC, direito de arrependimento, LGPD, responsabilidade fiscal do artista) em rascunho marcados para revisão. *Sem código de gateway.*
9. **Escada de planos.** Revisão das cotas, página de preços, comparativos, `BILLING.md`, `FEATURE-STATUS.md` e `DDD-ARCHITECTURE.md`.
10. **(Opcional) Catálogo de editais.** `catalog_calls`, `pnpm admin catalog import`, tela de busca e o botão "adicionar ao meu planner" (cria uma cópia no tenant com `catalog_id`).

**Fora de escopo (documentado como futuro):**
- Integrações por API (Notion, Instagram, lojas externas) e OCR de prints.
- Transportadoras e cálculo de frete.
- Pagamento de comissão (sinal) e assinatura paga do Mail Club pela loja. Na v1, comissões e Mail Club aparecem na loja como cards que levam ao formulário e à inscrição.
- Pagamento integrado (subcontas, split, webhooks, taxa por venda, "verificado pela plataforma"), que depende de CNPJ (§6.2).

---

## 12. Riscos e premissas

- **Pedido manual depende de confiança:** o artista confirma o pagamento olhando o próprio extrato. A plataforma não detecta Pix falso nem confirmação errada, e a página do pedido deixa isso claro para o comprador.
- **Volume da leitura pública ao vivo:** a página pública passa a ter consultas extras (eventos e estoque). Elas são limitadas a 24 eventos e às variantes da página, usam índices dedicados e o cache de 30 s, e entram no benchmark citado no `PHASE3.md`.
- **XLSX sem biblioteca:** o projeto evita dependências, então leitor e escritor serão mínimos (strings compartilhadas, números, datas e uma aba). Planilhas com fórmulas importam o último valor calculado que estiver salvo no arquivo.
