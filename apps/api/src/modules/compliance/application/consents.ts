import { sql, type Database, type Tx } from "@doodallery/db";
import { legalDocuments, type LegalDocument } from "@doodallery/shared";

/** Records that `user` accepted the current version of `document`, with the
    time. Accepting the same version again keeps the first record. */
export async function recordConsent(db: Database | Tx, user: string, document: LegalDocument) {
  await db.execute(
    sql`insert into consents(user_id,document,version) values(${user},${document},${legalDocuments[document]}) on conflict do nothing`,
  );
}
