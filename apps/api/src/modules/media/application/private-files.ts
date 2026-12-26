import { sql, first, type Database, type Tx } from "@doodallery/db";
import { assert } from "../../../platform/errors.ts";
import { optimize } from "../infrastructure/image-processor.ts";
import { usage } from "../infrastructure/asset-repository.ts";
import type { Storage } from "../infrastructure/object-storage.ts";
import { assertFitsStorage } from "../domain/quota.ts";

/* Private files: objects only their owner reads through an authenticated
   route, never a public URL. Images are re-encoded (which also checks them)
   and count in the site's storage. The object key is queued as garbage
   before the upload and unqueued in the transaction that records the file,
   so a failure at any step leaves nothing behind. */

export type PrivateNamespace = "ledger" | "product";
export type PrivateFile = { id: string; bytes: number; mime: string; name: string };

export const privateKey = (namespace: PrivateNamespace, site: string, id: string) => `private/${namespace}/${site}/${id}`;

type Store = {
  site: string;
  namespace: PrivateNamespace;
  source: unknown;
  maxBytes: number;
  name: string;
  /** Runs first in each transaction: authorizes, locks the site and returns
      the storage limit in bytes. */
  authorize: (tx: Tx) => Promise<number>;
};

/** Stores an image privately, then runs `then` in the same transaction that
    records the file, so the caller's row and the file commit together. */
export async function storePrivateImage<T>(db: Database, store: Storage, o: Store, then: (tx: Tx, file: PrivateFile) => Promise<T>) {
  assert(Buffer.isBuffer(o.source) && o.source.length > 0 && o.source.length <= o.maxBytes, 415, "invalid_image");
  const id = crypto.randomUUID();
  const key = privateKey(o.namespace, o.site, id);
  await db.transaction(async (tx) => {
    await o.authorize(tx);
    await tx.execute(sql`insert into garbage(object_key) values(${key})`);
  });
  const image = await optimize(o.source);
  return db.transaction(async (tx) => {
    const limit = await o.authorize(tx);
    const bytes = image.master.length;
    assertFitsStorage(await usage(tx, o.site), bytes, limit);
    await store.put(key, image.master);
    const file = { id, bytes, mime: "image/webp", name: o.name };
    await tx.execute(sql`insert into private_files(site_id,id,namespace,bytes,mime,name)
      values(${o.site},${id},${o.namespace},${bytes},${file.mime},${file.name})`);
    await tx.execute(sql`delete from garbage where object_key=${key}`);
    return then(tx, file);
  });
}

/** The bytes of a private file of `site`, or 404. */
export async function readPrivateFile(tx: Tx | Database, store: Storage, site: string, id: string, namespace: PrivateNamespace) {
  const f = await first<PrivateFile>(
    tx,
    sql`select id,bytes::int as bytes,mime,name from private_files where site_id=${site} and id=${id} and namespace=${namespace}`,
  );
  assert(f, 404, "not_found");
  return { file: f, body: await store.get(privateKey(namespace, site, id)) };
}

/** Deletes the row; a trigger queues the object for the garbage collector. */
export async function deletePrivateFile(tx: Tx, site: string, id: string) {
  await tx.execute(sql`delete from private_files where site_id=${site} and id=${id}`);
}
