import { NextResponse } from "next/server";
import { apiOrigin, internalHeaders } from "./internal-api";

/* Helpers for public form handlers on portfolio hosts. Tenant hosts cannot
   reach the API directly, so these handlers check the browser origin and
   forward to /internal routes with the server token and the visitor's
   address (used only for keyed throttling). */

/** Same-origin browser POST: the Origin header must match the Host. */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
  if (!origin || !host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

export function clientAddress(req: Request) {
  return (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "").trim().slice(0, 100);
}

export const wantsJson = (req: Request) => (req.headers.get("accept") ?? "").includes("application/json");

/** Reads a JSON body or a classic form post into a plain object. */
export async function readForm(req: Request): Promise<Record<string, unknown>> {
  if ((req.headers.get("content-type") ?? "").includes("application/json")) return (await req.json().catch(() => ({}))) ?? {};
  const f = await req.formData().catch(() => null);
  const out: Record<string, unknown> = {};
  if (!f) return out;
  for (const [k, v] of f.entries()) if (typeof v === "string") out[k] = v;
  return out;
}

export async function internalPost(path: string, body: unknown) {
  const r = await fetch(apiOrigin() + path, {
    method: "POST",
    headers: { "content-type": "application/json", ...internalHeaders() },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    cache: "no-store",
  }).catch(() => null);
  if (!r) return { status: 503, data: { error: "request_failed" } as Record<string, unknown> };
  return { status: r.status, data: (await r.json().catch(() => ({}))) as Record<string, unknown> };
}

/** Back to the page that posted the form, with the outcome in the fragment. */
export function backTo(req: Request, outcome: string) {
  let target: URL;
  try {
    target = new URL(req.headers.get("referer") ?? "");
    if (target.host !== (req.headers.get("x-forwarded-host") ?? req.headers.get("host"))) throw Error();
  } catch {
    target = new URL("/", req.url);
  }
  target.hash = outcome;
  return NextResponse.redirect(target, { status: 303, headers: { "Cache-Control": "no-store" } });
}

export const grantCookie = (name: string, value: string, maxAge: number) => ({
  name,
  value,
  maxAge,
  path: "/",
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
});

/** Public address of the current portfolio request: "" on its own host,
    "/site/<handle>" on the platform origin. */
export function requestBase(req: Request, handle: string) {
  const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? "localhost";
  const proto = req.headers.get("x-forwarded-proto") ?? (process.env.NODE_ENV === "production" ? "https" : "http");
  const base = req.headers.get("x-portfolio-host") === handle ? "" : "/site/" + handle;
  return { origin: proto + "://" + host, base };
}
