import { first, rows, sql, type Tx } from "@doodallery/db";
import { releaseAt, type Draft, type Creative } from "@doodallery/shared";
import { changedPages, PAGE_HISTORY_LIMIT } from "../domain/rules.ts";

export async function readCreative(tx: Tx, site: string) {
  const records = await rows<Creative & { page: string }>(
    tx,
    sql`
    select c.page_id as page,c.kind,c.visible,c.featured,c.description,c.status,c.tags,c.fields,c.cover,c.link,c.follow,
      coalesce((select jsonb_agg(a.art_id order by a.position) from creative_artworks a where (a.site_id,a.page_id)=(c.site_id,c.page_id)),'[]') as "artIds",
      coalesce((select jsonb_agg(r.target order by r.position) from creative_relations r where (r.site_id,r.page_id)=(c.site_id,c.page_id)),'[]') as related,
      coalesce((select jsonb_agg(jsonb_build_object('id',h.id,'title',h.title,'visible',h.visible,'date',h.publication_date,'cover',h.cover,
        'schedule',case when h.release_local is null then null else jsonb_build_object('local',h.release_local,'timeZone',h.release_zone) end,
        'artIds',coalesce((select jsonb_agg(p.art_id order by p.position) from comic_pages p where (p.site_id,p.page_id,p.chapter_id)=(h.site_id,h.page_id,h.id)),'[]'))
        order by h.position) from comic_chapters h where (h.site_id,h.page_id)=(c.site_id,c.page_id)),'[]') as chapters,
      (select jsonb_strip_nulls(jsonb_build_object('price',p.price,'currency',p.currency,'checkout',p.checkout,'available',p.available,'format',p.format,'orders',p.orders))
        from digital_products p where (p.site_id,p.page_id)=(c.site_id,c.page_id)) as sale
    from creative_pages c where c.site_id=${site}`,
  );
  return new Map(
    records.map(({ page, sale, ...c }) => [
      page,
      { ...c, ...(sale && { sale }) },
    ]),
  );
}
export async function writeCreative(
  tx: Tx,
  site: string,
  pages: Draft["pages"],
) {
  // The release instant is derived here from the author's local time and
  // zone, so the release job can find due chapters with an index.
  const data = pages.flatMap((p) =>
    p.creative
      ? [{
          ...p.creative,
          page: p.id,
          chapters: p.creative.chapters.map((h) => ({ ...h, releaseAt: releaseAt(h)?.toISOString() ?? null })),
        }]
      : [],
  );
  if (!data.length) return;
  const records = sql`jsonb_array_elements(${JSON.stringify(data)}::jsonb) c`;
  await tx.execute(sql`insert into creative_pages(site_id,page_id,kind,visible,featured,description,status,tags,fields,cover,link,follow)
    select ${site},(c->>'page')::uuid,c->>'kind',(c->>'visible')::boolean,
    (c->>'featured')::boolean,c->>'description',c->>'status',c->'tags',c->'fields',(c->>'cover')::uuid,c->>'link',
    coalesce((c->>'follow')::boolean,true) from ${records}`);
  for (const [table, key] of [
    ["creative_artworks", "artIds"],
    ["creative_relations", "related"],
  ] as const)
    await tx.execute(sql`insert into ${sql.identifier(table)} select ${site},(c->>'page')::uuid,val::uuid,ord
      from ${records}, lateral jsonb_array_elements_text(c->${key}::text) with ordinality a(val,ord)`);
  const chapters = sql`${records}, lateral jsonb_array_elements(c->'chapters') with ordinality h(ch,seq)`;
  await tx.execute(sql`insert into comic_chapters(site_id,page_id,id,title,position,visible,publication_date,cover,release_local,release_zone,release_at)
    select ${site},(c->>'page')::uuid,(ch->>'id')::uuid,ch->>'title',seq,
    (ch->>'visible')::boolean,(ch->>'date')::date,(ch->>'cover')::uuid,
    ch->'schedule'->>'local',ch->'schedule'->>'timeZone',(ch->>'releaseAt')::timestamptz from ${chapters}`);
  await tx.execute(sql`insert into comic_pages select ${site},(c->>'page')::uuid,(ch->>'id')::uuid,ord,val::uuid
    from ${chapters}, lateral jsonb_array_elements_text(ch->'artIds') with ordinality a(val,ord)`);
  await tx.execute(sql`insert into digital_products(site_id,page_id,price,currency,checkout,available,format,orders)
    select ${site},(c->>'page')::uuid,(c->'sale'->>'price')::numeric,
    c->'sale'->>'currency',c->'sale'->>'checkout',(c->'sale'->>'available')::boolean,c->'sale'->>'format',(c->'sale'->>'orders')::boolean from ${records} where c ? 'sale'`);
}

export async function recordPageChanges(
  tx: Tx,
  site: string,
  version: number,
  before: Draft,
  after: Draft,
) {
  const changed = changedPages(before, after);
  // History belongs to an existing page. Explicit deletion also clears its private history.
  await tx.execute(sql`delete from page_history where site_id=${site} and page_id not in
    (select value::uuid from jsonb_array_elements_text(${JSON.stringify(after.pages.map((p) => p.id))}::jsonb))`);
  if (!changed.length) return;
  await tx.execute(sql`insert into page_history(site_id,page_id,version,snapshot)
    select ${site},(p->>'id')::uuid,${version},p from jsonb_array_elements(${JSON.stringify(changed)}::jsonb) p`);
  await tx.execute(sql`delete from page_history where site_id=${site} and (page_id,version) in
    (select page_id,version from (select page_id,version,row_number() over(partition by page_id order by version desc) n
    from page_history where site_id=${site}) h where n>${PAGE_HISTORY_LIMIT})`);
}

export async function sectionCount(tx: Tx, site: string) {
  return (await first<{ n: number }>(
    tx,
    sql`select count(*)::int n from saved_sections where site_id=${site}`,
  ))!.n;
}
