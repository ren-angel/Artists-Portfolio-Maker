import type { Chapter, ChapterSchedule } from "./creative.ts";

/* Chapter scheduling rules shared by the studio, the API and the release
   job. Pure functions: callers pass the clock. */

/** Offset in milliseconds of `timeZone` at `instant` (wall clock minus UTC). */
function offsetAt(instant: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(instant));
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"));
  return wall - Math.floor(instant / 1000) * 1000;
}

/** The UTC instant of a wall-clock time in an IANA zone. Local times skipped
    by a daylight-saving change move forward by the size of the gap; repeated
    local times resolve to their first occurrence. */
export function zonedInstant(schedule: ChapterSchedule): Date {
  const [date, time] = schedule.local.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [h, min] = time.split(":").map(Number);
  const wall = Date.UTC(y, m - 1, d, h, min);
  const first = wall - offsetAt(wall, schedule.timeZone);
  const second = wall - offsetAt(first, schedule.timeZone);
  // Prefer the earlier candidate for repeated hours.
  const candidates = [first, second].filter((t) => wall - offsetAt(t, schedule.timeZone) === t);
  return new Date(candidates.length ? Math.min(...candidates) : Math.max(first, second));
}

/** The release instant of a scheduled chapter, or null when unscheduled. */
export const releaseAt = (chapter: Pick<Chapter, "schedule">) =>
  chapter.schedule ? zonedInstant(chapter.schedule) : null;

/** A chapter waits for its release when it has a schedule in the future. */
export const awaitingRelease = (chapter: Pick<Chapter, "schedule">, now: Date) => {
  const at = releaseAt(chapter);
  return at !== null && at.getTime() > now.getTime();
};

/** Status of a scheduled release as the studio shows it. */
export const releaseStatuses = ["pending", "released", "blocked", "canceled"] as const;
export type ReleaseStatus = (typeof releaseStatuses)[number];

/** Why a due release could not be added to the publication. */
export type ReleaseBlock =
  | "site_unpublished"
  | "series_not_published"
  | "series_hidden"
  | "account_restricted";

/** Decides what the release job does with a due chapter. Pure so every
    branch is unit-tested: the caller supplies the facts it read under lock. */
export function releaseDecision(facts: {
  siteHasPublication: boolean;
  ownerRestricted: boolean;
  seriesInPublication: boolean;
  seriesVisibleInDraft: boolean;
  chapterInDraft: boolean;
  chapterIncluded: boolean;
  chapterAlreadyPublic: boolean;
}): { action: "release" } | { action: "already" } | { action: "cancel" } | { action: "block"; reason: ReleaseBlock } {
  if (!facts.chapterInDraft || !facts.chapterIncluded) return { action: "cancel" };
  if (facts.chapterAlreadyPublic) return { action: "already" };
  if (facts.ownerRestricted) return { action: "block", reason: "account_restricted" };
  if (!facts.siteHasPublication) return { action: "block", reason: "site_unpublished" };
  if (!facts.seriesInPublication) return { action: "block", reason: "series_not_published" };
  if (!facts.seriesVisibleInDraft) return { action: "block", reason: "series_hidden" };
  return { action: "release" };
}

/** Formats a schedule for the studio, in the author's chosen zone. */
export function describeSchedule(schedule: ChapterSchedule, locale: string) {
  return (
    new Intl.DateTimeFormat(locale, {
      timeZone: schedule.timeZone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(zonedInstant(schedule)) +
    " (" +
    schedule.timeZone +
    ")"
  );
}
