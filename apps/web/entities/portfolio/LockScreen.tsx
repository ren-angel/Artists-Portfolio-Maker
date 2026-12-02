import type { CSSProperties } from "react";
import { Lock } from "lucide-react";
import type { Draft, LockedItem } from "@doodallery/shared";
import { UnlockForm } from "./templates/PublicForm";
import { paletteOf } from "./Portfolio";

/* Shown at the address of a password or link protected page or gallery.
   It reveals only the item's title and the portfolio's name. */
export function LockScreen({ draft, item, action, home }: { draft: Draft; item: LockedItem; action: string; home: string }) {
  const en = draft.language === "en";
  const palette = paletteOf(draft);
  const style = {
    "--pf-bg": palette.bg,
    "--pf-ink": palette.ink,
    "--pf-surface": palette.surface,
    "--accent": draft.theme.accent,
    background: palette.bg,
    color: palette.ink,
  } as CSSProperties;
  return (
    <section style={style} className="flex min-h-screen flex-col justify-center px-6 py-16 text-center">
      <div className="mx-auto w-full max-w-[520px]">
      <Lock aria-hidden className="mx-auto h-8 w-8 opacity-50" />
      <p className="mt-4 text-[12px] uppercase tracking-[0.18em] opacity-60">{draft.title}</p>
      <h1 className="mt-2 text-[28px] font-semibold leading-tight">{item.title}</h1>
      <p className="mt-3 text-[14px] opacity-75">
        {en
          ? "This content is shared privately. Enter the password you received, or open the private link the artist sent you."
          : "Este conteúdo é compartilhado de forma privada. Digite a senha que você recebeu ou abra o link privado enviado pelo artista."}
      </p>
      <UnlockForm action={action} lang={draft.language} kind={item.kind} item={item.id} />
      <a href={home} className="mt-8 text-[13px] underline underline-offset-4">
        {en ? "Back to the portfolio" : "Voltar ao portfólio"}
      </a>
      </div>
    </section>
  );
}
