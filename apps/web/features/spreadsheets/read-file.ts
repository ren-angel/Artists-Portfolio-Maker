import { parseCsv, toTable, type ImportSource, type Table } from "@doodallery/shared";
import { listZip, readEntry, type ZipEntry } from "../../shared/lib/zip-reader";

/* Reads a spreadsheet the artist picked, in the browser: CSV (UTF-8, or
   Windows-1252 as older Excel saves it), XLSX (first sheet; formulas give
   the last value saved in the file) and a Notion export (a ZIP with CSV
   inside, possibly inside another ZIP). Nothing is uploaded here. */

/** Largest file read, and largest entry inflated from an archive. */
export const MAX_FILE = 30 * 1024 ** 2;

export type Sheet = Table & { source: ImportSource; fileName: string };

function decode(bytes: ArrayBuffer) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

const isZip = async (f: Blob) => {
  const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
  return head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04;
};

async function text(file: Blob, entry: ZipEntry) {
  if (entry.bytes > MAX_FILE) throw Error("file_too_large");
  return (await readEntry(file, entry)).text();
}

const attr = (tag: string, name: string) => tag.match(new RegExp("\\s" + name + '="([^"]*)"'))?.[1];
const unescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#\d+|#x[0-9a-f]+);/gi, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "quot" ? '"' : e === "apos" ? "'" : e === "amp" ? "&" : String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))),
  );
/** The text of every <t> inside a string item (rich text has several). */
const runs = (xml: string) => [...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join("");

function columnIndex(ref: string) {
  let n = 0;
  for (const c of ref.replace(/\d+$/, "")) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

/** Cells of the first sheet as text. Numbers keep their stored value; a
    fraction is written with a decimal comma so it is never read as
    thousands ("1.5" → "1,5"). Dates come as serial numbers, which the
    importer reads as days. */
export async function readXlsx(file: Blob): Promise<string[][]> {
  const entries = await listZip(file);
  const find = (path: string) => entries.find((e) => e.path.toLowerCase() === path.toLowerCase());
  const workbook = find("xl/workbook.xml");
  if (!workbook) throw Error("invalid_archive");
  const wb = await text(file, workbook);
  const firstSheet = wb.match(/<sheet\s[^>]*>/)?.[0] ?? "";
  const rid = attr(firstSheet, "r:id");
  const rels = find("xl/_rels/workbook.xml.rels");
  let target = "worksheets/sheet1.xml";
  if (rels && rid) {
    const rel = [...(await text(file, rels)).matchAll(/<Relationship\s[^>]*>/g)].map((m) => m[0]).find((r) => attr(r, "Id") === rid);
    target = rel ? attr(rel, "Target") ?? target : target;
  }
  const sheetPath = target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.\//, "");
  const sheet = find(sheetPath);
  if (!sheet) throw Error("invalid_archive");
  const sharedEntry = find("xl/sharedStrings.xml");
  const shared = sharedEntry ? [...(await text(file, sharedEntry)).matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => runs(m[1])) : [];
  const xml = await text(file, sheet);
  const out: string[][] = [];
  for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>|<row\b[^>]*\/>/g)) {
    const cells: string[] = [];
    for (const c of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const tag = c[1];
      const body = c[2] ?? "";
      const ref = attr(" " + tag, "r");
      const i = ref ? columnIndex(ref) : cells.length;
      const t = attr(" " + tag, "t");
      const v = body.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let value = "";
      if (t === "s") value = shared[Number(v)] ?? "";
      else if (t === "inlineStr") value = runs(body);
      else if (t === "str" || t === "e") value = v ? unescape(v) : "";
      else if (t === "b") value = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) {
        const n = Number(v);
        value = Number.isFinite(n) ? (Number.isInteger(n) ? String(n) : String(Math.round(n * 1e6) / 1e6).replace(".", ",")) : v;
      }
      while (cells.length < i) cells.push("");
      cells[i] = value;
    }
    out.push(cells);
  }
  return out.filter((r) => r.some((c) => c.trim() !== ""));
}

/** The CSV inside a Notion export: the "_all" version when present (it has
    every row, not only the current view), else the largest CSV. */
async function notionCsv(file: Blob, depth = 0): Promise<{ text: string; name: string }> {
  const entries = (await listZip(file)).filter((e) => !e.path.startsWith("__MACOSX/"));
  const csvs = entries.filter((e) => /\.csv$/i.test(e.path));
  const pick = csvs.find((e) => /_all\.csv$/i.test(e.path)) ?? csvs.sort((a, b) => b.bytes - a.bytes)[0];
  if (pick) return { text: decode(await (await readEntry(file, pick)).arrayBuffer()), name: pick.path.split("/").pop()! };
  const inner = entries.find((e) => /\.zip$/i.test(e.path));
  if (inner && depth === 0) {
    if (inner.bytes > MAX_FILE) throw Error("file_too_large");
    return notionCsv(await readEntry(file, inner), 1);
  }
  throw Error("no_table");
}

export async function readSpreadsheet(file: File): Promise<Sheet> {
  if (file.size > MAX_FILE) throw Error("file_too_large");
  let cells: string[][];
  let source: ImportSource = "csv";
  if (await isZip(file)) {
    const entries = await listZip(file);
    if (entries.some((e) => e.path.toLowerCase() === "xl/workbook.xml")) {
      source = "xlsx";
      cells = await readXlsx(file);
    } else {
      source = "notion";
      cells = parseCsv((await notionCsv(file)).text);
    }
  } else {
    cells = parseCsv(decode(await file.arrayBuffer()));
  }
  const table = toTable(cells);
  if (!table.headers.length || !table.rows.length) throw Error("no_table");
  return { ...table, source, fileName: file.name.slice(0, 200) };
}
