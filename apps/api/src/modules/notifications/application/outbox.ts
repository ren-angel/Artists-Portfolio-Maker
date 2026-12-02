import { sql, rows, type Database, type Tx, type SQL } from "@doodallery/db";
import type { Config } from "../../../platform/config.ts";
import { sendMail } from "../../../platform/mail.ts";
import { nextAttemptDelay, OUTBOX_MAX_ATTEMPTS } from "../domain/retry.ts";

/* Transactional outbox. A message is queued in the same transaction as the
   change that causes it and keyed by a unique dedupe key, so reprocessing a
   job, retrying a request or republishing never queues it twice. Delivery
   runs after commit and is retried with backoff; the provider receives the
   row ID as an idempotency key. */

export type Outgoing = {
  site?: string | null;
  /** Stable identity of this notification, e.g. "request:<id>:client". */
  key: string;
  kind: string;
  to: string;
  subject: string;
  text: string;
  link?: string;
  headers?: Record<string, string>;
};

/** Queues one message. Returns its ID, or null when the key already exists. */
export async function enqueue(tx: Tx | Database, m: Outgoing) {
  const r = await rows<{ id: string }>(
    tx,
    sql`insert into mail_outbox(site_id,dedupe_key,kind,recipient,subject,body,headers)
      values(${m.site ?? null},${m.key},${m.kind},${m.to},${m.subject},
        ${m.text + (m.link ? "\n\n" + m.link : "")},${JSON.stringify({ ...m.headers, ...(m.link && { "x-link": m.link }) })}::jsonb)
      on conflict (dedupe_key) do nothing returning id`,
  );
  return r[0]?.id ?? null;
}

/** Queues one message per row of `source`, which must select the columns
    dedupe_key, kind, recipient, subject, body and headers (jsonb). Existing
    keys are skipped. Returns how many new messages were queued. */
export async function enqueueSelect(tx: Tx, site: string, source: SQL) {
  const r = await rows<{ id: string }>(
    tx,
    sql`insert into mail_outbox(site_id,dedupe_key,kind,recipient,subject,body,headers)
      select ${site}::uuid,q.dedupe_key,q.kind,q.recipient,q.subject,q.body,q.headers from (${source}) q
      on conflict (dedupe_key) do nothing returning id`,
  );
  return r.length;
}

type Row = { id: string; recipient: string; kind: string; subject: string; body: string; headers: Record<string, string>; attempts: number };

/** Sends due messages (or only `ids`). Each row is claimed with SKIP LOCKED,
    so concurrent workers never send the same row. Failures stay queued. */
export async function deliver(db: Database, env: Config, ids?: string[]) {
  let sent = 0;
  for (let batch = 0; batch < 40; batch++) {
    const claimed = await db.transaction(async (tx) => {
      const due = await rows<Row>(
        tx,
        sql`select id,recipient,kind,subject,body,headers,attempts from mail_outbox
          where sent_at is null and next_attempt_at<=now()
          ${ids ? sql`and id in (select value::uuid from jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))` : sql``}
          order by next_attempt_at limit 25 for update skip locked`,
      );
      for (const m of due) {
        const { "x-link": link, ...headers } = m.headers ?? {};
        try {
          await sendMail(env, {
            to: m.recipient,
            kind: m.kind,
            subject: m.subject,
            text: m.body,
            link,
            headers: Object.keys(headers).length ? headers : undefined,
            idempotencyKey: m.id,
          });
          await tx.execute(sql`update mail_outbox set sent_at=now(),attempts=attempts+1,last_error=null where id=${m.id}`);
          sent++;
        } catch (err) {
          const attempts = m.attempts + 1;
          await tx.execute(sql`update mail_outbox set attempts=${attempts},last_error=${(err as Error).message.slice(0, 200)},
            next_attempt_at=${attempts >= OUTBOX_MAX_ATTEMPTS ? sql`'infinity'::timestamptz` : sql`now() + make_interval(secs => ${nextAttemptDelay(attempts)})`}
            where id=${m.id}`);
        }
      }
      return due.length;
    });
    if (claimed < 25) break;
  }
  return sent;
}

/** Retention: sent messages are deleted after 30 days. Their effects are
    recorded elsewhere (chapter notices, broadcasts, requests). */
export async function pruneOutbox(db: Database) {
  await db.execute(sql`delete from mail_outbox where sent_at < now() - interval '30 days'`);
  await db.execute(sql`delete from throttle_hits where created_at < now() - interval '1 day'`);
}
