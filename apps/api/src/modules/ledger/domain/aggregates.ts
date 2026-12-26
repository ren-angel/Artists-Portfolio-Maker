import type { LedgerKind, LedgerSource, LedgerTotals, ReportCompare } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Ledger arithmetic, pure. SQL sums amounts per kind (and per month, event
   or channel); these functions turn the sums into the figures the studio
   shows. Revenue is sales minus refunds, cost is expenses plus fees. */

export type KindSum = { kind: LedgerKind; amount: number; count: number; pieces: number };

export function totalsFrom(sums: readonly KindSum[]): LedgerTotals {
  const by = (k: LedgerKind) => sums.filter((s) => s.kind === k);
  const amount = (k: LedgerKind) => by(k).reduce((n, s) => n + s.amount, 0);
  const sales = amount("sale");
  const refunds = amount("refund");
  const expenses = amount("expense");
  const fees = amount("fee");
  const saleCount = by("sale").reduce((n, s) => n + s.count, 0);
  const revenue = sales - refunds;
  const cost = expenses + fees;
  return {
    revenue,
    cost,
    profit: revenue - cost,
    sales,
    refunds,
    expenses,
    fees,
    saleCount,
    pieces: by("sale").reduce((n, s) => n + s.pieces, 0) - by("refund").reduce((n, s) => n + s.pieces, 0),
    ticket: saleCount ? Math.round(revenue / saleCount) : null,
  };
}

const DAY = 86_400_000;
const toDay = (t: number) => new Date(t).toISOString().slice(0, 10);
const parse = (day: string) => Date.parse(day + "T00:00:00Z");

/** Days in [from, to], both included. */
export const periodDays = (from: string, to: string) => Math.round((parse(to) - parse(from)) / DAY) + 1;

/** The same day one year earlier; 29 February becomes the 28th. */
export function yearBefore(day: string) {
  const [y, m, d] = day.split("-").map(Number);
  const last = new Date(Date.UTC(y - 1, m, 0)).getUTCDate();
  return `${y - 1}-${String(m).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

/** The period a report compares with: the same number of days right before,
    or the same dates a year earlier. */
export function comparePeriod(from: string, to: string, compare: ReportCompare) {
  if (compare === "year") return { from: yearBefore(from), to: yearBefore(to) };
  const days = periodDays(from, to);
  return { from: toDay(parse(from) - days * DAY), to: toDay(parse(from) - DAY) };
}

/** Change from `before` to `now` as a fraction (0.25 = +25%), or null when
    there is nothing to compare with. */
export const change = (now: number, before: number) => (before === 0 ? null : (now - before) / Math.abs(before));

/** The earliest day a plan's dashboard reaches back to (the first day of
    the month, `months` months ago, counting the current one), or null. */
export function historyStart(today: string, months: number | null) {
  if (months === null) return null;
  const [y, m] = today.split("-").map(Number);
  const start = new Date(Date.UTC(y, m - months, 1));
  return toDay(start.getTime());
}

/** Clamps a requested start to the plan's history. */
export function clampFrom(from: string, today: string, months: number | null) {
  const start = historyStart(today, months);
  return start !== null && from < start ? start : from;
}

/** Every month (YYYY-MM) from `from` to `to`, for a gap-free series. */
export function monthsBetween(from: string, to: string) {
  const out: string[] = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while ((y < ty || (y === ty && m <= tm)) && out.length < 240) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    if (++m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** Entries the platform recorded from the store are read-only. */
export function assertEditable(source: LedgerSource) {
  assert(source !== "store", 409, "entry_locked");
}

/** `used` counts manual and imported entries added in the last 30 days. */
export function assertEntryQuota(used: number, limit: number) {
  assert(used < limit, 409, "entry_limit");
}

/** A period is valid when it runs forward and spans at most ten years. */
export function assertPeriod(from: string, to: string) {
  assert(from <= to && periodDays(from, to) <= 3700, 400, "invalid_period");
}

/** Revenue and profit for each calendar month of each year that has entries
    (oldest year first), and the month that sells best on average. */
export function seasonality(sums: readonly (KindSum & { year: number; month: number })[]) {
  const years = [...new Set(sums.map((s) => s.year))].sort((a, b) => a - b);
  const cells = years.flatMap((year) =>
    Array.from({ length: 12 }, (_, i) => {
      const t = totalsFrom(sums.filter((s) => s.year === year && s.month === i + 1));
      return { year, month: i + 1, revenue: t.revenue, profit: t.profit };
    }),
  );
  const average = Array.from({ length: 12 }, (_, i) => {
    const m = cells.filter((c) => c.month === i + 1);
    return m.reduce((n, c) => n + c.revenue, 0) / Math.max(1, years.length);
  });
  const top = Math.max(...average);
  return { years, cells, bestMonth: years.length && top > 0 ? average.indexOf(top) + 1 : null };
}
