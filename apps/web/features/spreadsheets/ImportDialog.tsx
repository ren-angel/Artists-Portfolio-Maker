"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Check, FileSpreadsheet, Upload, X } from "lucide-react";
import {
  eventStatusNames,
  IMPORT_BATCH,
  importEnums,
  importFields,
  importMapping,
  ledgerChannelNames,
  ledgerKindNames,
  mapRow,
  normalize,
  parseRow,
  suggestMapping,
  suggestValue,
  type ImportAllowance,
  type ImportEnum,
  type ImportMapping,
  type ImportRow,
  type ImportTarget,
  type LedgerImport,
} from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import { message, type Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";
import { readSpreadsheet, type Sheet } from "./read-file";

/* Import from a spreadsheet: pick a file (read in the browser), match its
   columns to fields with a live preview, send the rows so the server checks
   them and marks duplicates, review, then confirm. Nothing is saved before
   the confirmation. */

const targetNames: Record<ImportTarget, [string, string]> = {
  entries: ["Import sales and expenses", "Importar vendas e despesas"],
  events: ["Import events", "Importar eventos"],
  items: ["Import stock", "Importar estoque"],
};
const enumNames: Record<ImportEnum, Record<string, [string, string]>> = { kind: ledgerKindNames, channel: ledgerChannelNames, status: eventStatusNames };
const selectBase = "rounded-xl border border-ink/15 bg-ivory px-3 py-2 text-[12.5px]";
const select = "w-full " + selectBase;

/** "invalid_date:occurredOn" → "Date not understood: Date". */
export function rowError(l: Lang, target: ImportTarget, error: string) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [code, key] = error.split(":");
  const field = importFields[target].find((f) => f.key === key)?.names[l === "en" ? 0 : 1] ?? key ?? "";
  if (code === "required") return tr("Missing: ", "Faltando: ") + field;
  if (code === "invalid_date") return tr("Date not understood: ", "Data não reconhecida: ") + field;
  if (code === "invalid_amount") return tr("Amount not understood: ", "Valor não reconhecido: ") + field;
  if (code === "unknown_value") return tr("Unknown value in ", "Valor desconhecido em ") + field;
  if (code === "cell_too_long") return tr("A cell is too long", "Uma célula é longa demais");
  return error;
}
const fieldName = (l: Lang, target: ImportTarget, key: string) => importFields[target].find((f) => f.key === key)?.names[l === "en" ? 0 : 1] ?? key;

type Step = "file" | "map" | "review" | "done";

export function ImportDialog({ l, site, target, onClose, onDone, onUpgrade }: {
  l: Lang;
  site: string;
  target: ImportTarget;
  onClose: () => void;
  onDone: () => void;
  onUpgrade?: () => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const base = "/sites/" + site + "/ledger";
  const [step, setStep] = useState<Step>("file");
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [mapping, setMapping] = useState<ImportMapping>(() => importMapping.parse({ columns: {} }));
  const [allow, setAllow] = useState<ImportAllowance | null>(null);
  const [imp, setImp] = useState<LedgerImport | null>(null);
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [show, setShow] = useState<"error" | "warned" | "dup">("error");
  const [progress, setProgress] = useState<number | null>(null);
  const [saveName, setSaveName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => void api<ImportAllowance>(base + "/mappings").then(setAllow, () => undefined), [base]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [busy, onClose]);

  const fields = importFields[target];
  const paid = allow?.formats === "all";
  const saved = (allow?.mappings ?? []).filter((m) => m.target === target);
  const tooBig = !!sheet && !!allow && sheet.rows.length > allow.importRows;
  const locked = !!sheet && !!allow && sheet.source !== "csv" && !paid;

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setBusy(true);
    try {
      const s = await readSpreadsheet(file);
      setSheet(s);
      setMapping(importMapping.parse({ columns: suggestMapping(target, s.headers) }));
      setStep("map");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  // The whole file parsed locally with the current mapping.
  const local = useMemo(() => {
    if (!sheet) return null;
    const results = sheet.rows.map((r) => parseRow(target, mapping, mapRow(mapping.columns, sheet.headers, r)));
    return {
      results,
      ok: results.filter((r) => r.ok).length,
      warned: results.filter((r) => r.ok && r.warnings.length).length,
      errors: results.filter((r) => !r.ok).length,
    };
  }, [sheet, mapping, target]);

  const missing = fields.filter((f) => f.required && !mapping.columns[f.key]);
  const unused = sheet ? sheet.headers.filter((h) => !Object.values(mapping.columns).includes(h)) : [];
  const setColumn = (key: string, header: string) =>
    setMapping((m) => {
      const columns = { ...m.columns };
      for (const [k, h] of Object.entries(columns)) if (h === header && header) delete columns[k];
      if (header) columns[key] = header;
      else delete columns[key];
      return { ...m, columns };
    });
  const sample = (header: string) => sheet?.rows.find((r) => r[sheet.headers.indexOf(header)]?.trim())?.[sheet.headers.indexOf(header)] ?? "";
  const distinct = (key: string) => {
    if (!sheet || !mapping.columns[key]) return [];
    const i = sheet.headers.indexOf(mapping.columns[key]);
    return [...new Map(sheet.rows.map((r) => r[i]?.trim()).filter(Boolean).map((v) => [normalize(v), v])).entries()].slice(0, 30);
  };
  const setValue = (field: ImportEnum, raw: string, value: string) =>
    setMapping((m) => {
      const map = { ...(m.values[field] ?? {}) };
      if (value) map[raw] = value;
      else delete map[raw];
      return { ...m, values: { ...m.values, [field]: map } };
    });

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const loadRows = async (id: string, which: typeof show) => {
    const r = await api<{ import: LedgerImport; rows: ImportRow[] }>(base + "/imports/" + id + "?outcome=" + which);
    setImp(r.import);
    setRows(r.rows);
  };

  const check = () =>
    run(async () => {
      if (!sheet) return;
      const planned = await api<LedgerImport>(base + "/imports", "POST", {
        target,
        source: sheet.source,
        fileName: sheet.fileName,
        mapping,
        rowsTotal: sheet.rows.length,
      });
      setProgress(0);
      for (let i = 0; i < sheet.rows.length; i += IMPORT_BATCH) {
        const batch = sheet.rows.slice(i, i + IMPORT_BATCH).map((r, j) => ({ rowNo: i + j + 1, data: mapRow(mapping.columns, sheet.headers, r) }));
        await api(base + "/imports/" + planned.id + "/rows", "POST", { rows: batch });
        setProgress(Math.min(1, (i + IMPORT_BATCH) / sheet.rows.length));
      }
      const first = await api<{ import: LedgerImport; rows: ImportRow[] }>(base + "/imports/" + planned.id + "?outcome=error");
      const which = first.import.rowsError ? "error" : first.import.rowsWarned ? "warned" : "dup";
      setShow(which);
      await loadRows(planned.id, which);
      setStep("review");
    });

  const back = () =>
    run(async () => {
      if (imp) await api(base + "/imports/" + imp.id, "DELETE");
      setImp(null);
      setStep("map");
    });

  const confirm = () =>
    run(async () => {
      if (!imp) return;
      setImp(await api<LedgerImport>(base + "/imports/" + imp.id + "/confirm", "POST", {}));
      setStep("done");
      onDone();
    });

  const saveMapping = () =>
    run(async () => {
      await api(base + "/mappings", "POST", { name: saveName.trim(), target, mapping });
      setSaveName("");
      setAllow(await api<ImportAllowance>(base + "/mappings"));
    });

  const close = () => {
    if (imp && step === "review") void api(base + "/imports/" + imp.id, "DELETE").catch(() => undefined);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center p-2 sm:items-center sm:p-6" role="dialog" aria-modal="true" aria-labelledby="import-title">
      <button type="button" aria-label={tr("Close", "Fechar")} className="absolute inset-0 bg-ink/45 backdrop-blur-sm" onClick={() => !busy && close()} />
      <div className="u-pop relative flex max-h-[92vh] w-full max-w-[920px] flex-col overflow-hidden rounded-[1.5rem] border border-ink/10 bg-ivory shadow-2xl">
        <header className="flex items-start gap-3 border-b border-ink/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="import-title" className="font-display text-[19px] font-semibold tracking-tight">{tr(...targetNames[target])}</h2>
            <ol className="mt-1 flex flex-wrap gap-x-3 text-[11.5px] text-ink/45" aria-label={tr("Steps", "Etapas")}>
              {(
                [
                  ["file", tr("1. File", "1. Arquivo")],
                  ["map", tr("2. Columns", "2. Colunas")],
                  ["review", tr("3. Review", "3. Revisão")],
                  ["done", tr("4. Done", "4. Pronto")],
                ] as const
              ).map(([s, name]) => (
                <li key={s} aria-current={step === s ? "step" : undefined} className={cn(step === s && "font-semibold text-ink")}>{name}</li>
              ))}
            </ol>
          </div>
          <button type="button" onClick={close} disabled={busy} aria-label={tr("Close", "Fechar")} className="rounded-full p-2 text-ink/50 hover:bg-ink/5 hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </header>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {error && <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">{message(l, error)}</p>}

          {step === "file" && (
            <section aria-label={tr("Choose a file", "Escolha um arquivo")} className="space-y-3">
              <label
                className="flex cursor-pointer flex-col items-center gap-2 rounded-[1.2rem] border border-dashed border-ink/25 bg-paper/60 px-6 py-10 text-center hover:border-ink/50"
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  void pick(e.dataTransfer.files[0]);
                }}
              >
                <Upload className="h-6 w-6 text-ink/50" />
                <span className="text-[14px] font-medium">{busy ? tr("Reading…", "Lendo…") : tr("Choose or drop a spreadsheet", "Escolha ou solte uma planilha")}</span>
                <span className="text-[12px] text-ink/55">
                  {paid
                    ? tr("CSV, Excel (.xlsx) or a Notion export (.zip).", "CSV, Excel (.xlsx) ou uma exportação do Notion (.zip).")
                    : tr("CSV from Excel, Google Sheets or Notion. Excel files and Notion ZIPs come with the paid plans.", "CSV do Excel, Google Planilhas ou Notion. Arquivos do Excel e ZIP do Notion vêm com os planos pagos.")}
                </span>
                <input
                  ref={fileRef}
                  type="file"
                  className="sr-only"
                  aria-label={tr("Spreadsheet file", "Arquivo da planilha")}
                  accept=".csv,.tsv,.txt,.xlsx,.zip,text/csv"
                  disabled={busy}
                  onChange={(e) => void pick(e.currentTarget.files?.[0])}
                />
              </label>
              <p className="text-[12px] text-ink/55">
                {tr(
                  "The file is read on this device. You choose which column is which, see what will be imported, and nothing is saved until you confirm.",
                  "O arquivo é lido neste aparelho. Você escolhe qual coluna é qual, vê o que vai entrar, e nada é salvo antes de você confirmar.",
                )}
                {allow && " " + tr(`Up to ${allow.importRows.toLocaleString("en")} rows per import.`, `Até ${allow.importRows.toLocaleString("pt-BR")} linhas por importação.`)}
              </p>
            </section>
          )}

          {step === "map" && sheet && local && (
            <>
              <p className="flex items-center gap-2 text-[12.5px] text-ink/65">
                <FileSpreadsheet className="h-4 w-4" /> {sheet.fileName} · {tr(`${sheet.rows.length} rows`, `${sheet.rows.length} linhas`)}
                <button type="button" className="ml-auto underline underline-offset-2" onClick={() => setStep("file")}>{tr("Other file", "Outro arquivo")}</button>
              </p>
              {(locked || tooBig) && (
                <p role="alert" className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/75">
                  {locked ? message(l, "plan_required") : message(l, "import_too_large")}{" "}
                  {onUpgrade && (
                    <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>{tr("See plans", "Ver planos")}</button>
                  )}
                  {locked && " " + tr("Or save the sheet as CSV and import that.", "Ou salve a planilha como CSV e importe esse arquivo.")}
                </p>
              )}
              {saved.length > 0 && (
                <label className="block max-w-xs">
                  <span className={label}>{tr("Saved mapping", "Mapeamento salvo")}</span>
                  <select
                    className={select}
                    defaultValue=""
                    onChange={(e) => {
                      const m = saved.find((s) => s.id === e.target.value);
                      if (m) setMapping(importMapping.parse({ ...m.mapping, columns: Object.fromEntries(Object.entries(m.mapping.columns).filter(([, h]) => sheet.headers.includes(h))) }));
                    }}
                  >
                    <option value="">{tr("Choose…", "Escolha…")}</option>
                    {saved.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                </label>
              )}

              <section aria-label={tr("Columns", "Colunas")} className="overflow-x-auto rounded-[1.2rem] border border-ink/10">
                <table className="w-full text-[12.5px]">
                  <thead className="bg-paper/70 text-left text-[10px] uppercase tracking-[0.14em] text-ink/45">
                    <tr>
                      <th className="px-3 py-2 font-semibold">{tr("Field", "Campo")}</th>
                      <th className="px-3 py-2 font-semibold">{tr("Column in your file", "Coluna no seu arquivo")}</th>
                      <th className="px-3 py-2 font-semibold">{tr("First value", "Primeiro valor")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {fields.map((f) => (
                      <tr key={f.key} className="border-t border-ink/10">
                        <th scope="row" className="px-3 py-2 text-left font-medium">
                          {f.names[l === "en" ? 0 : 1]}
                          {f.required && <span className="text-coral"> *</span>}
                        </th>
                        <td className="px-3 py-1.5">
                          <select
                            aria-label={tr("Column for ", "Coluna para ") + f.names[l === "en" ? 0 : 1]}
                            className={select}
                            value={mapping.columns[f.key] ?? ""}
                            onChange={(e) => setColumn(f.key, e.target.value)}
                          >
                            <option value="">{tr("— Leave out —", "— Deixar de fora —")}</option>
                            {sheet.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                          </select>
                        </td>
                        <td className="max-w-[260px] truncate px-3 py-2 text-ink/55">{mapping.columns[f.key] ? sample(mapping.columns[f.key]) : ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
              {unused.length > 0 && (
                <p className="text-[12px] text-ink/55">{tr("Not imported: ", "Não importadas: ")}{unused.join(", ")}</p>
              )}
              {target === "events" && (
                <p className="text-[12px] text-ink/55">
                  {tr(
                    "A column like \"Fee\" can be the application fee or the booth price: pick the field it really is.",
                    "Uma coluna como \"Valor da inscrição\" pode ser a taxa de inscrição ou o valor do estande: escolha o campo que ela é de verdade.",
                  )}
                </p>
              )}

              {(Object.keys(importEnums) as ImportEnum[])
                .filter((k) => fields.some((f) => f.key === k) && mapping.columns[k])
                .map((k) => (
                  <section key={k} aria-label={tr("Values of ", "Valores de ") + fieldName(l, target, k)} className="space-y-2">
                    <h3 className={label}>{tr("Values of ", "Valores de ") + fieldName(l, target, k)}</h3>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {distinct(k).map(([n, raw]) => (
                        <label key={n} className="flex items-center gap-2 text-[12.5px]">
                          <span className="min-w-0 flex-1 truncate font-medium" title={raw}>{raw}</span>
                          <span aria-hidden>→</span>
                          <select
                            aria-label={raw}
                            className={cn(selectBase, "w-44 shrink-0")}
                            value={mapping.values[k]?.[n] ?? suggestValue(k, raw) ?? ""}
                            onChange={(e) => setValue(k, n, e.target.value)}
                          >
                            <option value="">{tr("Not sure", "Não sei")}</option>
                            {importEnums[k].map((v) => <option key={v} value={v}>{enumNames[k][v][l === "en" ? 0 : 1]}</option>)}
                          </select>
                        </label>
                      ))}
                    </div>
                  </section>
                ))}

              <section aria-label={tr("Options", "Opções")} className="grid gap-3 sm:grid-cols-3">
                <label>
                  <span className={label}>{tr("Dates are written", "As datas estão como")}</span>
                  <select className={select} value={mapping.dateOrder} onChange={(e) => setMapping((m) => ({ ...m, dateOrder: e.target.value as "dmy" | "mdy" }))}>
                    <option value="dmy">{tr("day/month/year", "dia/mês/ano")}</option>
                    <option value="mdy">{tr("month/day/year", "mês/dia/ano")}</option>
                  </select>
                </label>
                {target === "entries" && (
                  <>
                    <label>
                      <span className={label}>{tr("Type when blank", "Tipo quando vazio")}</span>
                      <select className={select} value={mapping.kind} onChange={(e) => setMapping((m) => ({ ...m, kind: e.target.value as ImportMapping["kind"] }))}>
                        {importEnums.kind.map((v) => <option key={v} value={v}>{ledgerKindNames[v][l === "en" ? 0 : 1]}</option>)}
                      </select>
                    </label>
                    <label>
                      <span className={label}>{tr("Channel when blank", "Canal quando vazio")}</span>
                      <select className={select} value={mapping.channel} onChange={(e) => setMapping((m) => ({ ...m, channel: e.target.value as ImportMapping["channel"] }))}>
                        {importEnums.channel.map((v) => <option key={v} value={v}>{ledgerChannelNames[v][l === "en" ? 0 : 1]}</option>)}
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-[12.5px] text-ink/70 sm:col-span-3">
                      <input type="checkbox" checked={mapping.negativeIsExpense} onChange={(e) => setMapping((m) => ({ ...m, negativeIsExpense: e.target.checked }))} />
                      {tr("Negative amounts are expenses (bank statements)", "Valores negativos são despesas (extrato do banco)")}
                    </label>
                  </>
                )}
                {target === "events" && (
                  <label>
                    <span className={label}>{tr("Status when blank", "Status quando vazio")}</span>
                    <select className={select} value={mapping.status} onChange={(e) => setMapping((m) => ({ ...m, status: e.target.value as ImportMapping["status"] }))}>
                      {importEnums.status.map((v) => <option key={v} value={v}>{eventStatusNames[v][l === "en" ? 0 : 1]}</option>)}
                    </select>
                  </label>
                )}
              </section>

              <section aria-label={tr("Preview", "Prévia")} className="space-y-2">
                <h3 className={label}>{tr("Preview", "Prévia")}</h3>
                <p className="text-[12.5px]" role="status">
                  {tr(`${local.ok} ready`, `${local.ok} prontas`)}
                  {local.warned > 0 && " · " + tr(`${local.warned} with a cell left out`, `${local.warned} com uma célula deixada de fora`)}
                  {local.errors > 0 && " · " + tr(`${local.errors} with errors (skipped)`, `${local.errors} com erro (ficam de fora)`)}
                </p>
                <ul className="divide-y divide-ink/10 rounded-[1.2rem] border border-ink/10 text-[12px]">
                  {local.results.slice(0, 5).map((r, i) => (
                    <li key={i} className="flex gap-3 px-3 py-2">
                      <span className="w-10 shrink-0 text-ink/40">#{i + 1}</span>
                      {r.ok ? (
                        <span className="min-w-0 flex-1 truncate">
                          {summary(l, target, r.record)}
                          {r.warnings.length > 0 && <span className="text-ink/50"> · {tr("left out: ", "fora: ")}{r.warnings.map((w) => fieldName(l, target, w)).join(", ")}</span>}
                        </span>
                      ) : (
                        <span className="text-coral">{rowError(l, target, r.error)}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              {paid && allow && allow.limit > 0 && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-[200px] flex-1">
                    <span className={label}>{tr("Save this mapping as", "Salvar este mapeamento como")}</span>
                    <input className={input} value={saveName} maxLength={80} onChange={(e) => setSaveName(e.target.value)} placeholder={tr("e.g. My Notion fairs", "ex.: Minhas feiras do Notion")} />
                  </label>
                  <button type="button" className={ghostPill} disabled={busy || !saveName.trim()} onClick={() => void saveMapping()}>{tr("Save mapping", "Salvar mapeamento")}</button>
                </div>
              )}
            </>
          )}

          {step === "review" && imp && (
            <>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {(
                  [
                    ["ok", tr("To import", "Para importar"), imp.rowsOk],
                    ["dup", tr("Already there", "Já existem"), imp.rowsDup],
                    ["error", tr("With errors", "Com erro"), imp.rowsError],
                    ["warned", tr("Cell left out", "Célula de fora"), imp.rowsWarned],
                  ] as const
                ).map(([k, name, n]) => (
                  <div key={k} className="rounded-xl bg-paper/70 px-3 py-2">
                    <dt className="text-[11px] text-ink/55">{name}</dt>
                    <dd className="font-display text-[20px] font-semibold">{n}</dd>
                  </div>
                ))}
              </dl>
              <div className="flex flex-wrap gap-2" role="group" aria-label={tr("Show rows", "Mostrar linhas")}>
                {(
                  [
                    ["error", tr("Errors", "Erros")],
                    ["warned", tr("Cells left out", "Células de fora")],
                    ["dup", tr("Already there", "Já existem")],
                  ] as const
                ).map(([k, name]) => (
                  <button key={k} type="button" aria-pressed={show === k} className={show === k ? inkPill : ghostPill} onClick={() => void run(async () => { setShow(k); await loadRows(imp.id, k); })}>
                    {name}
                  </button>
                ))}
              </div>
              <ul aria-label={tr("Rows", "Linhas")} className="divide-y divide-ink/10 rounded-[1.2rem] border border-ink/10 text-[12px]">
                {rows.length === 0 && <li className="px-3 py-3 text-ink/50">{tr("None.", "Nenhuma.")}</li>}
                {rows.map((r) => (
                  <li key={r.rowNo} className="flex gap-3 px-3 py-2">
                    <span className="w-14 shrink-0 text-ink/40">{tr("Row", "Linha")} {r.rowNo + 1}</span>
                    <span className="min-w-0 flex-1 truncate">{Object.values(r.data).filter(Boolean).slice(0, 4).join(" · ")}</span>
                    <span className={cn("shrink-0", r.outcome === "error" ? "text-coral" : "text-ink/55")}>
                      {r.error ? rowError(l, target, r.error) : r.outcome === "dup" ? tr("already there", "já existe") : tr("left out: ", "fora: ") + r.warnings.map((w) => fieldName(l, target, w)).join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="text-[12px] text-ink/55">
                {tr("Row numbers count the header as row 1, as in your spreadsheet.", "Os números contam o cabeçalho como linha 1, como na sua planilha.")}
              </p>
            </>
          )}

          {step === "done" && imp && (
            <p role="status" className="flex items-center gap-2 rounded-xl bg-mint/30 px-4 py-3 text-[13px]">
              <Check className="h-4 w-4" /> {tr(`Imported ${imp.rowsImported} rows.`, `${imp.rowsImported} linhas importadas.`)}
              {imp.rowsDup > 0 && " " + tr(`${imp.rowsDup} were already there.`, `${imp.rowsDup} já existiam.`)}
            </p>
          )}
        </div>

        <footer className="flex flex-wrap items-center gap-2 border-t border-ink/10 px-5 py-3">
          {progress !== null && (
            <span role="status" className="text-[12px] text-ink/55">{tr("Checking rows… ", "Conferindo linhas… ")}{Math.round(progress * 100)}%</span>
          )}
          {step === "map" && (
            <>
              {missing.length > 0 && (
                <span className="flex items-center gap-1 text-[12px] text-ink/60">
                  <AlertTriangle className="h-3.5 w-3.5" /> {tr("Choose a column for: ", "Escolha uma coluna para: ")}{missing.map((f) => f.names[l === "en" ? 0 : 1]).join(", ")}
                </span>
              )}
              <button type="button" className={cn(inkPill, "ml-auto")} disabled={busy || missing.length > 0 || locked || tooBig || !local?.ok} onClick={() => void check()}>
                {tr(`Check ${sheet?.rows.length ?? 0} rows`, `Conferir ${sheet?.rows.length ?? 0} linhas`)}
              </button>
            </>
          )}
          {step === "review" && imp && (
            <>
              <button type="button" className={ghostPill} disabled={busy} onClick={() => void back()}>{tr("Back to columns", "Voltar às colunas")}</button>
              <button type="button" className={cn(inkPill, "ml-auto")} disabled={busy || imp.rowsOk === 0} onClick={() => void confirm()}>
                {tr(`Import ${imp.rowsOk} rows`, `Importar ${imp.rowsOk} linhas`)}
              </button>
            </>
          )}
          {(step === "file" || step === "done") && (
            <button type="button" className={cn(inkPill, "ml-auto")} onClick={onClose}>{step === "done" ? tr("Done", "Concluir") : tr("Cancel", "Cancelar")}</button>
          )}
        </footer>
      </div>
    </div>
  );
}

/** One line describing a parsed record, for the preview. */
function summary(l: Lang, target: ImportTarget, r: unknown) {
  const money = (c: number | null) => (c === null ? "" : (c / 100).toLocaleString(l === "en" ? "en" : "pt-BR", { style: "currency", currency: "BRL" }));
  if (target === "entries") {
    const e = r as { kind: keyof typeof ledgerKindNames; occurredOn: string; amount: number; description: string };
    return [e.occurredOn, ledgerKindNames[e.kind][l === "en" ? 0 : 1], money(e.amount), e.description].filter(Boolean).join(" · ");
  }
  if (target === "events") {
    const e = r as { name: string; status: keyof typeof eventStatusNames; startsOn: string | null; endsOn: string | null };
    return [e.name, eventStatusNames[e.status][l === "en" ? 0 : 1], [e.startsOn, e.endsOn].filter(Boolean).join(" → ")].filter(Boolean).join(" · ");
  }
  const i = r as { name: string; options: Record<string, string>; priceCents: number | null; stock: number };
  return [i.name, Object.values(i.options).join(" · "), money(i.priceCents), (l === "en" ? "at home: " : "em casa: ") + i.stock].filter(Boolean).join(" · ");
}
