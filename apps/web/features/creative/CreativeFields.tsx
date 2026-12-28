"use client";
import { useEffect, useState } from "react";
import { describeSchedule, zonedInstant, type Art, type Chapter, type ChapterSchedule, type Creative, type Draft, type ReleaseStatus } from "@doodallery/shared";
import { api } from "../../shared/lib/client";
import type { Update } from "../studio/use-draft";
import { reorder } from "../../shared/lib/reorder";
import { input, ghostPill } from "../../shared/ui/studio-kit";

type Tr = (en: string, pt: string) => string;
export function ArtSequence({
  art,
  ids,
  change,
  tr,
}: {
  art: Art[];
  ids: string[];
  change: (ids: string[]) => void;
  tr: Tr;
}) {
  const [drag, setDrag] = useState<number | null>(null);
  function move(from: number, to: number) {
    const next = [...ids];
    reorder(next, from, to);
    change(next);
  }
  return (
    <div>
      <label>
        {tr("Add artwork from library", "Adicionar obra da biblioteca")}
        <select
          className={input}
          value=""
          onChange={(e) => change([...ids, e.target.value])}
        >
          <option value="">{tr("Choose artwork", "Escolher obra")}</option>
          {art
            .filter((a) => !ids.includes(a.id))
            .map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
              </option>
            ))}
        </select>
      </label>
      <ol>
        {ids.map((id, i) => (
          <li
            key={id}
            draggable
            onDragStart={() => setDrag(i)}
            onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (drag !== null) move(drag, i);
              setDrag(null);
            }}
            className="flex items-center gap-2 border-b border-ink/10 py-1"
          >
            <span className="flex-1">
              {i + 1}. {art.find((a) => a.id === id)?.title}
            </span>
            <button
              aria-label={tr("Move up", "Mover para cima")}
              disabled={i === 0}
              onClick={() => move(i, i - 1)}
            >
              ↑
            </button>
            <button
              aria-label={tr("Move down", "Mover para baixo")}
              disabled={i === ids.length - 1}
              onClick={() => move(i, i + 1)}
            >
              ↓
            </button>
            <button
              aria-label={tr("Remove artwork", "Remover obra")}
              onClick={() => change(ids.filter((a) => a !== id))}
            >
              ×
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
export function CreativeFields({
  d,
  page,
  update,
  tr,
  chapterLimit,
  site,
}: {
  d: Draft;
  page: Draft["pages"][number];
  update: Update;
  tr: Tr;
  chapterLimit: number;
  site?: string;
}) {
  const c = page.creative!;
  const releases = useReleases(site, c.kind === "comic");
  const edit = (change: (c: Creative) => void) =>
    update((x) => change(x.pages.find((p) => p.id === page.id)!.creative!));
  const patch = (v: Partial<Creative>) => edit((c) => Object.assign(c, v));
  const chapter = (id: string, v: Partial<Chapter>) =>
    edit((c) =>
      Object.assign(
        c.chapters.find((h) => h.id === id)!,
        v,
      ),
    );
  const cover = (id: string | null, change: (id: string | null) => void) => (
    <label>
      {tr("Cover artwork", "Arte de capa")}
      <select
        className={input}
        value={id ?? ""}
        onChange={(e) => change(e.target.value || null)}
      >
        <option value="">{tr("None", "Nenhuma")}</option>
        {d.artworks.map((a) => (
          <option key={a.id} value={a.id}>
            {a.title}
          </option>
        ))}
      </select>
    </label>
  );
  const sale = c.sale;
  return (
    <div className="space-y-4 bg-paper/50 px-4 py-4 text-sm">
      <div className="flex flex-wrap gap-5">
        <label>
          <input
            type="checkbox"
            checked={c.visible}
            disabled={page.id === d.home}
            onChange={(e) => patch({ visible: e.target.checked })}
          />{" "}
          {tr("Include in next publication", "Incluir na próxima publicação")}
        </label>
        <label>
          <input
            type="checkbox"
            checked={c.featured}
            onChange={(e) => patch({ featured: e.target.checked })}
          />{" "}
          {tr("Featured", "Em destaque")}
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          {tr("Description", "Descrição")}
          <textarea
            className={input}
            value={c.description}
            maxLength={4000}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </label>
        {cover(c.cover, (cover) => patch({ cover }))}
        <label>
          {tr("Status", "Status")}
          <input
            className={input}
            value={c.status}
            maxLength={80}
            onChange={(e) => patch({ status: e.target.value })}
          />
        </label>
        <label>
          {tr(
            "Categories and tags (comma separated)",
            "Categorias e tags (separadas por vírgula)",
          )}
          <input
            className={input}
            defaultValue={c.tags.join(", ")}
            maxLength={700}
            onBlur={(e) =>
              patch({
                tags: e.target.value
                  .split(",")
                  .map((s) => s.trim().slice(0, 60))
                  .filter(Boolean)
                  .slice(0, 16),
              })
            }
          />
        </label>
        <label>
          {tr("External link", "Link externo")}
          <input
            className={input}
            type="url"
            placeholder="https://"
            maxLength={500}
            value={c.link}
            onChange={(e) => patch({ link: e.target.value })}
          />
        </label>
      </div>
      {sale && (
        <fieldset className="grid gap-3 sm:grid-cols-2">
          <legend>{tr("Seller checkout", "Checkout do artista")}</legend>
          <label>
            {tr("Listed price", "Preço anunciado")}
            <input
              type="number"
              min="0"
              max="1000000"
              step="any"
              className={input}
              value={sale.price}
              onChange={(e) =>
                patch({ sale: { ...sale, price: Number(e.target.value) } })
              }
            />
          </label>
          <label>
            {tr("Currency", "Moeda")}
            <input
              className={input}
              value={sale.currency}
              maxLength={3}
              onChange={(e) =>
                patch({
                  sale: { ...sale, currency: e.target.value.toUpperCase() },
                })
              }
            />
          </label>
          <label>
            {tr("Your external store URL", "URL da sua loja externa")}
            <input
              className={input}
              type="url"
              placeholder="https://"
              value={sale.checkout}
              onChange={(e) =>
                patch({ sale: { ...sale, checkout: e.target.value } })
              }
            />
          </label>
          <label>
            {tr("Type", "Tipo")}
            <select
              className={input}
              value={sale.format ?? "digital"}
              onChange={(e) => patch({ sale: { ...sale, format: e.target.value as "digital" | "physical" } })}
            >
              <option value="digital">{tr("Digital", "Digital")}</option>
              <option value="physical">{tr("Physical", "Físico")}</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={Boolean(sale.orders)}
              onChange={(e) => patch({ sale: { ...sale, orders: e.target.checked, ...(!e.target.checked && !sale.checkout && { available: false }) } })}
            />{" "}
            {tr("Sell through my store (manual orders)", "Vender pela minha loja (pedido manual)")}
          </label>
          <label>
            <input
              type="checkbox"
              checked={sale.available}
              disabled={!sale.checkout && !sale.orders}
              onChange={(e) =>
                patch({ sale: { ...sale, available: e.target.checked } })
              }
            />{" "}
            {tr("Available for purchase", "Disponível para compra")}
          </label>
          <p>
            {tr(
              "With an external store, it handles payment and delivery. With manual orders, buyers pay you directly and you confirm in Orders.",
              "Com uma loja externa, ela cuida do pagamento e da entrega. Com pedidos manuais, o comprador paga diretamente a você e você confirma em Pedidos.",
            )}
          </p>
        </fieldset>
      )}
      <details>
        <summary>
          {tr(
            "Custom sections and attributes",
            "Seções e atributos personalizados",
          )}
        </summary>
        {c.fields.map((f, i) => (
          <div key={i} className="grid gap-2 py-2 sm:grid-cols-[1fr_2fr_auto]">
            <input
              className={input}
              aria-label={tr("Section name", "Nome da seção")}
              maxLength={100}
              value={f.label}
              onChange={(e) =>
                edit((c) => {
                  c.fields[i].label = e.target.value;
                })
              }
            />
            <textarea
              className={input}
              aria-label={tr("Section content", "Conteúdo da seção")}
              maxLength={4000}
              value={f.text}
              onChange={(e) =>
                edit((c) => {
                  c.fields[i].text = e.target.value;
                })
              }
            />
            <button
              onClick={() =>
                edit((c) => {
                  c.fields.splice(i, 1);
                })
              }
            >
              {tr("Remove", "Remover")}
            </button>
          </div>
        ))}
        <button
          className={ghostPill}
          disabled={c.fields.length >= 24}
          onClick={() => edit((c) => c.fields.push({ label: "", text: "" }))}
        >
          {tr("Add section", "Adicionar seção")}
        </button>
      </details>
      <details>
        <summary>
          {tr(
            "Illustrations and reference sheets",
            "Ilustrações e folhas de referência",
          )}
        </summary>
        <ArtSequence
          art={d.artworks}
          ids={c.artIds}
          change={(artIds) => patch({ artIds })}
          tr={tr}
        />
      </details>
      <details>
        <summary>{tr("Related pages", "Páginas relacionadas")}</summary>
        {d.pages
          .filter((p) => p.id !== page.id)
          .map((p) => (
            <label key={p.id} className="block">
              <input
                type="checkbox"
                checked={c.related.includes(p.id)}
                onChange={(e) =>
                  patch({
                    related: e.target.checked
                      ? [...c.related, p.id]
                      : c.related.filter((id) => id !== p.id),
                  })
                }
              />{" "}
              {p.title}
            </label>
          ))}
      </details>
      {c.kind === "comic" && (
        <section>
          <label className="mb-2 block">
            <input type="checkbox" checked={c.follow !== false} onChange={(e) => patch({ follow: e.target.checked })} />{" "}
            {tr("Readers can follow this series by email", "Leitores podem seguir esta série por e-mail")}
          </label>
          <h3>{tr("Chapters", "Capítulos")}</h3>
          {c.chapters.map((h, i) => (
            <details
              key={h.id}
              className="my-2 rounded-lg border border-ink/15 p-3"
            >
              <summary>
                {i + 1}. {h.title}
              </summary>
              <div className="grid gap-3 py-3 sm:grid-cols-2">
                <label>
                  {tr("Chapter title", "Título do capítulo")}
                  <input
                    className={input}
                    value={h.title}
                    maxLength={120}
                    onChange={(e) => chapter(h.id, { title: e.target.value })}
                  />
                </label>
                <label>
                  {tr("Publication date", "Data de publicação")}
                  <input
                    className={input}
                    type="date"
                    value={h.date ?? ""}
                    onChange={(e) =>
                      chapter(h.id, { date: e.target.value || null })
                    }
                  />
                </label>
                {cover(h.cover, (cover) => chapter(h.id, { cover }))}
                <label>
                  <input
                    type="checkbox"
                    checked={h.visible}
                    onChange={(e) =>
                      chapter(h.id, { visible: e.target.checked })
                    }
                  />{" "}
                  {tr(
                    "Include chapter in publication",
                    "Incluir capítulo na publicação",
                  )}
                </label>
                <ScheduleFields
                  tr={tr}
                  schedule={h.schedule ?? null}
                  release={releases?.get(h.id)}
                  previewHref={"/preview/" + page.slug + "/chapters/" + h.id}
                  change={(schedule) => chapter(h.id, { schedule })}
                />
              </div>
              <ArtSequence
                art={d.artworks}
                ids={h.artIds}
                change={(artIds) => chapter(h.id, { artIds })}
                tr={tr}
              />
              <div className="flex gap-4 pt-3">
                <button
                  disabled={!i}
                  onClick={() => edit((c) => reorder(c.chapters, i, i - 1))}
                >
                  {tr("Move up", "Mover para cima")}
                </button>
                <button
                  disabled={i === c.chapters.length - 1}
                  onClick={() => edit((c) => reorder(c.chapters, i, i + 1))}
                >
                  {tr("Move down", "Mover para baixo")}
                </button>
                <button
                  onClick={() => {
                    if (confirm(tr("Delete chapter?", "Excluir capítulo?")))
                      edit((c) => {
                        c.chapters.splice(i, 1);
                      });
                  }}
                >
                  {tr("Delete chapter", "Excluir capítulo")}
                </button>
              </div>
            </details>
          ))}
          <button
            className={ghostPill}
            disabled={
              c.chapters.length >= 150 ||
              d.pages.reduce(
                (n, p) => n + (p.creative?.chapters.length ?? 0),
                0,
              ) >= chapterLimit
            }
            onClick={() =>
              edit((c) =>
                c.chapters.push({
                  id: crypto.randomUUID(),
                  title: tr("New chapter", "Novo capítulo"),
                  visible: false,
                  date: null,
                  cover: null,
                  artIds: [],
                }),
              )
            }
          >
            {tr("Add chapter", "Adicionar capítulo")}
          </button>
        </section>
      )}
    </div>
  );
}

type Release = { chapter: string; status: ReleaseStatus; reason: string | null; releaseAt: string };

/** Release state from the API, refreshed when the studio regains focus. */
function useReleases(site: string | undefined, comic: boolean) {
  const [map, setMap] = useState<Map<string, Release> | null>(null);
  useEffect(() => {
    if (!site || !comic) return;
    const load = () =>
      api<{ releases: Release[] }>("/sites/" + site + "/releases")
        .then((r) => setMap(new Map(r.releases.map((x) => [x.chapter, x]))))
        .catch(() => {});
    void load();
    window.addEventListener("focus", load);
    return () => window.removeEventListener("focus", load);
  }, [site, comic]);
  return map;
}

const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
const zones = () => {
  try {
    return Intl.supportedValuesOf("timeZone");
  } catch {
    return [localZone()];
  }
};

/** Scheduled release: date, time and an explicit time zone. */
function ScheduleFields({
  tr,
  schedule,
  release,
  previewHref,
  change,
}: {
  tr: Tr;
  schedule: ChapterSchedule | null;
  release?: Release;
  previewHref: string;
  change: (s: ChapterSchedule | null) => void;
}) {
  const [date, time] = schedule ? schedule.local.split("T") : ["", ""];
  const zone = schedule?.timeZone ?? localZone();
  const set = (d: string, t: string, z: string) => change(d ? { local: d + "T" + (t || "09:00"), timeZone: z } : null);
  const future = schedule ? zonedInstant(schedule).getTime() > Date.now() : false;
  const reasons: Record<string, [string, string]> = {
    site_unpublished: ["the site is not published", "o site não está publicado"],
    series_not_published: ["the series is not in the publication yet", "a série ainda não está na publicação"],
    series_hidden: ["the series is hidden", "a série está oculta"],
    account_restricted: ["the account is restricted", "a conta está restrita"],
  };
  const status =
    release?.status === "released"
      ? tr("Released", "Publicado")
      : release?.status === "blocked"
        ? tr("Not released: ", "Não publicado: ") + tr(...(reasons[release.reason ?? ""] ?? ["check the series", "verifique a série"]))
        : release?.status === "canceled"
          ? tr("Schedule canceled", "Agendamento cancelado")
          : schedule && future
            ? tr("Scheduled: stays private until then", "Agendado: fica privado até lá")
            : null;
  return (
    <fieldset className="grid gap-2 rounded-lg border border-ink/10 p-3 sm:col-span-2 sm:grid-cols-3">
      <legend className="px-1 text-[12px]">{tr("Scheduled release (optional)", "Publicação agendada (opcional)")}</legend>
      <label>
        {tr("Date", "Data")}
        <input className={input} type="date" value={date} onChange={(e) => set(e.target.value, time, zone)} />
      </label>
      <label>
        {tr("Time", "Hora")}
        <input className={input} type="time" value={time} disabled={!date} onChange={(e) => set(date, e.target.value, zone)} />
      </label>
      <label>
        {tr("Time zone", "Fuso horário")}
        <select className={input} value={zone} disabled={!date} onChange={(e) => set(date, time, e.target.value)}>
          {[...new Set([zone, ...zones()])].map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3 text-[12px] sm:col-span-3">
        {schedule && <span>{describeSchedule(schedule, document.documentElement.lang || "pt-BR")}</span>}
        {status && <span className="rounded-full bg-butter/50 px-2 py-0.5">{status}</span>}
        {schedule && (
          <button type="button" className="underline underline-offset-2" onClick={() => change(null)}>
            {tr("Remove schedule", "Remover agendamento")}
          </button>
        )}
        <a className="underline underline-offset-2" href={previewHref} target="_blank" rel="noreferrer">
          {tr("Preview chapter", "Pré-visualizar capítulo")}
        </a>
      </div>
      {schedule && future && (
        <p className="text-[11.5px] text-ink/55 sm:col-span-3">
          {tr(
            "At this time only this chapter is added to your published site; other draft changes stay private. Followers are emailed once it is public.",
            "Nesse horário só este capítulo entra no site publicado; outras mudanças do rascunho continuam privadas. Seguidores recebem e-mail quando ele estiver público.",
          )}
        </p>
      )}
    </fieldset>
  );
}
