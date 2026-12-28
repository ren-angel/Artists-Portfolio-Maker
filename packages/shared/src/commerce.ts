import { z } from "zod";

/* Store contracts shared by the API, the studio and the public site (phase 7,
   docs/BUSINESS-TOOLS-PLAN.md §6.1). The platform never takes the money:
   in "manual" mode the buyer pays the artist directly (Pix shown on the
   order page, WhatsApp or another way) and the artist confirms the payment
   in the studio. Money is integer minor units with an explicit currency on
   every order; only BRL is accepted for now and USD comes later, so nothing
   here assumes one currency beyond this list. */

export const storeCurrencies = ["BRL"] as const;
export type StoreCurrency = (typeof storeCurrencies)[number];
export const storeModes = ["showcase", "manual"] as const;
export type StoreMode = (typeof storeModes)[number];

export const brazilStates = [
  "AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA",
  "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO",
] as const;
export type BrazilState = (typeof brazilStates)[number];

const cents = z.int().min(0).max(10_000_000);

/** How physical orders reach the buyer. A null fee turns that option off. */
export const shippingSchema = z.object({
  /** One price for every address. */
  flat: cents.nullable().default(null),
  /** A price per state; states left out fall back to `flat` or are not served. */
  byState: z.partialRecord(z.enum(brazilStates), cents).default({}),
  /** Free pickup, described in `pickupNote` (a fair, a studio, a date). */
  pickup: z.boolean().default(false),
  pickupNote: z.string().trim().max(200).default(""),
});
export type Shipping = z.infer<typeof shippingSchema>;

export const storeSettingsFields = z.object({
  mode: z.enum(storeModes),
  currency: z.enum(storeCurrencies),
  /** Hours an unpaid order holds its stock: 1 to 72. */
  pendingHours: z.int().min(1).max(72),
  /** Payment instructions shown after ordering ("Pix to…, send the receipt…"). */
  instructions: z.string().trim().max(1000),
  /** Shown to the buyer as text. The platform neither checks nor receives it. */
  pixKey: z.string().trim().max(140),
  /** Digits with country code, for a wa.me link with the order number. */
  whatsapp: z.union([z.string().regex(/^\d{10,15}$/), z.literal("")]),
  refundPolicy: z.string().trim().max(2000),
  shipping: shippingSchema,
  /** Where buyers reach the seller (questions, withdrawal, refunds); shown on
      checkout and the order page, and the Reply-To of the buyer emails.
      Required for manual orders. */
  contactEmail: z.union([z.email().max(254).transform((e) => e.toLowerCase()), z.literal("")]),
  /** Seller details shown to buyers (name, CPF or CNPJ, address), as the
      seller's case requires. Free text; see the seller terms. */
  sellerInfo: z.string().trim().max(300),
});
export type StoreSettingsFields = z.infer<typeof storeSettingsFields>;
export const storeSettingsPut = storeSettingsFields.extend({
  version: z.int().min(0),
  /** The owner accepts the current seller terms (STORE_SELLER_TERMS) with this save. */
  acceptTerms: z.boolean().default(false),
});
export type StoreSettings = StoreSettingsFields & {
  version: number;
  /** Seller terms version the owner accepted, and when (null: never). */
  termsVersion: string | null;
  termsAcceptedAt: string | null;
};
export const defaultStoreSettings: StoreSettings = {
  mode: "showcase",
  currency: "BRL",
  pendingHours: 24,
  instructions: "",
  pixKey: "",
  whatsapp: "",
  refundPolicy: "",
  shipping: { flat: null, byState: {}, pickup: false, pickupNote: "" },
  contactEmail: "",
  sellerInfo: "",
  version: 0,
  termsVersion: null,
  termsAcceptedAt: null,
};

export const STORE_MAX_LINES = 20;
export const STORE_MAX_QUANTITY = 20;
/** Unpaid orders one email may hold in the same store. */
export const STORE_PENDING_PER_EMAIL = 3;

/** One cart line. Products without stock variants use `variantId: null`. */
export const cartLine = z.object({
  pageId: z.uuid(),
  variantId: z.uuid().nullable(),
  quantity: z.int().min(1).max(STORE_MAX_QUANTITY),
});
export type CartLine = z.infer<typeof cartLine>;

export const shippingChoice = z.discriminatedUnion("method", [
  z.object({ method: z.literal("none") }),
  z.object({ method: z.literal("pickup") }),
  z.object({ method: z.literal("ship"), state: z.enum(brazilStates) }),
]);
export type ShippingChoice = z.infer<typeof shippingChoice>;

export const quoteRequest = z.object({
  lines: z
    .array(cartLine)
    .min(1)
    .max(STORE_MAX_LINES)
    .refine((l) => new Set(l.map((x) => x.pageId + ":" + x.variantId)).size === l.length, "duplicate_line"),
  shipping: shippingChoice,
  coupon: z.string().trim().max(40).default(""),
});
export type QuoteRequest = z.infer<typeof quoteRequest>;

export const shipToSchema = z.object({
  zip: z.string().trim().regex(/^\d{5}-?\d{3}$/),
  street: z.string().trim().min(1).max(160),
  number: z.string().trim().min(1).max(20),
  complement: z.string().trim().max(80).default(""),
  district: z.string().trim().max(80).default(""),
  city: z.string().trim().min(1).max(80),
  state: z.enum(brazilStates),
});
export type ShipTo = z.infer<typeof shipToSchema>;

export const orderRequest = quoteRequest.extend({
  buyer: z.object({
    name: z.string().trim().min(2).max(120),
    email: z.email().max(254).transform((e) => e.toLowerCase()),
    phone: z.string().trim().max(30).default(""),
  }),
  shipTo: shipToSchema.nullable().default(null),
  /** The buyer accepted the buyer terms (STORE_BUYER_TERMS, kept on the
      order) and the artist's refund policy. */
  accept: z.literal(true),
  /** Honeypot: people leave it empty. */
  website: z.string().max(200).default(""),
});
export type OrderRequest = z.infer<typeof orderRequest>;

export const paymentStates = ["awaiting", "paid", "expired", "canceled", "refunded", "partially_refunded"] as const;
export type PaymentState = (typeof paymentStates)[number];
export const fulfillmentStates = ["unfulfilled", "preparing", "shipped", "delivered", "picked_up", "canceled"] as const;
export type FulfillmentState = (typeof fulfillmentStates)[number];
export const paymentMethods = ["pix_direct", "whatsapp", "other"] as const;
export type PaymentMethod = (typeof paymentMethods)[number];

/** What buyer and artist see: one word from both state machines. */
export const orderStatuses = [
  "awaiting_payment", "paid", "preparing", "shipped", "delivered", "canceled", "expired", "refunded", "partially_refunded",
] as const;
export type OrderStatus = (typeof orderStatuses)[number];

export function orderStatus(payment: PaymentState, fulfillment: FulfillmentState): OrderStatus {
  if (payment === "refunded") return "refunded";
  if (payment === "expired") return "expired";
  if (payment === "canceled" || fulfillment === "canceled") return "canceled";
  if (payment === "awaiting") return "awaiting_payment";
  if (payment === "partially_refunded" && fulfillment === "unfulfilled") return "partially_refunded";
  if (fulfillment === "delivered" || fulfillment === "picked_up") return "delivered";
  if (fulfillment === "shipped") return "shipped";
  if (fulfillment === "preparing") return "preparing";
  return payment === "partially_refunded" ? "partially_refunded" : "paid";
}

export const orderStatusLabels: Record<OrderStatus, readonly [string, string]> = {
  awaiting_payment: ["Awaiting payment", "Aguardando pagamento"],
  paid: ["Paid", "Pago"],
  preparing: ["Preparing", "Em preparação"],
  shipped: ["Shipped", "Enviado"],
  delivered: ["Delivered", "Entregue"],
  canceled: ["Canceled", "Cancelado"],
  expired: ["Expired", "Expirado"],
  refunded: ["Refunded", "Reembolsado"],
  partially_refunded: ["Partly refunded", "Reembolsado em parte"],
};

export const fulfillmentInput = z.discriminatedUnion("state", [
  z.object({ state: z.literal("preparing") }),
  z.object({
    state: z.literal("shipped"),
    trackingCode: z.string().trim().max(60).default(""),
    trackingUrl: z.union([z.url({ protocol: /^https$/ }).max(500), z.literal("")]).default(""),
  }),
  z.object({ state: z.literal("delivered") }),
  z.object({ state: z.literal("picked_up") }),
  z.object({ state: z.literal("canceled"), reason: z.string().trim().max(300).default("") }),
]);
export type FulfillmentInput = z.infer<typeof fulfillmentInput>;

export const confirmPaymentInput = z.object({
  method: z.enum(paymentMethods),
  paidOn: z.iso.date(),
});

export const refundInput = z.object({
  amountCents: z.int().min(1).max(10_000_000),
  /** Units that come back to stock, per order item. */
  restock: z.array(z.object({ itemId: z.uuid(), quantity: z.int().min(1).max(STORE_MAX_QUANTITY) })).max(STORE_MAX_LINES).default([]),
  note: z.string().trim().max(300).default(""),
});

export const couponInput = z
  .object({
    code: z.string().trim().regex(/^[A-Za-z0-9_-]{3,30}$/),
    percentBps: z.int().min(100).max(10_000).nullable().default(null),
    amountCents: z.int().min(1).max(10_000_000).nullable().default(null),
    maxUses: z.int().min(1).max(100_000).nullable().default(null),
    expiresOn: z.iso.date().nullable().default(null),
  })
  .refine((c) => (c.percentBps === null) !== (c.amountCents === null), "one_discount");
export type CouponInput = z.infer<typeof couponInput>;

/** A store product as the public site and the cart see it, live. */
export type StoreVariant = {
  id: string | null;
  label: string;
  priceCents: number;
  /** Units that can still be ordered; null when stock is not tracked. */
  available: number | null;
};
export type StoreProduct = {
  pageId: string;
  title: string;
  slug: string;
  cover: string | null;
  tags: string[];
  digital: boolean;
  currency: string;
  /** True when the store takes orders for it; false keeps it showcase only. */
  orderable: boolean;
  variants: StoreVariant[];
};
export type PublicStore = {
  mode: StoreMode;
  /** STORE_ORDERS is on and the store is in manual mode. */
  orders: boolean;
  currency: StoreCurrency;
  shipping: { flat: number | null; byState: Partial<Record<BrazilState, number>>; pickup: boolean; pickupNote: string };
  refundPolicy: string;
  /** The seller's contact and details (seller terms). */
  contactEmail: string;
  sellerInfo: string;
  products: StoreProduct[];
  /** Paid plans may drop the platform name from checkout pages. */
  unbranded: boolean;
};

export type QuoteLine = { pageId: string; variantId: string | null; title: string; unitCents: number; quantity: number; digital: boolean };
export type Quote = {
  lines: QuoteLine[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  currency: string;
  coupon: string;
  /** Problems the buyer must fix before ordering, by line or field. */
  issues: { pageId?: string; variantId?: string | null; code: string }[];
};

/** The order page for the buyer (no artist-only fields). */
export type PublicOrder = {
  id: string;
  number: number;
  status: OrderStatus;
  createdAt: string;
  expiresAt: string | null;
  lines: { id: string; title: string; unitCents: number; quantity: number; digital: boolean; download: boolean }[];
  subtotalCents: number;
  discountCents: number;
  shippingCents: number;
  totalCents: number;
  refundedCents: number;
  currency: string;
  shippingMethod: ShippingChoice["method"];
  pickupNote: string;
  trackingCode: string;
  trackingUrl: string;
  payment: { instructions: string; pixKey: string; whatsapp: string };
  refundPolicy: string;
  artist: string;
  contactEmail: string;
  sellerInfo: string;
  unbranded: boolean;
};

/** The ledger side of a confirmed store sale, passed through the SaleRecorder
    port so commerce never imports the ledger (§1). */
export type StoreSale = {
  orderId: string;
  number: number;
  occurredOn: string;
  currency: string;
  lines: { orderItemId: string; variantId: string | null; title: string; amountCents: number; quantity: number }[];
  shippingCents: number;
};
export type StoreRefund = {
  orderId: string;
  number: number;
  occurredOn: string;
  currency: string;
  /** One refund event, numbered per order. */
  sequence: number;
  lines: { orderItemId: string; variantId: string | null; title: string; amountCents: number }[];
};
