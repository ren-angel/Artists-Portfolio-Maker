import type { EventStatus, PlannerEventFields, ReminderKind, ReminderRule } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Reminder rules, pure. The minute job runs the SQL twin of `dueReminders`
   in application/reminders.ts; these functions are the reference and are
   unit-tested. Dates are calendar days in the site's zone and every
   reminder fires at 09:00 local on its day, or as soon after as the job
   runs while it is still useful. */

export const REMINDER_HOUR = "09:00";
/** log_sales stays useful for this many days after its day. */
export const LOG_SALES_GRACE_DAYS = 2;

type Target = Pick<PlannerEventFields, "applicationCloses" | "paymentDue" | "paymentStatus" | "startsOn" | "endsOn"> & {
  status: EventStatus;
};

/** The date a kind of reminder is about, or null when it does not apply to
    the event in its current state. */
export function reminderTarget(kind: ReminderKind, e: Target): string | null {
  switch (kind) {
    case "application_closing":
      return e.status === "interest" || e.status === "open_call" ? e.applicationCloses : null;
    case "payment_due":
      return e.paymentStatus === "pending" && !["canceled", "skipped", "rejected", "attended"].includes(e.status)
        ? e.paymentDue
        : null;
    case "event_soon":
      return ["approved", "paid", "confirmed"].includes(e.status) ? e.startsOn : null;
    case "log_sales":
      return e.status === "confirmed" || e.status === "attended" ? (e.endsOn ?? e.startsOn) : null;
  }
}

const DAY = 86_400_000;
export const shiftDay = (day: string, days: number) =>
  new Date(Date.parse(day + "T00:00:00Z") + days * DAY).toISOString().slice(0, 10);
const diffDays = (a: string, b: string) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / DAY);

/** The local day a rule fires on: before the target, or after it for log_sales. */
export const reminderDay = (kind: ReminderKind, target: string, offsetDays: number) =>
  shiftDay(target, kind === "log_sales" ? offsetDays : -offsetDays);

/** Re-arms when the target date changes and never repeats otherwise. */
export const reminderKey = (event: string, kind: ReminderKind, target: string, offsetDays: number) =>
  `rem:${event}:${kind}:${target}:${offsetDays}`;

export type DueReminder = { kind: ReminderKind; target: string; offsetDays: number; channel: ReminderRule["channel"]; days: number };

/** The reminders of one event that are due at local wall-clock `localNow`
    (YYYY-MM-DDTHH:MM). A rule is due from 09:00 on its day until the target
    passes (log_sales: for two days). When several rules of a kind are due
    at once, as when an event is added late, only the closest one fires: the
    smallest offset before a date, the largest after an event. */
export function dueReminders(e: Target, rules: readonly ReminderRule[], localNow: string): DueReminder[] {
  const today = localNow.slice(0, 10);
  const time = localNow.slice(11, 16);
  const due: DueReminder[] = [];
  for (const r of rules) {
    if (!r.enabled) continue;
    const target = reminderTarget(r.kind, e);
    if (!target) continue;
    const day = reminderDay(r.kind, target, r.offsetDays);
    const started = today > day || (today === day && time >= REMINDER_HOUR);
    const useful = r.kind === "log_sales" ? today <= shiftDay(day, LOG_SALES_GRACE_DAYS) : today <= target;
    if (!started || !useful) continue;
    due.push({
      kind: r.kind,
      target,
      offsetDays: r.offsetDays,
      channel: r.channel,
      days: r.kind === "log_sales" ? diffDays(today, target) : diffDays(target, today),
    });
  }
  return due.filter(
    (d) =>
      !due.some(
        (o) => o.kind === d.kind && (d.kind === "log_sales" ? o.offsetDays > d.offsetDays : o.offsetDays < d.offsetDays),
      ),
  );
}

/** Saved rules: up to the plan's count, and email only where the plan has it. */
export function assertReminderRules(rules: readonly ReminderRule[], plan: { limit: number; email: boolean }) {
  assert(rules.length <= plan.limit, 409, "reminder_limit");
  assert(plan.email || rules.every((r) => r.channel === "app"), 403, "plan_required");
}
