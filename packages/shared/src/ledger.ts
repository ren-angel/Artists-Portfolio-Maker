import { z } from "zod";

/* Ledger: what the artist sold and spent. Sales and refunds make revenue;
   expenses and fees make cost. Money is integer minor units (centavos) and
   dates are calendar days in the site's zone. Entries from the store
   (later) are read-only; manual and imported ones can be edited. */

export const ledgerKinds = ["sale", "expense", "fee", "refund"] as const;
export type LedgerKind = (typeof ledgerKinds)[number];
export const ledgerChannels = ["event", "store", "external_store", "commission", "instagram", "other"] as const;
export type LedgerChannel = (typeof ledgerChannels)[number];
export const ledgerSources = ["manual", "store", "import"] as const;
export type LedgerSource = (typeof ledgerSources)[number];

export const ledgerKindNames: Record<LedgerKind, [string, string]> = {
  sale: ["Sale", "Venda"],
  expense: ["Expense", "Despesa"],
  fee: ["Fee", "Taxa"],
  refund: ["Refund", "Estorno"],
};
export const ledgerChannelNames: Record<LedgerChannel, [string, string]> = {
  event: ["Event or fair", "Evento ou feira"],
  store: ["My store", "Minha loja"],
  external_store: ["Other store", "Outra loja"],
  commission: ["Commission", "Encomenda"],
  instagram: ["Instagram", "Instagram"],
  other: ["Other", "Outro"],
};

const cents = z.int().min(1).max(100_000_000);
export const ledgerEntryFields = z.object({
  kind: z.enum(ledgerKinds),
  occurredOn: z.iso.date(),
  amount: cents,
  quantity: z.int().min(1).max(100_000).nullable(),
  channel: z.enum(ledgerChannels),
  eventId: z.uuid().nullable(),
  /** The inventory variant sold; its item follows. Sales move stock. */
  variantId: z.uuid().nullable(),
  description: z.string().trim().max(300),
  category: z.string().trim().max(60),
});
export type LedgerEntryFields = z.infer<typeof ledgerEntryFields>;
/** A new entry: kind, day and amount are required. */
export const ledgerEntryCreate = ledgerEntryFields.partial().extend({
  kind: ledgerEntryFields.shape.kind,
  occurredOn: ledgerEntryFields.shape.occurredOn,
  amount: ledgerEntryFields.shape.amount,
});
export const ledgerEntryPatch = ledgerEntryFields.partial().extend({ version: z.int().positive() });

export type LedgerEntry = LedgerEntryFields & {
  id: string;
  currency: string;
  source: LedgerSource;
  sourceKey: string | null;
  itemId: string | null;
  /** Item name and variant label, when linked. */
  productName: string | null;
  /** Planner event name, when linked. */
  eventName: string | null;
  version: number;
  createdAt: string;
};

/** Numbers typed from another platform's screen, e.g. followers or reach. */
export const ledgerFigure = z.object({ name: z.string().trim().min(1).max(40), value: z.number().finite().min(0).max(1e12) });
export const ledgerAttachmentPatch = z.object({
  version: z.int().positive(),
  platform: z.string().trim().max(40).optional(),
  capturedOn: z.iso.date().optional(),
  caption: z.string().trim().max(300).optional(),
  figures: z.array(ledgerFigure).max(12).optional(),
  eventId: z.uuid().nullable().optional(),
});
export type LedgerAttachment = {
  id: string;
  platform: string;
  capturedOn: string;
  caption: string;
  figures: z.infer<typeof ledgerFigure>[];
  eventId: string | null;
  bytes: number;
  version: number;
  createdAt: string;
};

/** Totals for a period, all in centavos. */
export type LedgerTotals = {
  revenue: number;
  cost: number;
  profit: number;
  sales: number;
  refunds: number;
  expenses: number;
  fees: number;
  /** Number of sale entries. */
  saleCount: number;
  /** Pieces sold where the quantity was recorded. */
  pieces: number;
  /** Revenue per sale entry, rounded; null without sales. */
  ticket: number | null;
};
export const reportCompares = ["previous", "year"] as const;
export type ReportCompare = (typeof reportCompares)[number];
