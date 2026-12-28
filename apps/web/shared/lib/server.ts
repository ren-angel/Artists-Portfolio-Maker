import { cookies, headers } from "next/headers";
import { cache } from "react";
import { notFound } from "next/navigation";
import { draftSchema, type LockedItem, type PublicBusiness, type PublicOrder, type PublicStore } from "@doodallery/shared";
import type { Lang } from "./copy";
import { apiOrigin, internalHeaders } from "./internal-api";
export const brand = () => process.env.PLATFORM_NAME || "Doodallery";
export async function language(): Promise<Lang> {
  const saved = (await cookies()).get("doodallery_lang")?.value;
  if (saved === "en" || saved === "pt-BR") return saved;
  return (await headers())
    .get("accept-language")
    ?.split(",")[0]
    .toLowerCase()
    .startsWith("en")
    ? "en"
    : "pt-BR";
}
/** Signed access grants for protected pages, held as `dga_*` cookies. */
export async function accessGrants() {
  return (await cookies())
    .getAll()
    .filter((c) => /^dga_[0-9a-f]{16}$/.test(c.name) && c.value.length < 600)
    .slice(0, 40)
    .map((c) => c.value);
}
export const published = cache(async (handle: string, chapter = "index", series = "", anonymous = false) => {
  const grants = anonymous ? [] : await accessGrants();
  const r = await fetch(
    apiOrigin() +
      "/public/" +
      encodeURIComponent(handle) + (chapter ? "?"+new URLSearchParams({chapter,series}) : ""),
    {
      cache: "no-store",
      headers: { ...internalHeaders(), ...(grants.length && { "x-access-grants": grants.join(",") }) },
    },
  );
  if (r.status === 404 || r.status === 400) notFound();
  if (!r.ok) throw Error("Portfolio temporarily unavailable");
  const data = await r.json();
  return {
    id: String(data.id),
    revision: String(data.revision),
    indexable: data.indexable !== false,
    draft: draftSchema.parse(data.draft),
    domain: (data.domain as string | null) ?? null,
    /** Protected items this visitor cannot open (rendered as a lock screen). */
    locked: (data.locked ?? []) as LockedItem[],
    /** Every protected item: never indexed nor previewed on social media. */
    protected: (data.protected ?? []) as { kind: "page" | "gallery"; id: string }[],
    audience: data.audience === true,
  };
});

/** Live data for the business sections of a published site. Anonymous reads
    are the same for everyone, so they are cached for 30 seconds (as on the
    API); a protected page opened with grants is fetched fresh. A failure
    never breaks the page: the sections are simply left out. */
export async function publicBusiness(handle: string, grants: string[] = []): Promise<PublicBusiness | null> {
  try {
    const r = await fetch(apiOrigin() + "/public/" + encodeURIComponent(handle) + "/business", {
      ...(grants.length ? { cache: "no-store" as const } : { next: { revalidate: 30 } }),
      headers: { ...internalHeaders(), ...(grants.length && { "x-access-grants": grants.join(",") }) },
    });
    return r.ok ? ((await r.json()) as PublicBusiness) : null;
  } catch {
    return null;
  }
}

/** The live store (prices, stock, shipping), never cached; null on failure. */
export async function publicStore(handle: string): Promise<PublicStore | null> {
  try {
    const r = await fetch(apiOrigin() + "/public/" + encodeURIComponent(handle) + "/store", {
      cache: "no-store",
      headers: internalHeaders(),
    });
    return r.ok ? ((await r.json()) as PublicStore) : null;
  } catch {
    return null;
  }
}

/** A buyer's order, opened with the key from the order link; null when the
    key is wrong (the page then answers 404). */
export async function publicOrder(handle: string, id: string, key: string): Promise<PublicOrder | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[A-Za-z0-9_-]{43}$/.test(key)) return null;
  try {
    const r = await fetch(apiOrigin() + "/internal/public/" + encodeURIComponent(handle) + "/orders/" + id, {
      method: "POST",
      cache: "no-store",
      headers: { "content-type": "application/json", ...internalHeaders() },
      body: JSON.stringify({ key }),
    });
    return r.ok ? ((await r.json()) as PublicOrder) : null;
  } catch {
    return null;
  }
}

/** Records one aggregate view or click. Never blocks or fails a page. */
export async function recordHit(hit: {
  handle: string;
  kind: "view" | "click";
  path: string;
  referrer?: string;
  country?: string;
  agent: string;
}) {
  await fetch(apiOrigin() + "/internal/analytics/hit", {
    method: "POST",
    signal: AbortSignal.timeout(3000),
    headers: {
      "content-type": "application/json",
      ...internalHeaders(),
    },
    body: JSON.stringify(hit),
  }).catch(() => {});
}

/** Request facts used for analytics, reduced before they leave this server. */
export async function visit() {
  const h = await headers();
  const purpose = (h.get("purpose") || h.get("sec-purpose") || "") + (h.get("next-router-prefetch") ?? "");
  let referrer: string | undefined;
  try {
    referrer = new URL(h.get("referer") ?? "").hostname || undefined;
  } catch {
    referrer = undefined;
  }
  const countryHeader = process.env.ANALYTICS_COUNTRY_HEADER;
  const country = countryHeader ? h.get(countryHeader)?.toUpperCase() : undefined;
  return {
    prefetch: /prefetch|prerender|1/.test(purpose),
    referrer,
    country: country && /^[A-Z]{2}$/.test(country) ? country : undefined,
    agent: h.get("user-agent") ?? "",
  };
}
export function publicOrigin(handle: string, custom?: string | null) {
  if (custom) return "https://" + custom;
  const domain = process.env.PLATFORM_DOMAIN || "localhost";
  return domain === "localhost"
    ? (process.env.APP_ORIGIN || "http://localhost:3000") + "/site/" + handle
    : "https://" + handle + "." + domain;
}
/** The buyer terms of artist stores, on the platform origin: artist hosts
    (subdomains and custom domains) do not serve /legal. */
export const storeTerms = () => (process.env.APP_ORIGIN || "http://localhost:3000") + "/legal/store-buyer";
