import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
export const token = () => randomBytes(32).toString("base64url");
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
function derive(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(
      password,
      salt,
      64,
      { N: 131072, r: 8, p: 1, maxmem: 160 * 1024 ** 2 },
      (error, key) => (error ? reject(error) : resolve(key)),
    ),
  );
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return salt + "." + (await derive(password, salt)).toString("hex");
}
export async function verifyPassword(password: string, hash?: string) {
  const [salt, expected] = (
    hash ?? "00000000000000000000000000000000." + "00".repeat(64)
  ).split(".");
  const key = await derive(password, salt);
  return timingSafeEqual(key, Buffer.from(expected, "hex")) && !!hash;
}

/** A purpose-bound keyed digest, e.g. of a client address for throttling.
    The raw value is never stored. */
export const keyed = (secret: string, purpose: string, value: string) =>
  createHmac("sha256", secret).update(purpose + "\0" + value).digest("base64url");

/* Client share passwords protect a single page or gallery. They use a
   lighter scrypt cost than account passwords (16 MiB) because anonymous
   attempts are frequent; the throttle bounds guessing. Format "s1$salt$key". */
const SHARE = { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 ** 2 };
function shareKey(password: string, salt: string) {
  return new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 32, SHARE, (error, key) => (error ? reject(error) : resolve(key))),
  );
}
export async function hashSharePassword(password: string) {
  const salt = randomBytes(16).toString("base64url");
  return "s1$" + salt + "$" + (await shareKey(password, salt)).toString("base64url");
}
export async function verifySharePassword(password: string, stored: string | null) {
  const [, salt = "x", expected = ""] = (stored ?? "s1$x$").split("$");
  const key = await shareKey(password, salt);
  const want = Buffer.from(expected, "base64url");
  return !!stored && want.length === key.length && timingSafeEqual(key, want);
}

/** Signs a compact payload; `open` returns it only when the signature matches. */
export function seal(secret: string, purpose: string, payload: object) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return body + "." + keyed(secret, purpose, body);
}
export function open<T>(secret: string, purpose: string, value: string): T | null {
  const [body, mac] = value.split(".");
  if (!body || !mac || value.length > 2048) return null;
  const want = Buffer.from(keyed(secret, purpose, body));
  const given = Buffer.from(mac);
  if (want.length !== given.length || !timingSafeEqual(want, given)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}
