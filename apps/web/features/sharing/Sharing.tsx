"use client";
import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Link2, LockOpen, Trash2 } from "lucide-react";
import { sharePassword, type Draft } from "@doodallery/shared";
import { message, type Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { card, ghostPill, inkPill, input, label, PageHeader } from "../../shared/ui/studio-kit";

/* Client access: protect a page or gallery with a password and/or private
   links. Protection applies to the published site immediately, including
   its images, and keeps the item out of the sitemap, search and previews. */

type Kind = "page" | "gallery";
type State = {
  entitled: boolean;
  linkLimit: number;
  items: { kind: Kind; id: string; hasPassword: boolean; version: number }[];
  links: { id: string; kind: Kind; itemId: string; label: string; createdAt: string; revokedAt: string | null }[];
};

export function Sharing({ d, l, site, onUpgrade }: { d: Draft; l: Lang; site: string; onUpgrade: () => void }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [state, setState] = useState<State | null>(null);
  const [error, setError] = useState("");
  const [created, setCreated] = useState<{ item: string; url: string } | null>(null);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const load = useCallback(
    () =>
      api<State>("/sites/" + site + "/access")
        .then(setState)
        .catch((e: Error) => setError(e.message)),
    [site],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const targets: { kind: Kind; id: string; title: string; hint: string }[] = [
    ...d.pages
      .filter((p) => p.id !== d.home)
      .map((p) => ({ kind: "page" as const, id: p.id, title: p.title, hint: "/" + p.slug })),
    ...d.galleries.map((g) => ({ kind: "gallery" as const, id: g.id, title: g.title, hint: "/galleries/" + g.slug })),
  ];
  const activeLinks = state?.links.filter((x) => !x.revokedAt).length ?? 0;
  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={tr("Sharing", "Compartilhamento")}
        title={tr("Client access", "Acesso de clientes")}
        subtitle={tr(
          "Share a page or gallery only with the people you choose: by password, by a private link you can revoke, or both. The home page always stays public.",
          "Compartilhe uma página ou galeria só com quem você escolher: por senha, por link privado revogável, ou os dois. A página inicial sempre fica pública.",
        )}
      />
      {state && !state.entitled && (
        <p className="rounded-xl bg-butter/40 px-4 py-3 text-[12.5px] text-ink/70">
          {tr("Client access is part of Artist and Studio.", "O acesso de clientes faz parte dos planos Artista e Estúdio.")}{" "}
          <button type="button" className="underline underline-offset-2" onClick={onUpgrade}>
            {tr("See plans", "Ver planos")}
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-coral/40 bg-coral/10 px-4 py-3 text-[12.5px]">
          {message(l, error)}
        </p>
      )}
      {state && (
        <p className="text-[12px] text-ink/55">
          {tr("Active private links", "Links privados ativos")}: {activeLinks}/{state.linkLimit}
        </p>
      )}
      <ul className="space-y-3">
        {targets.map((x) => {
          const key = x.kind + ":" + x.id;
          const item = state?.items.find((i) => i.kind === x.kind && i.id === x.id);
          const links = state?.links.filter((k) => k.kind === x.kind && k.itemId === x.id && !k.revokedAt) ?? [];
          const path = "/sites/" + site + "/access/" + x.kind + "/" + x.id;
          const password = passwords[key] ?? "";
          return (
            <li key={key} className={cn(card, "space-y-3 p-4")} data-testid="access-item">
              <div className="flex flex-wrap items-center gap-2">
                {item ? <KeyRound className="h-4 w-4 text-coral" /> : <LockOpen className="h-4 w-4 text-ink/35" />}
                <strong className="text-[14px]">{x.title}</strong>
                <span className="text-[12px] text-ink/45">
                  {x.kind === "gallery" ? tr("gallery", "galeria") : tr("page", "página")} · {x.hint}
                </span>
                <span className={cn("ml-auto rounded-full px-2.5 py-1 text-[11px]", item ? "bg-coral/15" : "bg-ink/5")}>
                  {item
                    ? item.hasPassword
                      ? tr("Password protected", "Protegido por senha")
                      : tr("Private links only", "Só por link privado")
                    : tr("Public", "Público")}
                </span>
              </div>
              {state?.entitled && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="min-w-[200px] flex-1">
                    <span className={label}>{item?.hasPassword ? tr("New password", "Nova senha") : tr("Password", "Senha")}</span>
                    <input
                      type="text"
                      autoComplete="new-password"
                      className={input}
                      minLength={sharePassword.min}
                      maxLength={sharePassword.max}
                      value={password}
                      placeholder={tr(`At least ${sharePassword.min} characters`, `Pelo menos ${sharePassword.min} caracteres`)}
                      onChange={(e) => setPasswords({ ...passwords, [key]: e.target.value })}
                    />
                  </label>
                  <button
                    type="button"
                    className={inkPill}
                    disabled={busy || password.length < sharePassword.min}
                    onClick={() =>
                      void run(async () => {
                        await api(path, "PUT", { password });
                        setPasswords({ ...passwords, [key]: "" });
                      })
                    }
                  >
                    {item?.hasPassword ? tr("Change password", "Trocar senha") : tr("Protect with password", "Proteger com senha")}
                  </button>
                  {!item && (
                    <button type="button" className={ghostPill} disabled={busy} onClick={() => void run(() => api(path, "PUT", { password: null }).then(() => undefined))}>
                      {tr("Links only", "Só links")}
                    </button>
                  )}
                  {item && (
                    <>
                      <button
                        type="button"
                        className={ghostPill}
                        disabled={busy}
                        onClick={() =>
                          void run(async () => {
                            const r = await api<{ url: string }>(path + "/links", "POST", { label: "" });
                            setCreated({ item: key, url: r.url });
                          })
                        }
                      >
                        <Link2 className="h-3.5 w-3.5" /> {tr("New private link", "Novo link privado")}
                      </button>
                      <button
                        type="button"
                        className={ghostPill}
                        disabled={busy}
                        onClick={() => {
                          if (confirm(tr("Make this public again? Passwords and links stop working.", "Tornar público de novo? Senhas e links deixam de funcionar.")))
                            void run(() => api(path, "DELETE").then(() => undefined));
                        }}
                      >
                        {tr("Make public", "Tornar público")}
                      </button>
                    </>
                  )}
                </div>
              )}
              {created?.item === key && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl bg-mint/25 px-3 py-2 text-[12.5px]" data-testid="share-url">
                  <span className="min-w-0 flex-1 break-all font-mono text-[11.5px]">{created.url}</span>
                  <button type="button" className={ghostPill} onClick={() => void navigator.clipboard?.writeText(created.url)}>
                    <Copy className="h-3.5 w-3.5" /> {tr("Copy", "Copiar")}
                  </button>
                  <span className="w-full text-[11px] text-ink/55">
                    {tr("Shown only once. Anyone with this link can open this item until you revoke it.", "Exibido só uma vez. Quem tiver este link pode abrir este item até você revogar.")}
                  </span>
                </div>
              )}
              {links.length > 0 && (
                <ul className="space-y-1">
                  {links.map((k) => (
                    <li key={k.id} className="flex items-center gap-2 text-[12px] text-ink/60">
                      <Link2 className="h-3 w-3" />
                      {tr("Link created", "Link criado em")} {new Intl.DateTimeFormat(l, { dateStyle: "medium" }).format(new Date(k.createdAt))}
                      <button
                        type="button"
                        className="ml-auto inline-flex items-center gap-1 underline underline-offset-2"
                        onClick={() => void run(() => api("/sites/" + site + "/access/links/" + k.id, "DELETE").then(() => undefined))}
                      >
                        <Trash2 className="h-3 w-3" /> {tr("Revoke", "Revogar")}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
