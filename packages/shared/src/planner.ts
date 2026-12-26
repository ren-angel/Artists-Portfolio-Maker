import { z } from "zod";

/* Business planner: fairs, events and open calls an artist tracks. The
   status graph lives here because the studio Kanban offers only valid moves
   and the API enforces the same graph. Money is integer minor units
   (centavos); dates are calendar days (YYYY-MM-DD) in the site's zone. */

export const eventStatuses = [
  "interest",
  "open_call",
  "applied",
  "awaiting_result",
  "approved",
  "rejected",
  "paid",
  "confirmed",
  "attended",
  "skipped",
  "canceled",
] as const;
export type EventStatus = (typeof eventStatuses)[number];
export const eventPaymentStatuses = ["none", "pending", "paid"] as const;
export type EventPaymentStatus = (typeof eventPaymentStatuses)[number];
export const eventVisibilities = ["private", "public"] as const;
export const businessModules = ["events", "past_events", "metrics", "stock"] as const;
export type BusinessModule = (typeof businessModules)[number];

/** The main path is interest → open call → applied → awaiting result →
    approved | rejected, then approved → paid → confirmed → attended.
    "Awaiting result" is optional: many artists read "applied" as waiting.
    Before applying, the artist may record that they didn't apply
    (skipped). Any open status may be canceled; skipped and canceled events
    can be reopened as interest. */
export const eventTransitions: Record<EventStatus, readonly EventStatus[]> = {
  interest: ["open_call", "applied", "skipped", "canceled"],
  open_call: ["applied", "skipped", "canceled"],
  applied: ["awaiting_result", "approved", "rejected", "canceled"],
  awaiting_result: ["approved", "rejected", "canceled"],
  approved: ["paid", "confirmed", "canceled"],
  paid: ["confirmed", "canceled"],
  confirmed: ["attended", "canceled"],
  rejected: ["canceled"],
  attended: [],
  skipped: ["interest"],
  canceled: ["interest"],
};

/** Status labels, [English, Portuguese]. */
export const eventStatusNames: Record<EventStatus, [string, string]> = {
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

/** Facts that enable shortcuts. approved → confirmed skips "paid" only
    when there is no booth fee to pay (unknown or zero). */
export type TransitionFacts = { boothPrice: number | null };

/** The statuses an event in `from` may move to. */
export function eventMoves(from: EventStatus, facts: TransitionFacts): EventStatus[] {
  const owesBooth = (facts.boothPrice ?? 0) > 0;
  return eventTransitions[from].filter((to) => !(from === "approved" && to === "confirmed" && owesBooth));
}
export const canMoveEvent = (from: EventStatus, to: EventStatus, facts: TransitionFacts) =>
  eventMoves(from, facts).includes(to);

/** The calendar day of `now` in an IANA zone, as YYYY-MM-DD. */
export function localDate(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const n = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${n("year")}-${n("month")}-${n("day")}`;
}

/** True when the runtime knows the IANA zone. */
export function validTimeZone(timeZone: string) {
  if (!timeZone || timeZone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

const day = z.iso.date().nullable();
const cents = z.int().min(0).max(100_000_000).nullable();
/** Wall-clock hour and minute, HH:MM (24 h). */
const hour = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).nullable();
const text = (max: number) => z.string().trim().max(max);
const link = z
  .string()
  .trim()
  .max(500)
  .refine((value) => {
    if (!value) return true;
    if (!URL.canParse(value)) return false;
    const url = new URL(value);
    return ["https:", "http:"].includes(url.protocol) && !url.username && !url.password;
  });
const tags = z
  .array(z.string().trim().min(1).max(40))
  .max(12)
  .transform((list) => [...new Map(list.map((t) => [t.toLowerCase(), t])).values()]);

/** Editable fields of an event. Cross-field date rules are checked after a
    patch is merged, on the API. */
export const plannerEventFields = z.object({
  name: z.string().trim().min(1).max(160),
  organizer: text(160),
  city: text(120),
  address: text(300),
  startsOn: day,
  endsOn: day,
  startTime: hour,
  endTime: hour,
  applicationOpens: day,
  applicationCloses: day,
  rulesUrl: link,
  rulesNotes: text(5000),
  applicationUrl: link,
  contact: text(200),
  boothSize: text(60),
  applicationFee: cents,
  boothPrice: cents,
  paymentStatus: z.enum(eventPaymentStatuses),
  paidAmount: cents,
  paidOn: day,
  paymentDue: day,
  resultNotes: text(5000),
  notes: text(5000),
  tags,
  visibility: z.enum(eventVisibilities),
});
export type PlannerEventFields = z.infer<typeof plannerEventFields>;

/** A new event: only the name is required. It may start in any status, so
    an artist can copy in a fair that is already confirmed. */
export const plannerEventCreate = plannerEventFields.partial().extend({
  name: plannerEventFields.shape.name,
  status: z.enum(eventStatuses).default("interest"),
});
/** A change to an existing event; `version` guards concurrent edits. */
export const plannerEventPatch = plannerEventFields.partial().extend({ version: z.int().positive() });

export const emptyEventFields: Omit<PlannerEventFields, "name"> = {
  organizer: "",
  city: "",
  address: "",
  startsOn: null,
  endsOn: null,
  startTime: null,
  endTime: null,
  applicationOpens: null,
  applicationCloses: null,
  rulesUrl: "",
  rulesNotes: "",
  applicationUrl: "",
  contact: "",
  boothSize: "",
  applicationFee: null,
  boothPrice: null,
  paymentStatus: "none",
  paidAmount: null,
  paidOn: null,
  paymentDue: null,
  resultNotes: "",
  notes: "",
  tags: [],
  visibility: "private",
};

export type PlannerEvent = PlannerEventFields & {
  id: string;
  status: EventStatus;
  currency: string;
  catalogId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  /** Library artwork IDs, in order. */
  photos: string[];
  /** The last day is before today in the site's time zone. */
  past: boolean;
};

/** Largest number of library photos kept per event. */
export const EVENT_PHOTO_LIMIT = 24;

/* Reminders. Each rule fires once per event and target date at 09:00 in
   the site's zone: before the application closes, before a pending payment
   is due, before a confirmed event starts, and after an event ends (to log
   sales). Without saved rules the defaults below apply. An "email" rule
   also shows in the studio; on the free plan it delivers in the app only. */

export const reminderKinds = ["application_closing", "payment_due", "event_soon", "log_sales"] as const;
export type ReminderKind = (typeof reminderKinds)[number];
export const reminderChannels = ["app", "email"] as const;
export type ReminderChannel = (typeof reminderChannels)[number];
export const REMINDER_MAX_OFFSET = 60;

export const reminderRule = z.object({
  kind: z.enum(reminderKinds),
  /** Days before the target date, or after the event for log_sales. */
  offsetDays: z.int().min(0).max(REMINDER_MAX_OFFSET),
  channel: z.enum(reminderChannels),
  enabled: z.boolean(),
});
export type ReminderRule = z.infer<typeof reminderRule>;

/** The whole rule list; a kind and offset appear once. */
export const reminderRules = z
  .array(reminderRule)
  .max(100)
  .refine((list) => new Set(list.map((r) => r.kind + ":" + r.offsetDays)).size === list.length, {
    message: "duplicate_reminder",
  });

/** Applied while a site has no saved rules. Paid plans also get the email. */
export const defaultReminderRules = (email: boolean): ReminderRule[] =>
  (
    [
      ["application_closing", 3],
      ["payment_due", 2],
      ["event_soon", 1],
      ["log_sales", 1],
    ] as const
  ).map(([kind, offsetDays]) => ({ kind, offsetDays, channel: email ? "email" : "app", enabled: true }));

/* Calendar feeds: a private or public iCal address an artist subscribes to
   from Google Calendar, Apple Calendar or Outlook. The token is shown in the
   studio and revoking the feed kills the address. */

export const feedScopes = ["private", "public"] as const;
export type FeedScope = (typeof feedScopes)[number];
/** Statuses where the artist is going: the only ones a public feed shows. */
export const goingStatuses = ["approved", "paid", "confirmed", "attended"] as const satisfies readonly EventStatus[];
/** A private feed without a status filter shows everything still in play. */
export const feedDefaultStatuses = eventStatuses.filter((s) => !["skipped", "canceled", "rejected"].includes(s));

export const calendarFeedCreate = z.object({
  name: z.string().trim().min(1).max(80),
  scope: z.enum(feedScopes),
  filter: z
    .object({
      statuses: z.array(z.enum(eventStatuses)).min(1).max(eventStatuses.length).optional(),
      tag: z.string().trim().min(1).max(40).optional(),
    })
    .default({}),
});
export type CalendarFeedFilter = z.infer<typeof calendarFeedCreate>["filter"];
export type CalendarFeed = {
  id: string;
  name: string;
  scope: FeedScope;
  filter: CalendarFeedFilter;
  /** Address of the .ics file. Always shown again in the studio; null only
      when the server secret changed since the feed was made (renew it). */
  url: string | null;
  createdAt: string;
  lastUsedAt: string | null;
};

/** Reminder text shared by the studio notice and the email. `days` counts
    to the target date, or since the event ended for log_sales. */
export function reminderText(kind: ReminderKind, p: { name: string; days: number }, lang: "en" | "pt-BR") {
  const en = lang === "en";
  const when =
    p.days <= 0 ? (en ? "today" : "hoje") : p.days === 1 ? (en ? "tomorrow" : "amanhã") : en ? `in ${p.days} days` : `em ${p.days} dias`;
  switch (kind) {
    case "application_closing":
      return en ? `Applications for ${p.name} close ${when}` : `Inscrições para ${p.name} fecham ${when}`;
    case "payment_due":
      return en ? `Payment for ${p.name} is due ${when}` : `Pagamento de ${p.name} vence ${when}`;
    case "event_soon":
      return en ? `${p.name} starts ${when}` : `${p.name} começa ${when}`;
    case "log_sales":
      return en ? `How did ${p.name} go? Log your sales` : `Como foi ${p.name}? Registre suas vendas`;
  }
}
