import { sql, first, rows, type Database } from "@doodallery/db";
import {
  canMoveRequest,
  commissionRequestSchema,
  commissionSchema,
  draftSchema,
  intakeMode,
  plans,
  validDeadline,
  type CommissionRequest,
  type PlanId,
  type RequestStatus,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { clientDigest, throttle } from "../../../platform/throttle.ts";
import { keyed } from "../../../platform/crypto.ts";
import { owned } from "../../tenancy/index.ts";
import { planSql } from "../../entitlements/index.ts";
import { deliver, enqueue } from "../../notifications/index.ts";
import { artistMessage, clientMessage } from "../domain/messages.ts";

/* Commission request use cases. Visitors submit through the web server's
   form handler; only the owning artist can read or change a request. */

const columns = sql`id,type_id as "typeId",type_name as "typeName",intake,name,email,description,
  deadline::text as deadline,budget_min::float8 as "budgetMin",budget_max::float8 as "budgetMax",currency,
  refs as "references",status,created_at as "createdAt",updated_at as "updatedAt"`;

export function requestService(db: Database, env: Config) {
  return {
    /** Accepts a request for a published, visible commission type while
        commissions are open (or a waitlist entry while on waitlist). */
    async submit(handle: string, body: unknown, client: string) {
      const honeypot = (body as { website?: unknown } | null)?.website;
      // Bots that fill the hidden field get the same answer as people.
      if (typeof honeypot === "string" && honeypot.length) return { ok: true, intake: "request" as const };
      const r = commissionRequestSchema.parse(body);
      await throttle(db, "request:" + handle, clientDigest(env, client), 5, 60);
      await throttle(db, "request-email:" + handle, keyed(env.INTERNAL_TOKEN, "email", r.email), 3, 24 * 60);
      const result = await db.transaction(async (tx) => {
        // Locking the site row serializes the monthly quota check.
        const s = await first<{
          id: string;
          title: string;
          settings: { commissions?: unknown };
          snapshot: unknown;
          owner: string;
          plan: PlanId;
        }>(
          tx,
          sql`select s.id,s.settings,r.snapshot,u.email as owner,${planSql(sql`s.owner_id`)} as plan
            from sites s join users u on u.id=s.owner_id join revisions r on (r.site_id,r.id)=(s.id,s.published_id)
            where s.handle=${handle} and u.restricted_at is null for update of s`,
        );
        assert(s, 404, "not_found");
        const published = draftSchema.parse(s.snapshot);
        const draft = commissionSchema.parse(s.settings?.commissions ?? {});
        const plan = plans[s.plan];
        const intake = plan.features.commissions ? intakeMode(published.commissions.status, draft.status) : null;
        assert(intake, 409, "commissions_closed");
        const type = published.commissions.types.find((t) => t.id === r.typeId && t.visible);
        assert(type, 400, "invalid_type");
        assert(validDeadline(r.deadline, new Date()), 400, "invalid_deadline");
        const recent = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from commission_requests where site_id=${s.id} and created_at > now() - interval '30 days'`,
        );
        assert(recent!.n < plan.quotas.requestsPerMonth, 409, "request_limit");
        const currency = published.commissions.currency;
        const row = await first<{ id: string }>(
          tx,
          sql`insert into commission_requests(site_id,type_id,type_name,intake,name,email,description,deadline,budget_min,budget_max,currency,refs)
            values(${s.id},${type.id},${type.name},${intake},${r.name},${r.email},${r.description},${r.deadline},
              ${r.budgetMin},${r.budgetMax},${currency},${JSON.stringify(r.references)}::jsonb) returning id`,
        );
        const en = published.language === "en";
        const waitlist = intake === "waitlist";
        const toClient = clientMessage({ r, type: type.name, currency, artist: published.title, platform: env.PLATFORM_NAME, waitlist, en });
        const toArtist = artistMessage({ r, type: type.name, currency, waitlist, studio: env.APP_ORIGIN + "/studio?tab=requests", en });
        const ids = [
          await enqueue(tx, { site: s.id, key: "request:" + row!.id + ":client", kind: "request_received", to: r.email, ...toClient }),
          await enqueue(tx, {
            site: s.id,
            key: "request:" + row!.id + ":artist",
            kind: "request_notice",
            to: s.owner,
            ...toArtist,
            headers: { "Reply-To": r.email },
          }),
        ].filter((id): id is string => Boolean(id));
        return { intake, ids };
      });
      // Delivery failures stay queued and are retried by the scheduler.
      await deliver(db, env, result.ids).catch(() => 0);
      return { ok: true, intake: result.intake };
    },

    async list(user: string, site: string, status?: RequestStatus) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const requests = await rows<CommissionRequest>(
          tx,
          sql`select ${columns} from commission_requests where site_id=${site}
            ${status ? sql`and status=${status}` : sql`and status<>'archived'`}
            order by created_at desc limit 200`,
        );
        const counts = await rows<{ status: RequestStatus; n: number }>(
          tx,
          sql`select status,count(*)::int n from commission_requests where site_id=${site} group by status`,
        );
        return { requests, counts: Object.fromEntries(counts.map((c) => [c.status, c.n])) };
      });
    },

    async setStatus(user: string, site: string, id: string, status: RequestStatus) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const current = await first<{ status: RequestStatus }>(
          tx,
          sql`select status from commission_requests where site_id=${site} and id=${id} for update`,
        );
        assert(current, 404, "not_found");
        assert(canMoveRequest(current.status, status), 409, "invalid_transition");
        return first<CommissionRequest>(
          tx,
          sql`update commission_requests set status=${status},updated_at=now() where site_id=${site} and id=${id} returning ${columns}`,
        );
      });
    },
  };
}
