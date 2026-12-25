"use client";
import { useState } from "react";
import { CalendarDays, MapPin } from "lucide-react";
import { eventMoves, eventStatuses, type EventStatus, type PlannerEvent } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { formatCents, formatHours, formatRange, statusName, STATUS_TONE } from "./model";
import type { Events } from "./use-events";

/* Kanban by status. While a card is dragged, only the statuses it may move
   to accept the drop; the others fade out. Each card also has a "Move to"
   menu with the same choices, for keyboards and touch screens. */

export function EventBoard({ l, events, store, onOpen }: { l: Lang; events: PlannerEvent[]; store: Events; onOpen: (id: string) => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [dragging, setDragging] = useState<PlannerEvent | null>(null);
  const [over, setOver] = useState<EventStatus | null>(null);
  const targets = dragging ? new Set(eventMoves(dragging.status, dragging)) : null;
  const drop = (status: EventStatus) => {
    if (dragging && targets?.has(status)) void store.move(dragging.id, status);
    setDragging(null);
    setOver(null);
  };
  return (
    <div className="-mx-1 overflow-x-auto pb-3">
      <div className="flex min-w-max gap-3 px-1">
        {eventStatuses.map((status) => {
          const cards = events.filter((e) => e.status === status);
          const allowed = targets?.has(status) ?? false;
          const faded = dragging !== null && !allowed && dragging.status !== status;
          return (
            <section
              key={status}
              aria-label={statusName(l, status)}
              onDragOver={(e) => {
                if (!allowed) return; // not a drop target
                e.preventDefault();
                e.dataTransfer.dropEffect = "move";
                setOver(status);
              }}
              onDragLeave={() => setOver((o) => (o === status ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(status);
              }}
              className={cn(
                "flex w-[232px] shrink-0 flex-col rounded-[1.1rem] border bg-ivory/70 transition-opacity",
                faded ? "border-ink/5 opacity-35" : "border-ink/10",
                allowed && "border-dashed border-ink/40",
                over === status && "border-ink bg-paper",
              )}
            >
              <header className="flex items-center justify-between px-3 pb-2 pt-3">
                <span className={cn("rounded-full px-2.5 py-1 text-[11px] font-semibold", STATUS_TONE[status])}>{statusName(l, status)}</span>
                <span className="text-[11px] tabular-nums text-ink/40">{cards.length}</span>
              </header>
              <ul className="flex min-h-[90px] flex-1 flex-col gap-2 px-2 pb-3">
                {allowed && (
                  <li aria-hidden className="rounded-lg border border-dashed border-ink/25 py-2 text-center text-[10.5px] text-ink/45">
                    {tr("Drop here", "Solte aqui")}
                  </li>
                )}
                {cards.map((e) => {
                  const moves = eventMoves(e.status, e);
                  return (
                    <li
                      key={e.id}
                      draggable={moves.length > 0}
                      onDragStart={(x) => {
                        x.dataTransfer.effectAllowed = "move";
                        x.dataTransfer.setData("text/plain", e.id);
                        setDragging(e);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                      className={cn(
                        "rounded-xl border border-ink/10 bg-paper p-3 shadow-[0_1px_0_hsl(var(--ink)/0.06)]",
                        moves.length > 0 && "cursor-grab active:cursor-grabbing",
                        dragging?.id === e.id && "opacity-50",
                      )}
                    >
                      <button type="button" onClick={() => onOpen(e.id)} className="block w-full text-left text-[13px] font-medium leading-snug hover:underline">
                        {e.name}
                      </button>
                      <p className="mt-1.5 space-y-0.5 text-[11px] text-ink/55">
                        {e.startsOn && (
                          <span className="flex items-center gap-1">
                            <CalendarDays className="h-3 w-3" /> {formatRange(e, l)}
                            {e.startTime && " · " + formatHours(e, l)}
                          </span>
                        )}
                        {e.city && (
                          <span className="flex items-center gap-1">
                            <MapPin className="h-3 w-3" /> {e.city}
                          </span>
                        )}
                        {(e.boothPrice !== null || e.boothSize) && (
                          <span className="block first-letter:uppercase">
                            {[e.boothPrice !== null && tr("Booth ", "Estande ") + formatCents(e.boothPrice, l, e.currency), e.boothSize && tr("table ", "mesa ") + e.boothSize]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                      </p>
                      {moves.length > 0 && (
                        <select
                          aria-label={tr("Move ", "Mover ") + e.name}
                          value=""
                          onChange={(x) => x.target.value && void store.move(e.id, x.target.value as EventStatus)}
                          className="mt-2 w-full rounded-lg border border-ink/10 bg-ivory px-2 py-1 text-[11px] text-ink/60"
                        >
                          <option value="">{tr("Move to…", "Mover para…")}</option>
                          {moves.map((s) => (
                            <option key={s} value={s}>
                              {statusName(l, s)}
                            </option>
                          ))}
                        </select>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}
