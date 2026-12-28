/* Central plan catalog. Entitlements (limits and features) are separate from
   prices and from display text. Prices are defaults; operators override them
   with PLAN_PRICES and every purchase snapshots the price it was sold at. */

export const planIds = ["free", "artist", "studio"] as const;
export type PlanId = (typeof planIds)[number];
export const cycles = ["monthly", "yearly"] as const;
export type Cycle = (typeof cycles)[number];
export const methods = ["card", "pix"] as const;
export type Method = (typeof methods)[number];

export type Limits = {
  sites: number;
  pages: number;
  artworks: number;
  storage: number;
  upload: number;
};
export type Features = {
  privateDownloads:boolean;
  /** Paid plans may hide the "Made with" platform credit. Free always shows it. */
  removeBranding: boolean;
  /** Mail Club: confirmed digital signups and newsletters sent from the studio. */
  mailClub: boolean;
  /** Password or revocable private-link access to pages and galleries. */
  privateSharing: boolean;
  customDomain: boolean;
  commissions: boolean;
  /** Planner reminders may also go by email (the free plan gets them in the app). */
  emailReminders: boolean;
  /** basic: totals, monthly series and rankings. compare: also against the
      previous period and the same period a year before, and product margin.
      full: also seasonality and the report export. */
  reports: "basic" | "compare" | "full";
  /** Public iCal feed of the events the artist is going to. */
  publicCalendar: boolean;
  /** basic: template, palette, typeface, navigation. more: shape, shadow,
      hover, aspect, footer, extra type and palettes. advanced: grid styles
      and section background images. */
  appearance: "basic" | "more" | "advanced";
  analytics: "basic" | "advanced";
  /** csv: import and export CSV. all: also XLSX, Notion ZIP and saved mappings. */
  spreadsheets: "csv" | "all";
  /** Public "Numbers" sections. basic: 3 numbers, no money, one style.
      more: 8 numbers, money when picked, all styles. custom: every number
      and custom labels. See numberTiers in business.ts. */
  publicNumbers: "basic" | "more" | "custom";
  /** Checkout, cart and order pages without the platform name (C4). */
  storeUnbranded: boolean;
};
/** Volume quotas for the audience and client tools. The API enforces them. */
export type Quotas = {
  /** Commission requests and waitlist entries accepted per rolling 30 days. */
  requestsPerMonth: number;
  /** Confirmed subscribers (series followers plus Mail Club members) per site. */
  subscribers: number;
  /** Mail Club newsletters sent to the list per rolling 30 days. */
  broadcastsPerMonth: number;
  /** Unrevoked private client links per site. */
  shareLinks: number;
  /** Planner events that are neither over nor closed (canceled, skipped, rejected or
      attended). null means unlimited. Over-limit sites keep and edit theirs;
      only adding or reopening one is blocked. */
  activeEvents: number | null;
  /** Saved planner reminder rules per site. */
  reminderRules: number;
  /** Unrevoked iCal feeds per site. */
  calendarFeeds: number;
  /** Ledger entries typed in per rolling 30 days. Imported history does not
      count here; an import is bounded by `importRows` instead. */
  ledgerEntriesPerMonth: number;
  /** Metric screenshots kept per site (their bytes also count in storage). */
  ledgerAttachments: number;
  /** How far back the dashboard reaches, in months; null is everything. */
  historyMonths: number | null;
  /** Inventory items that are not archived. */
  inventoryItems: number;
  /** Variants per item that are not archived. */
  variantsPerItem: number;
  /** Rows per spreadsheet import. */
  importRows: number;
  /** Saved column mappings per site (0 on plans without them). */
  savedMappings: number;
  /** Product pages the store takes orders for. Over-limit products keep
      selling after a downgrade; only adding one more is blocked. */
  storeProducts: number;
  /** Store coupons that are not archived. */
  coupons: number;
  /** Private files attached to digital products (C6: on every plan). */
  digitalFiles: number;
};
export type Plan = { id: PlanId; rank: number; limits: Limits; features: Features; quotas: Quotas };
export type Price = { amount: number; currency: string };
export type PriceBook = Record<Exclude<PlanId, "free">, Record<Cycle, Price>>;

const MB = 1024 ** 2;
export const plans: Record<PlanId, Plan> = {
  free: {
    id: "free",
    rank: 0,
    limits: { sites: 1, pages: 5, artworks: 50, storage: 200 * MB, upload: 12 * MB },
    features: { privateDownloads:false, removeBranding: false, mailClub: false, privateSharing: false, customDomain: false, commissions: false, emailReminders: false, publicCalendar: false, reports: "basic", appearance: "basic", analytics: "basic", spreadsheets: "csv", publicNumbers: "basic", storeUnbranded: false },
    quotas: { requestsPerMonth: 0, subscribers: 100, broadcastsPerMonth: 0, shareLinks: 0, activeEvents: 15, reminderRules: 4, calendarFeeds: 1, ledgerEntriesPerMonth: 150, ledgerAttachments: 20, historyMonths: 12, inventoryItems: 30, variantsPerItem: 3, importRows: 500, savedMappings: 0, storeProducts: 10, coupons: 0, digitalFiles: 3 },
  },
  artist: {
    id: "artist",
    rank: 1,
    limits: { sites: 1, pages: 15, artworks: 350, storage: 2048 * MB, upload: 12 * MB },
    features: { privateDownloads:true, removeBranding: true, mailClub: true, privateSharing: true, customDomain: true, commissions: true, emailReminders: true, publicCalendar: true, reports: "compare", appearance: "more", analytics: "basic", spreadsheets: "all", publicNumbers: "more", storeUnbranded: true },
    quotas: { requestsPerMonth: 100, subscribers: 2000, broadcastsPerMonth: 4, shareLinks: 20, activeEvents: 150, reminderRules: 10, calendarFeeds: 3, ledgerEntriesPerMonth: 2000, ledgerAttachments: 200, historyMonths: null, inventoryItems: 300, variantsPerItem: 20, importRows: 5000, savedMappings: 10, storeProducts: 100, coupons: 10, digitalFiles: 50 },
  },
  studio: {
    id: "studio",
    rank: 2,
    limits: { sites: 1, pages: 30, artworks: 1500, storage: 10240 * MB, upload: 12 * MB },
    features: { privateDownloads:true, removeBranding: true, mailClub: true, privateSharing: true, customDomain: true, commissions: true, emailReminders: true, publicCalendar: true, reports: "full", appearance: "advanced", analytics: "advanced", spreadsheets: "all", publicNumbers: "custom", storeUnbranded: true },
    quotas: { requestsPerMonth: 500, subscribers: 10000, broadcastsPerMonth: 12, shareLinks: 100, activeEvents: null, reminderRules: 30, calendarFeeds: 10, ledgerEntriesPerMonth: 20000, ledgerAttachments: 2000, historyMonths: null, inventoryItems: 3000, variantsPerItem: 100, importRows: 50000, savedMappings: 50, storeProducts: 1000, coupons: 100, digitalFiles: 500 },
  },
};

/** Default prices in minor units (centavos). Annual prices carry the annual
    discount explicitly so the catalog never computes money from floats. */
export const defaultPrices: PriceBook = {
  artist: { monthly: { amount: 1290, currency: "BRL" }, yearly: { amount: 12900, currency: "BRL" } },
  studio: { monthly: { amount: 2490, currency: "BRL" }, yearly: { amount: 24900, currency: "BRL" } },
};

/** Parses an operator override such as
    {"artist":{"monthly":1490,"yearly":14900},"studio":{...}} (BRL centavos). */
export function priceBook(json?: string): PriceBook {
  const book = structuredClone(defaultPrices);
  if (!json) return book;
  const raw = JSON.parse(json) as Partial<Record<keyof PriceBook, Partial<Record<Cycle, number | Price>>>>;
  for (const plan of ["artist", "studio"] as const)
    for (const cycle of cycles) {
      const v = raw[plan]?.[cycle];
      if (v === undefined) continue;
      const price = typeof v === "number" ? { amount: v, currency: "BRL" } : v;
      if (!Number.isInteger(price.amount) || price.amount <= 0 || !/^[A-Z]{3}$/.test(price.currency))
        throw Error("Invalid PLAN_PRICES entry for " + plan + "." + cycle);
      book[plan][cycle] = price;
    }
  return book;
}

/** Limits for a plan; the free tier honours the deployment's MAX_* overrides. */
export function limitsFor(plan: PlanId, freeOverride?: Partial<Limits>): Limits {
  return plan === "free" ? { ...plans.free.limits, ...freeOverride } : plans[plan].limits;
}

export function formatMoney(price: Price, locale: string) {
  return new Intl.NumberFormat(locale, { style: "currency", currency: price.currency }).format(price.amount / 100);
}

/* Subscription lifecycle. `derive` is pure so that duplicate or out-of-order
   provider events converge on the same result: it only looks at the current
   provider state and confirmed payment records, never at event order. */

export const subscriptionStatuses = [
  "pending", // checkout started, no confirmed payment yet
  "active", // a confirmed payment covers now
  "past_due", // paid period ended, renewal not confirmed, still within grace
  "canceling", // cancellation requested; access continues until period end
  "canceled", // ended by the artist or provider; now on the free plan
  "expired", // never paid, or grace elapsed without payment
] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];
export const paymentStatuses = ["pending", "overdue", "confirmed", "refunded", "failed", "deleted"] as const;
export type PaymentStatus = (typeof paymentStatuses)[number];

export const GRACE_DAYS = 7;
export const PENDING_DAYS = 7;
const DAY = 86_400_000;

export type PaymentRecord = { status: PaymentStatus; periodEnd: Date | null };
export type SubscriptionFacts = {
  status: SubscriptionStatus;
  createdAt: Date;
  /** The artist asked to cancel; we already stopped future provider charges. */
  cancelRequested: boolean;
  /** The provider no longer has this subscription (deleted or inactive). */
  providerEnded: boolean;
};
export type Derived = { status: SubscriptionStatus; periodEnd: Date | null; graceUntil: Date | null };

export function derive(s: SubscriptionFacts, payments: PaymentRecord[], now: Date): Derived {
  const paid = payments.filter((p) => p.status === "confirmed" && p.periodEnd);
  const periodEnd = paid.length ? new Date(Math.max(...paid.map((p) => p.periodEnd!.getTime()))) : null;
  const covered = periodEnd !== null && periodEnd > now;
  if (s.status === "canceled" || s.status === "expired") return { status: s.status, periodEnd, graceUntil: null };
  if (s.createdAt > now) return {status: s.cancelRequested || s.providerEnded ? "canceled" : "pending", periodEnd, graceUntil: null};
  if (s.cancelRequested || s.providerEnded)
    return { status: covered ? "canceling" : "canceled", periodEnd, graceUntil: null };
  if (covered) return { status: "active", periodEnd, graceUntil: null };
  if (periodEnd) {
    const graceUntil = new Date(periodEnd.getTime() + GRACE_DAYS * DAY);
    return { status: graceUntil > now ? "past_due" : "expired", periodEnd, graceUntil };
  }
  return {
    status: now.getTime() - s.createdAt.getTime() < PENDING_DAYS * DAY ? "pending" : "expired",
    periodEnd: null,
    graceUntil: null,
  };
}

export function addCycle(date: Date, cycle: Cycle) {
  const d = new Date(date);
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + (cycle === "yearly" ? 12 : 1));
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
  d.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()));
  return d;
}

/** Brazilian CPF/CNPJ check digits; formatting characters are ignored. */
export function validTaxId(value: string) {
  const d = value.replace(/\D/g, "");
  if (!/^(\d{11}|\d{14})$/.test(d) || /^(\d)\1+$/.test(d)) return false;
  const digit = (base: string, weights: number[]) => {
    const sum = weights.reduce((acc, w, i) => acc + Number(base[i]) * w, 0);
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  if (d.length === 11) {
    const w = (n: number) => Array.from({ length: n }, (_, i) => n + 1 - i);
    return digit(d, w(9)) === Number(d[9]) && digit(d, w(10)) === Number(d[10]);
  }
  const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const w2 = [6, ...w1];
  return digit(d, w1) === Number(d[12]) && digit(d, w2) === Number(d[13]);
}
