import { NextResponse } from "next/server";
import { clientAddress, internalPost, readForm, sameOrigin } from "../../../../../../shared/lib/public-forms";

/* Store actions from a portfolio: price the cart, place a manual order,
   cancel an unpaid order and open a paid download. Portfolio hosts cannot
   reach the API, so this checks the browser origin and forwards with the
   server token. JSON only: the cart and checkout need JavaScript. */

const uuid = /^[0-9a-f-]{36}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ handle: string; action: string }> }) {
  const { handle, action } = await params;
  if (!sameOrigin(req)) return NextResponse.json({ error: "invalid_origin" }, { status: 403 });
  const f = await readForm(req);
  const site = "/internal/public/" + encodeURIComponent(handle);
  let r: { status: number; data: Record<string, unknown> };
  if (action === "quote") r = await internalPost(site + "/store/quote", { form: f });
  else if (action === "order") r = await internalPost(site + "/store/orders", { client: clientAddress(req), form: f });
  else if ((action === "cancel" || action === "download") && typeof f.id === "string" && uuid.test(f.id))
    r = await internalPost(site + "/orders/" + f.id + "/" + action, action === "cancel" ? { key: f.key } : { key: f.key, item: f.item });
  else return new NextResponse(null, { status: 404 });
  return NextResponse.json(r.data, { status: r.status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
