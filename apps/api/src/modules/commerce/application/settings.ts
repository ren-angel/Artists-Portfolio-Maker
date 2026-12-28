import { first, rows, sql, type Database } from "@doodallery/db";
import { couponInput, plans, STORE_SELLER_TERMS, storeSettingsPut, type StoreSettings } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { owned } from "../../tenancy/index.ts";
import { entitlement } from "../../entitlements/index.ts";
import { recordConsent } from "../../compliance/index.ts";
import { readSettings } from "./catalog.ts";

/* Store settings and coupons, for the owning artist. */

export function settingsService(db: Database, env: Config) {
  return {
    async get(user: string, site: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        return { settings: await readSettings(tx, site), ordersEnabled: env.STORE_ORDERS === "on" };
      });
    },

    async put(user: string, site: string, body: unknown): Promise<StoreSettings> {
      const s = storeSettingsPut.parse(body);
      assert(s.mode !== "manual" || env.STORE_ORDERS === "on", 403, "store_orders_disabled");
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const current = await readSettings(tx, site, true);
        assert(current.version === s.version, 409, "conflict");
        // Manual orders: a contact for buyers and the current seller terms,
        // accepted now or before. Showcase saves never ask for either.
        const manual = s.mode === "manual";
        assert(!manual || s.contactEmail, 400, "store_contact_required");
        assert(!manual || s.acceptTerms || current.termsVersion === STORE_SELLER_TERMS, 403, "store_terms_required");
        const accept = s.acceptTerms && current.termsVersion !== STORE_SELLER_TERMS;
        if (accept) await recordConsent(tx, user, "store-seller");
        await tx.execute(
          sql`insert into store_settings(site_id,mode,currency,pending_hours,instructions,pix_key,whatsapp,refund_policy,shipping,
              contact_email,seller_info,terms_version_accepted,terms_accepted_at,version,updated_at)
            values(${site},${s.mode},${s.currency},${s.pendingHours},${s.instructions},${s.pixKey},${s.whatsapp},${s.refundPolicy},
              ${JSON.stringify(s.shipping)}::jsonb,${s.contactEmail},${s.sellerInfo},
              ${accept ? STORE_SELLER_TERMS : null},${accept ? sql`now()` : null},1,now())
            on conflict (site_id) do update set mode=excluded.mode,currency=excluded.currency,pending_hours=excluded.pending_hours,
              instructions=excluded.instructions,pix_key=excluded.pix_key,whatsapp=excluded.whatsapp,refund_policy=excluded.refund_policy,
              shipping=excluded.shipping,contact_email=excluded.contact_email,seller_info=excluded.seller_info,
              ${accept ? sql`terms_version_accepted=excluded.terms_version_accepted,terms_accepted_at=excluded.terms_accepted_at,` : sql``}
              version=store_settings.version+1,updated_at=now()`,
        );
        return readSettings(tx, site);
      });
    },

    async coupons(user: string, site: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const { plan } = await entitlement(tx, env, user);
        const list = await rows(
          tx,
          sql`select id,code,percent_bps as "percentBps",amount_cents as "amountCents",max_uses as "maxUses",uses,
              expires_on::text as "expiresOn",created_at as "createdAt"
            from coupons where site_id=${site} and archived_at is null order by created_at desc`,
        );
        return { coupons: list, limit: plans[plan].quotas.coupons };
      });
    },

    async createCoupon(user: string, site: string, body: unknown) {
      const c = couponInput.parse(body);
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const { plan } = await entitlement(tx, env, user);
        const used = await first<{ n: number }>(tx, sql`select count(*)::int n from coupons where site_id=${site} and archived_at is null`);
        assert(used!.n < plans[plan].quotas.coupons, 403, "plan_limit");
        const taken = await first(tx, sql`select from coupons where site_id=${site} and lower(code)=lower(${c.code}) and archived_at is null`);
        assert(!taken, 409, "coupon_exists");
        return first(
          tx,
          sql`insert into coupons(site_id,code,percent_bps,amount_cents,max_uses,expires_on)
            values(${site},${c.code.toUpperCase()},${c.percentBps},${c.amountCents},${c.maxUses},${c.expiresOn})
            returning id,code,percent_bps as "percentBps",amount_cents as "amountCents",max_uses as "maxUses",uses,expires_on::text as "expiresOn"`,
        );
      });
    },

    /** Archived, never deleted: orders keep the code they used. */
    async archiveCoupon(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const r = await first(tx, sql`update coupons set archived_at=now() where site_id=${site} and id=${id} and archived_at is null returning id`);
        assert(r, 404, "not_found");
        return { ok: true };
      });
    },
  };
}
