import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { published, publicOrder, storeTerms } from "../../../../../../../shared/lib/server";
import { StoreShell } from "../../../../../../../entities/portfolio/store/StoreShell";
import { OrderPage } from "../../../../../../../entities/portfolio/store/OrderPage";
import "../../../../../../../shared/ui/ui.css";

/* The buyer's order page. The key in the address is the only credential, so
   the page is never indexed and never sends it on as a referrer. */
type Props = { params: Promise<{ handle: string; id: string; key: string }> };

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function Order({ params }: Props) {
  const { handle, id, key } = await params;
  const order = await publicOrder(handle, id, key);
  if (!order) notFound();
  const { draft } = await published(handle);
  const base = (await headers()).get("x-portfolio-host") === handle ? "" : "/site/" + handle;
  return (
    <main className="ui">
      <StoreShell draft={draft} home={base || "/"} unbranded={order.unbranded}>
        <OrderPage order={order} base={base} lang={draft.language} orderKey={key} terms={storeTerms()} />
      </StoreShell>
    </main>
  );
}
