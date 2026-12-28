import type { Cycle, Features, Limits, PlanId, Price, Quotas } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";

/* Plan wording shared by server and client components. Every number comes
   from the API catalog (entitlements, quotas and configured prices); this
   file only chooses the words (docs/BUSINESS-TOOLS-PLAN.md §8). */

export type CatalogPlan = { id: PlanId; limits: Limits; features: Features; quotas: Quotas; prices: Record<Cycle, Price> | null };
export type Catalog = {
  plans: CatalogPlan[];
  live: boolean;
  provider: string;
  /** Manual store orders are offered on this server (STORE_ORDERS). */
  storeOrders?: boolean;
};

const NAMES: Record<PlanId, [string, string]> = { free: ["Free", "Grátis"], artist: ["Artist", "Artista"], studio: ["Studio", "Estúdio"] };
export const TAGS: Record<PlanId, [string, string]> = {
  free: ["For your very first portfolio.", "Para o seu primeiro portfólio."],
  artist: ["For artists who share and sell their work often.", "Para quem compartilha e vende arte com frequência."],
  studio: ["For big archives, busy fair calendars and full reports.", "Para grandes acervos, agenda cheia de feiras e relatórios completos."],
};
export const planName = (l: Lang, p: PlanId) => NAMES[p][l === "en" ? 0 : 1];
export function size(bytes: number) {
  for (const [unit, divisor] of [["GB",1024 ** 3],["MB",1024 ** 2],["KB",1024]] as const) {
    if (bytes >= divisor) return Number((bytes / divisor).toFixed(2)) + " " + unit;
  }
  return bytes + " B";
}

/** A cell of the comparison: a check or dash, or a short text. */
export type Cell = string | number | boolean;
export type CompareRow = [label: string, value: (plan: CatalogPlan) => Cell];
export type CompareGroup = { id: "portfolio" | "audience" | "business" | "store"; title: string; rows: CompareRow[] };

/** The plan comparison, grouped. Zero means "not included"; null means unlimited. */
export function compareGroups(l: Lang, catalog: Pick<Catalog, "storeOrders">): CompareGroup[] {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const count = (n: number | null): Cell => (n === null ? tr("Unlimited", "Ilimitado") : n === 0 ? false : n.toLocaleString(l));
  const orders = catalog.storeOrders !== false;
  const store: CompareRow[] = [
    [tr("Store products", "Produtos na loja"), (p) => count(p.quotas.storeProducts)],
    [tr("Files for digital products", "Arquivos de produtos digitais"), (p) => count(p.quotas.digitalFiles)],
    [tr("Private download links you send", "Links de download que você envia"), (p) => p.features.privateDownloads],
    ...(orders
      ? ([
          [tr("Orders on your site, paid to you directly", "Pedidos no seu site, pagos direto a você"), () => true],
          [tr("Coupons", "Cupons"), (p) => count(p.quotas.coupons)],
          [tr("Checkout without the platform name", "Checkout sem o nome da plataforma"), (p) => p.features.storeUnbranded],
        ] satisfies CompareRow[])
      : []),
    [tr("Fee per sale", "Taxa por venda"), () => tr("None", "Nenhuma")],
  ];
  return [
    {
      id: "portfolio",
      title: tr("Portfolio", "Portfólio"),
      rows: [
        [tr("Portfolio websites", "Portfólios"), (p) => p.limits.sites],
        [tr("Artworks", "Obras"), (p) => p.limits.artworks.toLocaleString(l)],
        [tr("Custom pages (store products apart)", "Páginas personalizadas (produtos à parte)"), (p) => p.limits.pages],
        [tr("Storage", "Armazenamento"), (p) => size(p.limits.storage)],
        [tr("Maximum file size", "Tamanho máximo por arquivo"), (p) => size(p.limits.upload)],
        [tr("Templates", "Modelos"), () => tr("All four", "Os quatro")],
        [tr("Platform subdomain", "Subdomínio da plataforma"), () => true],
        [tr("Custom domain", "Domínio próprio"), (p) => p.features.customDomain],
        [
          tr("Customization", "Personalização"),
          (p) => ({ basic: tr("Basic", "Básica"), more: tr("Expanded", "Ampliada"), advanced: tr("Advanced", "Avançada") })[p.features.appearance],
        ],
        [tr("Hide the platform credit", "Ocultar o crédito da plataforma"), (p) => p.features.removeBranding],
        [tr("Analytics", "Estatísticas"), (p) => (p.features.analytics === "advanced" ? tr("Advanced", "Avançadas") : tr("Basic", "Básicas"))],
      ],
    },
    {
      id: "audience",
      title: tr("Audience and clients", "Público e clientes"),
      rows: [
        [tr("Commission sections", "Seções de encomendas"), (p) => p.features.commissions],
        [tr("Commission requests per month", "Pedidos de encomenda por mês"), (p) => count(p.quotas.requestsPerMonth)],
        [tr("Mail Club: email signups and newsletters", "Mail Club: inscrições e newsletters"), (p) => p.features.mailClub],
        [tr("Followers and Mail Club members", "Seguidores e membros do Mail Club"), (p) => count(p.quotas.subscribers)],
        [tr("Mail Club newsletters per month", "Newsletters do Mail Club por mês"), (p) => (p.features.mailClub ? count(p.quotas.broadcastsPerMonth) : false)],
        [tr("Private client links", "Links privados para clientes"), (p) => (p.features.privateSharing ? count(p.quotas.shareLinks) : false)],
      ],
    },
    {
      id: "business",
      title: tr("Business: events, sales and stock", "Negócio: eventos, vendas e estoque"),
      rows: [
        [tr("Active fairs and events", "Feiras e eventos ativos"), (p) => count(p.quotas.activeEvents)],
        [
          tr("Reminder rules", "Regras de lembrete"),
          (p) => p.quotas.reminderRules + " · " + (p.features.emailReminders ? tr("app and email", "app e e-mail") : tr("in the app", "no app")),
        ],
        [
          tr("Calendar feeds (iCal)", "Agendas (iCal)"),
          (p) => p.quotas.calendarFeeds + (p.features.publicCalendar ? tr(" · public feed", " · agenda pública") : tr(" · private", " · privada")),
        ],
        [tr("Sales and expenses typed per month", "Lançamentos por mês"), (p) => count(p.quotas.ledgerEntriesPerMonth)],
        [
          tr("Dashboard history", "Histórico do painel"),
          (p) => (p.quotas.historyMonths === null ? tr("Everything", "Tudo") : tr(`${p.quotas.historyMonths} months`, `${p.quotas.historyMonths} meses`)),
        ],
        [
          tr("Reports", "Relatórios"),
          (p) =>
            ({
              basic: tr("Revenue, cost, profit, rankings", "Receita, custo, lucro, rankings"),
              compare: tr("+ period and event comparison, margin", "+ comparação de períodos e eventos, margem"),
              full: tr("+ seasonality and report export", "+ sazonalidade e exportação de relatório"),
            })[p.features.reports],
        ],
        [tr("Metric screenshots", "Prints de métricas"), (p) => count(p.quotas.ledgerAttachments)],
        [tr("Stock items", "Itens de estoque"), (p) => count(p.quotas.inventoryItems)],
        [tr("Variants per item", "Variantes por item"), (p) => count(p.quotas.variantsPerItem)],
        [tr("Rows per spreadsheet import", "Linhas por importação"), (p) => count(p.quotas.importRows)],
        [
          tr("Spreadsheet formats", "Formatos de planilha"),
          (p) => (p.features.spreadsheets === "all" ? tr("CSV, XLSX, Notion", "CSV, XLSX, Notion") : "CSV"),
        ],
        [tr("Saved column mappings", "Mapeamentos salvos"), (p) => count(p.quotas.savedMappings)],
        [
          tr("Public numbers on your site", "Números públicos no site"),
          (p) => ({ basic: tr("3, one style", "3, um estilo"), more: tr("8, every style", "8, todos os estilos"), custom: tr("All, custom labels", "Todos, rótulos próprios") })[p.features.publicNumbers],
        ],
      ],
    },
    { id: "store", title: tr("Store", "Loja"), rows: store },
  ];
}

/** The short list on each plan card. */
export function featureRows(l: Lang, p: CatalogPlan, catalog?: Pick<Catalog, "storeOrders">): [string, boolean][] {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const f = p.features;
  const q = p.quotas;
  const events = q.activeEvents === null ? tr("unlimited", "ilimitados") : q.activeEvents.toLocaleString(l);
  return [
    [tr(`${p.limits.pages} custom pages`, `${p.limits.pages} páginas personalizadas`), true],
    [tr(`Up to ${p.limits.artworks.toLocaleString(l)} artworks`, `Até ${p.limits.artworks.toLocaleString(l)} obras`), true],
    [tr(`${size(p.limits.storage)} storage`, `${size(p.limits.storage)} de armazenamento`), true],
    [tr("All four templates", "Os quatro modelos"), true],
    [tr("Custom domain", "Domínio próprio"), f.customDomain],
    [tr("Commission page sections", "Seções de encomendas"), f.commissions],
    [tr("Mail Club newsletters", "Newsletters do Mail Club"), f.mailClub],
    [
      tr(`Fairs and events (${events} active), sales and stock`, `Feiras e eventos (${events} ativos), vendas e estoque`),
      true,
    ],
    [
      catalog?.storeOrders === false
        ? tr(`Store with ${q.storeProducts.toLocaleString(l)} products`, `Loja com ${q.storeProducts.toLocaleString(l)} produtos`)
        : tr(`Store with ${q.storeProducts.toLocaleString(l)} products, no fee per sale`, `Loja com ${q.storeProducts.toLocaleString(l)} produtos, sem taxa por venda`),
      true,
    ],
    [
      f.appearance === "advanced"
        ? tr("Advanced customization: grids and section backgrounds", "Personalização avançada: grades e fundos de seção")
        : f.appearance === "more"
          ? tr("More appearance controls", "Mais controles de aparência")
          : tr("Basic customization", "Personalização básica"),
      true,
    ],
    [
      f.reports === "full"
        ? tr("Full reports and advanced analytics", "Relatórios completos e estatísticas avançadas")
        : f.reports === "compare"
          ? tr("Reports with period comparison", "Relatórios com comparação de períodos")
          : tr("Basic reports and analytics", "Relatórios e estatísticas básicos"),
      true,
    ],
  ];
}
