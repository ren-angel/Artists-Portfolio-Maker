import { z } from "zod";
import { eventStatuses, eventStatusNames, type EventStatus } from "./planner.ts";
import { ledgerChannelNames, ledgerChannels, ledgerKindNames, ledgerKinds, type LedgerChannel, type LedgerKind } from "./ledger.ts";

/* Spreadsheets in and out: a CSV reader (RFC 4180, `,` `;` or tab, BOM,
   quotes), Brazilian and international numbers and dates (including the
   dates Notion exports, "29 de agosto de 2026 → 30 de agosto de 2026"),
   the column mapping for each import target, per-row validation and the
   deduplication key. It lives in `shared` because the browser previews
   with it and the server validates again with the same code. */

export const importTargets = ["entries", "events", "items"] as const;
export type ImportTarget = (typeof importTargets)[number];
export const importSources = ["csv", "xlsx", "notion"] as const;
export type ImportSource = (typeof importSources)[number];
/** "report" is the Studio report: totals by month, event, channel, product and cost category. */
export const exportDatasets = ["entries", "events", "items", "movements", "report"] as const;
export type ExportDataset = (typeof exportDatasets)[number];
export const exportFormats = ["csv", "xlsx"] as const;
export type ExportFormat = (typeof exportFormats)[number];
/** Rows the browser sends per request while staging an import. */
export const IMPORT_BATCH = 500;

// ---------------------------------------------------------------- CSV

/** Splits CSV text into rows of cells. The delimiter is the one among
    `,`, `;` and tab that appears most in the first line outside quotes. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, "");
  const delimiter = detectDelimiter(src);
  const out: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += c;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === delimiter) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      out.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    out.push(row);
  }
  return out.filter((r) => r.some((c) => c.trim() !== ""));
}

function detectDelimiter(src: string) {
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let quoted = false;
  for (const c of src) {
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === "\n" || c === "\r")) break;
    else if (!quoted && c in counts) counts[c]++;
  }
  const [best, n] = Object.entries(counts).sort((a, b) => b[1] - a[1])[0];
  return n ? best : ",";
}

export type Table = { headers: string[]; rows: string[][] };

/** First row as headers (blank ones named "Column N", repeats numbered),
    the rest as rows padded to the header width. */
export function toTable(cells: string[][]): Table {
  const [head = [], ...body] = cells;
  const width = Math.max(head.length, ...body.map((r) => r.length));
  const seen = new Map<string, number>();
  const headers = Array.from({ length: width }, (_, i) => {
    const base = (head[i] ?? "").trim() || "Column " + (i + 1);
    const n = (seen.get(base.toLowerCase()) ?? 0) + 1;
    seen.set(base.toLowerCase(), n);
    return n > 1 ? base + " (" + n + ")" : base;
  });
  return { headers, rows: body.map((r) => headers.map((_, i) => r[i] ?? "")) };
}

const risky = /^[=+\-@\t\r]/;
/** One CSV cell. Text that a spreadsheet would run as a formula is
    prefixed with an apostrophe; numbers are written as they are. */
export function csvCell(value: string | number | null | undefined, delimiter = ","): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "number") return String(value);
  const text = risky.test(value) ? "'" + value : value;
  return /["\r\n]/.test(text) || text.includes(delimiter) ? '"' + text.replace(/"/g, '""') + '"' : text;
}
export const toCsv = (rows: (string | number | null | undefined)[][], delimiter = ",") =>
  "\uFEFF" + rows.map((r) => r.map((c) => csvCell(c, delimiter)).join(delimiter)).join("\r\n") + "\r\n";

// ---------------------------------------------------------------- values

/** Lower case, no accents, single spaces, trimmed. */
export const normalize = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9$%/:.,+\-→]+/g, " ")
    .trim();

/** Money in centavos, signed: "R$ 1.234,56", "1,234.56", "450", "(12,00)",
    "-12". A lone separator followed by exactly three digits is read as
    thousands ("1.600" is 1600). Empty → null, unreadable → undefined. */
export function parseMoney(raw: string): number | null | undefined {
  let s = raw.replace(/[\s\u00a0]/g, "").replace(/^(R\$|BRL|\$|US\$)/i, "").replace(/(R\$|BRL)$/i, "");
  if (!s) return null;
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  if (s.startsWith("-")) {
    sign = -sign;
    s = s.slice(1);
  }
  s = s.replace(/^(R\$|\$)/i, "");
  if (!/^[\d.,]+$/.test(s) || !/\d/.test(s)) return undefined;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let int: string;
  let dec = "";
  if (lastDot >= 0 && lastComma >= 0) {
    const at = Math.max(lastDot, lastComma);
    int = s.slice(0, at).replace(/[.,]/g, "");
    dec = s.slice(at + 1);
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = s.split(sep);
    const thousands = parts.length > 2 || parts[parts.length - 1].length === 3;
    if (thousands) {
      if (parts.slice(1).some((p) => p.length !== 3)) return undefined;
      int = parts.join("");
    } else {
      int = parts[0];
      dec = parts[1];
    }
  } else int = s;
  if (!/^\d*$/.test(int) || !/^\d*$/.test(dec) || (dec.length > 2 && !/^\d{2}0+$/.test(dec))) return undefined;
  const cents = Number(int || "0") * 100 + Number((dec + "00").slice(0, 2));
  return Number.isSafeInteger(cents) ? sign * cents : undefined;
}

/** Whole numbers: "12", "1.200", "3 pcs". Empty → null. */
export function parseCount(raw: string): number | null | undefined {
  const s = raw.trim().replace(/\s*(pcs?|p[cç]s|un|und|unid(ades)?|units?|x)\.?$/i, "");
  if (!s) return raw.trim() ? undefined : null;
  if (/^\d{1,3}(\.\d{3})+$/.test(s)) return Number(s.replace(/\./g, ""));
  if (/^\d+([.,]0+)?$/.test(s)) return Number(s.replace(/[.,]0+$/, ""));
  return undefined;
}

const months: Record<string, number> = {};
[
  ["janeiro", "jan", "january"],
  ["fevereiro", "fev", "february", "feb"],
  ["marco", "mar", "march"],
  ["abril", "abr", "april", "apr"],
  ["maio", "mai", "may"],
  ["junho", "jun", "june"],
  ["julho", "jul", "july"],
  ["agosto", "ago", "august", "aug"],
  ["setembro", "set", "september", "sep", "sept"],
  ["outubro", "out", "october", "oct"],
  ["novembro", "nov", "november"],
  ["dezembro", "dez", "december", "dec"],
].forEach((names, i) => names.forEach((n) => (months[n] = i + 1)));

const pad = (n: number) => String(n).padStart(2, "0");
function isoDay(y: number, m: number, d: number) {
  if (y < 100) y += 2000;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1) return undefined;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 ? y + "-" + pad(m) + "-" + pad(d) : undefined;
}

export type DateOrder = "dmy" | "mdy";

/** A calendar day as YYYY-MM-DD from "29/08/2026", "29-08-26", ISO,
    "29 de agosto de 2026", "Aug 29, 2026" or an Excel serial number. A
    time after the date is ignored here (see `parseMoment`). */
export function parseDay(raw: string, order: DateOrder = "dmy"): string | null | undefined {
  return parseMoment(raw, order)?.day ?? (raw.trim() ? undefined : null);
}

type Moment = { day: string; time: string | null };
const timePattern = /(\d{1,2})(?::|h)(\d{2})?\s*(am|pm|a\.m\.|p\.m\.)?/i;

function parseTime(raw: string): string | null | undefined {
  const s = raw.replace(/\((?:[^)]*)\)/g, "").trim();
  if (!s) return null;
  const m = s.match(new RegExp("^" + timePattern.source + "$", "i"));
  if (!m) return undefined;
  let h = Number(m[1]);
  const min = Number(m[2] ?? "0");
  const ampm = m[3]?.toLowerCase().replace(/\./g, "");
  if (ampm === "pm" && h < 12) h += 12;
  if (ampm === "am" && h === 12) h = 0;
  return h < 24 && min < 60 ? pad(h) + ":" + pad(min) : undefined;
}

function parseMoment(raw: string, order: DateOrder): Moment | undefined {
  const s = raw.replace(/\((?:[^)]*)\)/g, " ").replace(/\s+/g, " ").trim();
  if (!s) return undefined;
  const split = (rest: string): string | null | undefined => (rest.trim() ? parseTime(rest.trim().replace(/^(T|,|às|as|at)\s*/i, "")) : null);
  let m: RegExpMatchArray | null;
  let day: string | undefined;
  let rest = "";
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/))) {
    day = isoDay(+m[1], +m[2], +m[3]);
    rest = m[4].replace(/^T(\d{2}:\d{2})(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/, "$1");
  } else if ((m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)(.*)$/))) {
    day = order === "dmy" ? isoDay(+m[3], +m[2], +m[1]) : isoDay(+m[3], +m[1], +m[2]);
    rest = m[4];
  } else if ((m = s.match(/^(\d{5})([.,]\d+)?$/))) {
    const serial = Number(m[1]);
    if (serial < 20000 || serial > 80000) return undefined;
    const d = new Date(Date.UTC(1899, 11, 30) + serial * 86_400_000);
    day = isoDay(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
  } else {
    const n = normalize(s).replace(/,/g, " ").replace(/\s+/g, " ");
    // 29 de agosto de 2026 · 29 ago 2026 · 29 august 2026
    if ((m = n.match(/^(\d{1,2})(?:o|º)? (?:de )?([a-z]+)\.? (?:de )?(\d{4})(.*)$/)) && months[m[2]])
      day = isoDay(+m[3], months[m[2]], +m[1]);
    // august 29 2026 · aug 29th 2026
    else if ((m = n.match(/^([a-z]+)\.? (\d{1,2})(?:st|nd|rd|th)? (\d{4})(.*)$/)) && months[m[1]])
      day = isoDay(+m[3], months[m[1]], +m[2]);
    if (m && day) rest = m[4];
  }
  if (!day) return undefined;
  const time = split(rest);
  return time === undefined ? undefined : { day, time };
}

export type DayRange = { start: string | null; end: string | null; startTime: string | null; endTime: string | null };

/** A day or a span: "14 de junho de 2026 10:00 (BRT) → 18:00",
    "29/08/2026 - 30/08/2026", "2026-08-29". The right side may be only a
    time (same day). A span that ends on its first day keeps no end day. */
export function parseRange(raw: string, order: DateOrder = "dmy"): DayRange | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  const parts = s.split(/\s*(?:→|->|–|—|\s-\s|\sa\s|\saté\s|\sate\s|\sto\s)\s*/i).filter(Boolean);
  if (parts.length > 2) return undefined;
  const a = parseMoment(parts[0], order);
  if (!a) return undefined;
  let end: string | null = null;
  let endTime: string | null = null;
  if (parts[1]) {
    const b = parseMoment(parts[1], order);
    if (b) {
      end = b.day;
      endTime = b.time;
    } else {
      const t = parseTime(parts[1]);
      if (!t) return undefined;
      endTime = t;
    }
  }
  if (end !== null && end < a.day) return undefined;
  if (end === a.day) end = null;
  return { start: a.day, end, startTime: a.time, endTime: a.time ? endTime : null };
}

const urlLike = /^(https?:\/\/)?([a-z0-9-]+\.)+[a-z]{2,}(\/\S*)?$/i;
/** An http(s) link, adding https:// to a bare "site.com/path". */
export function parseLink(raw: string): string | null | undefined {
  const s = raw.trim();
  if (!s) return null;
  if (!urlLike.test(s)) return undefined;
  const full = /^https?:\/\//i.test(s) ? s : "https://" + s;
  return URL.canParse(full) && full.length <= 500 ? full : undefined;
}

// ---------------------------------------------------------------- targets

type FieldType = "text" | "day" | "range" | "money" | "count" | "enum" | "link" | "tags" | "contact" | "size";
export type ImportField = {
  key: string;
  type: FieldType;
  names: [string, string];
  required?: boolean;
  max?: number;
  /** Normalized header names suggested for this field. */
  synonyms: string[];
};

/** Fields per target. A column whose meaning is ambiguous (e.g. "Valor da
    inscrição": application fee or booth price?) has no synonym, so the
    artist picks the field while mapping. */
export const importFields: Record<ImportTarget, ImportField[]> = {
  entries: [
    { key: "occurredOn", type: "day", names: ["Date", "Data"], required: true, synonyms: ["data", "date", "dia", "day", "quando", "data da venda"] },
    { key: "amount", type: "money", names: ["Amount", "Valor"], required: true, synonyms: ["valor", "amount", "total", "value", "valor r$", "valor total"] },
    { key: "kind", type: "enum", names: ["Type", "Tipo"], synonyms: ["tipo", "type", "kind", "natureza"] },
    { key: "quantity", type: "count", names: ["Quantity", "Quantidade"], synonyms: ["quantidade", "qtd", "qtde", "qty", "quantity", "pecas", "pieces"] },
    { key: "channel", type: "enum", names: ["Channel", "Canal"], synonyms: ["canal", "channel", "origem", "onde"] },
    { key: "event", type: "text", names: ["Event", "Evento"], max: 160, synonyms: ["evento", "event", "feira", "fair"] },
    { key: "description", type: "text", names: ["Description", "Descrição"], max: 300, synonyms: ["descricao", "description", "produto", "product", "item", "historico", "obs", "observacao"] },
    { key: "category", type: "text", names: ["Category", "Categoria"], max: 60, synonyms: ["categoria", "category"] },
  ],
  events: [
    { key: "name", type: "text", names: ["Name", "Nome"], required: true, max: 160, synonyms: ["name", "nome", "evento", "event", "feira", "titulo", "title"] },
    { key: "status", type: "enum", names: ["Status", "Status"], synonyms: ["status", "situacao", "etapa", "stage"] },
    { key: "dates", type: "range", names: ["Event dates", "Dias do evento"], synonyms: ["dia do evento", "dias do evento", "data do evento", "data", "datas", "date", "dates", "event dates", "event date", "quando", "first day", "primeiro dia"] },
    { key: "endsOn", type: "day", names: ["Last day", "Último dia"], synonyms: ["ultimo dia", "fim", "termino", "data final", "end", "end date", "last day"] },
    { key: "applications", type: "range", names: ["Applications", "Inscrições"], synonyms: ["inscricoes", "inscricao", "applications", "application window", "periodo de inscricao"] },
    { key: "applicationCloses", type: "day", names: ["Application deadline", "Prazo de inscrição"], synonyms: ["prazo", "prazo de inscricao", "deadline", "application deadline", "inscricoes ate"] },
    { key: "city", type: "text", names: ["City", "Cidade"], max: 120, synonyms: ["cidade", "city"] },
    { key: "address", type: "text", names: ["Address", "Endereço"], max: 300, synonyms: ["endereco", "address", "local", "location", "onde"] },
    { key: "organizer", type: "text", names: ["Organizer", "Organização"], max: 160, synonyms: ["organizacao", "organizador", "organizer", "organizacao do evento"] },
    { key: "boothSize", type: "size", names: ["Table size", "Tamanho da mesa"], max: 60, synonyms: ["tamanho mesa", "tamanho da mesa", "mesa", "booth size", "table size", "tamanho do estande"] },
    { key: "applicationFee", type: "money", names: ["Application fee", "Taxa de inscrição"], synonyms: ["taxa de inscricao", "application fee"] },
    { key: "boothPrice", type: "money", names: ["Booth price", "Valor do estande"], synonyms: ["valor do estande", "valor da mesa", "booth price", "table price", "preco da mesa"] },
    { key: "applicationUrl", type: "link", names: ["Application link", "Link de inscrição"], synonyms: ["link de inscricao", "formulario", "application link", "form"] },
    { key: "rulesUrl", type: "link", names: ["Rules link", "Link do edital"], synonyms: ["edital", "link do edital", "regras", "rules", "rules link"] },
    { key: "contact", type: "contact", names: ["Contact", "Contato"], max: 200, synonyms: ["contato", "contact", "where to contact", "e-mail", "email", "instagram", "whatsapp"] },
    { key: "tags", type: "tags", names: ["Tags", "Etiquetas"], synonyms: ["tags", "etiquetas", "tipo de evento"] },
    { key: "notes", type: "text", names: ["Notes", "Notas"], max: 5000, synonyms: ["notas", "notes", "about", "sobre", "observacoes", "obs", "descricao", "description"] },
  ],
  items: [
    { key: "name", type: "text", names: ["Item", "Item"], required: true, max: 120, synonyms: ["item", "nome", "name", "produto", "product", "titulo", "title"] },
    { key: "sku", type: "text", names: ["SKU", "SKU"], max: 60, synonyms: ["sku", "codigo", "code", "ref", "referencia"] },
    { key: "size", type: "text", names: ["Size", "Tamanho"], max: 40, synonyms: ["tamanho", "size", "formato"] },
    { key: "material", type: "text", names: ["Material", "Material"], max: 40, synonyms: ["material", "papel", "paper"] },
    { key: "color", type: "text", names: ["Color", "Cor"], max: 40, synonyms: ["cor", "color", "colour"] },
    { key: "price", type: "money", names: ["Price", "Preço"], synonyms: ["preco", "price", "preco de venda", "valor de venda"] },
    { key: "cost", type: "money", names: ["Unit cost", "Custo unitário"], synonyms: ["custo", "cost", "custo unitario", "unit cost"] },
    { key: "stock", type: "count", names: ["Units at home", "Unidades em casa"], synonyms: ["estoque", "stock", "quantidade", "qtd", "qty", "em casa", "unidades", "units at home", "unidades em casa"] },
    { key: "lowStockAt", type: "count", names: ["Warn at", "Avisar com"], synonyms: ["avisar com", "minimo", "estoque minimo", "warn at", "low stock", "alerta"] },
    { key: "notes", type: "text", names: ["Notes", "Notas"], max: 1000, synonyms: ["notas", "notes", "obs", "observacoes"] },
  ],
};

/** The enum fields and the values a cell may be mapped to. */
export const importEnums = {
  kind: ledgerKinds,
  channel: ledgerChannels,
  status: eventStatuses,
} as const;
export type ImportEnum = keyof typeof importEnums;

const enumWords: Record<ImportEnum, Record<string, string[]>> = {
  kind: {
    sale: ["venda", "vendas", "sale", "sales", "receita", "entrada", "income", "credito"],
    expense: ["despesa", "despesas", "gasto", "gastos", "expense", "expenses", "saida", "custo", "compra", "debito"],
    fee: ["taxa", "taxas", "fee", "fees", "tarifa"],
    refund: ["estorno", "reembolso", "devolucao", "refund", "refunds"],
  },
  channel: {
    event: ["evento", "feira", "event", "fair", "convencao"],
    store: ["minha loja", "loja", "site", "store", "my store"],
    external_store: ["outra loja", "loja externa", "marketplace", "shopee", "elo7", "etsy", "colab55", "other store"],
    commission: ["encomenda", "comissao", "commission"],
    instagram: ["instagram", "insta", "direct", "dm"],
    other: ["outro", "outros", "other"],
  },
  status: {
    interest: ["interesse", "interessado", "interested", "talvez", "quero ir"],
    open_call: ["edital aberto", "inscricoes abertas", "open call", "aberto"],
    applied: ["aplicado", "aplicada", "inscrito", "inscrita", "applied", "enviado", "inscricao enviada"],
    awaiting_result: ["aguardando", "aguardando resultado", "awaiting", "awaiting result", "em analise"],
    approved: ["aceita", "aceito", "aprovado", "aprovada", "approved", "accepted", "selecionado", "selecionada"],
    rejected: ["recusado", "recusada", "reprovado", "reprovada", "rejeitado", "nao selecionado", "rejected", "not selected"],
    paid: ["pago", "paga", "paid", "aceita e pago", "aceito e pago", "aprovado e pago"],
    confirmed: ["confirmado", "confirmada", "confirmed", "vou"],
    attended: ["participei", "fui", "attended", "realizado", "concluido"],
    skipped: ["nao me inscrevi", "nao inscrito", "nao inscrita", "nao aplicado", "nao aplicada", "nao apliquei", "skipped", "didn t apply", "pulei", "desisti"],
    canceled: ["cancelado", "cancelada", "canceled", "cancelled"],
  },
};

/** The value an enum cell most likely means, or null when unsure. Exact
    words first (both languages and the app's own labels), then phrases
    found inside the cell. A phrase inside a longer match does not count, so
    "Não aplicado" is skipped and not applied; among the rest "paid" wins
    over "approved" ("Aceita e paga"). */
export function suggestValue(field: ImportEnum, raw: string): string | null {
  const n = normalize(raw);
  if (!n) return null;
  const names: Record<string, [string, string]> =
    field === "kind" ? ledgerKindNames : field === "channel" ? ledgerChannelNames : eventStatusNames;
  for (const value of importEnums[field]) {
    const words = [value, value.replace(/_/g, " "), ...names[value].map(normalize), ...enumWords[field][value]];
    if (words.includes(n)) return value;
  }
  const priority: readonly string[] = field === "status" ? ["paid", "rejected", "canceled", "skipped", "confirmed", "approved", "attended", "awaiting_result", "applied", "open_call", "interest"] : importEnums[field];
  const padded = " " + n + " ";
  const found = priority.flatMap((value) => enumWords[field][value].filter((w) => padded.includes(" " + w + " ")).map((w) => ({ value, w })));
  const kept = found.filter((a) => !found.some((b) => b.w.length > a.w.length && (" " + b.w + " ").includes(" " + a.w + " ")));
  return kept[0]?.value ?? null;
}

export const importMapping = z.object({
  /** Field key → column header. */
  columns: z.record(z.string().max(40), z.string().min(1).max(200)),
  /** Enum field → normalized cell value → enum value chosen by the artist. */
  values: z.record(z.string().max(40), z.record(z.string().max(200), z.string().max(40))).default({}),
  dateOrder: z.enum(["dmy", "mdy"]).default("dmy"),
  /** Entries: the type when there is no type column or the cell is blank. */
  kind: z.enum(ledgerKinds).default("sale"),
  /** Entries: a negative amount is an expense (bank statements). */
  negativeIsExpense: z.boolean().default(true),
  channel: z.enum(ledgerChannels).default("other"),
  /** Events: the status when there is no status column or it is blank. */
  status: z.enum(eventStatuses).default("interest"),
});
export type ImportMapping = z.infer<typeof importMapping>;

/** Checks that the mapping only names fields of `target`, each once, and
    that the required fields have a column. */
export function mappingProblem(target: ImportTarget, m: ImportMapping): string | null {
  const keys = new Set(importFields[target].map((f) => f.key));
  if (Object.keys(m.columns).some((k) => !keys.has(k))) return "unknown_field";
  for (const f of importFields[target]) if (f.required && !m.columns[f.key]) return "missing_" + f.key;
  for (const [field, map] of Object.entries(m.values)) {
    if (!(field in importEnums)) return "unknown_field";
    const allowed: readonly string[] = importEnums[field as ImportEnum];
    if (Object.values(map).some((v) => !allowed.includes(v))) return "unknown_value";
  }
  return null;
}

/** Suggests a column for each field: an exact header first, then a header
    that contains the synonym. Each column is used once. */
export function suggestMapping(target: ImportTarget, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const used = new Set<string>();
  const norm = headers.map((h) => normalize(h).replace(/[.:]+$/, ""));
  const fields = importFields[target];
  const words = (f: ImportField) => [...f.synonyms, normalize(f.names[0]), normalize(f.names[1])];
  for (const pass of ["exact", "contains"] as const)
    for (const f of fields) {
      if (out[f.key]) continue;
      const i = norm.findIndex(
        (h, i) => !used.has(headers[i]) && words(f).some((w) => (pass === "exact" ? h === w : w.length > 3 && (" " + h + " ").includes(" " + w + " "))),
      );
      if (i >= 0) {
        out[f.key] = headers[i];
        used.add(headers[i]);
      }
    }
  return out;
}

/** The cells of one row keyed by field, as sent to the server. */
export function mapRow(columns: Record<string, string>, headers: string[], row: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [field, header] of Object.entries(columns)) {
    const i = headers.indexOf(header);
    if (i >= 0) out[field] = (row[i] ?? "").trim();
  }
  return out;
}

export type EntryRecord = {
  kind: LedgerKind;
  occurredOn: string;
  amount: number;
  quantity: number | null;
  channel: LedgerChannel;
  event: string;
  description: string;
  category: string;
};
export type EventRecord = {
  name: string;
  status: EventStatus;
  startsOn: string | null;
  endsOn: string | null;
  startTime: string | null;
  endTime: string | null;
  applicationOpens: string | null;
  applicationCloses: string | null;
  city: string;
  address: string;
  organizer: string;
  boothSize: string;
  applicationFee: number | null;
  boothPrice: number | null;
  applicationUrl: string;
  rulesUrl: string;
  contact: string;
  tags: string[];
  notes: string;
};
export type ItemRecord = {
  name: string;
  sku: string;
  options: { size?: string; material?: string; color?: string };
  priceCents: number | null;
  costCents: number | null;
  stock: number;
  lowStockAt: number | null;
  notes: string;
};
export type ImportRecord = EntryRecord | EventRecord | ItemRecord;

/** A row's result: the record, and the optional fields left out because
    their cell did not hold that kind of value (e.g. "Hotel Nikkey" as a
    table size); or the error that keeps the row out. */
export type RowResult =
  | { ok: true; record: ImportRecord; warnings: string[] }
  | { ok: false; error: string };

const MAX_CELL = 5000;

/** Parses and validates one mapped row for `target`. */
export function parseRow(target: ImportTarget, m: ImportMapping, data: Record<string, string>): RowResult {
  const warnings: string[] = [];
  const fields = new Map(importFields[target].map((f) => [f.key, f]));
  const cell = (k: string) => (data[k] ?? "").trim();
  if (Object.values(data).some((v) => v.length > MAX_CELL)) return { ok: false, error: "cell_too_long" };
  const fail = (code: string, k: string): RowResult => ({ ok: false, error: code + ":" + k });
  // Optional cells that cannot be read are left out with a warning.
  const optional = <T>(k: string, parse: (s: string) => T | null | undefined): T | null => {
    const v = parse(cell(k));
    if (v === undefined) {
      warnings.push(k);
      return null;
    }
    return v;
  };
  const text = (k: string) => {
    const s = cell(k);
    const max = fields.get(k)?.max ?? 300;
    if (s.length > max) warnings.push(k);
    return s.slice(0, max);
  };
  const choose = <T extends string>(field: ImportEnum, k: string, fallback: T | null): T | null | undefined => {
    const raw = cell(k);
    if (!raw) return fallback;
    const picked = m.values[field]?.[normalize(raw)] ?? suggestValue(field, raw);
    return (picked as T | null) ?? undefined;
  };

  if (target === "entries") {
    const occurredOn = parseDay(cell("occurredOn"), m.dateOrder);
    if (!occurredOn) return fail(occurredOn === null ? "required" : "invalid_date", "occurredOn");
    const signed = parseMoney(cell("amount"));
    if (signed === null) return fail("required", "amount");
    if (signed === undefined || signed === 0 || Math.abs(signed) > 100_000_000) return fail("invalid_amount", "amount");
    let kind = choose<LedgerKind>("kind", "kind", null);
    if (kind === undefined) return fail("unknown_value", "kind");
    if (kind === null) kind = signed < 0 && m.negativeIsExpense ? "expense" : m.kind;
    if (signed < 0 && !m.negativeIsExpense && !cell("kind")) return fail("invalid_amount", "amount");
    const quantity = optional("quantity", parseCount);
    const channel = choose<LedgerChannel>("channel", "channel", m.channel);
    if (channel === undefined) warnings.push("channel");
    const event = text("event");
    return {
      ok: true,
      warnings,
      record: {
        kind,
        occurredOn,
        amount: Math.abs(signed),
        quantity: quantity && quantity > 0 && quantity <= 100_000 ? quantity : null,
        channel: event ? "event" : (channel ?? m.channel),
        event,
        description: text("description"),
        category: text("category"),
      },
    };
  }

  if (target === "events") {
    const name = text("name");
    if (!name) return fail("required", "name");
    let status = choose<EventStatus>("status", "status", m.status);
    if (status === undefined) {
      warnings.push("status");
      status = m.status;
    }
    const dates = optional("dates", (s) => parseRange(s, m.dateOrder));
    const apps = optional("applications", (s) => parseRange(s, m.dateOrder));
    let endsOn = dates?.end ?? null;
    if (data.endsOn !== undefined && !endsOn) endsOn = optional("endsOn", (s) => parseDay(s, m.dateOrder));
    const startsOn = dates?.start ?? null;
    if (endsOn && (!startsOn || endsOn < startsOn)) {
      warnings.push("endsOn");
      endsOn = null;
    }
    if (endsOn === startsOn) endsOn = null;
    let applicationCloses = apps ? (apps.end ?? apps.start) : null;
    const applicationOpens = apps?.end ? apps.start : null;
    if (data.applicationCloses !== undefined && !applicationCloses)
      applicationCloses = optional("applicationCloses", (s) => parseDay(s, m.dateOrder));
    const money = (k: string) => {
      const v = optional(k, parseMoney);
      if (v !== null && (v < 0 || v > 100_000_000)) {
        warnings.push(k);
        return null;
      }
      return v;
    };
    // Data typed in the wrong column: a contact needs a letter, an @ or a
    // phone number; a table size needs a number.
    const contact = optional("contact", (s) => (!s ? null : /[a-z@]/i.test(s) || (s.match(/\d/g)?.length ?? 0) >= 8 ? s.slice(0, 200) : undefined));
    const boothSize = optional("boothSize", (s) => (!s ? null : /\d/.test(s) && s.length <= 60 ? s : undefined));
    const tags = cell("tags")
      .split(/[,;|]/)
      .map((t) => t.trim().slice(0, 40))
      .filter(Boolean);
    const uniqueTags = [...new Map(tags.map((t) => [t.toLowerCase(), t])).values()];
    if (uniqueTags.length > 12) warnings.push("tags");
    return {
      ok: true,
      warnings,
      record: {
        name,
        status: status ?? m.status,
        startsOn,
        endsOn,
        startTime: dates?.startTime ?? null,
        endTime: dates?.startTime && dates.endTime && (endsOn || dates.endTime > dates.startTime) ? dates.endTime : null,
        applicationOpens,
        applicationCloses,
        city: text("city"),
        address: text("address"),
        organizer: text("organizer"),
        boothSize: boothSize ?? "",
        applicationFee: money("applicationFee"),
        boothPrice: money("boothPrice"),
        applicationUrl: optional("applicationUrl", parseLink) ?? "",
        rulesUrl: optional("rulesUrl", parseLink) ?? "",
        contact: contact ?? "",
        tags: uniqueTags.slice(0, 12),
        notes: text("notes"),
      },
    };
  }

  const name = text("name");
  if (!name) return fail("required", "name");
  const count = (k: string, max: number) => {
    const v = optional(k, parseCount);
    if (v !== null && v > max) {
      warnings.push(k);
      return null;
    }
    return v;
  };
  const price = optional("price", parseMoney);
  const cost = optional("cost", parseMoney);
  const positive = (k: string, v: number | null) => {
    if (v !== null && (v < 0 || v > 100_000_000)) {
      warnings.push(k);
      return null;
    }
    return v;
  };
  const options = Object.fromEntries((["size", "material", "color"] as const).map((k) => [k, text(k)]).filter(([, v]) => v));
  return {
    ok: true,
    warnings,
    record: {
      name,
      sku: text("sku"),
      options,
      priceCents: positive("price", price),
      costCents: positive("cost", cost),
      stock: count("stock", 1_000_000) ?? 0,
      lowStockAt: count("lowStockAt", 1_000_000),
      notes: text("notes"),
    },
  };
}

// ---------------------------------------------------------------- dedup

/** FNV-1a, 64 bits, as 16 hex digits: the same in the browser and Node. */
export function fnv64(text: string): string {
  let h = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(text);
  for (const b of bytes) h = BigInt.asUintN(64, (h ^ BigInt(b)) * 0x100000001b3n);
  return h.toString(16).padStart(16, "0");
}

const canonical = (v: unknown): string =>
  Array.isArray(v)
    ? "[" + v.map(canonical).join(",") + "]"
    : v && typeof v === "object"
      ? "{" + Object.keys(v).sort().map((k) => JSON.stringify(k) + ":" + canonical((v as Record<string, unknown>)[k])).join(",") + "}"
      : JSON.stringify(v ?? null);

/** What makes two rows "the same" for each target.
    - Entries: the whole record. Identical rows in one file are all kept
      (two equal sales on one day happen); re-importing the file skips them,
      because each copy is numbered (see the server).
    - Events: name and first day.
    - Items: name and variant options. */
export function dedupKey(target: ImportTarget, r: ImportRecord): string {
  if (target === "events") {
    const e = r as EventRecord;
    return fnv64("event|" + normalize(e.name) + "|" + (e.startsOn ?? ""));
  }
  if (target === "items") {
    const i = r as ItemRecord;
    return fnv64("item|" + normalize(i.name) + "|" + canonical(Object.fromEntries(Object.entries(i.options).map(([k, v]) => [k, normalize(v ?? "")]))));
  }
  return fnv64("entry|" + canonical(r));
}

// ---------------------------------------------------------------- API types

export const importPlan = z.object({
  target: z.enum(importTargets),
  source: z.enum(importSources),
  fileName: z.string().trim().max(200).default(""),
  mapping: importMapping,
  rowsTotal: z.int().min(1).max(50_000),
});
export const importRows = z.object({
  rows: z
    .array(z.object({ rowNo: z.int().min(1), data: z.record(z.string().max(40), z.string().max(MAX_CELL)) }))
    .min(1)
    .max(IMPORT_BATCH),
});
export const mappingCreate = z.object({ name: z.string().trim().min(1).max(80), target: z.enum(importTargets), mapping: importMapping });

export type ImportStatus = "planned" | "staged" | "confirmed" | "expired";
export type ImportOutcome = "ok" | "dup" | "error" | "imported";
export type LedgerImport = {
  id: string;
  target: ImportTarget;
  source: ImportSource;
  fileName: string;
  status: ImportStatus;
  rowsTotal: number;
  rowsReceived: number;
  rowsOk: number;
  rowsDup: number;
  rowsError: number;
  rowsWarned: number;
  rowsImported: number;
  expiresAt: string;
  createdAt: string;
  confirmedAt: string | null;
};
export type ImportRow = {
  rowNo: number;
  data: Record<string, string>;
  outcome: ImportOutcome;
  error: string | null;
  warnings: string[];
};
export type SavedMapping = { id: string; name: string; target: ImportTarget; mapping: ImportMapping; createdAt: string };
/** Saved mappings and what the plan allows (GET …/ledger/mappings). */
export type ImportAllowance = { mappings: SavedMapping[]; limit: number; formats: "csv" | "all"; importRows: number };
