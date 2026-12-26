import { eventStatusNames, zonedInstant, type PlannerEvent } from "@doodallery/shared";
import { shiftDay } from "./reminders.ts";

/* iCalendar (RFC 5545) for planner events, pure. Whole-day events use
   VALUE=DATE with an exclusive DTEND. Events with hours become UTC instants
   that repeat daily for the length of the event, because the hours are the
   same every day; a daylight-saving change in the middle of an event would
   shift the later days by an hour (Brazil has none). UIDs are stable and
   SEQUENCE follows the event version, so calendars update in place. */

export type IcalEvent = Pick<
  PlannerEvent,
  | "id"
  | "name"
  | "status"
  | "organizer"
  | "city"
  | "address"
  | "startsOn"
  | "endsOn"
  | "startTime"
  | "endTime"
  | "applicationCloses"
  | "applicationUrl"
  | "rulesUrl"
  | "contact"
  | "boothSize"
  | "version"
  | "updatedAt"
>;

export type IcalOptions = {
  name: string;
  timeZone: string;
  lang: "en" | "pt-BR";
  /** Public feeds show only the name, place, dates and organizer. */
  scope: "private" | "public";
};

/** TEXT escaping: backslash, semicolon, comma and line breaks. */
export const escapeText = (value: string) =>
  value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n|\r/g, "\\n");

/** Folds a content line at 75 octets without splitting a UTF-8 character;
    continuation lines start with one space. */
export function foldLine(line: string) {
  const out: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = Buffer.byteLength(char);
    if (size + bytes > (out.length ? 74 : 75)) {
      out.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  out.push(current);
  return out.join("\r\n ");
}

const stamp = (d: Date | string) => new Date(d).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateValue = (day: string) => day.replace(/-/g, "");
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);

const GOING = new Set(["approved", "paid", "confirmed", "attended"]);

function when(e: IcalEvent, timeZone: string): string[] {
  const first = e.startsOn!;
  const last = e.endsOn ?? first;
  if (!e.startTime) return ["DTSTART;VALUE=DATE:" + dateValue(first), "DTEND;VALUE=DATE:" + dateValue(shiftDay(last, 1))];
  const at = (day: string, time: string) => stamp(zonedInstant({ local: day + "T" + time, timeZone }));
  const lines = ["DTSTART:" + at(first, e.startTime)];
  // An end hour before the start hour closes the next day (a night event).
  const overnight = e.endTime !== null && e.endTime < e.startTime;
  if (e.endTime) lines.push("DTEND:" + at(overnight ? shiftDay(first, 1) : first, e.endTime));
  const count = overnight ? Math.max(1, daysBetween(first, last)) : daysBetween(first, last) + 1;
  if (count > 1) lines.push("RRULE:FREQ=DAILY;COUNT=" + count);
  return lines;
}

function describe(e: IcalEvent, o: IcalOptions) {
  const en = o.lang === "en";
  const rows: [string, string][] =
    o.scope === "public"
      ? [[en ? "Organizer" : "Organização", e.organizer]]
      : [
          ["Status", eventStatusNames[e.status][en ? 0 : 1]],
          [en ? "Organizer" : "Organização", e.organizer],
          [en ? "Table" : "Mesa", e.boothSize],
          [en ? "Contact" : "Contato", e.contact],
          [en ? "Application form" : "Inscrição", e.applicationUrl],
          [en ? "Rules" : "Edital", e.rulesUrl],
        ];
  return rows
    .filter(([, value]) => value)
    .map(([k, value]) => k + ": " + value)
    .join("\n");
}

function vevent(uid: string, e: IcalEvent, body: string[]) {
  return [
    "BEGIN:VEVENT",
    "UID:" + uid,
    "DTSTAMP:" + stamp(e.updatedAt),
    "LAST-MODIFIED:" + stamp(e.updatedAt),
    "SEQUENCE:" + e.version,
    ...body,
    "END:VEVENT",
  ];
}

/** A VCALENDAR with one VEVENT per dated event and, in private feeds, one
    for the application deadline while the artist has not applied yet. */
export function calendar(events: readonly IcalEvent[], o: IcalOptions) {
  const en = o.lang === "en";
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Doodallery//Planner//" + (en ? "EN" : "PT"),
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:" + escapeText(o.name),
    "X-WR-TIMEZONE:" + o.timeZone,
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  for (const e of events) {
    if (e.startsOn) {
      const place = [e.address, e.city].filter(Boolean).join(", ");
      const description = describe(e, o);
      lines.push(
        ...vevent(e.id + "@doodallery", e, [
          ...when(e, o.timeZone),
          "SUMMARY:" + escapeText(e.name),
          ...(place ? ["LOCATION:" + escapeText(place)] : []),
          ...(description ? ["DESCRIPTION:" + escapeText(description)] : []),
          "STATUS:" + (e.status === "canceled" ? "CANCELLED" : GOING.has(e.status) ? "CONFIRMED" : "TENTATIVE"),
          "TRANSP:" + (GOING.has(e.status) ? "OPAQUE" : "TRANSPARENT"),
        ]),
      );
    }
    if (o.scope === "private" && e.applicationCloses && (e.status === "interest" || e.status === "open_call"))
      lines.push(
        ...vevent(e.id + "-closes@doodallery", e, [
          "DTSTART;VALUE=DATE:" + dateValue(e.applicationCloses),
          "DTEND;VALUE=DATE:" + dateValue(shiftDay(e.applicationCloses, 1)),
          "SUMMARY:" + escapeText((en ? "Applications close: " : "Inscrições fecham: ") + e.name),
          ...(e.applicationUrl ? ["DESCRIPTION:" + escapeText(e.applicationUrl)] : []),
          "TRANSP:TRANSPARENT",
        ]),
      );
  }
  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
