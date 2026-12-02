import { after, NextResponse } from "next/server";
import { published, recordHit, visit } from "../../../../../../shared/lib/server";

/* Counts a click on a product's buy button, then redirects to the artist's
   external checkout. The target comes from the published snapshot, so an
   unpublished or unavailable product has no purchase destination. */
export async function GET(_req: Request, { params }: { params: Promise<{ handle: string; page: string }> }) {
  const { handle, page } = await params;
  const { draft } = await published(handle);
  const p = draft.pages.find((x) => x.id === page && x.creative?.kind === "product");
  const sale = p?.creative?.sale;
  if (!sale?.available || !sale.checkout) return new NextResponse(null, { status: 404 });
  const v = await visit();
  after(() => recordHit({ handle, kind: "click", path: "buy:" + p!.title.slice(0, 80), referrer: v.referrer, agent: v.agent }));
  return NextResponse.redirect(sale.checkout, {
    status: 302,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
