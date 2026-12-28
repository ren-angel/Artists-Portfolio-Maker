import { headers } from "next/headers";
import { redirect } from "next/navigation";

/* Cart and checkout share one page; this address leads to its form. */
export default async function CheckoutPage({ params }: { params: Promise<{ handle: string }> }) {
  const { handle } = await params;
  const base = (await headers()).get("x-portfolio-host") === handle ? "" : "/site/" + handle;
  redirect(base + "/go/cart#checkout");
}
