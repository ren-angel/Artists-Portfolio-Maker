/* Reads a ZIP archive in the browser without loading it whole: the central
   directory gives names and declared sizes, and each accepted entry is
   inflated on demand with DecompressionStream. Inflation stops as soon as
   the output exceeds the declared size, so a lying archive cannot expand
   past the limits the API already checked. */

export type ZipEntry = {
  path: string;
  bytes: number;
  compressed: number;
  method: number;
  encrypted: boolean;
  offset: number;
};

const u16 = (v: DataView, o: number) => v.getUint16(o, true);
const u32 = (v: DataView, o: number) => v.getUint32(o, true);
const u64 = (v: DataView, o: number) => Number(v.getBigUint64(o, true));

async function view(blob: Blob, start: number, end: number) {
  return new DataView(await blob.slice(start, end).arrayBuffer());
}

export async function listZip(file: Blob): Promise<ZipEntry[]> {
  const tail = Math.min(file.size, 65557 + 20);
  const end = await view(file, file.size - tail, file.size);
  let eocd = -1;
  for (let i = end.byteLength - 22; i >= 0; i--)
    if (u32(end, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw Error("invalid_archive");
  let count = u16(end, eocd + 10);
  let size = u32(end, eocd + 12);
  let start = u32(end, eocd + 16);
  // ZIP64 end record, located through its locator just before the EOCD.
  if ((count === 0xffff || size === 0xffffffff || start === 0xffffffff) && eocd >= 20 && u32(end, eocd - 20) === 0x07064b50) {
    const at = u64(end, eocd - 12);
    const z = await view(file, at, at + 56);
    if (u32(z, 0) !== 0x06064b50) throw Error("invalid_archive");
    count = u64(z, 32);
    size = u64(z, 40);
    start = u64(z, 48);
  }
  if (start + size > file.size || count > 100000) throw Error("invalid_archive");
  const dir = await view(file, start, start + size);
  const names = new TextDecoder();
  const entries: ZipEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= dir.byteLength; n++) {
    if (u32(dir, p) !== 0x02014b50) throw Error("invalid_archive");
    const flags = u16(dir, p + 8);
    const method = u16(dir, p + 10);
    let compressed = u32(dir, p + 20);
    let bytes = u32(dir, p + 24);
    const nameLength = u16(dir, p + 28);
    const extraLength = u16(dir, p + 30);
    const commentLength = u16(dir, p + 32);
    let offset = u32(dir, p + 42);
    const path = names.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, nameLength));
    // ZIP64 extended information: present fields follow the 0xFFFFFFFF ones.
    let e = p + 46 + nameLength;
    const extraEnd = e + extraLength;
    while (e + 4 <= extraEnd) {
      const id = u16(dir, e);
      const len = u16(dir, e + 2);
      if (id === 0x0001) {
        let q = e + 4;
        if (bytes === 0xffffffff) {
          bytes = u64(dir, q);
          q += 8;
        }
        if (compressed === 0xffffffff) {
          compressed = u64(dir, q);
          q += 8;
        }
        if (offset === 0xffffffff) offset = u64(dir, q);
      }
      e += 4 + len;
    }
    if (!path.endsWith("/")) entries.push({ path, bytes, compressed, method, encrypted: (flags & 1) === 1, offset });
    p = extraEnd + commentLength;
  }
  return entries;
}

/** The bytes of one entry, never more than its declared size. */
export async function readEntry(file: Blob, entry: ZipEntry): Promise<Blob> {
  if (entry.encrypted || (entry.method !== 0 && entry.method !== 8)) throw Error("unsupported_type");
  const header = await view(file, entry.offset, entry.offset + 30);
  if (u32(header, 0) !== 0x04034b50) throw Error("invalid_archive");
  const data = entry.offset + 30 + u16(header, 26) + u16(header, 28);
  const raw = file.slice(data, data + entry.compressed);
  if (entry.method === 0) {
    if (raw.size !== entry.bytes) throw Error("invalid_archive");
    return raw;
  }
  const reader = raw.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > entry.bytes) {
      await reader.cancel();
      throw Error("compression_ratio");
    }
    parts.push(value);
  }
  if (total !== entry.bytes) throw Error("invalid_archive");
  return new Blob(parts as BlobPart[]);
}

export const imageType = (path: string) =>
  /\.png$/i.test(path) ? "image/png" : /\.webp$/i.test(path) ? "image/webp" : /\.gif$/i.test(path) ? "image/gif" : /\.avif$/i.test(path) ? "image/avif" : "image/jpeg";
