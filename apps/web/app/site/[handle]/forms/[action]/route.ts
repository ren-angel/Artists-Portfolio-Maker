import { NextResponse } from "next/server";
import { backTo, clientAddress, grantCookie, internalPost, readForm, sameOrigin, wantsJson } from "../../../../../shared/lib/public-forms";

/* Public forms on a portfolio: commission requests, series follows, Mail
   Club signups and password unlocks. Works with JavaScript (JSON) and
   without it (form post, then a redirect back with the outcome). */

const numberOrNull = (v: unknown) => (v === "" || v === undefined || v === null ? null : Number(v));

export async function POST(req: Request, { params }: { params: Promise<{ handle: string; action: string }> }) {
  const { handle, action } = await params;
  const json = wantsJson(req);
  const fail = (status: number, error: string) =>
    json ? NextResponse.json({ error }, { status }) : backTo(req, "form-error-" + error);
  if (!sameOrigin(req)) return fail(403, "invalid_origin");
  const f = await readForm(req);
  const client = clientAddress(req);
  let r: { status: number; data: Record<string, unknown> };
  if (action === "request") {
    const references = Array.isArray(f.references)
      ? f.references
      : String(f.references ?? "")
          .split(/\s+/)
          .filter(Boolean);
    r = await internalPost("/internal/public/" + encodeURIComponent(handle) + "/requests", {
      client,
      form: {
        typeId: f.typeId,
        name: f.name,
        email: f.email,
        description: f.description,
        deadline: f.deadline || null,
        budgetMin: numberOrNull(f.budgetMin),
        budgetMax: numberOrNull(f.budgetMax),
        references,
        website: f.website ?? "",
      },
    });
  } else if (action === "follow" || action === "club") {
    r = await internalPost("/internal/public/" + encodeURIComponent(handle) + "/audience", {
      client,
      list: action === "club" ? "club" : "series",
      form: { email: f.email, ...(action === "follow" && { series: f.series }), website: f.website ?? "" },
    });
  } else if (action === "unlock") {
    r = await internalPost("/internal/access/unlock", { handle, kind: f.kind, item: f.item, password: f.password, client });
    if (r.status === 200) {
      const { grant, cookie, maxAge } = r.data as { grant: string; cookie: string; maxAge: number };
      const res = json ? NextResponse.json({ ok: true }) : backTo(req, "unlocked");
      res.cookies.set(grantCookie(cookie, grant, maxAge));
      return res;
    }
  } else return new NextResponse(null, { status: 404 });
  if (r.status !== 200) return fail(r.status, String(r.data.error ?? "request_failed"));
  return json ? NextResponse.json(r.data) : backTo(req, "form-sent-" + action);
}
