import { Readable } from "node:stream";
import type { Database } from "@doodallery/db";
import { EXPORT_FORMAT, type ContentExportArtwork, type Draft } from "@doodallery/shared";
import { owned } from "../../tenancy/index.ts";
import { objectKey, type Storage } from "../../media/index.ts";
import { readDraft } from "../../portfolio/index.ts";
import { ZipWriter } from "../../../platform/zip.ts";

/* Content export: a ZIP with content.json (pages, galleries, projects,
   commissions, shop and Mail Club settings, artwork metadata) and the
   artist's original-quality images under media/. It is meant to be
   imported again or kept as a backup; account data has its own export. */

export function contentDocument(handle: string, d: Draft, missing: string[]) {
  const artworks: ContentExportArtwork[] = d.artworks.map((a) => ({
    id: a.id,
    file: "media/" + a.id + ".webp",
    title: a.title,
    description: a.description,
    alt: a.alt,
    ...(a.details && Object.keys(a.details).length && { details: a.details as Record<string, string> }),
  }));
  return {
    format: EXPORT_FORMAT,
    exportedAt: new Date().toISOString(),
    site: { handle, title: d.title, description: d.description, language: d.language, social: d.social },
    theme: d.theme,
    home: d.home,
    pages: d.pages,
    galleries: d.galleries,
    commissions: d.commissions,
    shop: d.shop,
    club: d.club,
    artworks: artworks.filter((a) => !missing.includes(a.id)),
    // Artworks whose image could not be read from storage when exporting.
    missing,
  };
}

export async function contentExport(db: Database, store: Storage, user: string, site: string) {
  const { handle, draft } = await db.transaction(async (tx) => {
    const s = await owned(tx, site, user);
    return { handle: s.handle, draft: await readDraft(tx, s) };
  });
  async function* parts() {
    const zip = new ZipWriter();
    const missing: string[] = [];
    for (const a of draft.artworks) {
      let bytes: Buffer;
      try {
        bytes = await store.get(objectKey(site, a.assetId, "master"));
      } catch {
        missing.push(a.id);
        continue;
      }
      yield* zip.file("media/" + a.id + ".webp", bytes);
    }
    yield* zip.file("content.json", Buffer.from(JSON.stringify(contentDocument(handle, draft, missing), null, 2)));
    yield zip.finish();
  }
  return { handle, stream: Readable.from(parts()) };
}
