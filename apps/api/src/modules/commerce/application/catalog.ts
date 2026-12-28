import { first, sql, type Database, type Tx } from "@doodallery/db";
import {
  defaultStoreSettings,
  plans,
  storeSettingsFields,
  type Draft,
  type PlanId,
  type PublicStore,
  type StoreProduct,
  type StoreSettings,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { planSql } from "../../entitlements/index.ts";
import { storeVariants } from "../../inventory/index.ts";

type Page = Draft["pages"][number];

/* The live store: products come from the active publication (so an
   unpublished draft never sells), prices and stock from inventory. A
   product page linked to a stock item sells its variants at their price
   (the draft price is the fallback); without a linked item it sells one
   untracked line at the draft price. Prices are read here in integer
   centavos (C3); the draft keeps its decimal price for display. */

export type StoreSite = { id: string; handle: string; title: string; owner: string; email: string; plan: PlanId; language: string; timeZone: string; pages: Page[] };

/** The published site of `handle` with an unrestricted owner, or 404. */
export async function storeSite(db: Database | Tx, handle: string): Promise<StoreSite> {
  const s = await first<StoreSite>(
    db,
    sql`select s.id,s.handle,s.owner_id as owner,s.time_zone as "timeZone",u.email,${planSql(sql`s.owner_id`)} as plan,
        coalesce(r.snapshot->>'title',s.title) as title,coalesce(r.snapshot->>'language','pt') as language,coalesce(r.snapshot->'pages','[]'::jsonb) as pages
      from sites s join users u on u.id=s.owner_id join revisions r on (r.site_id,r.id)=(s.id,s.published_id)
      where s.handle=${handle} and u.restricted_at is null`,
  );
  assert(s, 404, "not_found");
  return s;
}

const columns = sql`mode,currency,pending_hours as "pendingHours",instructions,pix_key as "pixKey",whatsapp,
  refund_policy as "refundPolicy",shipping,contact_email as "contactEmail",seller_info as "sellerInfo",version,
  terms_version_accepted as "termsVersion",terms_accepted_at as "termsAcceptedAt"`;

export async function readSettings(db: Database | Tx, site: string, lock = false): Promise<StoreSettings> {
  const r = await first<StoreSettings>(
    db,
    lock ? sql`select ${columns} from store_settings where site_id=${site} for update` : sql`select ${columns} from store_settings where site_id=${site}`,
  );
  if (!r) return defaultStoreSettings;
  // Older or partial shipping objects get their defaults.
  return {
    ...r,
    shipping: storeSettingsFields.shape.shipping.parse(r.shipping),
    termsAcceptedAt: r.termsAcceptedAt ? new Date(r.termsAcceptedAt).toISOString() : null,
  };
}

/** Orders need the flag, manual mode and seller terms accepted (any version:
    a newer one is asked for on the next save, without closing the store). */
export const takesOrders = (env: Config, s: StoreSettings) => env.STORE_ORDERS === "on" && s.mode === "manual" && s.termsVersion !== null;
export const draftCents = (price: number) => Math.round(price * 100);

/** Products of the publication with their live variants. */
export async function storeProducts(db: Database | Tx, env: Config, site: StoreSite, settings: StoreSettings): Promise<StoreProduct[]> {
  const pages = site.pages.filter((p) => p.creative?.kind === "product" && p.creative.sale?.available);
  const variants = await storeVariants(db, site.id, pages.map((p) => p.id));
  const orders = takesOrders(env, settings);
  return pages.map((p) => {
    const c = p.creative!;
    const sale = c.sale!;
    const own = variants.filter((v) => v.pageId === p.id && !v.archived);
    const fallback = draftCents(sale.price);
    return {
      pageId: p.id,
      title: p.title,
      slug: p.slug,
      cover: c.cover,
      tags: c.tags,
      digital: (sale.format ?? "digital") === "digital",
      currency: sale.currency,
      orderable: orders && Boolean(sale.orders) && sale.currency === settings.currency,
      variants: own.length
        ? own.map((v) => ({ id: v.id, label: v.label, priceCents: v.priceCents ?? fallback, available: v.tracked ? Math.max(0, v.available) : null }))
        : [{ id: null, label: "", priceCents: fallback, available: null }],
    };
  });
}

/** Tracked variants of the publication's products (to tell what the cart must hold). */
export async function trackedVariants(db: Database | Tx, site: StoreSite) {
  const pages = site.pages.filter((p) => p.creative?.kind === "product").map((p) => p.id);
  return new Set((await storeVariants(db, site.id, pages)).filter((v) => v.tracked && !v.archived).map((v) => v.id));
}

export async function publicStore(db: Database, env: Config, handle: string): Promise<PublicStore> {
  const site = await storeSite(db, handle);
  const settings = await readSettings(db, site.id);
  return {
    mode: settings.mode,
    orders: takesOrders(env, settings),
    currency: settings.currency,
    shipping: settings.shipping,
    refundPolicy: settings.refundPolicy,
    contactEmail: settings.contactEmail,
    sellerInfo: settings.sellerInfo,
    products: await storeProducts(db, env, site, settings),
    unbranded: plans[site.plan].features.storeUnbranded,
  };
}
