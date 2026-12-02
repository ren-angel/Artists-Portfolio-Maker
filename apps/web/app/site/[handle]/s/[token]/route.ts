import { NextResponse } from "next/server";
import { clientAddress, grantCookie, internalPost, requestBase } from "../../../../../shared/lib/public-forms";

/* Private share links: /s/<token> on the portfolio host. A valid, unrevoked
   link sets an access cookie for that one page or gallery and redirects to
   it; the token itself is not kept in the address bar or history. */
export async function GET(req: Request, { params }: { params: Promise<{ handle: string; token: string }> }) {
  const { handle, token } = await params;
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return new NextResponse(null, { status: 404 });
  const r = await internalPost("/internal/access/redeem", { handle, token, client: clientAddress(req) });
  if (r.status !== 200) return new NextResponse(null, { status: r.status === 429 ? 429 : 404 });
  const { grant, cookie, maxAge, path } = r.data as { grant: string; cookie: string; maxAge: number; path: string };
  const { origin, base } = requestBase(req, handle);
  const res = NextResponse.redirect(new URL(base + path || "/", origin), {
    status: 303,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
  res.cookies.set(grantCookie(cookie, grant, maxAge));
  return res;
}
