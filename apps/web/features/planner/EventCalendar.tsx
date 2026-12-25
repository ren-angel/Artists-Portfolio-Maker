"use client";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Hourglass } from "lucide-react";
import type { PlannerEvent } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio } from "../../shared/ui/studio-kit";
import { addDays, byStart, formatDay, formatHours, formatRange, statusName, STATUS_TONE } from "./model";

/* Month grid and chronological list. Events span their start to end days;
   application deadlines show as separate markers. Days are compared as
   YYYY-MM-DD strings in the site's zone, never as browser-local times. */

type Mark = { event: PlannerEvent; kind: "event" | "deadline" };

const monthKey = (day: string) => day.slice(0, 7);
/** "dezembro de 2026" → "Dezembro de 2026" (CSS capitalize would also raise "de"). */
const monthTitle = (l: Lang, month: string) => {
  const s = new Intl.DateTimeFormat(l, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(month + "-01T12:00:00Z"));
  return s.charAt(0).toUpperCase() + s.slice(1);
};
function shiftMonth(month: string, n: number) {
  const [y, m] = month.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}

export function EventCalendar({ l, events, today, onOpen }: { l: Lang; events: PlannerEvent[]; today: string; onOpen: (id: string) => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [mode, setMode] = useState<"month" | "list">("month");
  const [month, setMonth] = useState(monthKey(today));
  const first = month + "-01";
  // Weeks start on Sunday, as in Brazilian and US calendars.
  const start = addDays(first, -new Date(first + "T12:00:00Z").getUTCDay());
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const marks = useMemo(() => {
    const map = new Map<string, Mark[]>();
    const add = (day: string, m: Mark) => map.set(day, [...(map.get(day) ?? []), m]);
    for (const e of events) {
      if (e.status === "canceled") continue;
      if (e.startsOn) {
        const end = e.endsOn ?? e.startsOn;
        // Long events are capped so a mistyped year cannot hang the page.
        for (let d = e.startsOn, i = 0; d <= end && i < 62; d = addDays(d, 1), i++) add(d, { event: e, kind: "event" });
      }
      if (e.applicationCloses && ["interest", "open_call"].includes(e.status)) add(e.applicationCloses, { event: e, kind: "deadline" });
    }
    return map;
  }, [events]);
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(l, { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 1, 1 + i))),
  );
  const title = monthTitle(l, month);
  const dated = events.filter((e) => e.startsOn && e.status !== "canceled").sort(byStart);
  const groups = new Map<string, PlannerEvent[]>();
  for (const e of dated) groups.set(monthKey(e.startsOn!), [...(groups.get(monthKey(e.startsOn!)) ?? []), e]);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label={tr("Calendar view", "Visualização do calendário")} className="inline-flex rounded-full border border-ink/15 bg-ivory p-0.5">
          {(["month", "list"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              type="button"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={cn("rounded-full px-3 py-1 text-[12px]", mode === m ? "bg-ink text-paper" : "text-ink/60")}
            >
              {m === "month" ? tr("Month", "Mês") : tr("List", "Lista")}
            </button>
          ))}
        </div>
        {mode === "month" && (
          <div className="ml-auto flex items-center gap-1">
            <button type="button" aria-label={tr("Previous month", "Mês anterior")} onClick={() => setMonth((m) => shiftMonth(m, -1))} className="grid h-8 w-8 place-items-center rounded-full border border-ink/15 hover:border-ink/40">
              <ChevronLeft className="h-4 w-4" />
            </button>
            <h3 className="min-w-[10rem] text-center font-display text-[15px] font-semibold" aria-live="polite">
              {title}
            </h3>
            <button type="button" aria-label={tr("Next month", "Próximo mês")} onClick={() => setMonth((m) => shiftMonth(m, 1))} className="grid h-8 w-8 place-items-center rounded-full border border-ink/15 hover:border-ink/40">
              <ChevronRight className="h-4 w-4" />
            </button>
            <button type="button" onClick={() => setMonth(monthKey(today))} className="ml-1 rounded-full border border-ink/15 px-3 py-1.5 text-[11.5px] hover:border-ink/40">
              {tr("Today", "Hoje")}
            </button>
          </div>
        )}
      </div>

      {mode === "month" ? (
        <div className={cn(card, "overflow-hidden")}>
          <div className="grid grid-cols-7 border-b border-ink/10 text-center text-[10px] font-semibold uppercase tracking-[0.12em] text-ink/40">
            {weekdays.map((w) => (
              <div key={w} className="py-2">
                {w}
              </div>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {days.map((day) => {
              const list = marks.get(day) ?? [];
              const inMonth = monthKey(day) === month;
              return (
                <div key={day} className={cn("min-h-[92px] border-b border-r border-ink/[0.06] p-1.5 [&:nth-child(7n)]:border-r-0", !inMonth && "bg-ink/[0.02] text-ink/35")}>
                  <span
                    className={cn(
                      "grid h-6 w-6 place-items-center rounded-full text-[11px] tabular-nums",
                      day === today && "bg-coral font-semibold text-ink",
                    )}
                    aria-current={day === today ? "date" : undefined}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <ul className="mt-1 space-y-1">
                    {list.slice(0, 3).map(({ event, kind }) => (
                      <li key={event.id + kind}>
                        <button
                          type="button"
                          onClick={() => onOpen(event.id)}
                          title={event.name}
                          className={cn(
                            "flex w-full items-center gap-1 truncate rounded-md px-1.5 py-0.5 text-left text-[10.5px]",
                            kind === "deadline" ? "border border-dashed border-coral/60 text-ink/70" : STATUS_TONE[event.status],
                          )}
                        >
                          {kind === "deadline" && <Hourglass className="h-2.5 w-2.5 shrink-0 text-coral" aria-label={tr("Applications close", "Inscrição fecha")} />}
                          <span className="truncate">{event.name}</span>
                        </button>
                      </li>
                    ))}
                    {list.length > 3 && <li className="px-1 text-[10px] text-ink/45">+{list.length - 3}</li>}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      ) : dated.length ? (
        <div className="space-y-5">
          {[...groups].map(([key, list]) => (
            <section key={key}>
              <h3 className="mb-2 font-display text-[14px] font-semibold">
                {monthTitle(l, key)}
              </h3>
              <ul className={cn(card, "divide-y divide-ink/[0.06]")}>
                {list.map((e) => (
                  <li key={e.id}>
                    <button type="button" onClick={() => onOpen(e.id)} className={cn("flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-paper", e.past && "text-ink/55")}>
                      <span className="w-36 shrink-0 text-[12px] tabular-nums text-ink/60">
                        {formatRange(e, l)}
                        {e.startTime && <span className="block text-[11px] text-ink/45">{formatHours(e, l)}</span>}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{e.name}</span>
                      {e.city && <span className="text-[12px] text-ink/50">{e.city}</span>}
                      <span className={cn("rounded-full px-2 py-0.5 text-[10.5px] font-medium", STATUS_TONE[e.status])}>{statusName(l, e.status)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      ) : (
        <EmptyStudio compact title={tr("No dated events", "Nenhum evento com data")} body={tr("Add start dates to see events here.", "Adicione datas de início para ver os eventos aqui.")} />
      )}
      {mode === "month" && (
        <p className="flex items-center gap-1.5 text-[11px] text-ink/45">
          <Hourglass className="h-3 w-3 text-coral" /> {tr("Application deadline (open calls you haven't applied to)", "Prazo de inscrição (editais em que você ainda não se inscreveu)")} ·{" "}
          {tr("Today", "Hoje")}: {formatDay(today, l)}
        </p>
      )}
    </div>
  );
}
