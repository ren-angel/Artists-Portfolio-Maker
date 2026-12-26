"use client";
import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import type { ExportDataset, ExportFormat, ImportAllowance } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import type { Lang } from "../../shared/lib/copy";
import { cn } from "../../shared/lib/cn";
import { ghostPill, inkPill, input, label } from "../../shared/ui/studio-kit";

/* Download a spreadsheet: CSV on every plan (any volume), XLSX on the paid
   ones. A plain link, so the browser handles the download. */

const names: Record<ExportDataset, [string, string]> = {
  entries: ["Sales and expenses", "Vendas e despesas"],
  events: ["Events", "Eventos"],
  items: ["Stock", "Estoque"],
  movements: ["Stock movements", "Movimentações de estoque"],
  report: ["Report (Studio)", "Relatório (Studio)"],
};
const periodic = new Set<ExportDataset>(["entries", "movements", "events", "report"]);

export function ExportMenu({ l, site, datasets }: { l: Lang; site: string; datasets: ExportDataset[] }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [open, setOpen] = useState(false);
  const [dataset, setDataset] = useState<ExportDataset>(datasets[0]);
  const [format, setFormat] = useState<ExportFormat>("csv");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [paid, setPaid] = useState<boolean | null>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || paid !== null) return;
    void api<ImportAllowance>("/sites/" + site + "/ledger/mappings").then((a) => setPaid(a.formats === "all"), () => setPaid(false));
  }, [open, paid, site]);
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("mousedown", away);
    addEventListener("keydown", esc);
    return () => {
      removeEventListener("mousedown", away);
      removeEventListener("keydown", esc);
    };
  }, [open]);

  const q = new URLSearchParams({ dataset, format, lang: l === "en" ? "en" : "pt", ...(periodic.has(dataset) && from && { from }), ...(periodic.has(dataset) && to && { to }) });
  const bad = !!from && !!to && from > to;
  return (
    <div ref={box} className="relative">
      <button type="button" className={ghostPill} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Download className="h-3.5 w-3.5" /> {tr("Export", "Exportar")}
      </button>
      {open && (
        <div role="dialog" aria-label={tr("Export a spreadsheet", "Exportar planilha")} className="absolute right-0 z-40 mt-2 w-[300px] space-y-3 rounded-[1.2rem] border border-ink/10 bg-ivory p-4 shadow-xl">
          {datasets.length > 1 && (
            <label className="block">
              <span className={label}>{tr("What", "O quê")}</span>
              <select className={input} value={dataset} onChange={(e) => setDataset(e.target.value as ExportDataset)}>
                {datasets.map((d) => <option key={d} value={d}>{names[d][l === "en" ? 0 : 1]}</option>)}
              </select>
            </label>
          )}
          <fieldset>
            <legend className={label}>{tr("Format", "Formato")}</legend>
            <div className="flex gap-2">
              {(["csv", "xlsx"] as const).map((f) => (
                <label key={f} className={cn("flex items-center gap-1.5 text-[12.5px]", f === "xlsx" && paid === false && "text-ink/40")}>
                  <input type="radio" name="export-format" value={f} checked={format === f} disabled={f === "xlsx" && paid === false} onChange={() => setFormat(f)} />
                  {f === "csv" ? "CSV" : "Excel (.xlsx)"}
                </label>
              ))}
            </div>
            {paid === false && <p className="mt-1 text-[11.5px] text-ink/50">{tr("Excel files come with the paid plans.", "Arquivos do Excel vêm com os planos pagos.")}</p>}
          </fieldset>
          {periodic.has(dataset) && (
            <div className="grid grid-cols-2 gap-2">
              <label>
                <span className={label}>{tr("From", "De")}</span>
                <input type="date" className={input} value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label>
                <span className={label}>{tr("To", "Até")}</span>
                <input type="date" className={input} value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
              <p className="col-span-2 text-[11.5px] text-ink/50">{tr("Leave blank for everything.", "Deixe em branco para tudo.")}</p>
            </div>
          )}
          <a
            className={cn(inkPill, "w-full justify-center", bad && "pointer-events-none opacity-50")}
            href={"/api/sites/" + site + "/ledger/export?" + q}
            download
            aria-disabled={bad}
            onClick={() => setOpen(false)}
          >
            <Download className="h-3.5 w-3.5" /> {tr("Download", "Baixar")}
          </a>
        </div>
      )}
    </div>
  );
}
