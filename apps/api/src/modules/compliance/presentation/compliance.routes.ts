import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { sql, first, rows, type Database } from "@doodallery/db";
import { legalDocuments, requiredConsents, type LegalDocument } from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { account } from "../../identity/index.ts";
import { recordConsent } from "../application/consents.ts";
import { assert } from "../../../platform/errors.ts";
import type { Site } from "../../tenancy/index.ts";
import { readDraft } from "../../portfolio/index.ts";

const topics = ["billing", "domain", "account", "bug", "copyright", "other"] as const;

export function complianceRoutes(app: FastifyInstance, db: Database, env: Config) {
  app.get("/me/activity", async (req) => {
    const u = await account(db, req, env);
    return rows(db, sql`select id::text,event,created_at as at from events where user_id=${u.id} order by created_at desc,id desc limit 6`);
  });
  app.get("/me/consents", async (req) => {
    const u = await account(db, req, env);
    const accepted = await rows<{ document: string; version: string; acceptedAt: string }>(
      db,
      sql`select document,version,accepted_at as "acceptedAt" from consents where user_id=${u.id} order by accepted_at desc`,
    );
    const missing = requiredConsents.filter((d) => !accepted.some((a) => a.document === d && a.version === legalDocuments[d]));
    return { current: legalDocuments, accepted, missing };
  });
  app.post("/me/consents", async (req) => {
    const u = await account(db, req, env);
    const { documents } = z.object({ documents: z.array(z.enum(Object.keys(legalDocuments) as [LegalDocument])).min(1) }).parse(req.body);
    for (const d of documents) await recordConsent(db, u.id, d);
    return { ok: true };
  });

  app.post("/support", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req) => {
    const u = await account(db, req, env);
    const b = z.object({ topic: z.enum(topics), message: z.string().trim().min(10).max(5000) }).parse(req.body);
    await db.execute(sql`insert into support_requests(user_id,email,topic,message) values(${u.id},${u.email},${b.topic},${b.message})`);
    return { ok: true };
  });
  // Copyright and takedown notices from people without an account.
  app.post("/support/public", { config: { rateLimit: { max: 3, timeWindow: "1 hour" } } }, async (req) => {
    const b = z
      .object({
        email: z.email().max(254),
        topic: z.enum(["copyright", "other"]),
        message: z.string().trim().min(20).max(5000),
        // Hidden field: real people leave it empty.
        website: z.string().max(0).optional(),
      })
      .parse(req.body);
    await db.execute(sql`insert into support_requests(email,topic,message) values(${b.email.toLowerCase()},${b.topic},${b.message})`);
    return { ok: true };
  });

  // Portable copy of everything the account controls (artwork files are
  // listed with their owner-only media URLs).
  app.get("/me/export", { config: { rateLimit: { max: 5, timeWindow: "1 hour" } } }, async (req, reply) => {
    const u = await account(db, req, env);
    const sites = await db.transaction(async (tx) => {
      const list = await rows<Site>(tx, sql`select * from sites where owner_id=${u.id}`);
      return Promise.all(
        list.map(async (s) => ({
          handle: s.handle,
          draft: await readDraft(tx, s),
          directory: await first(
            tx,
            sql`select directory_opt_in listed,discovery_category category,discovery_tags tags from sites where id=${s.id}`,
          ),
          savedSections: await rows(tx, sql`select name,blocks from saved_sections where site_id=${s.id}`),
          pageHistory: await rows(
            tx,
            sql`select page_id,version,snapshot from page_history where site_id=${s.id} order by page_id,version`,
          ),
          privateFiles: await rows(
            tx,
            sql`select page_id,name,bytes from product_assets where site_id=${s.id}`,
          ),
          // Personal data the artist controls as the data controller.
          commissionRequests: await rows(
            tx,
            sql`select type_name as "type",intake,name,email,description,deadline::text as deadline,budget_min as "budgetMin",
              budget_max as "budgetMax",currency,refs as "references",status,created_at as "createdAt" from commission_requests
              where site_id=${s.id} order by created_at`,
          ),
          audience: await rows(
            tx,
            sql`select list,page_id as "seriesPage",email,status,created_at as "createdAt",confirmed_at as "confirmedAt"
              from audience_members where site_id=${s.id} order by created_at`,
          ),
          newsletters: await rows(
            tx,
            sql`select subject,body,recipients,created_at as "createdAt" from club_broadcasts where site_id=${s.id} order by created_at`,
          ),
          clientAccess: await rows(
            tx,
            sql`select p.kind,p.item_id as item,p.password_hash is not null as "hasPassword",
              (select count(*)::int from share_links l where (l.site_id,l.kind,l.item_id)=(p.site_id,p.kind,p.item_id) and l.revoked_at is null) as "activeLinks"
              from protected_items p where p.site_id=${s.id}`,
          ),
          // Business planner (0015): events, their status history and settings.
          business: {
            timeZone: s.time_zone,
            // Ledger (0019). Screenshot files are downloaded from the address listed with each one.
            ledger: await rows(
              tx,
              sql`select id,kind,occurred_on::text as "occurredOn",amount,currency,quantity,channel,event_id as "eventId",
                description,category,source,source_key as "sourceKey",item_id as "itemId",variant_id as "variantId",created_at as "createdAt"
                from ledger_entries where site_id=${s.id} order by occurred_on,created_at`,
            ),
            // Inventory (0020): items with their variants and current balances, and every movement.
            inventory: await rows(
              tx,
              sql`select i.id,i.name,i.sku,i.page_id as "pageId",i.art_id as "artId",i.low_stock_at as "lowStockAt",
                i.stock_visibility as "stockVisibility",i.notes,i.archived_at as "archivedAt",
                coalesce((select jsonb_agg(jsonb_build_object('id',v.id,'options',v.options,'sku',v.sku,'costCents',v.cost_cents,
                  'priceCents',v.price_cents,'tracked',v.tracked,'archivedAt',v.archived_at,'stock',b.stock,'reserved',b.reserved,'away',b.away)
                  order by v.position) from inventory_variants v join inventory_balances b on (b.site_id,b.variant_id)=(v.site_id,v.id)
                  where v.site_id=i.site_id and v.item_id=i.id),'[]') as variants
                from inventory_items i where i.site_id=${s.id} order by i.created_at`,
            ),
            stockMovements: await rows(
              tx,
              sql`select id,variant_id as "variantId",kind,quantity,d_stock as "dStock",d_reserved as "dReserved",d_away as "dAway",
                event_id as "eventId",ledger_entry_id as "ledgerEntryId",note,actor,created_at as "createdAt"
                from inventory_movements where site_id=${s.id} order by created_at`,
            ),
            metricAttachments: (
              await rows<{ id: string }>(
                tx,
                sql`select id,platform,captured_on::text as "capturedOn",caption,figures,event_id as "eventId",created_at as "createdAt"
                  from ledger_attachments where site_id=${s.id} order by captured_on`,
              )
            ).map((a) => ({ ...a, file: env.APP_ORIGIN + "/api/sites/" + s.id + "/ledger/attachments/" + a.id + "/file" })),
            importMappings: await rows(
              tx,
              sql`select name,target,mapping,created_at as "createdAt" from ledger_mappings where site_id=${s.id} order by target,name`,
            ),
            imports: await rows(
              tx,
              sql`select target,source,file_name as "fileName",status,rows_total as "rowsTotal",rows_imported as "rowsImported",
                created_at as "createdAt",confirmed_at as "confirmedAt" from ledger_imports where site_id=${s.id} order by created_at`,
            ),
            visibility: await rows(tx, sql`select module,public from business_visibility where site_id=${s.id}`),
            // Store (0022, 0023): settings, coupons and orders as the seller, with the
            // buyers' details (the artist is their controller) and each order's history.
            store: {
              settings: await first(
                tx,
                sql`select mode,currency,pending_hours as "pendingHours",instructions,pix_key as "pixKey",whatsapp,refund_policy as "refundPolicy",shipping,
                  contact_email as "contactEmail",seller_info as "sellerInfo",terms_version_accepted as "termsVersion",terms_accepted_at as "termsAcceptedAt"
                  from store_settings where site_id=${s.id}`,
              ),
              coupons: await rows(
                tx,
                sql`select code,percent_bps as "percentBps",amount_cents as "amountCents",max_uses as "maxUses",uses,expires_on::text as "expiresOn",
                  archived_at as "archivedAt" from coupons where site_id=${s.id} order by created_at`,
              ),
              orders: await rows(
                tx,
                sql`select o.number,o.payment_state as "paymentState",o.fulfillment_state as "fulfillmentState",o.buyer_name as "buyerName",
                  o.buyer_email as "buyerEmail",o.buyer_phone as "buyerPhone",o.ship_to as "shipTo",o.shipping_method as "shippingMethod",
                  o.shipping_cents as "shippingCents",o.subtotal_cents as "subtotalCents",o.discount_cents as "discountCents",o.total_cents as "totalCents",
                  o.refunded_cents as "refundedCents",o.currency,o.coupon_code as coupon,o.method,o.paid_on::text as "paidOn",o.tracking_code as "trackingCode",
                  o.oversold,o.terms_version as "buyerTermsVersion",o.created_at as "createdAt",
                  coalesce((select jsonb_agg(jsonb_build_object('title',i.title,'unitCents',i.unit_cents,'quantity',i.quantity,'digital',i.digital,
                    'refundedCents',i.refunded_cents) order by i.title) from order_items i where (i.site_id,i.order_id)=(o.site_id,o.id)),'[]') as items,
                  coalesce((select jsonb_agg(jsonb_build_object('field',l.field,'from',l.from_value,'to',l.to_value,'actor',l.actor,'reason',l.reason,'at',l.at)
                    order by l.at) from order_log l where (l.site_id,l.order_id)=(o.site_id,o.id)),'[]') as history
                  from orders o where o.site_id=${s.id} order by o.number`,
              ),
            },
            reminderRules: await rows(
              tx,
              sql`select kind,offset_days as "offsetDays",channel,enabled from reminder_rules where site_id=${s.id} order by kind,offset_days`,
            ),
            // Feed addresses are secrets and are not stored; only their settings are.
            calendarFeeds: await rows(
              tx,
              sql`select name,scope,filter,created_at as "createdAt",revoked_at as "revokedAt",last_used_at as "lastUsedAt"
                from calendar_feeds where site_id=${s.id} order by created_at`,
            ),
            notices: await rows(
              tx,
              sql`select kind,title_key as "titleKey",params,created_at as "createdAt",read_at as "readAt"
                from app_notices where site_id=${s.id} order by created_at`,
            ),
            events: await rows(
              tx,
              sql`select e.id,e.name,e.organizer,e.city,e.address,e.starts_on::text as "startsOn",e.ends_on::text as "endsOn",
                to_char(e.start_time,'HH24:MI') as "startTime",to_char(e.end_time,'HH24:MI') as "endTime",
                e.booth_size as "boothSize",e.application_url as "applicationUrl",e.contact,
                e.application_opens::text as "applicationOpens",e.application_closes::text as "applicationCloses",
                e.rules_url as "rulesUrl",e.rules_notes as "rulesNotes",e.currency,e.application_fee as "applicationFee",
                e.booth_price as "boothPrice",e.payment_status as "paymentStatus",e.paid_amount as "paidAmount",
                e.paid_on::text as "paidOn",e.payment_due::text as "paymentDue",e.status,e.result_notes as "resultNotes",
                e.notes,e.tags,e.visibility,e.created_at as "createdAt",
                coalesce((select array_agg(p.art_id order by p.position) from planner_event_photos p
                  where (p.site_id,p.event_id)=(e.site_id,e.id)),'{}') as photos,
                coalesce((select jsonb_agg(jsonb_build_object('from',l.from_status,'to',l.to_status,'actor',l.actor,'at',l.at) order by l.at)
                  from planner_status_log l where (l.site_id,l.event_id)=(e.site_id,e.id)),'[]') as history
                from planner_events e where e.site_id=${s.id} order by e.starts_on nulls last,e.created_at`,
            ),
          },
          media: (await rows<{ id: string }>(tx, sql`select id from assets where site_id=${s.id}`)).map(
            (a) => env.APP_ORIGIN + "/api/media/" + s.id + "/" + a.id + "/master",
          ),
        })),
      );
    });
    const body = {
      exportedAt: new Date().toISOString(),
      account: await first(db, sql`select email,display_name as "displayName",verified,created_at as "createdAt" from users where id=${u.id}`),
      sites,
      subscriptions: await rows(
        db,
        sql`select plan,cycle,method,amount,currency,status,period_end as "periodEnd",created_at as "createdAt" from subscriptions where user_id=${u.id}`,
      ),
      consents: await rows(db, sql`select document,version,accepted_at as "acceptedAt" from consents where user_id=${u.id}`),
    };
    assert(body.account, 404, "not_found");
    return reply
      .header("Content-Disposition", 'attachment; filename="portfolio-export.json"')
      .type("application/json")
      .send(JSON.stringify(body, null, 2));
  });
}
