import { Check, Minus } from "lucide-react";
import type { Lang } from "../../shared/lib/copy";
import { Eyebrow } from "../../shared/ui/bits";
import { compareGroups, planName, type Catalog } from "./plan-text";

/* The plan comparison, grouped (portfolio, audience, business, store). The
   home page shows the portfolio group and links to the full table on
   /pricing; the pricing page and the studio show every group. */
export function CompareTable({ l, catalog, full = true }: { l: Lang; catalog: Catalog; full?: boolean }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const title = tr("Compare plans", "Compare os planos");
  const groups = compareGroups(l, catalog).filter((g) => full || g.id === "portfolio");
  const columns = catalog.plans.length + 1;
  return (
    <div
      id="plan-comparison"
      role="region"
      aria-label={title}
      tabIndex={0}
      className="relative overflow-x-auto rounded-[1.5rem] border border-ink/12 bg-ivory focus-visible:outline-2 focus-visible:outline-ink"
    >
      <table className="w-full min-w-[620px] border-collapse text-left text-[13px] text-ink/75">
        <caption className="sr-only">{title}</caption>
        <thead>
          <tr className="border-b border-ink/12">
            <th scope="col" className="px-5 py-4">
              <Eyebrow>{title}</Eyebrow>
            </th>
            {catalog.plans.map((p) => (
              <th key={p.id} scope="col" className={`px-4 py-4 text-center font-display text-[14px] font-semibold ${p.id === "artist" ? "bg-lilac/15 text-ink" : ""}`}>
                {planName(l, p.id)}
                {p.id === "artist" && <span className="mt-1 block text-[9px] font-medium uppercase tracking-[0.16em]">{tr("Recommended", "Recomendado")}</span>}
              </th>
            ))}
          </tr>
        </thead>
        {groups.map((g) => (
          <tbody key={g.id} data-group={g.id}>
            {(full || groups.length > 1) && (
              <tr className="border-b border-ink/12 bg-ink/[0.03]">
                <th scope="colgroup" colSpan={columns} className="px-5 pb-2 pt-5 font-display text-[13.5px] font-semibold text-ink">
                  {g.title}
                </th>
              </tr>
            )}
            {g.rows.map(([label, get]) => (
              <tr key={label} className="border-b border-ink/[0.07]">
                <th scope="row" className="px-5 py-3 font-normal">
                  {label}
                </th>
                {catalog.plans.map((p) => {
                  const value = get(p);
                  return (
                    <td key={p.id} className={`px-4 py-3 text-center ${p.id === "artist" ? "bg-lilac/[0.07]" : ""}`}>
                      {typeof value === "boolean" ? (
                        <>
                          {value ? <Check aria-hidden className="mx-auto h-4 w-4 text-coral" /> : <Minus aria-hidden className="mx-auto h-4 w-4 text-ink/40" />}
                          <span className="sr-only">{value ? tr("Included", "Incluso") : tr("Not included", "Não incluso")}</span>
                        </>
                      ) : (
                        value
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        ))}
        {!full && (
          <tbody>
            <tr>
              <td colSpan={columns} className="px-5 py-4 text-center text-[12.5px]">
                <a href="/pricing#plan-comparison" className="underline underline-offset-4 hover:text-ink">
                  {tr("See every limit: business tools, store and audience", "Veja todos os limites: negócio, loja e público")}
                </a>
              </td>
            </tr>
          </tbody>
        )}
      </table>
    </div>
  );
}
