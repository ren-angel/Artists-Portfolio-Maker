import { ledgerChannelNames, ledgerKindNames, type LedgerChannel, type LedgerEntry, type LedgerKind, type LedgerTotals } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";

/* Ledger labels and shapes shared by the dashboard, the entry list, quick
   entry and the event result. Money helpers come from the planner model. */
export { centsInput, formatCents, formatDay, parseCents } from "../planner/model";

export const kindName = (l: Lang, k: LedgerKind) => ledgerKindNames[k][l === "en" ? 0 : 1];
export const channelName = (l: Lang, c: LedgerChannel) => ledgerChannelNames[c][l === "en" ? 0 : 1];
/** Sales count up; refunds, expenses and fees count down. */
export const signed = (e: Pick<LedgerEntry, "kind" | "amount">) => (e.kind === "sale" ? e.amount : -e.amount);

export type EntryList = {
  entries: LedgerEntry[];
  totals: LedgerTotals;
  today: string;
  quota: { used: number; limit: number };
};
export type Summary = {
  from: string;
  to: string;
  today: string;
  historyStart: string | null;
  reports: "basic" | "compare" | "full";
  /** Studio: revenue and profit per calendar month of the last five years. */
  seasonality: { years: number[]; cells: { year: number; month: number; revenue: number; profit: number }[]; bestMonth: number | null } | null;
  totals: LedgerTotals;
  compare: { from: string; to: string; kind: "previous" | "year"; totals: LedgerTotals } | null;
  months: { month: string; totals: LedgerTotals }[];
  events: { id: string; name: string; totals: LedgerTotals }[];
  channels: { channel: LedgerChannel; totals: LedgerTotals }[];
  categories: { category: string; amount: number }[];
  /** Margin is null on plans without comparisons or when a variant has no cost. */
  products: { id: string; name: string; revenue: number; pieces: number; margin: number | null }[];
};

/** Today in the browser, YYYY-MM-DD; the server clamps to the site's zone. */
export const browserToday = () => new Intl.DateTimeFormat("en-CA").format(new Date());

/** "jun. 2026" style month label. */
export const monthLabel = (month: string, l: Lang, long = false) =>
  new Date(month + "-15T12:00:00Z").toLocaleDateString(l, { month: long ? "long" : "short", year: "numeric", timeZone: "UTC" });

/** Opens a studio link without reloading; Studio listens to popstate. */
export function openStudio(link: string) {
  history.pushState(null, "", link);
  dispatchEvent(new PopStateEvent("popstate"));
}
