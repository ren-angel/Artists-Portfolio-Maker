import { first, rows, sql, type Database, type Tx } from "@doodallery/db";
import {
  confirmPaymentInput,
  fulfillmentInput,
  localDate,
  orderRequest,
  orderStatus,
  paymentStates,
  plans,
  quoteRequest,
  refundInput,
  STORE_BUYER_TERMS,
  STORE_PENDING_PER_EMAIL,
  toCsv,
  type FulfillmentState,
  type PaymentMethod,
  type PaymentState,
  type PublicOrder,
  type Quote,
  type QuoteLine,
  type QuoteRequest,
  type ShippingChoice,
  type ShipTo,
  type StoreRefund,
  type StoreSale,
  type StoreSettings,
} from "@doodallery/shared";
import type { Config } from "../../../platform/config.ts";
import { assert } from "../../../platform/errors.ts";
import { digest, keyed, token } from "../../../platform/crypto.ts";
import { clientDigest, portfolioOrigin, throttle } from "../../../platform/throttle.ts";
import { owned } from "../../tenancy/index.ts";
import { planSql } from "../../entitlements/index.ts";
import { deliver, enqueue, notify } from "../../notifications/index.ts";
import { holdForOrder, releaseHeld, restockFromOrder, sellAgain, sellHeld } from "../../inventory/index.ts";
import { issueOrderGrant, pagesWithFiles, revokeOrderGrants } from "../../products/index.ts";
import { allocateRefund, discountFor, netLines, shippingFor } from "../domain/money.ts";
import { assertCanConfirm, assertCanRefund, assertFulfillment, deliveredOnPayment, isPaid } from "../domain/order.ts";
import { artistPlaced, buyerEnded, buyerPaid, buyerPlaced, buyerRefunded, buyerShipped, langOf } from "../domain/messages.ts";
import { readSettings, storeProducts, storeSite, takesOrders, type StoreSite } from "./catalog.ts";

/* Manual store orders (§5, §6.1). The buyer orders on the artist's site and
   pays the artist directly; the artist confirms in the studio. Placing an
   order holds the stock, confirming sells it (and books the sale in the
   ledger through the SaleRecorder port), expiring or canceling releases it.
   Every change is written to order_log. Buyers reach their order with a
   link whose key is derived from the order id with the server secret; only
   its digest is stored. */

/** The port the ledger fills in at the composition root (§1). */
export type SaleRecorder = {
  recordPaid(tx: Tx, site: string, sale: StoreSale): Promise<void>;
  recordRefund(tx: Tx, site: string, refund: StoreRefund): Promise<void>;
};

type OrderRow = {
  site_id: string;
  id: string;
  number: number;
  payment_state: PaymentState;
  fulfillment_state: FulfillmentState;
  stock_state: "none" | "held" | "consumed" | "released";
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string;
  ship_to: ShipTo | null;
  shipping_method: ShippingChoice["method"];
  shipping_cents: number;
  subtotal_cents: number;
  discount_cents: number;
  total_cents: number;
  refunded_cents: number;
  currency: string;
  coupon_code: string;
  method: PaymentMethod | null;
  pickup_note: string;
  refund_policy: string;
  oversold: boolean;
  expires_at: string | Date | null;
  paid_at: string | Date | null;
  paid_on: string | null;
  tracking_code: string;
  tracking_url: string;
  shipped_at: string | Date | null;
  delivered_at: string | Date | null;
  /** Buyer terms version accepted with the order (null before phase 8). */
  terms_version: string | null;
  version: number;
  created_at: string | Date;
};
type ItemRow = {
  id: string;
  page_id: string;
  variant_id: string | null;
  title: string;
  unit_cents: number;
  quantity: number;
  digital: boolean;
  tracked: boolean;
  refunded_cents: number;
  restocked: number;
};
type SiteFacts = {
  id: string;
  handle: string;
  title: string;
  language: string;
  email: string;
  /** The store's contact for buyers (store_settings), or "". */
  contact: string;
  time_zone: string;
  plan: StoreSite["plan"];
};

const orderColumns = sql`site_id,id,number,payment_state,fulfillment_state,stock_state,buyer_name,buyer_email,buyer_phone,ship_to,
  shipping_method,shipping_cents,subtotal_cents,discount_cents,total_cents,refunded_cents,currency,coupon_code,method,pickup_note,
  refund_policy,oversold,expires_at,paid_at,paid_on::text as paid_on,tracking_code,tracking_url,shipped_at,delivered_at,terms_version,
  version,created_at`;

/** The buyer's key for an order (never stored; its digest is). */
export const orderKey = (env: Config, id: string) => keyed(env.INTERNAL_TOKEN, "order", id);

/** Replies to a store email go to the other side of the sale, never to the platform. */
const replyTo = (email: string) => (email ? { "Reply-To": email } : undefined);

async function siteFacts(tx: Tx | Database, site: string) {
  return (await first<SiteFacts>(
    tx,
    sql`select s.id,s.handle,coalesce(r.snapshot->>'title',s.title) as title,coalesce(r.snapshot->>'language','pt') as language,
        u.email,coalesce(st.contact_email,'') as contact,s.time_zone,${planSql(sql`s.owner_id`)} as plan
      from sites s join users u on u.id=s.owner_id left join revisions r on (r.site_id,r.id)=(s.id,s.published_id)
        left join store_settings st on st.site_id=s.id
      where s.id=${site}`,
  ))!;
}

async function loadOrder(tx: Tx | Database, site: string, id: string, lock = false) {
  const o = await first<OrderRow>(
    tx,
    lock
      ? sql`select ${orderColumns} from orders where site_id=${site} and id=${id} for update`
      : sql`select ${orderColumns} from orders where site_id=${site} and id=${id}`,
  );
  assert(o, 404, "not_found");
  const items = await rows<ItemRow>(
    tx,
    sql`select id,page_id,variant_id,title,unit_cents,quantity,digital,tracked,refunded_cents,restocked
      from order_items where site_id=${site} and order_id=${id} order by title,id`,
  );
  return { o, items };
}

async function log(tx: Tx, site: string, order: string, field: string, from: string, to: string, actor: "buyer" | "artist" | "system", reason = "") {
  await tx.execute(
    sql`insert into order_log(site_id,order_id,field,from_value,to_value,actor,reason)
      values(${site},${order},${field},${from},${to},${actor},${reason.slice(0, 300)})`,
  );
}

/** Prices a cart against the live store. Never throws for cart problems:
    they come back as issues for the buyer to fix. */
async function priced(tx: Tx | Database, env: Config, site: StoreSite, settings: StoreSettings, q: QuoteRequest) {
  const products = await storeProducts(tx, env, site, settings);
  const issues: Quote["issues"] = [];
  const lines: (QuoteLine & { tracked: boolean })[] = [];
  for (const l of q.lines) {
    const p = products.find((x) => x.pageId === l.pageId);
    const v = p?.orderable ? p.variants.find((x) => x.id === l.variantId) : undefined;
    if (!p || !v) {
      issues.push({ pageId: l.pageId, variantId: l.variantId, code: "unavailable" });
      continue;
    }
    if (v.available !== null && v.available < l.quantity)
      issues.push({ pageId: l.pageId, variantId: l.variantId, code: v.available === 0 ? "sold_out" : "not_enough_stock" });
    lines.push({
      pageId: p.pageId,
      variantId: v.id,
      title: (v.label ? p.title + " · " + v.label : p.title).slice(0, 200),
      unitCents: v.priceCents,
      quantity: l.quantity,
      digital: p.digital,
      tracked: v.available !== null,
    });
  }
  const subtotal = lines.reduce((a, l) => a + l.unitCents * l.quantity, 0);
  let coupon: { id: string; code: string; percentBps: number | null; amountCents: number | null } | null = null;
  if (q.coupon) {
    coupon =
      (await first(
        tx,
        sql`select id,code,percent_bps as "percentBps",amount_cents as "amountCents" from coupons
          where site_id=${site.id} and lower(code)=lower(${q.coupon}) and archived_at is null
            and (expires_on is null or expires_on >= ${localDate(new Date(), site.timeZone)}::date)
            and (max_uses is null or uses < max_uses)`,
      )) ?? null;
    if (!coupon) issues.push({ code: "invalid_coupon" });
  }
  const discount = discountFor(subtotal, coupon);
  const ship = shippingFor(settings.shipping, q.shipping, lines.some((l) => !l.digital));
  if ("issue" in ship) issues.push({ code: ship.issue });
  const shippingCents = "cents" in ship ? ship.cents : 0;
  const quote: Quote = {
    lines: lines.map((l) => ({ pageId: l.pageId, variantId: l.variantId, title: l.title, unitCents: l.unitCents, quantity: l.quantity, digital: l.digital })),
    subtotalCents: subtotal,
    discountCents: discount,
    shippingCents,
    totalCents: subtotal - discount + shippingCents,
    currency: settings.currency,
    coupon: coupon?.code ?? "",
    issues,
  };
  return { quote, lines, coupon };
}

function publicView(env: Config, s: SiteFacts, settings: StoreSettings, o: OrderRow, items: ItemRow[], files: Set<string>): PublicOrder {
  const paid = isPaid(o.payment_state);
  return {
    id: o.id,
    number: o.number,
    status: orderStatus(o.payment_state, o.fulfillment_state),
    createdAt: new Date(o.created_at).toISOString(),
    expiresAt: o.payment_state === "awaiting" && o.expires_at ? new Date(o.expires_at).toISOString() : null,
    lines: items.map((i) => ({
      id: i.id,
      title: i.title,
      unitCents: i.unit_cents,
      quantity: i.quantity,
      digital: i.digital,
      download: paid && i.digital && files.has(i.page_id),
    })),
    subtotalCents: o.subtotal_cents,
    discountCents: o.discount_cents,
    shippingCents: o.shipping_cents,
    totalCents: o.total_cents,
    refundedCents: o.refunded_cents,
    currency: o.currency,
    shippingMethod: o.shipping_method,
    pickupNote: o.pickup_note,
    trackingCode: o.tracking_code,
    trackingUrl: o.tracking_url,
    // Payment details only matter while the order waits for payment.
    payment:
      o.payment_state === "awaiting"
        ? { instructions: settings.instructions, pixKey: settings.pixKey, whatsapp: settings.whatsapp }
        : { instructions: "", pixKey: "", whatsapp: "" },
    refundPolicy: o.refund_policy,
    artist: s.title,
    // Live, not copied on the order: the buyer needs the current contact.
    contactEmail: settings.contactEmail,
    sellerInfo: settings.sellerInfo,
    unbranded: plans[s.plan].features.storeUnbranded,
  };
}

function studioView(o: OrderRow, items: ItemRow[], logRows: unknown[] = []) {
  return {
    id: o.id,
    number: o.number,
    status: orderStatus(o.payment_state, o.fulfillment_state),
    paymentState: o.payment_state,
    fulfillmentState: o.fulfillment_state,
    stockState: o.stock_state,
    buyer: { name: o.buyer_name, email: o.buyer_email, phone: o.buyer_phone },
    shipTo: o.ship_to,
    shippingMethod: o.shipping_method,
    shippingCents: o.shipping_cents,
    subtotalCents: o.subtotal_cents,
    discountCents: o.discount_cents,
    totalCents: o.total_cents,
    refundedCents: o.refunded_cents,
    currency: o.currency,
    coupon: o.coupon_code,
    method: o.method,
    pickupNote: o.pickup_note,
    oversold: o.oversold,
    expiresAt: o.expires_at,
    paidAt: o.paid_at,
    paidOn: o.paid_on,
    trackingCode: o.tracking_code,
    trackingUrl: o.tracking_url,
    shippedAt: o.shipped_at,
    deliveredAt: o.delivered_at,
    createdAt: o.created_at,
    termsVersion: o.terms_version,
    version: o.version,
    items: items.map((i) => ({
      id: i.id,
      pageId: i.page_id,
      variantId: i.variant_id,
      title: i.title,
      unitCents: i.unit_cents,
      quantity: i.quantity,
      digital: i.digital,
      tracked: i.tracked,
      refundedCents: i.refunded_cents,
      restocked: i.restocked,
    })),
    log: logRows,
  };
}

export function orderService(db: Database, env: Config, sales: SaleRecorder) {
  const link = (s: { handle: string }, id: string) => portfolioOrigin(env, s.handle) + "/go/orders/" + id + "/" + orderKey(env, id);
  const studioLink = (id: string) => "/studio?tab=orders&order=" + id;
  const send = (ids: (string | null)[]) => {
    const list = ids.filter((x): x is string => Boolean(x));
    if (list.length) void deliver(db, env, list).catch(() => undefined);
  };

  async function mailBuyer(tx: Tx, s: SiteFacts, o: OrderRow, key: string, m: { subject: string; text: string }) {
    if (!o.buyer_email) return null;
    return enqueue(tx, {
      site: s.id,
      key: "order:" + o.id + ":" + key,
      kind: "store_order",
      to: o.buyer_email,
      subject: m.subject,
      text: m.text,
      link: link(s, o.id),
      headers: replyTo(s.contact),
    });
  }

  /** Lets go of an unpaid order's stock and closes it. */
  async function close(tx: Tx, o: OrderRow, to: "expired" | "canceled", actor: "buyer" | "artist" | "system", reason = "") {
    if (o.stock_state === "held") await releaseHeld(tx, o.site_id, o.id, to);
    await tx.execute(
      sql`update orders set payment_state=${to},fulfillment_state=${to === "canceled" ? "canceled" : o.fulfillment_state},
          stock_state=case when stock_state='held' then 'released' else stock_state end,expires_at=null,version=version+1,updated_at=now()
        where site_id=${o.site_id} and id=${o.id}`,
    );
    await log(tx, o.site_id, o.id, "payment", o.payment_state, to, actor, reason);
  }

  return {
    async quote(handle: string, body: unknown) {
      const q = quoteRequest.parse(body);
      const site = await storeSite(db, handle);
      const settings = await readSettings(db, site.id);
      assert(takesOrders(env, settings), 404, "store_closed");
      return (await priced(db, env, site, settings, q)).quote;
    },

    async place(handle: string, body: unknown, client: string) {
      const honeypot = (body as { website?: unknown } | null)?.website;
      // Bots that fill the hidden field get an error that looks like a closed store.
      assert(!(typeof honeypot === "string" && honeypot.length), 404, "store_closed");
      const r = orderRequest.parse(body);
      await throttle(db, "order:" + handle, clientDigest(env, client), 10, 60);
      await throttle(db, "order-email:" + handle, keyed(env.INTERNAL_TOKEN, "email", r.buyer.email), 6, 24 * 60);
      const out = await db.transaction(async (tx) => {
        const site = await storeSite(tx, handle);
        // Locks the settings row: order numbers come out one at a time.
        const settings = await readSettings(tx, site.id, true);
        assert(takesOrders(env, settings), 404, "store_closed");
        const { quote, lines, coupon } = await priced(tx, env, site, settings, r);
        assert(!quote.issues.length, 409, quote.issues[0]?.code ?? "unavailable");
        const physical = lines.some((l) => !l.digital);
        const method: ShippingChoice["method"] = physical ? r.shipping.method : "none";
        const shipTo = method === "ship" ? r.shipTo : null;
        if (method === "ship") assert(shipTo && r.shipping.method === "ship" && shipTo.state === r.shipping.state, 400, "invalid_address");
        const pending = await first<{ n: number }>(
          tx,
          sql`select count(*)::int n from orders where site_id=${site.id} and lower(buyer_email)=${r.buyer.email} and payment_state='awaiting'`,
        );
        assert(pending!.n < STORE_PENDING_PER_EMAIL, 429, "too_many_pending");
        const n = await first<{ number: number }>(
          tx,
          sql`update store_settings set last_number=last_number+1 where site_id=${site.id} returning last_number as number`,
        );
        const id = crypto.randomUUID();
        const tracked = lines.filter((l) => l.tracked && l.variantId);
        await tx.execute(
          sql`insert into orders(site_id,id,number,stock_state,buyer_name,buyer_email,buyer_phone,ship_to,shipping_method,shipping_cents,
              subtotal_cents,discount_cents,total_cents,currency,coupon_code,pickup_note,refund_policy,access_digest,expires_at,terms_version)
            values(${site.id},${id},${n!.number},${tracked.length ? "held" : "none"},${r.buyer.name},${r.buyer.email},${r.buyer.phone},
              ${shipTo ? JSON.stringify(shipTo) : null}::jsonb,${method},${quote.shippingCents},${quote.subtotalCents},${quote.discountCents},
              ${quote.totalCents},${quote.currency},${quote.coupon},${method === "pickup" ? settings.shipping.pickupNote : ""},
              ${settings.refundPolicy},${digest(orderKey(env, id))},now()+make_interval(hours=>${settings.pendingHours}),${STORE_BUYER_TERMS})`,
        );
        for (const l of lines)
          await tx.execute(
            sql`insert into order_items(site_id,order_id,page_id,variant_id,title,unit_cents,quantity,digital,tracked)
              values(${site.id},${id},${l.pageId},${l.variantId},${l.title},${l.unitCents},${l.quantity},${l.digital},${l.tracked})`,
          );
        // Fails with 409 out_of_stock when another order took the last units.
        await holdForOrder(tx, site.id, id, tracked.map((l) => ({ variantId: l.variantId!, quantity: l.quantity })));
        if (coupon) {
          const used = await first(
            tx,
            sql`update coupons set uses=uses+1 where site_id=${site.id} and id=${coupon.id} and (max_uses is null or uses<max_uses) returning id`,
          );
          assert(used, 409, "invalid_coupon");
        }
        await log(tx, site.id, id, "order", "", "awaiting", "buyer");
        await notify(tx, {
          site: site.id,
          key: "order:" + id + ":placed",
          kind: "order",
          titleKey: "new_order",
          params: { number: n!.number, name: r.buyer.name.slice(0, 60) },
          link: studioLink(id),
        });
        const l = langOf(site.language);
        const facts = { number: n!.number, artist: site.title, totalCents: quote.totalCents, currency: quote.currency, hours: settings.pendingHours };
        const b = buyerPlaced(l, {
          ...facts,
          instructions: settings.instructions,
          pixKey: settings.pixKey,
          contact: settings.contactEmail,
          terms: env.APP_ORIGIN + "/legal/store-buyer",
        });
        const a = artistPlaced(l, { ...facts, buyer: r.buyer.name });
        const mail = [
          await enqueue(tx, {
            site: site.id,
            key: "order:" + id + ":placed:buyer",
            kind: "store_order",
            to: r.buyer.email,
            subject: b.subject,
            text: b.text,
            link: link(site, id),
            headers: replyTo(settings.contactEmail),
          }),
          await enqueue(tx, {
            site: site.id,
            key: "order:" + id + ":placed:artist",
            kind: "store_order",
            to: site.email,
            subject: a.subject,
            text: a.text,
            link: env.APP_ORIGIN + studioLink(id),
            headers: replyTo(r.buyer.email),
          }),
        ];
        return { id, number: n!.number, key: orderKey(env, id), mail };
      });
      send(out.mail);
      return { id: out.id, number: out.number, key: out.key };
    },

    /** The buyer's order page. A wrong key looks like a missing order. */
    async publicOrder(handle: string, id: string, key: string) {
      return db.transaction(async (tx) => {
        const o = await first<{ site_id: string }>(
          tx,
          sql`select o.site_id from orders o join sites s on s.id=o.site_id where s.handle=${handle} and o.id=${id} and o.access_digest=${digest(key)}`,
        );
        assert(o, 404, "not_found");
        const s = await siteFacts(tx, o.site_id);
        const { o: order, items } = await loadOrder(tx, o.site_id, id);
        const files = await pagesWithFiles(tx, o.site_id, items.filter((i) => i.digital).map((i) => i.page_id));
        return publicView(env, s, await readSettings(tx, o.site_id), order, items, files);
      });
    },

    async buyerCancel(handle: string, id: string, key: string) {
      const mail = await db.transaction(async (tx) => {
        const found = await first<{ site_id: string }>(
          tx,
          sql`select o.site_id from orders o join sites s on s.id=o.site_id where s.handle=${handle} and o.id=${id} and o.access_digest=${digest(key)}`,
        );
        assert(found, 404, "not_found");
        const { o } = await loadOrder(tx, found.site_id, id, true);
        assert(o.payment_state === "awaiting", 409, "invalid_transition");
        await close(tx, o, "canceled", "buyer");
        await notify(tx, { site: o.site_id, key: "order:" + id + ":buyer-canceled", kind: "order", titleKey: "order_canceled", params: { number: o.number }, link: studioLink(id) });
        return null;
      });
      send([mail]);
      return { ok: true };
    },

    /** A five-minute link to one paid digital item. */
    async download(handle: string, id: string, key: string, item: string) {
      return db.transaction(async (tx) => {
        const found = await first<{ site_id: string }>(
          tx,
          sql`select o.site_id from orders o join sites s on s.id=o.site_id join users u on u.id=s.owner_id
            where s.handle=${handle} and o.id=${id} and o.access_digest=${digest(key)} and u.restricted_at is null`,
        );
        assert(found, 404, "not_found");
        const { o, items } = await loadOrder(tx, found.site_id, id);
        const i = items.find((x) => x.id === item);
        assert(isPaid(o.payment_state) && i?.digital, 404, "not_found");
        const value = token();
        await issueOrderGrant(tx, o.site_id, i.id, i.page_id, value);
        return { url: env.APP_ORIGIN + "/api/downloads/" + value };
      });
    },

    // ------------------------------------------------------------ studio

    async list(user: string, site: string, state?: string) {
      const filter = paymentStates.find((s) => s === state);
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const list = await rows<OrderRow & { items: number }>(
          tx,
          sql`select ${orderColumns},(select coalesce(sum(quantity),0)::int from order_items i where i.site_id=o.site_id and i.order_id=o.id) as items
            from orders o where site_id=${site} ${filter ? sql`and payment_state=${filter}` : sql``}
            order by created_at desc limit 500`,
        );
        const counts = await rows<{ state: string; n: number }>(
          tx,
          sql`select payment_state as state,count(*)::int n from orders where site_id=${site} group by payment_state`,
        );
        return {
          orders: list.map((o) => ({
            id: o.id,
            number: o.number,
            status: orderStatus(o.payment_state, o.fulfillment_state),
            paymentState: o.payment_state,
            buyer: o.buyer_name,
            email: o.buyer_email,
            items: o.items,
            totalCents: o.total_cents,
            currency: o.currency,
            oversold: o.oversold,
            createdAt: o.created_at,
            expiresAt: o.expires_at,
          })),
          counts: Object.fromEntries(counts.map((c) => [c.state, c.n])),
          ordersEnabled: env.STORE_ORDERS === "on",
        };
      });
    },

    async get(user: string, site: string, id: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const { o, items } = await loadOrder(tx, site, id);
        const entries = await rows(
          tx,
          sql`select field,from_value as "from",to_value as "to",actor,reason,at from order_log where site_id=${site} and order_id=${id} order by at,id`,
        );
        return studioView(o, items, entries);
      });
    },

    async confirm(user: string, site: string, id: string, body: unknown) {
      const input = confirmPaymentInput.parse(body);
      const out = await db.transaction(async (tx) => {
        await owned(tx, site, user);
        const s = await siteFacts(tx, site);
        const { o, items } = await loadOrder(tx, site, id, true);
        assertCanConfirm(o.payment_state);
        let stock = o.stock_state;
        let oversold = false;
        if (o.stock_state === "held") {
          await sellHeld(tx, site, id);
          stock = "consumed";
        } else if (o.stock_state === "released") {
          const tracked = items.filter((i) => i.tracked && i.variant_id).map((i) => ({ variantId: i.variant_id!, quantity: i.quantity }));
          if (await sellAgain(tx, site, id, tracked)) stock = "consumed";
          else {
            oversold = true;
            stock = "none";
          }
        }
        const delivered = deliveredOnPayment(items, o.shipping_method);
        await tx.execute(
          sql`update orders set payment_state='paid',stock_state=${stock},oversold=${oversold},method=${input.method},paid_at=now(),
              paid_on=${input.paidOn}::date,expires_at=null,
              fulfillment_state=${delivered ? "delivered" : o.fulfillment_state},delivered_at=${delivered ? sql`now()` : sql`delivered_at`},
              version=version+1,updated_at=now()
            where site_id=${site} and id=${id}`,
        );
        await log(tx, site, id, "payment", o.payment_state, "paid", "artist", input.method);
        if (delivered) await log(tx, site, id, "fulfillment", o.fulfillment_state, "delivered", "system");
        const net = netLines(items.map((i) => i.unit_cents * i.quantity), o.discount_cents);
        await sales.recordPaid(tx, site, {
          orderId: id,
          number: o.number,
          occurredOn: input.paidOn,
          currency: o.currency,
          shippingCents: o.shipping_cents,
          lines: items.map((i, k) => ({ orderItemId: i.id, variantId: i.variant_id, title: i.title, amountCents: net[k], quantity: i.quantity })),
        });
        if (oversold)
          await notify(tx, { site, key: "order:" + id + ":oversold", kind: "order", titleKey: "oversold", params: { number: o.number }, link: studioLink(id) });
        const files = await pagesWithFiles(tx, site, items.filter((i) => i.digital).map((i) => i.page_id));
        const m = buyerPaid(langOf(s.language), { number: o.number, artist: s.title, totalCents: o.total_cents, currency: o.currency, downloads: files.size > 0 });
        return { mail: await mailBuyer(tx, s, o, "paid", m) };
      });
      send([out.mail]);
      return this.get(user, site, id);
    },

    async fulfill(user: string, site: string, id: string, body: unknown) {
      const input = fulfillmentInput.parse(body);
      const out = await db.transaction(async (tx) => {
        await owned(tx, site, user);
        const s = await siteFacts(tx, site);
        const { o } = await loadOrder(tx, site, id, true);
        assertFulfillment({ payment: o.payment_state, fulfillment: o.fulfillment_state, method: o.shipping_method }, input.state);
        const l = langOf(s.language);
        const facts = { number: o.number, artist: s.title, totalCents: o.total_cents, currency: o.currency };
        if (input.state === "canceled") {
          if (o.payment_state === "awaiting") await close(tx, o, "canceled", "artist", input.reason);
          else {
            await tx.execute(sql`update orders set fulfillment_state='canceled',version=version+1,updated_at=now() where site_id=${site} and id=${id}`);
            await log(tx, site, id, "fulfillment", o.fulfillment_state, "canceled", "artist", input.reason);
          }
          return { mail: await mailBuyer(tx, s, o, "canceled", buyerEnded(l, { ...facts, why: "canceled", reason: input.reason })) };
        }
        const shipped = input.state === "shipped" ? input : null;
        await tx.execute(
          sql`update orders set fulfillment_state=${input.state},
              tracking_code=${shipped ? shipped.trackingCode : sql`tracking_code`},tracking_url=${shipped ? shipped.trackingUrl : sql`tracking_url`},
              shipped_at=${shipped ? sql`now()` : sql`shipped_at`},
              delivered_at=${input.state === "delivered" || input.state === "picked_up" ? sql`now()` : sql`delivered_at`},
              version=version+1,updated_at=now()
            where site_id=${site} and id=${id}`,
        );
        await log(tx, site, id, "fulfillment", o.fulfillment_state, input.state, "artist", shipped?.trackingCode ?? "");
        if (shipped) return { mail: await mailBuyer(tx, s, o, "shipped", buyerShipped(l, { ...facts, tracking: shipped.trackingCode, contact: s.contact })) };
        return { mail: null };
      });
      send([out.mail]);
      return this.get(user, site, id);
    },

    /** Records a refund the artist paid back outside the platform. */
    async refund(user: string, site: string, id: string, body: unknown) {
      const input = refundInput.parse(body);
      const out = await db.transaction(async (tx) => {
        await owned(tx, site, user);
        const s = await siteFacts(tx, site);
        const { o, items } = await loadOrder(tx, site, id, true);
        assertCanRefund(o.payment_state, input.amountCents, o.total_cents, o.refunded_cents);
        const net = netLines(items.map((i) => i.unit_cents * i.quantity), o.discount_cents);
        const itemsRefunded = items.reduce((a, i) => a + i.refunded_cents, 0);
        const refundable = [...items.map((i, k) => net[k] - i.refunded_cents), o.shipping_cents - (o.refunded_cents - itemsRefunded)];
        const parts = allocateRefund(input.amountCents, refundable);
        assert(parts, 400, "refund_too_large");
        for (const r of input.restock) {
          const i = items.find((x) => x.id === r.itemId);
          assert(i && i.tracked && i.variant_id && o.stock_state === "consumed" && i.restocked + r.quantity <= i.quantity, 400, "invalid_restock");
          await restockFromOrder(tx, site, id, { variantId: i.variant_id, quantity: r.quantity }, "#" + o.number);
          await tx.execute(sql`update order_items set restocked=restocked+${r.quantity} where site_id=${site} and id=${i.id}`);
        }
        for (const [k, i] of items.entries())
          if (parts[k]) await tx.execute(sql`update order_items set refunded_cents=refunded_cents+${parts[k]} where site_id=${site} and id=${i.id}`);
        const refunded = o.refunded_cents + input.amountCents;
        const full = refunded === o.total_cents;
        await tx.execute(
          sql`update orders set refunded_cents=${refunded},payment_state=${full ? "refunded" : "partially_refunded"},version=version+1,updated_at=now()
            where site_id=${site} and id=${id}`,
        );
        if (full) await revokeOrderGrants(tx, site, items.map((i) => i.id));
        const seq = await first<{ n: number }>(tx, sql`select count(*)::int n from order_log where site_id=${site} and order_id=${id} and field='refund'`);
        await log(tx, site, id, "refund", String(o.refunded_cents), String(refunded), "artist", input.note);
        const day = localDate(new Date(), s.time_zone);
        await sales.recordRefund(tx, site, {
          orderId: id,
          number: o.number,
          occurredOn: day,
          currency: o.currency,
          sequence: seq!.n + 1,
          lines: [
            ...items.map((i, k) => ({ orderItemId: i.id, variantId: i.variant_id, title: i.title, amountCents: parts[k] })),
            { orderItemId: "shipping", variantId: null, title: "frete", amountCents: parts[items.length] },
          ],
        });
        const m = buyerRefunded(langOf(s.language), { number: o.number, artist: s.title, totalCents: o.total_cents, currency: o.currency, amountCents: input.amountCents });
        return { mail: await mailBuyer(tx, s, o, "refund:" + (seq!.n + 1), m) };
      });
      send([out.mail]);
      return this.get(user, site, id);
    },

    async exportCsv(user: string, site: string) {
      return db.transaction(async (tx) => {
        await owned(tx, site, user);
        const list = await rows<OrderRow & { lines: string }>(
          tx,
          sql`select ${orderColumns},(select string_agg(i.quantity||'× '||i.title,' | ' order by i.title) from order_items i
              where i.site_id=o.site_id and i.order_id=o.id) as lines
            from orders o where site_id=${site} order by number`,
        );
        const money = (c: number) => (c / 100).toFixed(2);
        return toCsv([
          ["number", "createdAt", "status", "buyer", "email", "phone", "items", "subtotal", "discount", "shipping", "total", "refunded", "currency", "method", "paidOn", "tracking", "oversold"],
          ...list.map((o) => [
            o.number,
            new Date(o.created_at).toISOString(),
            orderStatus(o.payment_state, o.fulfillment_state),
            o.buyer_name,
            o.buyer_email,
            o.buyer_phone,
            o.lines,
            money(o.subtotal_cents),
            money(o.discount_cents),
            money(o.shipping_cents),
            money(o.total_cents),
            money(o.refunded_cents),
            o.currency,
            o.method ?? "",
            o.paid_on ?? "",
            o.tracking_code,
            o.oversold ? "yes" : "",
          ]),
        ]);
      });
    },
  };
}

/** Minute job (§5): unpaid orders past their hold expire and release stock;
    the buyer is told and the artist sees a notice. */
export async function expireOrders(db: Database, env: Config) {
  let expired = 0;
  const mail: (string | null)[] = [];
  for (let batch = 0; batch < 10; batch++) {
    const n = await db.transaction(async (tx) => {
      const due = await rows<OrderRow>(
        tx,
        sql`select ${orderColumns} from orders where payment_state='awaiting' and expires_at<now()
          order by expires_at limit 50 for update skip locked`,
      );
      for (const o of due) {
        if (o.stock_state === "held") await releaseHeld(tx, o.site_id, o.id, "expired");
        await tx.execute(
          sql`update orders set payment_state='expired',stock_state=case when stock_state='held' then 'released' else stock_state end,
              expires_at=null,version=version+1,updated_at=now() where site_id=${o.site_id} and id=${o.id}`,
        );
        await log(tx, o.site_id, o.id, "payment", "awaiting", "expired", "system");
        const s = await siteFacts(tx, o.site_id);
        const m = buyerEnded(langOf(s.language), { number: o.number, artist: s.title, totalCents: o.total_cents, currency: o.currency, why: "expired" });
        mail.push(
          await enqueue(tx, {
            site: o.site_id,
            key: "order:" + o.id + ":expired",
            kind: "store_order",
            to: o.buyer_email,
            subject: m.subject,
            text: m.text,
            link: portfolioOrigin(env, s.handle) + "/go/orders/" + o.id + "/" + orderKey(env, o.id),
            headers: replyTo(s.contact),
          }),
        );
        await notify(tx, {
          site: o.site_id,
          key: "order:" + o.id + ":expired",
          kind: "order",
          titleKey: "order_expired",
          params: { number: o.number },
          link: "/studio?tab=orders&order=" + o.id,
        });
      }
      return due.length;
    });
    expired += n;
    if (n < 50) break;
  }
  return expired;
}

/** Account deletion waits while orders are unpaid or paid and not handed
    over (§9): the artist finishes or cancels them first. */
export async function assertNoOpenOrders(db: Database, user: string) {
  const open = await first(
    db,
    sql`select from orders o join sites s on s.id=o.site_id where s.owner_id=${user}
      and (o.payment_state='awaiting'
        or (o.payment_state in ('paid','partially_refunded') and o.fulfillment_state not in ('delivered','picked_up','canceled')))
      limit 1`,
  );
  assert(!open, 409, "open_orders");
}

/** Retention (§9): shipping addresses go 180 days after delivery; buyer
    name, email and phone after five years. Totals stay for the artist. */
export async function pruneOrders(db: Database) {
  await db.execute(sql`update orders set ship_to=null where ship_to is not null and delivered_at < now() - interval '180 days'`);
  await db.execute(
    sql`update orders set buyer_name='',buyer_email='',buyer_phone='',ship_to=null,anonymized_at=now()
      where anonymized_at is null and created_at < now() - interval '5 years' and payment_state <> 'awaiting'`,
  );
}
