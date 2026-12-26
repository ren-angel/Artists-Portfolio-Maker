import { canMoveEvent, type EventStatus, type PlannerEventFields } from "@doodallery/shared";
import { assert } from "../../../platform/errors.ts";

/* Planner invariants. Pure: callers pass the event as stored, the change and
   `today`, the calendar day in the site's time zone (see `localDate`). The
   transition graph itself is shared with the studio in @doodallery/shared. */

type Dated = Pick<PlannerEventFields, "startsOn" | "endsOn">;
type Tracked = Dated & { status: EventStatus };

/** Statuses that close an event: it no longer needs the artist's attention. */
const CLOSED: ReadonlySet<EventStatus> = new Set(["canceled", "skipped", "rejected", "attended"]);

/** The last day of an event, or null while it has no dates. */
export const lastDay = (e: Dated) => e.endsOn ?? e.startsOn;

/** An event is past once its last day is before today in the site's zone.
    Undated events are never past. */
export function isPast(e: Dated, today: string) {
  const last = lastDay(e);
  return last !== null && last < today;
}

/** Active events count toward the plan quota: not past and not closed. */
export const isActive = (e: Tracked, today: string) => !CLOSED.has(e.status) && !isPast(e, today);

/** A change that turns an inactive event active (reopening it, or moving its
    dates back into the future) needs room in the quota, like a new event. */
export const becomesActive = (before: Tracked, after: Tracked, today: string) =>
  !isActive(before, today) && isActive(after, today);

/** `active` is the number of active events before the change. A null limit
    is unlimited. Events over the limit after a downgrade are kept. */
export function assertActiveQuota(active: number, limit: number | null) {
  assert(limit === null || active < limit, 409, "event_limit");
}

/** Date order: the end needs a start and is not before it, and the
    application window does not close before it opens. */
export function assertEventDates(e: Dated & Pick<PlannerEventFields, "applicationOpens" | "applicationCloses">) {
  assert(e.endsOn === null || (e.startsOn !== null && e.endsOn >= e.startsOn), 400, "invalid_dates");
  assert(
    e.applicationOpens === null || e.applicationCloses === null || e.applicationCloses >= e.applicationOpens,
    400,
    "invalid_dates",
  );
}

/** Hours are optional and need a start date; the end hour needs a start
    hour, and on a one-day event it comes after it. Multi-day events may
    close earlier in the day than they open (e.g. 10:00 → 02:00). */
export function assertEventHours(e: Dated & Pick<PlannerEventFields, "startTime" | "endTime">) {
  assert(e.startTime === null || e.startsOn !== null, 400, "invalid_times");
  assert(e.endTime === null || e.startTime !== null, 400, "invalid_times");
  const oneDay = e.endsOn === null || e.endsOn === e.startsOn;
  assert(e.endTime === null || e.startTime === null || !oneDay || e.endTime > e.startTime, 400, "invalid_times");
}

export function assertTransition(from: EventStatus, to: EventStatus, facts: { boothPrice: number | null }) {
  assert(from !== to && canMoveEvent(from, to, facts), 409, "invalid_transition");
}

type Payment = Pick<PlannerEventFields, "paymentStatus" | "paidAmount" | "paidOn" | "boothPrice">;

/** Fields a status change fills in. Moving to "paid" records the payment
    (today and the booth price unless the artist already entered them);
    approval with a booth fee marks the payment as pending. */
export function statusEffects(to: EventStatus, e: Payment, today: string): Partial<Payment> {
  if (to === "paid")
    return { paymentStatus: "paid", paidOn: e.paidOn ?? today, paidAmount: e.paidAmount ?? e.boothPrice };
  if (to === "approved" && (e.boothPrice ?? 0) > 0 && e.paymentStatus === "none") return { paymentStatus: "pending" };
  return {};
}

/** Payment effects of creating an event already in `status`, as if it had
    walked the normal path: approved owes the booth fee, and paid — or
    confirmed or attended with a fee, which pass through paid — is paid.
    Payment fields the artist sent explicitly win over these. */
export function creationEffects(status: EventStatus, e: Payment, today: string, sent: readonly string[]): Partial<Payment> {
  const owes = (e.boothPrice ?? 0) > 0;
  const effects =
    status === "paid" || (owes && (status === "confirmed" || status === "attended"))
      ? statusEffects("paid", e, today)
      : status === "approved"
        ? statusEffects("approved", e, today)
        : {};
  return Object.fromEntries(Object.entries(effects).filter(([k]) => !sent.includes(k)));
}

/** The daily job moves a confirmed event to attended once it is over. */
export const shouldAutoAttend = (e: Tracked, today: string) => e.status === "confirmed" && isPast(e, today);
