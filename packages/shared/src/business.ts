import { z } from "zod";
import type { BusinessModule } from "./planner.ts";
import type { Features } from "./plans.ts";

/* Public business sections (phase 6). The publication snapshot keeps the
   layout and the artist's consent: which sections exist, where, and which
   numbers each one shows. The data itself (events, stock, figures) is read
   live by the API, filtered by the per-module switch in business_visibility
   and by each record's own visibility. */

export const businessLabels = {
  upcomingEvents: ["Upcoming events", "Próximos eventos"],
  pastEvents: ["Fair history", "Feiras que participei"],
  businessNumbers: ["Numbers", "Números"],
} as const;
export type BusinessBlockType = keyof typeof businessLabels;
export const businessBlockTypes = Object.keys(businessLabels) as BusinessBlockType[];
export const isBusinessBlock = (type: string): type is BusinessBlockType => Object.hasOwn(businessLabels, type);

/** The business module whose public switch a section needs. */
export const blockModule: Record<BusinessBlockType, BusinessModule> = {
  upcomingEvents: "events",
  pastEvents: "past_events",
  businessNumbers: "metrics",
};

/** Numbers a "Numbers" section may show. Money figures never appear on the
    free plan and, on paid plans, only when the artist picks them. */
export const publicMetrics = ["fairs", "cities", "since", "upcoming", "pieces", "sales", "products", "revenue", "ticket"] as const;
export type PublicMetric = (typeof publicMetrics)[number];
export const moneyMetrics: ReadonlySet<PublicMetric> = new Set(["revenue", "ticket"]);
/** What a new "Numbers" section shows. */
export const defaultMetrics: PublicMetric[] = ["fairs", "pieces", "since"];
/** Label under each number ("32 fairs"); `since` reads "since 2019". */
export const publicMetricNames: Record<PublicMetric, readonly [string, string]> = {
  fairs: ["fairs and events", "feiras e eventos"],
  cities: ["cities", "cidades"],
  since: ["selling since", "vendendo desde"],
  upcoming: ["upcoming events", "eventos marcados"],
  pieces: ["pieces sold", "peças vendidas"],
  sales: ["sales", "vendas"],
  products: ["products", "produtos"],
  revenue: ["in sales", "em vendas"],
  ticket: ["average sale", "ticket médio"],
};

/** Singular labels, used when the figure is exactly 1. */
const singularNames: Partial<Record<PublicMetric, readonly [string, string]>> = {
  fairs: ["fair or event", "feira ou evento"],
  cities: ["city", "cidade"],
  upcoming: ["upcoming event", "evento marcado"],
  pieces: ["piece sold", "peça vendida"],
  sales: ["sale", "venda"],
  products: ["product", "produto"],
};
/** The label for a figure: singular for exactly 1, else the plural. */
export const metricName = (key: PublicMetric, f?: { value: number; approx: boolean }) =>
  (f && f.value === 1 && !f.approx && singularNames[key]) || publicMetricNames[key];

export const numberStyles = ["simple", "cards", "large"] as const;
export type NumberStyle = (typeof numberStyles)[number];

/** A metric chosen for a section, with an optional label (Studio plan). */
export const blockMetric = z.object({
  key: z.enum(publicMetrics),
  label: z.string().trim().max(40).optional(),
});
export type BlockMetric = z.infer<typeof blockMetric>;

/** What each plan tier allows in a "Numbers" section. */
export const numberTiers: Record<Features["publicNumbers"], { metrics: number | null; money: boolean; styles: boolean; labels: boolean }> = {
  basic: { metrics: 3, money: false, styles: false, labels: false },
  more: { metrics: 8, money: true, styles: true, labels: false },
  custom: { metrics: null, money: true, styles: true, labels: true },
};

/** The metrics of a section that a plan shows publicly, in order. */
export function allowedMetrics(list: readonly BlockMetric[], tier: Features["publicNumbers"]): BlockMetric[] {
  const t = numberTiers[tier];
  const kept = list.filter((m) => t.money || !moneyMetrics.has(m.key)).map((m) => (t.labels ? m : { key: m.key }));
  return t.metrics === null ? kept : kept.slice(0, t.metrics);
}

/** Showcase rounding, done on the server so exact figures never leave it.
    Below 100 the number is exact; above, it is rounded down to two
    significant digits and marked approximate: 1 234 → "+1 200". Money is
    rounded to whole units first (centavos in, centavos out). */
export function showcaseRound(n: number, money = false): { value: number; approx: boolean } {
  const unit = money ? 100 : 1;
  const exact = Math.max(0, Math.floor(n));
  const whole = Math.floor(exact / unit);
  const step = whole < 100 ? 1 : 10 ** (Math.floor(Math.log10(whole)) - 1);
  const value = Math.floor(whole / step) * step * unit;
  return { value, approx: value !== exact };
}

/** An event as the public site sees it: no fees, contacts or notes. */
export type PublicEvent = {
  name: string;
  city: string;
  address: string;
  startsOn: string;
  endsOn: string | null;
  startTime: string | null;
  endTime: string | null;
};
export type PublicFigure = { value: number; approx: boolean };
export type PublicStock = { badge: "available" | "low" | "sold_out"; available: number | null };
/** Live data behind the public business sections. A null list means the
    module is private (or no published section asks for it). */
export type PublicBusiness = {
  upcoming: PublicEvent[] | null;
  past: PublicEvent[] | null;
  figures: Partial<Record<PublicMetric, PublicFigure>> | null;
  /** Stock badge per published product page. */
  stock: Record<string, PublicStock>;
  currency: string;
};
/** The studio preview also says which modules are public. */
export type BusinessPreview = PublicBusiness & { modules: Record<BusinessModule, boolean> };

/** Most events a public list shows. */
export const PUBLIC_EVENT_LIMIT = 24;
export const publicEventCounts = [3, 6, 12, 24] as const;
