/* Legal document versions. Bump a version when a document's substance
   changes; accounts are asked to accept the new version and each acceptance
   is recorded with its time. All texts are drafts pending qualified review. */
export const legalDocuments = {
  terms: "2026-11-draft",
  privacy: "2026-11-phase3-draft",
  refunds: "2026-11-draft",
  content: "2026-12-draft",
  "acceptable-use": "2026-11-draft",
  copyright: "2026-11-phase3-draft",
  /* Artist stores (phase 8). The seller terms are accepted when manual
     orders are turned on (store_settings and consents); the buyer terms at
     each checkout, and the order keeps the version. */
  "store-buyer": "2026-12-draft",
  "store-seller": "2026-12-draft",
} as const;
export type LegalDocument = keyof typeof legalDocuments;
/** Documents an account must accept to register and keep using the studio. */
export const requiredConsents: LegalDocument[] = ["terms", "privacy"];
export const STORE_BUYER_TERMS = legalDocuments["store-buyer"];
export const STORE_SELLER_TERMS = legalDocuments["store-seller"];
