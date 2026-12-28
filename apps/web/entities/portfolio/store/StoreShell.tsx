import type { CSSProperties, ReactNode } from "react";
import type { Draft } from "@doodallery/shared";
import { paletteOf } from "../Portfolio";

/* A plain page in the portfolio's colors for the cart and order pages, with
   the site name back to the home page. Paid plans may drop the platform
   name (storeUnbranded). */
export function StoreShell({ draft, home, unbranded, children }: { draft: Draft; home: string; unbranded: boolean; children: ReactNode }) {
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
    <section style={style} className="min-h-screen px-5 py-8">
      <div className="mx-auto w-full max-w-[720px]">
        <a href={home} className="text-[12px] uppercase tracking-[0.18em] opacity-70 hover:opacity-100">
          ← {draft.title}
        </a>
        <div className="mt-6">{children}</div>
        {!unbranded && <p className="mt-12 text-center text-[11px] opacity-50">Doodallery</p>}
      </div>
    </section>
  );
}
