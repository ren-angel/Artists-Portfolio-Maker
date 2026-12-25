"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { EventStatus, PlannerEvent } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import type { EventList, Patch } from "./model";

export type EventQuery = { q: string; status: EventStatus | ""; tag: string };

/* Loads the artist's events and saves changes optimistically: the table and
   the board update at once, the request follows, and a failure puts the
   row back. Changes to one event are queued so each request carries the
   version returned by the previous one. */
export function useEvents(site: string, query: EventQuery) {
  const [data, setData] = useState<EventList | null>(null);
  const [error, setError] = useState("");
  const saved = useRef(new Map<string, PlannerEvent>());
  const chain = useRef(new Map<string, Promise<void>>());
  const base = "/sites/" + site + "/planner/events";

  const load = useCallback(async () => {
    const params = new URLSearchParams({ sort: "starts_on" });
    if (query.q.trim()) params.set("q", query.q.trim());
    if (query.status) params.set("status", query.status);
    if (query.tag) params.set("tag", query.tag);
    try {
      const list = await api<EventList>(base + "?" + params);
      saved.current = new Map(list.events.map((e) => [e.id, e]));
      setData(list);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [base, query.q, query.status, query.tag]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), query.q ? 250 : 0);
    return () => clearTimeout(timer);
  }, [load, query.q]);

  const put = useCallback((e: PlannerEvent) => {
    setData((d) => d && { ...d, events: d.events.map((x) => (x.id === e.id ? e : x)) });
  }, []);

  const queue = useCallback(
    (id: string, send: (version: number) => Promise<PlannerEvent>, optimistic: (e: PlannerEvent) => PlannerEvent, reload: boolean) => {
      setError("");
      setData((d) => d && { ...d, events: d.events.map((x) => (x.id === id ? optimistic(x) : x)) });
      const run = (chain.current.get(id) ?? Promise.resolve()).then(async () => {
        const current = saved.current.get(id);
        if (!current) return;
        try {
          const next = await send(current.version);
          saved.current.set(id, next);
          put(next);
          if (reload) await load();
        } catch (e) {
          const code = (e as Error).message;
          setError(code);
          put(current);
          if (code === "conflict" || code === "not_found") await load();
        }
      });
      chain.current.set(id, run);
      return run;
    },
    [load, put],
  );

  return {
    data,
    error,
    setError,
    load,
    patch: (id: string, change: Patch) =>
      queue(
        id,
        (version) => api<PlannerEvent>(base + "/" + id, "PATCH", { version, ...change }),
        (e) => ({ ...e, ...change }),
        "startsOn" in change || "endsOn" in change,
      ),
    move: (id: string, status: EventStatus) =>
      queue(id, (version) => api<PlannerEvent>(base + "/" + id + "/status", "POST", { status, version }), (e) => ({ ...e, status }), true),
    photos: (id: string, artIds: string[]) =>
      queue(id, () => api<PlannerEvent>(base + "/" + id + "/photos", "PUT", { artIds }), (e) => ({ ...e, photos: artIds }), false),
    create: async (body: Patch & { name: string; status?: EventStatus }) => {
      setError("");
      const e = await api<PlannerEvent>(base, "POST", body);
      await load();
      return e;
    },
    remove: async (id: string) => {
      setError("");
      await api(base + "/" + id, "DELETE");
      await load();
    },
    /** The last saved state, for dialogs that edit a copy. */
    saved: (id: string) => saved.current.get(id),
  };
}
export type Events = ReturnType<typeof useEvents>;
