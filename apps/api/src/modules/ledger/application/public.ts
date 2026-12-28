import { sql, first, rows, type Database, type Tx } from "@doodallery/db";
import { totalsFrom, type KindSum } from "../domain/aggregates.ts";

/* Public reads of the ledger for the portfolio's "Numbers" sections. The
   caller asks only when a published section lists a ledger figure; the
   portfolio rounds every figure for the showcase before it leaves the API.
   Everything here is what the artist recorded ("informado pelo artista"). */

type Reader = Database | Tx;

/** All-time pieces sold, sale count, revenue, average sale and the first
    year with a sale. */
export async function publicLedgerFigures(db: Reader, site: string) {
  const sums = await rows<KindSum>(
    db,
    sql`select kind,sum(amount)::float8 as amount,count(*)::int as count,coalesce(sum(quantity),0)::int as pieces
      from ledger_entries where site_id=${site} and voided_at is null and kind in ('sale','refund') group by kind`,
  );
  const t = totalsFrom(sums);
  const year = await first<{ y: number | null }>(
    db,
    sql`select min(extract(year from occurred_on))::int y from ledger_entries where site_id=${site} and kind='sale' and voided_at is null`,
  );
  return { pieces: Math.max(0, t.pieces), sales: t.saleCount, revenue: Math.max(0, t.revenue), ticket: t.ticket, firstYear: year?.y ?? null };
}
