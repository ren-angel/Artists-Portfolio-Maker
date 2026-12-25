"use client";
import { useEffect, useState } from "react";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";

/* The site's time zone decides when an event is over and, later, when
   reminders fire. The studio fills it from the browser once; the artist
   can change it in Settings. */

type Business = { timeZone: string; timeZoneSet: boolean };

/** Sends the browser's zone once per session; the API ignores it when a
    zone was already chosen. */
export function useBrowserTimeZone(site: string) {
  useEffect(() => {
    const key = "doodallery-tz:" + site;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (!zone || sessionStorage.getItem(key)) return;
    sessionStorage.setItem(key, "1");
    api("/sites/" + site + "/business/time-zone", "PUT", { timeZone: zone, auto: true }).catch(() => sessionStorage.removeItem(key));
  }, [site]);
}

const zones = (): string[] => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return ["America/Sao_Paulo", "UTC"];
  }
};

export function TimeZoneField({ l, site, className }: { l: Lang; site: string; className?: string }) {
  const [value, setValue] = useState<string | null>(null);
  const [status, setStatus] = useState("");
  useEffect(() => {
    api<Business>("/sites/" + site + "/business").then((b) => setValue(b.timeZone), (e: Error) => setStatus(e.message));
  }, [site]);
  const list = zones();
  return (
    <span className="inline-flex flex-col items-end gap-1">
      <select
        aria-label={l === "en" ? "Time zone" : "Fuso horário"}
        className={className}
        value={value ?? ""}
        disabled={value === null}
        onChange={(e) => {
          const next = e.target.value;
          setValue(next);
          setStatus("");
          api<Business>("/sites/" + site + "/business/time-zone", "PUT", { timeZone: next })
            .then((b) => {
              setValue(b.timeZone);
              setStatus("saved");
            })
            .catch((err: Error) => setStatus(err.message));
        }}
      >
        {value && !list.includes(value) && <option value={value}>{value}</option>}
        {list.map((z) => (
          <option key={z} value={z}>
            {z.replace(/_/g, " ")}
          </option>
        ))}
      </select>
      {status && (
        <span role="status" className="text-[11px] text-ink/50">
          {status === "saved" ? (l === "en" ? "Saved" : "Salvo") : message(l, status)}
        </span>
      )}
    </span>
  );
}
