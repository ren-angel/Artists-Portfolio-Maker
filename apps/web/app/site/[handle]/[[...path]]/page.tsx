import { matchRoute, readerPageNumber } from "../../../../entities/portfolio/templates/kit";
import { routeWantsBusiness } from "../../../../entities/portfolio/templates/Business";
import { lockedRoute, type Draft } from "@doodallery/shared";
import { LockScreen } from "../../../../entities/portfolio/LockScreen";
import { notFound } from "next/navigation";
import { headers } from "next/headers";
import { after } from "next/server";
import {
  published,
  publicBusiness,
  publicStore,
  accessGrants,
  publicOrigin,
  brand,
  recordHit,
  visit,
} from "../../../../shared/lib/server";
import { Portfolio, matchPage } from "../../../../entities/portfolio/Portfolio";
import { CartButton } from "../../../../entities/portfolio/store/CartButton";
import { t } from "../../../../shared/lib/copy";
import "../../../../shared/ui/ui.css";
function loadPortfolio(handle: string, path: string[]) {
  if (path[0] === "works") return published(handle, "");
  if (path[1] === "chapters" && /^[0-9a-f-]{36}$/i.test(path[2] ?? ""))
    return published(handle, path[2], path[0]);
  return published(handle);
}
type Props = { params: Promise<{ handle: string; path?: string[] }> };
/** Whether a route shows a password or link protected page or gallery. */
function protectedRoute(d: Draft, path: string[], items: { kind: "page" | "gallery"; id: string }[]) {
  if (!items.length) return false;
  if (path[0] === "galleries") {
    const g = d.galleries.find((x) => x.slug === path[1]);
    return Boolean(g && items.some((i) => i.kind === "gallery" && i.id === g.id));
  }
  if (path[0] === "works") return items.length > 0;
  const p = d.pages.find((x) => x.slug === path[0]);
  return Boolean(p && items.some((i) => i.kind === "page" && i.id === p.id));
}
export async function generateMetadata({ params }: Props) {
  const { handle, path = [] } = await params;
  const { draft, id, domain, indexable, locked, protected: guarded } = await loadPortfolio(handle, path);
  const lock = lockedRoute(locked, path);
  if (lock)
    // Locked: only the item's title, never its description or images.
    return { title: lock.title + " · " + draft.title, robots: { index: false, follow: false } };
  const item = matchPage(draft, path);
  if (!item) notFound();
  // Protected content opened with a grant is never indexed or previewed.
  const hidden = protectedRoute(draft, path, guarded);
  const title = path.length ? item.title + " · " + draft.title : draft.title;
  const canonical =
    publicOrigin(handle, domain) + (path.length ? "/" + path.join("/") : "");
  const creative = draft.pages.find(
    (p) => p.slug === path[0] || (!path.length && p.id === draft.home),
  )?.creative;
  const cover = creative?.chapters.find((h) => h.id === path[2])?.cover ?? creative?.cover;
  const description = creative?.description || draft.description;
  const a =
    draft.artworks.find((a) => a.id === cover) ||
    (path[0] === "works" && draft.artworks.find((a) => a.id === path[1])) ||
    (draft.artworks.find((a) => a.featured) ?? draft.artworks[0]);
  const image = a
    ? new URL("/api/media/" + id + "/" + a.assetId + "/thumb", canonical).href
    : undefined;
  return {
    title,
    description,
    robots: indexable && !hidden ? undefined : { index: false, follow: false },
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      images: image && !hidden ? [image] : [],
    },
  };
}
export default async function PublicPage({
  params,
  searchParams,
}: Props & { searchParams: Promise<{ page?: string | string[] }> }) {
  const { handle, path = [] } = await params;
  const { draft, id, locked, audience, protected: guarded } = await loadPortfolio(handle, path);
  const base = (await headers()).get("x-portfolio-host") === handle ? "" : "/site/" + handle;
  const lock = lockedRoute(locked, path);
  if (lock)
    return (
      <main className="ui">
        <LockScreen draft={draft} item={lock} action={base + "/forms/unlock"} home={base || "/"} />
      </main>
    );
  if (!matchPage(draft, path)) notFound();
  // Live events, numbers and stock badges, only where the page shows them.
  // A protected page forwards the visitor's grants and is fetched fresh.
  const wants = routeWantsBusiness(matchRoute(draft, path));
  const [business, store] = wants
    ? await Promise.all([publicBusiness(handle, protectedRoute(draft, path, guarded) ? await accessGrants() : []), publicStore(handle)])
    : [null, null];
  // Count the view after the response is sent; prefetches are not visits.
  const v = await visit();
  if (!v.prefetch)
    after(() =>
      recordHit({
        handle,
        kind: "view",
        path: "/" + path.join("/"),
        referrer: v.referrer,
        country: v.country,
        agent: v.agent,
      }),
    );
  return (
    <main className="ui">
      <Portfolio
        draft={draft}
        site={id}
        path={path}
        readerPage={readerPageNumber((await searchParams).page)}
        brand={brand()}
        track
        audience={audience}
        business={business}
        store={store}
        base={base}
      />
      <CartButton base={base} lang={draft.language} />
      <footer className="bg-paper py-3 text-center text-[11px] text-ink/45">
        <a
          className="underline decoration-ink/20 underline-offset-4 hover:text-ink"
          href={(process.env.APP_ORIGIN || "http://localhost:3000") + "/report?site=" + handle}
        >
          {t(draft.language, "report")}
        </a>
      </footer>
    </main>
  );
}
