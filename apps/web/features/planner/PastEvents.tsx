"use client";
import { CalendarDays, Images, MapPin } from "lucide-react";
import type { Art, PlannerEvent } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { card, EmptyStudio } from "../../shared/ui/studio-kit";
import { formatRange, statusName, STATUS_TONE } from "./model";

/* Past fairs: a record of where the artist has been, with booth photos
   picked from the library and notes on what worked. Most recent first. */

export function PastEvents({ l, site, events, artworks, onOpen }: { l: Lang; site: string; events: PlannerEvent[]; artworks: Art[]; onOpen: (id: string) => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const past = events
    .filter((e) => e.past && e.status !== "canceled")
    .sort((a, b) => (b.endsOn ?? b.startsOn ?? "").localeCompare(a.endsOn ?? a.startsOn ?? ""));
  const art = new Map(artworks.map((a) => [a.id, a]));
  const years = new Set(past.map((e) => e.startsOn!.slice(0, 4)));
  if (!past.length)
    return (
      <EmptyStudio
        tone="mint"
        title={tr("No past events yet", "Nenhum evento passado ainda")}
        body={tr("Events move here after their last day. Add photos and what worked to build your fair history.", "Os eventos vêm para cá depois do último dia. Adicione fotos e o que funcionou para montar seu histórico de feiras.")}
      />
    );
  return (
    <div className="space-y-4">
      <p className="text-[12.5px] text-ink/55">
        {past.filter((e) => e.status === "attended").length} {tr("attended", "com participação")} · {years.size} {years.size === 1 ? tr("year", "ano") : tr("years", "anos")}
      </p>
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {past.map((e) => {
          const photos = e.photos.map((id) => art.get(id)).filter((a): a is Art => Boolean(a));
          return (
            <li key={e.id} className={cn(card, "flex flex-col overflow-hidden")}>
              <div className="grid aspect-[16/9] grid-cols-3 grid-rows-2 gap-0.5 bg-ink/[0.04]">
                {photos.slice(0, 3).map((a, i) => (
                  <img key={a.id} src={"/api/media/" + site + "/" + a.assetId + "/thumb"} alt={a.alt || a.title} className={cn("h-full w-full object-cover", i === 0 ? "col-span-2 row-span-2" : "")} />
                ))}
                {!photos.length && (
                  <span className="col-span-3 row-span-2 grid place-items-center text-ink/25">
                    <Images className="h-6 w-6" aria-hidden />
                  </span>
                )}
              </div>
              <div className="flex flex-1 flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-display text-[15px] font-semibold leading-tight">{e.name}</h3>
                  <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium", STATUS_TONE[e.status])}>{statusName(l, e.status)}</span>
                </div>
                <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px] text-ink/55">
                  <span className="inline-flex items-center gap-1">
                    <CalendarDays className="h-3 w-3" /> {formatRange(e, l)}
                  </span>
                  {e.city && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3 w-3" /> {e.city}
                    </span>
                  )}
                </p>
                {e.resultNotes && <p className="mt-3 line-clamp-3 text-[12.5px] leading-relaxed text-ink/70">{e.resultNotes}</p>}
                <button type="button" onClick={() => onOpen(e.id)} className="mt-auto self-start pt-3 text-[12px] font-medium underline-offset-2 hover:underline">
                  {photos.length || e.resultNotes ? tr("Edit", "Editar") : tr("Add photos and notes", "Adicionar fotos e notas")}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
