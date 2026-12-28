import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { published, publicStore, storeTerms } from "../../../../../shared/lib/server";
import { StoreShell } from "../../../../../entities/portfolio/store/StoreShell";
import { Checkout } from "../../../../../entities/portfolio/store/Checkout";
import "../../../../../shared/ui/ui.css";

/* Cart and checkout of the artist's store (C9: under the reserved /go). */
type Props = { params: Promise<{ handle: string }> };

export async function generateMetadata({ params }: Props) {
  const { draft } = await published((await params).handle);
  return { title: (draft.language === "en" ? "Cart" : "Carrinho") + " · " + draft.title, robots: { index: false, follow: false } };
}

export default async function CartPage({ params }: Props) {
  const { handle } = await params;
  const { draft } = await published(handle);
  const store = await publicStore(handle);
  if (!store) notFound();
  const base = (await headers()).get("x-portfolio-host") === handle ? "" : "/site/" + handle;
  return (
    <main className="ui">
      <StoreShell draft={draft} home={base || "/"} unbranded={store.unbranded}>
        <Checkout store={store} base={base} lang={draft.language} seller={draft.title} terms={storeTerms()} />
      </StoreShell>
    </main>
  );
}
