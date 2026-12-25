import type { EventStatus, PlannerEvent } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";

/* Labels, colors and formatting for the business planner. Money arrives in
   integer cents; dates are calendar days (YYYY-MM-DD) in the site's zone. */

export type EventList = {
  events: PlannerEvent[];
  today: string;
  timeZone: string;
  counts: Partial<Record<EventStatus, number>>;
  quota: { active: number; limit: number | null };
};
export type EventHistory = { from: EventStatus | null; to: EventStatus; actor: "artist" | "system"; at: string }[];

export const STATUS_NAMES: Record<EventStatus, [string, string]> = {
  interest: ["Interested", "Interesse"],
  open_call: ["Open call", "Edital aberto"],
  applied: ["Applied", "Inscrito"],
  awaiting_result: ["Awaiting result", "Aguardando resultado"],
  approved: ["Approved", "Aprovado"],
  rejected: ["Not selected", "Não selecionado"],
  paid: ["Paid", "Pago"],
  confirmed: ["Confirmed", "Confirmado"],
  attended: ["Attended", "Participei"],
  skipped: ["Didn't apply", "Não me inscrevi"],
  canceled: ["Canceled", "Cancelado"],
};
export const STATUS_TONE: Record<EventStatus, string> = {
  interest: "bg-ink/[0.06]",
  open_call: "bg-butter/50",
  applied: "bg-lilac/30",
  awaiting_result: "bg-lilac/50",
  approved: "bg-mint/40",
  rejected: "bg-coral/20",
  paid: "bg-mint/60",
  confirmed: "bg-mint",
  attended: "bg-ink/15",
  skipped: "bg-ink/5 text-ink/50",
  canceled: "bg-ink/5 text-ink/50",
};
export const PAYMENT_NAMES = {
  none: ["No payment", "Sem pagamento"],
  pending: ["Payment pending", "Pagamento pendente"],
  paid: ["Paid", "Pago"],
} as const;

export const statusName = (l: Lang, s: EventStatus) => STATUS_NAMES[s][l === "en" ? 0 : 1];

/** "180", "180,50", "1.234,56", "R$ 90" or "90.5" → cents. Empty → null. */
export function parseCents(input: string): number | null | "invalid" {
  const raw = input.replace(/R\$|\s/g, "");
  if (!raw) return null;
  if (!/^[\d.,]+$/.test(raw)) return "invalid";
  const normalized = raw.includes(",")
    ? raw.replace(/\./g, "").replace(",", ".")
    : /\.\d{1,2}$/.test(raw)
      ? raw
      : raw.replace(/\./g, "");
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return "invalid";
  return Math.round(value * 100);
}
export const formatCents = (cents: number | null, l: Lang, currency = "BRL") =>
  cents === null ? "" : new Intl.NumberFormat(l, { style: "currency", currency }).format(cents / 100);
/** Plain amount for an input field, e.g. "180,50" in Portuguese. */
export const centsInput = (cents: number | null, l: Lang) =>
  cents === null ? "" : new Intl.NumberFormat(l, { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false }).format(cents / 100);

/** Calendar days are formatted in UTC so the browser zone never shifts them. */
const asDay = (day: string) => new Date(day + "T12:00:00Z");
export function formatDay(day: string | null, l: Lang, style: "short" | "medium" = "medium") {
  if (!day) return "";
  return new Intl.DateTimeFormat(l, style === "short" ? { day: "numeric", month: "short", timeZone: "UTC" } : { dateStyle: "medium", timeZone: "UTC" }).format(asDay(day));
}
export function formatRange(e: Pick<PlannerEvent, "startsOn" | "endsOn">, l: Lang) {
  if (!e.startsOn) return "";
  if (!e.endsOn || e.endsOn === e.startsOn) return formatDay(e.startsOn, l);
  return formatDay(e.startsOn, l, "short") + " – " + formatDay(e.endsOn, l);
}
export const addDays = (day: string, n: number) => {
  const d = asDay(day);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export const daysBetween = (from: string, to: string) => Math.round((asDay(to).getTime() - asDay(from).getTime()) / 86_400_000);

/** Upcoming first by start date; undated events last. */
export const byStart = (a: PlannerEvent, b: PlannerEvent) =>
  (a.startsOn ?? "9999").localeCompare(b.startsOn ?? "9999") || a.name.localeCompare(b.name);

export type Patch = Partial<Omit<PlannerEvent, "id" | "status" | "version" | "photos" | "past" | "createdAt" | "updatedAt" | "currency" | "catalogId">>;

/** "10:00–18:00", "from 10:00", or "" without hours. */
export function formatHours(e: Pick<PlannerEvent, "startTime" | "endTime">, l: Lang) {
  if (!e.startTime) return "";
  return e.endTime ? e.startTime + "–" + e.endTime : (l === "en" ? "from " : "a partir de ") + e.startTime;
}
