import { z } from "zod";

/* Portfolio migration: a folder or ZIP becomes a draft gallery or project,
   and a content export can be imported again. The studio reads archives
   locally and sends one image at a time through the normal upload
   pipeline; the API re-checks this plan before accepting any file. */

export const IMPORT_MAX_FILES = 200;
/** Combined uncompressed size of one archive the studio will open. */
export const IMPORT_MAX_ARCHIVE_BYTES = 512 * 1024 ** 2;
/** Uncompressed-to-compressed ratio above which an entry is treated as a ZIP bomb. */
export const IMPORT_MAX_RATIO = 200;
const IMAGE = /\.(jpe?g|png|webp)$/i;
const IGNORED = /(^|\/)(__MACOSX|\.[^/]*|Thumbs\.db|desktop\.ini)(\/|$)/i;

export type ImportRejection =
  | "unsafe_path"
  | "ignored"
  | "unsupported_type"
  | "empty"
  | "too_large"
  | "compression_ratio"
  | "duplicate"
  | "too_many_files"
  | "art_limit"
  | "storage_limit"
  | "archive_too_large";

/** Normalizes an archive path. Absolute paths, drive letters, parent
    segments, control characters and over-deep trees are refused. */
export function safeArchivePath(raw: string): string | null {
  if (!raw || raw.length > 512 || /[\u0000-\u001f\u007f]/.test(raw)) return null;
  const path = raw.replace(/\\/g, "/");
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) return null;
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (!parts.length || parts.length > 8 || parts.some((p) => p === ".." || p.length > 255)) return null;
  return parts.join("/");
}

/** A readable artwork title from a file name. */
export function titleFromPath(path: string) {
  const name = path.split("/").at(-1) ?? "";
  return (
    name
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120) || "Artwork"
  );
}

export const importEntrySchema = z.object({
  path: z.string().min(1).max(512),
  bytes: z.int().nonnegative(),
  /** Compressed size inside a ZIP; absent for folder imports. */
  compressed: z.int().nonnegative().optional(),
});
export type ImportEntry = z.infer<typeof importEntrySchema>;

export type ImportPlan = {
  accepted: { index: number; path: string; title: string; bytes: number }[];
  rejected: { index: number; path: string; reason: ImportRejection }[];
};

/** Decides which entries can be imported within the per-file limit and the
    remaining artwork and storage allowance. Pure and deterministic: the
    studio previews the same answer the API enforces. */
export function planImport(
  entries: ImportEntry[],
  room: { maxFileBytes: number; remainingArtworks: number; remainingBytes: number },
): ImportPlan {
  const plan: ImportPlan = { accepted: [], rejected: [] };
  const total = entries.reduce((n, e) => n + e.bytes, 0);
  const seen = new Set<string>();
  let bytes = 0;
  entries.forEach((e, index) => {
    const path = safeArchivePath(e.path);
    const reject = (reason: ImportRejection) => plan.rejected.push({ index, path: path ?? e.path.slice(0, 512), reason });
    if (!path) return reject("unsafe_path");
    if (IGNORED.test(path)) return reject("ignored");
    if (!IMAGE.test(path)) return reject("unsupported_type");
    if (total > IMPORT_MAX_ARCHIVE_BYTES) return reject("archive_too_large");
    if (e.bytes === 0) return reject("empty");
    if (e.bytes > room.maxFileBytes) return reject("too_large");
    if (e.compressed !== undefined && e.bytes > Math.max(1, e.compressed) * IMPORT_MAX_RATIO)
      return reject("compression_ratio");
    if (seen.has(path.toLowerCase())) return reject("duplicate");
    if (plan.accepted.length >= IMPORT_MAX_FILES) return reject("too_many_files");
    if (plan.accepted.length >= room.remainingArtworks) return reject("art_limit");
    if (bytes + e.bytes > room.remainingBytes) return reject("storage_limit");
    seen.add(path.toLowerCase());
    bytes += e.bytes;
    plan.accepted.push({ index, path, title: titleFromPath(path), bytes: e.bytes });
  });
  return plan;
}

/** `content.json` in a content export. Media files are `media/<artId>.webp`. */
export const EXPORT_FORMAT = "doodallery-content/1";
export type ContentExportArtwork = {
  id: string;
  file: string;
  title: string;
  description: string;
  alt: string;
  details?: Record<string, string>;
};
