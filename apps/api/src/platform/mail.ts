import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Config } from "./config.ts";

/* Mail transport shared by every context. `file` writes private JSON files
   under LOCAL_DATA_DIR/mail for development and tests; `resend` delivers
   through Resend. Callers decide what to send; queued notifications go
   through the audience outbox so retries never duplicate a message. */

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  /** Short machine label, e.g. "verify", "request_received", "chapter". */
  kind: string;
  /** Primary action link, kept separately so tests and tools can find it. */
  link?: string;
  /** Extra provider headers such as List-Unsubscribe. */
  headers?: Record<string, string>;
  /** Provider-side deduplication key (Resend honours it for 24 hours). */
  idempotencyKey?: string;
};

export async function sendMail(env: Config, m: MailMessage) {
  if (env.MAIL_DRIVER === "file") {
    const folder = join(env.LOCAL_DATA_DIR, "mail");
    await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(
      join(folder, crypto.randomUUID() + ".json"),
      JSON.stringify({
        email: m.to,
        purpose: m.kind,
        link: m.link,
        subject: m.subject,
        text: m.text,
        headers: m.headers,
        idempotencyKey: m.idempotencyKey,
      }),
      { mode: 0o600 },
    );
    return;
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    signal: AbortSignal.timeout(8000),
    headers: {
      Authorization: "Bearer " + env.RESEND_API_KEY,
      "Content-Type": "application/json",
      ...(m.idempotencyKey && { "Idempotency-Key": m.idempotencyKey }),
    },
    body: JSON.stringify({
      from: env.MAIL_FROM,
      to: [m.to],
      subject: m.subject,
      text: m.text,
      ...(m.headers && { headers: m.headers }),
    }),
  });
  if (!response.ok) throw Error("Mail delivery failed");
}
