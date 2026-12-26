import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { localDate, plans, type LedgerAttachment } from "@doodallery/shared";
import type { z } from "zod";
import type { ledgerAttachmentPatch } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { owned } from "../../tenancy/index.ts";
import { entitlement } from "../../entitlements/index.ts";
import { deletePrivateFile, readPrivateFile, storePrivateImage, type Storage } from "../../media/index.ts";
import { plannerEventFacts } from "../../planner/index.ts";

/* Metric attachments: screenshots of numbers from other platforms (followers,
   reach, sales on another store) with the figures the artist typed from
   them. The image is a private file; deleting the attachment deletes it. */

const columns = sql`a.id,a.platform,a.captured_on::text as "capturedOn",a.caption,a.figures,a.event_id as "eventId",
  f.bytes::int as bytes,a.version,a.created_at as "createdAt"`;
const from = sql`ledger_attachments a join private_files f on (f.site_id,f.id)=(a.site_id,a.file_id)`;

const load = async (tx: Tx, site: string, id: string) => {
  const a = await first<LedgerAttachment>(tx, sql`select ${columns} from ${from} where a.site_id=${site} and a.id=${id}`);
  assert(a, 404, "not_found");
  return a;
};

export function attachmentService(db: Database, env: Config, store: Storage) {
  return {
    async list(user: string, site: string) {
      return db.transaction(async (tx) => {
        const s = await owned(tx, site, user);
        const plan = plans[(await entitlement(tx, env, s.owner_id)).plan];
        const attachments = await rows<LedgerAttachment>(
          tx,
          sql`select ${columns} from ${from} where a.site_id=${site} order by a.captured_on desc, a.created_at desc limit 500`,
        );
        const n = await first<{ n: number }>(tx, sql`select count(*)::int n from ledger_attachments where site_id=${site}`);
        return { attachments, used: n!.n, limit: plan.quotas.ledgerAttachments };
      });
    },

    /** Uploads one screenshot; platform, caption and figures come after. */
    async upload(user: { id: string; restricted: boolean }, site: string, source: unknown) {
      assert(!user.restricted, 403, "account_restricted");
      return storePrivateImage(
        db,
        store,
        {
          site,
          namespace: "ledger",
          source,
          maxBytes: env.MAX_UPLOAD_BYTES,
          name: "metric.webp",
          authorize: async (tx) => {
            const s = await owned(tx, site, user.id);
            const ent = await entitlement(tx, env, s.owner_id);
            const n = await first<{ n: number }>(tx, sql`select count(*)::int n from ledger_attachments where site_id=${site}`);
            assert(n!.n < plans[ent.plan].quotas.ledgerAttachments, 409, "attachment_limit");
            return ent.limits.storage;
          },
        },
        async (tx, file) => {
          const s = await owned(tx, site, user.id);
          const row = await first<{ id: string }>(
            tx,
            sql`insert into ledger_attachments(site_id,file_id,captured_on) values(${site},${file.id},${localDate(new Date(), s.time_zone)})
              returning id`,
          );
          return load(tx, site, row!.id);
        },
      );
    },

    async update(user: string, site: string, id: string, patch: z.infer<typeof ledgerAttachmentPatch>) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const a = await load(tx, site, id);
        assert(a.version === patch.version, 409, "conflict");
        if (patch.eventId) assert(await plannerEventFacts(tx, site, patch.eventId), 400, "invalid_event");
        const n = { ...a, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) };
        await tx.execute(sql`update ledger_attachments set platform=${n.platform},captured_on=${n.capturedOn},caption=${n.caption},
          figures=${JSON.stringify(n.figures)}::jsonb,event_id=${n.eventId},version=version+1 where site_id=${site} and id=${id}`);
        return load(tx, site, id);
      });
    },

    async remove(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const a = await first<{ file_id: string }>(tx, sql`select file_id from ledger_attachments where site_id=${site} and id=${id}`);
        assert(a, 404, "not_found");
        // The attachment row goes with its file (foreign key cascade).
        await deletePrivateFile(tx, site, a.file_id);
        return { ok: true };
      });
    },

    async file(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const a = await first<{ file_id: string }>(tx, sql`select file_id from ledger_attachments where site_id=${site} and id=${id}`);
        assert(a, 404, "not_found");
        return readPrivateFile(tx, store, site, a.file_id, "ledger");
      });
    },
  };
}
