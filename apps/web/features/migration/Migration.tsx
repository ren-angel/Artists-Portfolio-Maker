"use client";
import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, Download, FolderOpen, FileArchive, Trash2, Upload } from "lucide-react";
import { safeArchivePath, type ImportPlan, type ImportRejection } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { upload } from "../library/upload";
import { card, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";
import { imageType, listZip, readEntry, type ZipEntry } from "../../shared/lib/zip-reader";

/* Import a folder or ZIP as a draft gallery or project, and download the
   content export. Files go through the normal upload pipeline one by one;
   the API checks formats, paths, sizes and quotas before anything uploads,
   and a canceled or failed import removes what it created. */

type Source = { path: string; bytes: number; compressed?: number; open: () => Promise<File> };
type Item = { artId: string; title: string; description: string; path: string };
type Stage =
  | { step: "pick" }
  | { step: "uploading"; id: string; done: number; total: number }
  | { step: "review"; id: string; items: Item[]; failed: { path: string; reason: string }[] };

const REASONS: Record<ImportRejection | "upload_failed", [string, string]> = {
  unsafe_path: ["Unsafe path inside the archive", "Caminho inseguro dentro do arquivo"],
  ignored: ["System file, ignored", "Arquivo de sistema, ignorado"],
  unsupported_type: ["Not a JPG, PNG or WebP image", "Não é imagem JPG, PNG ou WebP"],
  empty: ["Empty file", "Arquivo vazio"],
  too_large: ["Larger than the upload limit", "Maior que o limite de envio"],
  compression_ratio: ["Suspicious compression ratio", "Taxa de compressão suspeita"],
  duplicate: ["Duplicate name", "Nome repetido"],
  too_many_files: ["More than 200 files", "Mais de 200 arquivos"],
  art_limit: ["Artwork limit of your plan", "Limite de obras do seu plano"],
  storage_limit: ["Storage limit of your plan", "Limite de armazenamento do seu plano"],
  archive_too_large: ["Archive larger than 512 MB uncompressed", "Arquivo maior que 512 MB descompactado"],
  upload_failed: ["Could not be processed", "Não foi possível processar"],
};

export function Migration({
  l,
  site,
  flush,
  reload,
  onOpen,
}: {
  l: Lang;
  site: string;
  flush: () => Promise<void>;
  reload: () => Promise<void>;
  onOpen: (kind: "gallery" | "project") => void;
}) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [kind, setKind] = useState<"gallery" | "project">("gallery");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [cover, setCover] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage>({ step: "pick" });
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const folder = useRef<HTMLInputElement>(null);
  const archive = useRef<HTMLInputElement>(null);
  const base = "/sites/" + site + "/imports";

  async function start(sources: Source[], name: string) {
    setError("");
    setDone("");
    setPlan(null);
    const t = title.trim() || name.replace(/\.zip$/i, "").slice(0, 120) || tr("Imported", "Importado");
    setTitle(t);
    try {
      await flush();
      const r = await api<ImportPlan & { id: string | null }>(base, "POST", {
        kind,
        title: t,
        entries: sources.map((s) => ({ path: s.path, bytes: s.bytes, ...(s.compressed !== undefined && { compressed: s.compressed }) })),
      });
      setPlan(r);
      if (!r.id) return;
      const id = r.id;
      const items: Item[] = [];
      const failed: { path: string; reason: string }[] = [];
      setStage({ step: "uploading", id, done: 0, total: r.accepted.length });
      for (const [n, a] of r.accepted.entries()) {
        try {
          const file = await sources[a.index].open();
          const art = await upload(site, file, () => {}, undefined, a.title);
          await api(base + "/" + id + "/items", "POST", { artId: art.artId, position: n });
          items.push({ artId: art.artId, title: a.title, description: "", path: a.path });
        } catch (e) {
          const code = (e as Error).message;
          if (code === "import_expired") throw e;
          failed.push({ path: a.path, reason: code in REASONS ? code : "upload_failed" });
        }
        setStage({ step: "uploading", id, done: n + 1, total: r.accepted.length });
      }
      setCover(items[0]?.artId ?? null);
      setStage({ step: "review", id, items, failed });
    } catch (e) {
      setError((e as Error).message);
      setStage((s) => (s.step === "uploading" ? { step: "review", id: s.id, items: [], failed: [] } : { step: "pick" }));
    }
  }

  async function fromFolder(list: FileList | null) {
    if (!list?.length) return;
    const files = [...list];
    const root = files[0].webkitRelativePath.split("/")[0] ?? "";
    await start(
      files.map((f) => ({
        path: (f.webkitRelativePath || f.name).split("/").slice(root ? 1 : 0).join("/") || f.name,
        bytes: f.size,
        open: async () => f,
      })),
      root,
    );
  }

  async function fromZip(file: File | undefined) {
    if (!file) return;
    let entries: ZipEntry[];
    try {
      entries = await listZip(file);
    } catch (e) {
      setError((e as Error).message === "invalid_archive" ? tr("This file is not a valid ZIP.", "Este arquivo não é um ZIP válido.") : (e as Error).message);
      return;
    }
    await start(
      entries.map((e) => ({
        path: e.path,
        bytes: e.bytes,
        compressed: e.compressed,
        open: async () => {
          const blob = await readEntry(file, e);
          const name = (safeArchivePath(e.path) ?? "image").split("/").pop()!;
          return new File([blob], name, { type: imageType(name) });
        },
      })),
      file.name,
    );
  }

  const review = stage.step === "review" ? stage : null;
  const setItems = (fn: (items: Item[]) => Item[]) => review && setStage({ ...review, items: fn(review.items) });
  const move = (i: number, by: number) =>
    setItems((items) => {
      const next = [...items];
      const [x] = next.splice(i, 1);
      next.splice(Math.max(0, Math.min(next.length, i + by)), 0, x);
      return next;
    });

  async function commit() {
    if (!review) return;
    setError("");
    try {
      await api(base + "/" + review.id + "/commit", "POST", {
        title: title.trim() || tr("Imported", "Importado"),
        description,
        cover,
        items: review.items.map((x) => ({ artId: x.artId, title: x.title.trim() || "Artwork", description: x.description })),
      });
      await reload();
      setDone(
        kind === "gallery"
          ? tr("Imported as a hidden draft gallery. Review it and make it visible before publishing.", "Importado como galeria em rascunho, oculta. Revise e deixe visível antes de publicar.")
          : tr("Imported as a hidden draft project. Review it and make it visible before publishing.", "Importado como projeto em rascunho, oculto. Revise e deixe visível antes de publicar."),
      );
      setStage({ step: "pick" });
      setPlan(null);
      setTitle("");
      setDescription("");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  async function cancel() {
    if (stage.step === "pick") return;
    await api(base + "/" + stage.id, "DELETE").catch(() => {});
    await reload();
    setStage({ step: "pick" });
    setPlan(null);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Migration", "Migração")}
        title={tr("Import & export", "Importar e exportar")}
        subtitle={tr(
          "Bring a folder or ZIP of images in as a gallery or project, or download your content to keep or move elsewhere.",
          "Traga uma pasta ou ZIP de imagens como galeria ou projeto, ou baixe seu conteúdo para guardar ou levar para outro lugar.",
        )}
      />
      {error && (
        <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">
          {message(l, error)}
        </p>
      )}
      {done && (
        <p role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-mint/30 px-4 py-3 text-[12.5px]">
          {done}
          <button type="button" className="underline underline-offset-2" onClick={() => onOpen(kind)}>
            {tr("Open", "Abrir")}
          </button>
        </p>
      )}

      <section className={cn(card, "space-y-4 p-5")}>
        <h2 className="font-display text-[18px] font-semibold">{tr("Import", "Importar")}</h2>
        {stage.step === "pick" && (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={label}>{tr("Import as", "Importar como")}</span>
                <select className={input} value={kind} onChange={(e) => setKind(e.target.value as "gallery" | "project")}>
                  <option value="gallery">{tr("Gallery", "Galeria")}</option>
                  <option value="project">{tr("Project", "Projeto")}</option>
                </select>
              </label>
              <label className="block">
                <span className={label}>{tr("Title (optional)", "Título (opcional)")}</span>
                <input className={input} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              </label>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={inkPill} onClick={() => folder.current?.click()}>
                <FolderOpen className="h-4 w-4" /> {tr("Choose folder", "Escolher pasta")}
              </button>
              <button type="button" className={ghostPill} onClick={() => archive.current?.click()}>
                <FileArchive className="h-4 w-4" /> {tr("Choose ZIP", "Escolher ZIP")}
              </button>
              <input
                ref={folder}
                type="file"
                multiple
                className="sr-only"
                aria-label={tr("Folder", "Pasta")}
                {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                onChange={(e) => void fromFolder(e.target.files)}
              />
              <input ref={archive} type="file" accept=".zip,application/zip" className="sr-only" aria-label="ZIP" onChange={(e) => void fromZip(e.target.files?.[0])} />
            </div>
            <p className="text-[11.5px] text-ink/50">
              {tr(
                "JPG, PNG and WebP, up to 200 files. Your plan's artwork and storage limits apply. Nothing is published.",
                "JPG, PNG e WebP, até 200 arquivos. Os limites de obras e armazenamento do seu plano valem. Nada é publicado.",
              )}
            </p>
          </>
        )}
        {stage.step === "uploading" && (
          <div role="status" className="space-y-2 text-[13px]">
            <p>
              {tr("Uploading", "Enviando")} {stage.done}/{stage.total}…
            </p>
            <div className="h-2 overflow-hidden rounded-full bg-ink/10">
              <div className="h-full bg-ink" style={{ width: (stage.total ? (stage.done / stage.total) * 100 : 0) + "%" }} />
            </div>
          </div>
        )}
        {plan && (plan.rejected.length > 0 || (review && review.failed.length > 0)) && (
          <details className="rounded-xl bg-ink/[0.03] px-4 py-3 text-[12.5px]" open>
            <summary className="cursor-pointer font-medium">
              {tr("Accepted", "Aceitos")}: {review ? review.items.length : plan.accepted.length} · {tr("Not imported", "Não importados")}:{" "}
              {plan.rejected.filter((r) => r.reason !== "ignored").length + (review?.failed.length ?? 0)}
            </summary>
            <ul className="mt-2 max-h-48 space-y-1 overflow-auto" data-testid="import-rejected">
              {[...plan.rejected.filter((r) => r.reason !== "ignored"), ...(review?.failed ?? [])].map((r, i) => (
                <li key={i} className="flex gap-2">
                  <span className="min-w-0 flex-1 truncate">{r.path}</span>
                  <span className="text-ink/55">{tr(...(REASONS[r.reason as keyof typeof REASONS] ?? REASONS.upload_failed))}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
        {plan && !plan.accepted.length && stage.step === "pick" && (
          <p className="text-[12.5px] text-ink/65">{tr("No file in this selection can be imported.", "Nenhum arquivo desta seleção pode ser importado.")}</p>
        )}
        {review && (
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className={label}>{tr("Title", "Título")}</span>
                <input className={input} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              </label>
              <label className="block">
                <span className={label}>{tr("Description", "Descrição")}</span>
                <input className={input} value={description} maxLength={2000} onChange={(e) => setDescription(e.target.value)} />
              </label>
            </div>
            <ol className="space-y-2" data-testid="import-review">
              {review.items.map((x, i) => (
                <li key={x.artId} className="grid items-center gap-2 rounded-xl border border-ink/10 p-2 sm:grid-cols-[auto_1fr_1fr_auto]">
                  <label className="flex items-center gap-1.5 text-[11px] text-ink/55">
                    <input type="radio" name="cover" checked={cover === x.artId} onChange={() => setCover(x.artId)} />
                    {tr("Cover", "Capa")}
                  </label>
                  <input className={input} aria-label={tr("Title", "Título")} value={x.title} maxLength={120} onChange={(e) => setItems((all) => all.map((y) => (y.artId === x.artId ? { ...y, title: e.target.value } : y)))} />
                  <input
                    className={input}
                    aria-label={tr("Description", "Descrição")}
                    placeholder={tr("Description", "Descrição")}
                    value={x.description}
                    maxLength={2000}
                    onChange={(e) => setItems((all) => all.map((y) => (y.artId === x.artId ? { ...y, description: e.target.value } : y)))}
                  />
                  <span className="flex gap-1">
                    <button type="button" aria-label={tr("Move up", "Subir")} disabled={i === 0} onClick={() => move(i, -1)} className="rounded-full p-1.5 hover:bg-ink/10 disabled:opacity-30">
                      <ArrowUp className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label={tr("Move down", "Descer")} disabled={i === review.items.length - 1} onClick={() => move(i, 1)} className="rounded-full p-1.5 hover:bg-ink/10 disabled:opacity-30">
                      <ArrowDown className="h-3.5 w-3.5" />
                    </button>
                    <button type="button" aria-label={tr("Leave out", "Deixar de fora")} onClick={() => setItems((all) => all.filter((y) => y.artId !== x.artId))} className="rounded-full p-1.5 hover:bg-ink/10">
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </span>
                </li>
              ))}
            </ol>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={inkPill} disabled={!review.items.length} onClick={() => void commit()}>
                <Upload className="h-4 w-4" /> {tr("Import to draft", "Importar para o rascunho")}
              </button>
              <button type="button" className={ghostPill} onClick={() => void cancel()}>
                {tr("Cancel import", "Cancelar importação")}
              </button>
            </div>
          </div>
        )}
      </section>

      <section className={cn(card, "space-y-3 p-5")}>
        <h2 className="font-display text-[18px] font-semibold">{tr("Content export", "Exportar conteúdo")}</h2>
        <p className="text-[12.5px] text-ink/60">
          {tr(
            "A ZIP with content.json (pages, galleries, projects, commissions, shop and Mail Club settings, artwork details) and your images in full quality. It can be imported again. Account data has its own export in Settings.",
            "Um ZIP com content.json (páginas, galerias, projetos, encomendas, lojinha, Mail Club e detalhes das obras) e suas imagens em qualidade total. Pode ser importado de novo. Os dados da conta têm uma exportação própria em Configurações.",
          )}
        </p>
        <a className={ghostPill} href={"/api/sites/" + site + "/content-export"} download>
          <Download className="h-4 w-4" /> {tr("Download content (.zip)", "Baixar conteúdo (.zip)")}
        </a>
      </section>
    </div>
  );
}
