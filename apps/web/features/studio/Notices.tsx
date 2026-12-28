"use client";
import { useCallback, useEffect, useState } from "react";
import { BellRing } from "lucide-react";
import { reminderKinds, reminderText, type ReminderKind } from "@doodallery/shared";
import type { Lang } from "../../shared/lib/copy";
import { api } from "../../shared/lib/client";
import { cn } from "../../shared/lib/cn";
import { card } from "../../shared/ui/studio-kit";

/* In-app notices (planner reminders for now). The server stores a key and
   parameters; the text is written here in the studio language. Opening one
   marks it read and goes to its studio link. */

type Notice = {
  id: string;
  kind: string;
  titleKey: string;
  params: Record<string, string | number>;
  link: string;
  createdAt: string;
  readAt: string | null;
};

function text(n: Notice, l: Lang) {
  if (n.kind === "reminder" && reminderKinds.includes(n.titleKey as ReminderKind))
    return reminderText(n.titleKey as ReminderKind, { name: String(n.params.name ?? ""), days: Number(n.params.days ?? 0) }, l === "en" ? "en" : "pt-BR");
  if (n.kind === "stock") {
    const name = String(n.params.name ?? "");
    const left = Number(n.params.available ?? 0);
    if (n.titleKey === "sold_out") return l === "en" ? `${name} sold out` : `${name} esgotou`;
    return l === "en" ? `${name} is running low: ${left} left` : `${name} está acabando: restam ${left}`;
  }
  if (n.kind === "order") {
    const num = "#" + String(n.params.number ?? "");
    if (n.titleKey === "new_order") return l === "en" ? `New order ${num} from ${n.params.name ?? ""}` : `Novo pedido ${num} de ${n.params.name ?? ""}`;
    if (n.titleKey === "oversold") return l === "en" ? `Order ${num} was paid but the stock was gone` : `O pedido ${num} foi pago, mas o estoque acabou`;
    if (n.titleKey === "order_expired") return l === "en" ? `Order ${num} expired unpaid` : `O pedido ${num} expirou sem pagamento`;
    if (n.titleKey === "order_canceled") return l === "en" ? `The buyer canceled order ${num}` : `O comprador cancelou o pedido ${num}`;
  }
  return l === "en" ? "Update in your studio" : "Novidade no seu estúdio";
}

/** Goes to a studio link without reloading: Studio listens to popstate. */
function openLink(link: string) {
  if (!link.startsWith("/studio?")) return;
  history.pushState(null, "", link);
  dispatchEvent(new PopStateEvent("popstate"));
}

export function Notices({ l, site }: { l: Lang; site: string }) {
  const tr = (en: string, pt: string) => (l === "en" ? en : pt);
  const [data, setData] = useState<{ notices: Notice[]; unread: number } | null>(null);
  const load = useCallback(() => api<NonNullable<typeof data>>("/sites/" + site + "/notices").then(setData, () => {}), [site]);
  useEffect(() => void load(), [load]);
  if (!data?.notices.length) return null;

  const open = async (n: Notice) => {
    if (!n.readAt) await api("/sites/" + site + "/notices/" + n.id + "/read", "POST").catch(() => {});
    if (n.link) openLink(n.link);
    else void load();
  };
  const readAll = async () => {
    await api("/sites/" + site + "/notices/read", "POST").catch(() => {});
    void load();
  };

  return (
    <section className={card + " p-5"} aria-labelledby="notices-title">
      <h3 id="notices-title" className="flex items-center justify-between gap-2 font-display text-[15px] font-semibold">
        <span className="flex items-center gap-2">
          {tr("Notices", "Avisos")}
          {data.unread > 0 && (
            <span className="rounded-full bg-coral px-2 py-0.5 text-[10.5px] font-semibold text-paper" aria-label={tr(data.unread + " unread", data.unread + " não lidos")}>
              {data.unread}
            </span>
          )}
        </span>
        <BellRing aria-hidden className="h-4 w-4 text-ink/30" />
      </h3>
      <ul className="mt-3 space-y-1">
        {data.notices.slice(0, 8).map((n) => (
          <li key={n.id}>
            <button type="button" onClick={() => void open(n)} className="flex w-full items-start gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-ink/[0.04]">
              <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", n.readAt ? "bg-ink/15" : "bg-coral")} />
              <span>
                <span className={cn("block text-[12.5px]", n.readAt ? "text-ink/55" : "font-medium")}>{text(n, l)}</span>
                <time dateTime={n.createdAt} className="text-[11px] text-ink/45">
                  {new Date(n.createdAt).toLocaleString(l)}
                </time>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {data.unread > 0 && (
        <button type="button" onClick={() => void readAll()} className="mt-2 text-[11.5px] text-ink/55 underline underline-offset-2 hover:text-ink">
          {tr("Mark all as read", "Marcar todos como lidos")}
        </button>
      )}
    </section>
  );
}
